// MWS Charts - strategy-rule evaluator (browser + Node). Same rule format and the same semantics as
// server/ta.py `eval_cond`: comparisons are false when either side is NaN; crosses use the previous bar
// (crosses_above = a[i-1] <= b[i-1] && a[i] > b[i]) and are false on bar 0; empty {"all":[]} is true,
// empty {"any":[]} is false; operand {"ind", "params", "mult"} (mult 0/missing -> 1).
//
// Indicator definitions follow server/ta.py exactly (where ta.py differs from the chart registry in
// edge cases - ADX smoothing through NaN, VWAP on zero volume - ta.py wins, so a background alert and
// the browser agree). Every series is causal: value i depends on bars[0..i] only.
//
// Multi-timeframe extension (browser only; the server evaluates single-timeframe rules): a comparison
// node may carry `tf` ("1H", "1D", ...). Both operands are then computed on that timeframe's bars and
// mapped onto the base bars with `alignIndex`, which only exposes a higher-timeframe bar once it has
// CLOSED (no look-ahead). Crosses are then evaluated on the base bars.

import { sma, ema, rma as libRma, atr as libAtr, nanArray, IST_OFFSET_SEC } from '../indicators/lib.js';

export const OPS = ['>', '<', '>=', '<=', 'crosses_above', 'crosses_below'];

/** Operand catalogue for UIs: name -> {label, params:[{key,label,default,type}]} */
export const OPERANDS = {
  close: { label: 'Close', params: [] },
  open: { label: 'Open', params: [] },
  high: { label: 'High', params: [] },
  low: { label: 'Low', params: [] },
  volume: { label: 'Volume', params: [] },
  hl2: { label: 'HL2', params: [] },
  hlc3: { label: 'HLC3', params: [] },
  sma: { label: 'SMA', params: [{ key: 'length', label: 'len', default: 20 }, { key: 'source', label: 'src', default: 'close', type: 'source' }] },
  ema: { label: 'EMA', params: [{ key: 'length', label: 'len', default: 20 }, { key: 'source', label: 'src', default: 'close', type: 'source' }] },
  rsi: { label: 'RSI', params: [{ key: 'length', label: 'len', default: 14 }, { key: 'source', label: 'src', default: 'close', type: 'source' }] },
  macd: { label: 'MACD line', params: [{ key: 'fast', label: 'fast', default: 12 }, { key: 'slow', label: 'slow', default: 26 }, { key: 'signal', label: 'sig', default: 9 }] },
  macd_signal: { label: 'MACD signal', params: [{ key: 'fast', label: 'fast', default: 12 }, { key: 'slow', label: 'slow', default: 26 }, { key: 'signal', label: 'sig', default: 9 }] },
  macd_hist: { label: 'MACD histogram', params: [{ key: 'fast', label: 'fast', default: 12 }, { key: 'slow', label: 'slow', default: 26 }, { key: 'signal', label: 'sig', default: 9 }] },
  adx: { label: 'ADX', params: [{ key: 'length', label: 'len', default: 14 }] },
  plus_di: { label: '+DI', params: [{ key: 'length', label: 'len', default: 14 }] },
  minus_di: { label: '-DI', params: [{ key: 'length', label: 'len', default: 14 }] },
  supertrend: { label: 'Supertrend', params: [{ key: 'length', label: 'len', default: 10 }, { key: 'factor', label: 'factor', default: 3 }] },
  supertrend_dir: { label: 'Supertrend direction (+1 up / -1 down)', params: [{ key: 'length', label: 'len', default: 10 }, { key: 'factor', label: 'factor', default: 3 }] },
  atr: { label: 'ATR', params: [{ key: 'length', label: 'len', default: 14 }] },
  vwap: { label: 'VWAP (IST day)', params: [] },
  volume_sma: { label: 'Volume SMA', params: [{ key: 'length', label: 'len', default: 20 }] },
};
export const RULE_SOURCES = ['close', 'open', 'high', 'low', 'volume', 'hl2', 'hlc3'];

const isNum = (x) => typeof x === 'number' || typeof x === 'boolean';
const f64 = (a) => (a instanceof Float64Array ? a : Float64Array.from(a, Number));

/** Bars with any array-like columns -> Float64Array columns (shares nothing with the input). */
export function toF64Bars(b) {
  return { time: f64(b.time), open: f64(b.open), high: f64(b.high), low: f64(b.low), close: f64(b.close), volume: f64(b.volume) };
}

// ------------------------------------------------------------------ ta.py ports

/** ta.py rma: seeded with the mean of the n values from the first non-NaN index; NaN afterwards propagates. */
export function rmaServer(x, n) {
  const len = x.length, out = nanArray(len);
  let s = -1;
  for (let i = 0; i < len; i++) if (x[i] === x[i]) { s = i; break; }
  if (s < 0) return out;
  let valid = 0;
  for (let i = 0; i < len; i++) if (x[i] === x[i]) valid++;
  if (valid < n || s + n > len) return out;
  let m = 0;
  for (let k = s; k < s + n; k++) m += x[k];
  out[s + n - 1] = m / n;
  for (let i = s + n; i < len; i++) out[i] = (out[i - 1] * (n - 1) + x[i]) / n;
  return out;
}

/** RSI (Wilder): 100 - 100/(1+RMA(gain)/RMA(loss)); loss 0 -> 100. Same as ta.py and the chart registry. */
export function rsi(src, n = 14) {
  const len = src.length, gain = nanArray(len), loss = nanArray(len);
  for (let i = 1; i < len; i++) {
    const d = src[i] - src[i - 1];
    if (d === d) { gain[i] = d > 0 ? d : 0; loss[i] = d < 0 ? -d : 0; }
  }
  const ag = libRma(gain, n), al = libRma(loss, n), out = nanArray(len);
  for (let i = 0; i < len; i++) {
    if (ag[i] !== ag[i] || al[i] !== al[i]) continue;
    out[i] = al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]);
  }
  return out;
}

export function macd(src, f = 12, s = 26, sig = 9) {
  const a = ema(src, f), b = ema(src, s), len = src.length;
  const m = new Float64Array(len);
  for (let i = 0; i < len; i++) m[i] = a[i] - b[i];
  const sg = ema(m, sig), h = new Float64Array(len);
  for (let i = 0; i < len; i++) h[i] = m[i] - sg[i];
  return { macd: m, signal: sg, hist: h };
}

export function atr(bars, n = 14) { return libAtr(bars, n); }

export function supertrend(bars, n = 10, k = 3) {
  const { high: h, low: l, close: c } = bars, len = c.length;
  const a = atr(bars, n);
  const ub = new Float64Array(len), lb = new Float64Array(len);
  for (let i = 0; i < len; i++) { const mid = (h[i] + l[i]) / 2; ub[i] = mid + k * a[i]; lb[i] = mid - k * a[i]; }
  const fu = Float64Array.from(ub), fl = Float64Array.from(lb);
  const dirn = new Float64Array(len).fill(1), st = nanArray(len);
  for (let i = 1; i < len; i++) {
    if (a[i] !== a[i]) continue;
    fu[i] = (fu[i - 1] !== fu[i - 1] || ub[i] < fu[i - 1] || c[i - 1] > fu[i - 1]) ? ub[i] : fu[i - 1];
    fl[i] = (fl[i - 1] !== fl[i - 1] || lb[i] > fl[i - 1] || c[i - 1] < fl[i - 1]) ? lb[i] : fl[i - 1];
    if (st[i - 1] !== st[i - 1]) dirn[i] = 1;
    else if (st[i - 1] === fu[i - 1]) dirn[i] = c[i] > fu[i] ? -1 : 1;
    else dirn[i] = c[i] < fl[i] ? 1 : -1;
    st[i] = dirn[i] === -1 ? fl[i] : fu[i];
  }
  const dir = new Float64Array(len);
  for (let i = 0; i < len; i++) dir[i] = -dirn[i]; // +1 uptrend, -1 downtrend
  return { st, dir };
}

export function adx(bars, n = 14) {
  const { high: h, low: l, close: c } = bars, len = c.length;
  const pdm = nanArray(len), mdm = nanArray(len), tr = nanArray(len);
  for (let i = 1; i < len; i++) {
    const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
    const pc = c[i - 1];
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - pc), Math.abs(l[i] - pc));
  }
  const at = rmaServer(tr, n), sp = rmaServer(pdm, n), sm = rmaServer(mdm, n);
  const pdi = new Float64Array(len), mdi = new Float64Array(len), dx = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    pdi[i] = (100 * sp[i]) / at[i];
    mdi[i] = (100 * sm[i]) / at[i];
    dx[i] = (100 * Math.abs(pdi[i] - mdi[i])) / (pdi[i] + mdi[i]);
  }
  return { adx: rmaServer(dx, n), plusDI: pdi, minusDI: mdi };
}

/** ta.py vwap: typical price, resets each IST day; equals the typical price while day volume is 0. */
export function vwap(bars) {
  const { time: t, high: h, low: l, close: c, volume: v } = bars, len = c.length, out = nanArray(len);
  let day = null, pv = 0, vv = 0;
  for (let i = 0; i < len; i++) {
    const d = Math.floor((t[i] + IST_OFFSET_SEC) / 86400);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    const tp = (h[i] + l[i] + c[i]) / 3;
    pv += tp * v[i]; vv += v[i];
    out[i] = vv ? pv / vv : tp;
  }
  return out;
}

function src(bars, name) {
  const { open: o, high: h, low: l, close: c, volume: v } = bars, n = c.length;
  switch (name) {
    case 'open': return f64(o);
    case 'high': return f64(h);
    case 'low': return f64(l);
    case 'volume': return f64(v);
    case 'hl2': { const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = (h[i] + l[i]) / 2; return out; }
    case 'hlc3': { const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = (h[i] + l[i] + c[i]) / 3; return out; }
    default: return f64(c);
  }
}

const intOr = (v, d) => { const x = Math.trunc(Number(v)); return Number.isFinite(x) && x ? x : d; };
const intP = (v, d) => { if (v === undefined || v === null) return d; const x = Math.trunc(Number(v)); return Number.isFinite(x) ? x : d; };

/** Resolve one named series exactly like ta.py `series(name, bars, p)`. */
export function namedSeries(name, bars, p = {}) {
  p = p || {};
  if (RULE_SOURCES.includes(name)) return src(bars, name);
  const n = intOr(p.length ?? 14, 14);
  const s = src(bars, RULE_SOURCES.includes(p.source) ? p.source : 'close');
  switch (name) {
    case 'sma': return sma(s, n);
    case 'ema': return ema(s, n);
    case 'rsi': return rsi(s, n);
    case 'macd': case 'macd_signal': case 'macd_hist': {
      const m = macd(s, intP(p.fast, 12), intP(p.slow, 26), intP(p.signal, 9));
      return name === 'macd' ? m.macd : name === 'macd_signal' ? m.signal : m.hist;
    }
    case 'atr': return atr(bars, n);
    case 'adx': case 'plus_di': case 'minus_di': {
      const a = adx(bars, n);
      return name === 'adx' ? a.adx : name === 'plus_di' ? a.plusDI : a.minusDI;
    }
    case 'supertrend': case 'supertrend_dir': {
      const f = p.factor === undefined || p.factor === null ? 3 : Number(p.factor);
      const r = supertrend(bars, intP(p.length, 10), f);
      return name === 'supertrend' ? r.st : r.dir;
    }
    case 'vwap': return vwap(bars);
    case 'volume_sma': return sma(src(bars, 'volume'), n);
    default: throw new Error(`unknown series ${name}`);
  }
}

/** Operand (number or {ind, params, mult}) -> Float64Array over `bars`. `cache` (Map) is optional. */
export function series(operand, bars, cache = null) {
  const n = bars.close.length;
  if (isNum(operand)) return new Float64Array(n).fill(Number(operand));
  if (!operand || typeof operand !== 'object') throw new Error('bad operand');
  const name = operand.ind || operand.name;
  const key = cache ? JSON.stringify([name, operand.params || {}]) : null;
  let s = key && cache.has(key) ? cache.get(key) : null;
  if (!s) { s = namedSeries(name, bars, operand.params || {}); if (key) cache.set(key, s); }
  const mult = Number(operand.mult ?? 1) || 1;
  if (mult === 1) return s;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = s[i] * mult;
  return out;
}

// ------------------------------------------------------------------ multi-timeframe alignment

/**
 * For every base bar i, the index of the last higher-timeframe bar that has CLOSED by the close of base bar i
 * (-1 if none). A higher-tf bar j is closed once base close time >= its end, where its end is
 * min(htfTime[j] + htfSec, htfTime[j+1]) when a next bar exists, else htfTime[j] + htfSec.
 * Base bar close time = baseTime[i] + baseSec. Conservative: the session's last higher-tf bar
 * (shorter than htfSec) becomes usable only when the next session starts.
 */
export function alignIndex(baseTime, baseSec, htfTime, htfSec) {
  const n = baseTime.length, m = htfTime.length, out = new Int32Array(n).fill(-1);
  let j = -1;
  for (let i = 0; i < n; i++) {
    const closeT = baseTime[i] + baseSec;
    while (j + 1 < m) {
      const k = j + 1;
      const end = k + 1 < m ? Math.min(htfTime[k] + htfSec, htfTime[k + 1]) : htfTime[k] + htfSec;
      if (end <= closeT) j = k; else break;
    }
    out[i] = j;
  }
  return out;
}

/** Map a higher-tf series onto base bars with an alignIndex result. */
export function alignSeries(s, idx) {
  const out = nanArray(idx.length);
  for (let i = 0; i < idx.length; i++) if (idx[i] >= 0) out[i] = s[idx[i]];
  return out;
}

/** Set of timeframes used by `tf` tags inside a rule. */
export function ruleTimeframes(node, set = new Set()) {
  if (!node || typeof node !== 'object') return set;
  if (Array.isArray(node.all)) node.all.forEach((k) => ruleTimeframes(k, set));
  else if (Array.isArray(node.any)) node.any.forEach((k) => ruleTimeframes(k, set));
  else if (node.not) ruleTimeframes(node.not, set);
  else if (node.tf) set.add(node.tf);
  return set;
}

/** Count of comparison leaves. */
export function countConditions(node) {
  if (!node || typeof node !== 'object') return 0;
  if (Array.isArray(node.all)) return node.all.reduce((s, k) => s + countConditions(k), 0);
  if (Array.isArray(node.any)) return node.any.reduce((s, k) => s + countConditions(k), 0);
  if (node.not) return countConditions(node.not);
  return node.op ? 1 : 0;
}

/** Strip UI-only fields (ids) and drop `tf` equal to the base timeframe. */
export function cleanRule(node, baseTf = null) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node.all)) return { all: node.all.map((k) => cleanRule(k, baseTf)) };
  if (Array.isArray(node.any)) return { any: node.any.map((k) => cleanRule(k, baseTf)) };
  if (node.not) return { not: cleanRule(node.not, baseTf) };
  const out = { left: node.left, op: node.op, right: node.right };
  if (node.tf && node.tf !== baseTf) out.tf = node.tf;
  return out;
}

// ------------------------------------------------------------------ evaluation

/**
 * Rule tree -> Uint8Array (1 = true) over `bars`.
 * opts.htf = { [tf]: { bars, idx } } where idx = alignIndex(base.time, baseSec, htf.time, htfSec), required
 * for every `tf` used. opts.cache: Map shared across calls on the same bars.
 */
export function evalRule(node, bars, opts = {}) {
  const n = bars.close.length;
  const cache = opts.cache || new Map();
  if (!node || typeof node !== 'object') throw new Error('bad rule node');
  if (Array.isArray(node.all)) {
    const r = new Uint8Array(n).fill(1);
    for (const k of node.all) { const x = evalRule(k, bars, { ...opts, cache }); for (let i = 0; i < n; i++) r[i] &= x[i]; }
    return r;
  }
  if (Array.isArray(node.any)) {
    const r = new Uint8Array(n);
    for (const k of node.any) { const x = evalRule(k, bars, { ...opts, cache }); for (let i = 0; i < n; i++) r[i] |= x[i]; }
    return r;
  }
  if (node.not) {
    const x = evalRule(node.not, bars, { ...opts, cache }), r = new Uint8Array(n);
    for (let i = 0; i < n; i++) r[i] = x[i] ? 0 : 1;
    return r;
  }
  let a, b;
  if (node.tf) {
    const h = opts.htf && opts.htf[node.tf];
    if (!h) throw new Error(`no ${node.tf} bars loaded for a multi-timeframe condition`);
    h.cache = h.cache || new Map();
    a = isNum(node.left) ? series(node.left, bars) : alignSeries(series(node.left, h.bars, h.cache), h.idx);
    b = isNum(node.right) ? series(node.right, bars) : alignSeries(series(node.right, h.bars, h.cache), h.idx);
  } else {
    a = series(node.left, bars, cache);
    b = series(node.right, bars, cache);
  }
  const op = node.op, r = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = a[i], y = b[i];
    if (x !== x || y !== y) continue;
    let v;
    switch (op) {
      case '>': v = x > y; break;
      case '<': v = x < y; break;
      case '>=': v = x >= y; break;
      case '<=': v = x <= y; break;
      case 'crosses_above': v = i > 0 && a[i - 1] <= b[i - 1] && x > y; break;
      case 'crosses_below': v = i > 0 && a[i - 1] >= b[i - 1] && x < y; break;
      default: throw new Error(`unknown op ${op}`);
    }
    r[i] = v ? 1 : 0;
  }
  return r;
}

// ------------------------------------------------------------------ text

export function describeOperand(o) {
  if (isNum(o)) return String(Number(o));
  if (!o) return '?';
  const name = o.ind || o.name, def = OPERANDS[name];
  const ps = Object.values(o.params || {}).filter((v) => v !== 'close').join(', ');
  const base = (def ? def.label : name) + (ps ? ` (${ps})` : '');
  const m = Number(o.mult ?? 1) || 1;
  return m === 1 ? base : `${m} x ${base}`;
}

const OP_TEXT = { '>': '>', '<': '<', '>=': '>=', '<=': '<=', crosses_above: 'crosses above', crosses_below: 'crosses below' };

export function describeRule(node) {
  if (!node) return '(none)';
  if (Array.isArray(node.all)) return node.all.length ? node.all.map((k) => (k.any ? `(${describeRule(k)})` : describeRule(k))).join(' AND ') : '(always)';
  if (Array.isArray(node.any)) return node.any.length ? node.any.map((k) => (k.all ? `(${describeRule(k)})` : describeRule(k))).join(' OR ') : '(never)';
  if (node.not) return `NOT (${describeRule(node.not)})`;
  return `${describeOperand(node.left)} ${OP_TEXT[node.op] || node.op} ${describeOperand(node.right)}${node.tf ? ` [${node.tf}]` : ''}`;
}
