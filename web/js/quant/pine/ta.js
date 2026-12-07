// Pine Script ta.* / math.sum implementations for MWS Charts. Incremental: each function is called once per
// execution of its call site with (R, st, ...args) where R is the runtime (R.i = bar index, R.high[...] ...)
// and st is the call site's private state object. History buffers are append-only (per call, as in Pine).
//
// Conventions (documented in docs/PINE.md):
//  - na is NaN; a window that contains na gives na (sma, wma, stdev, highest...).
//  - ema / rma are seeded with the SMA of the first `length` values, then e += alpha * (x - e)
//    (alpha = 2/(len+1) for ema, 1/len for rma); an na input leaves the average unchanged and returns it.
//  - stdev / variance are population (biased) by default, like Pine.

import { Tuple } from './values.js';

const NaN_ = NaN;
const isNa = (x) => x == null || x !== x;
const nz = (x, d = 0) => (isNa(x) ? d : x);
const buf = (st, k, v) => { let b = st[k]; if (!b) b = st[k] = []; b.push(v); return b; };
const sub = (st, k) => st[k] || (st[k] = {});
const iLen = (len) => { const l = Math.trunc(len); return l > 0 ? l : 0; };
const at = (b, k) => { const j = b.length - 1 - k; return j >= 0 ? b[j] : NaN_; };
const toNum = (x) => (x === true ? 1 : x === false ? 0 : x == null ? NaN_ : x);

// ---------------------------------------------------------------- moving averages
export function sma(R, st, src, len) {
  src = toNum(src);
  const b = buf(st, 'b', src);
  len = iLen(len);
  if (!len) return NaN_;
  const m = b.length;
  if (st.len !== len || (m & 1023) === 0) {
    st.len = len; st.sum = 0; st.nan = 0;
    for (let k = Math.max(0, m - len); k < m; k++) { const v = b[k]; if (v !== v) st.nan++; else st.sum += v; }
  } else {
    if (src !== src) st.nan++; else st.sum += src;
    if (m - 1 - len >= 0) { const o = b[m - 1 - len]; if (o !== o) st.nan--; else st.sum -= o; }
  }
  if (m < len || st.nan > 0) return NaN_;
  return st.sum / len;
}

function seeded(st, src, len, alpha) {
  if (src !== src) return st.v === undefined ? NaN_ : st.v;
  if (st.v === undefined || st.v !== st.v) {
    // collecting the seed window
    st.cnt = (st.cnt || 0) + 1; st.ssum = (st.ssum || 0) + src;
    if (st.cnt < len) { st.v = NaN_; return NaN_; }
    st.v = st.ssum / len; return st.v;
  }
  st.v += alpha * (src - st.v);
  return st.v;
}
export function ema(R, st, src, len) { len = iLen(len); if (!len) return NaN_; return seeded(st, toNum(src), len, 2 / (len + 1)); }
export function rma(R, st, src, len) { len = iLen(len); if (!len) return NaN_; return seeded(st, toNum(src), len, 1 / len); }

export function wma(R, st, src, len) {
  const b = buf(st, 'b', toNum(src));
  len = iLen(len);
  const m = b.length;
  if (!len || m < len) return NaN_;
  let s = 0, w = 0;
  for (let k = 0; k < len; k++) { const wt = len - k; s += b[m - 1 - k] * wt; w += wt; }
  return s / w;
}
export function vwma(R, st, src, len) {
  const v = R.volume[R.i];
  const a = sma(R, sub(st, 'a'), toNum(src) * v, len), c = sma(R, sub(st, 'c'), v, len);
  return a / c;
}
export function hma(R, st, src, len) {
  len = iLen(len);
  const half = Math.floor(len / 2), sq = Math.floor(Math.sqrt(len));
  const a = wma(R, sub(st, 'a'), src, half), c = wma(R, sub(st, 'c'), src, len);
  return wma(R, sub(st, 'd'), 2 * a - c, sq);
}
export function alma(R, st, src, len, offset = 0.85, sigma = 6, floor = false) {
  const b = buf(st, 'b', toNum(src));
  len = iLen(len);
  const m0 = b.length;
  if (!len || m0 < len) return NaN_;
  const m = floor ? Math.floor(offset * (len - 1)) : offset * (len - 1);
  const s = len / sigma;
  let norm = 0, sum = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.exp(-((i - m) ** 2) / (2 * s * s));
    norm += w; sum += at(b, len - i - 1) * w;
  }
  return sum / norm;
}
export function swma(R, st, src) {
  const b = buf(st, 'b', toNum(src));
  if (b.length < 4) return NaN_;
  return at(b, 3) / 6 + at(b, 2) * 2 / 6 + at(b, 1) * 2 / 6 + at(b, 0) / 6;
}

// ---------------------------------------------------------------- window statistics
function windowOf(st, key, src, len) { const b = buf(st, key, toNum(src)); return b; }
export function stdev(R, st, src, len, biased = true) {
  const v = variance(R, st, src, len, biased);
  return v === v ? Math.sqrt(v) : NaN_;
}
export function variance(R, st, src, len, biased = true) {
  const b = windowOf(st, 'b', src, len);
  len = iLen(len);
  const m = b.length;
  if (!len || m < len) return NaN_;
  let s = 0;
  for (let k = m - len; k < m; k++) s += b[k];
  if (s !== s) return NaN_;
  const mean = s / len;
  let ss = 0;
  for (let k = m - len; k < m; k++) { const d = b[k] - mean; ss += d * d; }
  return ss / (biased || len < 2 ? len : len - 1);
}
export function dev(R, st, src, len) {
  const b = windowOf(st, 'b', src, len);
  len = iLen(len);
  const m = b.length;
  if (!len || m < len) return NaN_;
  let s = 0;
  for (let k = m - len; k < m; k++) s += b[k];
  const mean = s / len;
  let d = 0;
  for (let k = m - len; k < m; k++) d += Math.abs(b[k] - mean);
  return d / len;
}
function extreme(b, len, hi) {
  const m = b.length;
  if (!len || m < len) return [NaN_, 0];
  let best = NaN_, off = 0;
  for (let k = 0; k < len; k++) {
    const v = b[m - 1 - k];
    if (v !== v) continue;
    if (best !== best || (hi ? v > best : v < best)) { best = v; off = k; }
  }
  return [best, off];
}
// highest(len) or highest(src, len)
export function highest(R, st, a, b) { const [src, len] = b === undefined ? [R.high[R.i], a] : [a, b]; return extreme(buf(st, 'b', toNum(src)), iLen(len), true)[0]; }
export function lowest(R, st, a, b) { const [src, len] = b === undefined ? [R.low[R.i], a] : [a, b]; return extreme(buf(st, 'b', toNum(src)), iLen(len), false)[0]; }
export function highestbars(R, st, a, b) { const [src, len] = b === undefined ? [R.high[R.i], a] : [a, b]; const r = extreme(buf(st, 'b', toNum(src)), iLen(len), true); return r[0] === r[0] ? -r[1] : NaN_; }
export function lowestbars(R, st, a, b) { const [src, len] = b === undefined ? [R.low[R.i], a] : [a, b]; const r = extreme(buf(st, 'b', toNum(src)), iLen(len), false); return r[0] === r[0] ? -r[1] : NaN_; }
export function range(R, st, src, len) { return highest(R, sub(st, 'h'), src, len) - lowest(R, sub(st, 'l'), src, len); }
export function median(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  if (!len || b.length < len) return NaN_;
  const w = b.slice(b.length - len);
  if (w.some((x) => x !== x)) return NaN_;
  w.sort((x, y) => x - y);
  return len % 2 ? w[(len - 1) / 2] : (w[len / 2 - 1] + w[len / 2]) / 2;
}
export function mode(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  if (!len || b.length < len) return NaN_;
  const cnt = new Map();
  for (let k = b.length - len; k < b.length; k++) { const v = b[k]; if (v === v) cnt.set(v, (cnt.get(v) || 0) + 1); }
  let best = NaN_, bc = 0;
  for (const [v, c] of cnt) if (c > bc || (c === bc && v < best)) { best = v; bc = c; }
  return best;
}
export function percentrank(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  const m = b.length;
  if (!len || m < len + 1) return NaN_;
  const cur = b[m - 1];
  if (cur !== cur) return NaN_;
  let c = 0;
  for (let k = 1; k <= len; k++) if (b[m - 1 - k] <= cur) c++;
  return c / len * 100;
}
export function linreg(R, st, src, len, offset = 0) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  const m = b.length;
  if (!len || m < len) return NaN_;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let x = 0; x < len; x++) { const y = b[m - len + x]; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const den = len * sxx - sx * sx;
  const slope = den ? (len * sxy - sx * sy) / den : 0;
  const icpt = (sy - slope * sx) / len;
  return icpt + slope * (len - 1 - offset);
}
export function correlation(R, st, a, c, len) {
  const A = buf(st, 'a', toNum(a)), C = buf(st, 'c', toNum(c)); len = iLen(len);
  const m = A.length;
  if (!len || m < len) return NaN_;
  let sa = 0, sc = 0;
  for (let k = m - len; k < m; k++) { sa += A[k]; sc += C[k]; }
  const ma = sa / len, mc = sc / len;
  let cov = 0, va = 0, vc = 0;
  for (let k = m - len; k < m; k++) { const da = A[k] - ma, dc = C[k] - mc; cov += da * dc; va += da * da; vc += dc * dc; }
  const d = Math.sqrt(va * vc);
  return d ? cov / d : NaN_;
}
export function msum(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  const m = b.length;
  if (!len || m < len) return NaN_;
  let s = 0;
  for (let k = m - len; k < m; k++) s += b[k];
  return s;
}
export function cog(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  if (!len || b.length < len) return NaN_;
  let num = 0, den = 0;
  for (let i = 0; i < len; i++) { const v = at(b, i); num += v * (i + 1); den += v; }
  return -num / den;
}

// ---------------------------------------------------------------- change / momentum / crosses
export function change(R, st, src, len = 1) {
  const b = buf(st, 'b', src); len = Math.trunc(len);
  const m = b.length;
  if (m - 1 - len < 0) return typeof src === 'boolean' ? false : NaN_;
  const prev = b[m - 1 - len];
  if (typeof src === 'boolean') return src !== prev;
  return toNum(src) - toNum(prev);
}
export function mom(R, st, src, len) { return change(R, st, toNum(src), len); }
export function roc(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = Math.trunc(len);
  const p = at(b, len);
  return 100 * (b[b.length - 1] - p) / p;
}
export function crossover(R, st, a, b) {
  a = toNum(a); b = toNum(b);
  const pa = st.pa, pb = st.pb; st.pa = a; st.pb = b;
  return a > b && pa <= pb;
}
export function crossunder(R, st, a, b) {
  a = toNum(a); b = toNum(b);
  const pa = st.pa, pb = st.pb; st.pa = a; st.pb = b;
  return a < b && pa >= pb;
}
export function cross(R, st, a, b) {
  a = toNum(a); b = toNum(b);
  const pa = st.pa, pb = st.pb; st.pa = a; st.pb = b;
  return (a > b && pa <= pb) || (a < b && pa >= pb);
}
export function rising(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  const m = b.length;
  if (!len || m < len + 1) return false;
  const cur = b[m - 1];
  for (let k = 1; k <= len; k++) if (!(cur > b[m - 1 - k])) return false;
  return true;
}
export function falling(R, st, src, len) {
  const b = buf(st, 'b', toNum(src)); len = iLen(len);
  const m = b.length;
  if (!len || m < len + 1) return false;
  const cur = b[m - 1];
  for (let k = 1; k <= len; k++) if (!(cur < b[m - 1 - k])) return false;
  return true;
}
export function valuewhen(R, st, cond, src, occ = 0) {
  const c = cond === true || (typeof cond === 'number' && cond === cond && cond !== 0);
  if (!st.v) st.v = [];
  if (c) st.v.push(src);
  occ = Math.trunc(occ);
  const j = st.v.length - 1 - occ;
  return j >= 0 ? st.v[j] : NaN_;
}
export function barssince(R, st, cond) {
  const c = cond === true || (typeof cond === 'number' && cond === cond && cond !== 0);
  st.k = st.k === undefined ? -1 : st.k;
  st.n = (st.n || 0) + 1;
  if (c) st.k = st.n - 1;
  return st.k < 0 ? NaN_ : st.n - 1 - st.k;
}
export function cum(R, st, src) { src = toNum(src); st.s = (st.s || 0) + (src === src ? src : 0); return st.s; }
export function tmax(R, st, src) { src = toNum(src); if (src === src && (st.m === undefined || src > st.m)) st.m = src; return st.m === undefined ? NaN_ : st.m; }
export function tmin(R, st, src) { src = toNum(src); if (src === src && (st.m === undefined || src < st.m)) st.m = src; return st.m === undefined ? NaN_ : st.m; }
export function fixnan(R, st, src) { if (isNa(src)) return st.v === undefined ? src : st.v; st.v = src; return src; }

// ---------------------------------------------------------------- price-based
export function trAt(R, i, handleNa) {
  const h = R.high[i], l = R.low[i];
  if (i < 1 || R.close[i - 1] !== R.close[i - 1]) return handleNa ? h - l : NaN_;
  const pc = R.close[i - 1];
  return Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
}
export function tr(R, st, handleNa = false) { return trAt(R, R.i, handleNa); }
export function atr(R, st, len) { return rma(R, st, trAt(R, R.i, true), len); }
export function rsi(R, st, src, len) {
  src = toNum(src);
  const p = st.p; st.p = src;
  const ch = src - p;
  const u = p === undefined ? NaN_ : Math.max(ch, 0), d = p === undefined ? NaN_ : Math.max(-ch, 0);
  const up = rma(R, sub(st, 'u'), ch === ch ? u : NaN_, len), dn = rma(R, sub(st, 'd'), ch === ch ? d : NaN_, len);
  if (up !== up || dn !== dn) return NaN_;
  return dn === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / dn);
}
export function macd(R, st, src, fast, slow, sig) {
  const f = ema(R, sub(st, 'f'), src, fast), s = ema(R, sub(st, 's'), src, slow);
  const m = f - s;
  const sg = ema(R, sub(st, 'g'), m, sig);
  return new Tuple([m, sg, m - sg]);
}
export function stoch(R, st, src, hi, lo, len) {
  const h = highest(R, sub(st, 'h'), hi, len), l = lowest(R, sub(st, 'l'), lo, len);
  return 100 * (toNum(src) - l) / (h - l);
}
export function bb(R, st, src, len, mult) {
  const basis = sma(R, sub(st, 'm'), src, len), d = mult * stdev(R, sub(st, 's'), src, len);
  return new Tuple([basis, basis + d, basis - d]);
}
export function bbw(R, st, src, len, mult) {
  const basis = sma(R, sub(st, 'm'), src, len), d = mult * stdev(R, sub(st, 's'), src, len);
  return ((basis + d) - (basis - d)) / basis;
}
export function kc(R, st, src, len, mult, useTr = true) {
  const basis = ema(R, sub(st, 'm'), src, len);
  const rg = useTr ? trAt(R, R.i, true) : R.high[R.i] - R.low[R.i];
  const re = ema(R, sub(st, 'r'), rg, len);
  return new Tuple([basis, basis + re * mult, basis - re * mult]);
}
export function kcw(R, st, src, len, mult, useTr = true) {
  const t = kc(R, st, src, len, mult, useTr).items;
  return (t[1] - t[2]) / t[0];
}
export function cci(R, st, src, len) {
  src = toNum(src);
  const m = sma(R, sub(st, 'm'), src, len), d = dev(R, sub(st, 'd'), src, len);
  return (src - m) / (0.015 * d);
}
export function mfi(R, st, src, len) {
  src = toNum(src);
  const ch = change(R, sub(st, 'c'), src, 1);
  const v = R.volume[R.i];
  const upper = msum(R, sub(st, 'u'), v * (ch <= 0 ? 0 : src), len);
  const lower = msum(R, sub(st, 'l'), v * (ch >= 0 ? 0 : src), len);
  return 100 - 100 / (1 + upper / lower);
}
export function wpr(R, st, len) {
  const h = highest(R, sub(st, 'h'), R.high[R.i], len), l = lowest(R, sub(st, 'l'), R.low[R.i], len);
  return 100 * (R.close[R.i] - h) / (h - l);
}
export function cmo(R, st, src, len) {
  const m = change(R, sub(st, 'c'), toNum(src), 1);
  const s1 = msum(R, sub(st, 'a'), m >= 0 ? m : 0, len), s2 = msum(R, sub(st, 'b'), m >= 0 ? 0 : -m, len);
  return 100 * (s1 - s2) / (s1 + s2);
}
export function tsi(R, st, src, shortLen, longLen) {
  const pc = change(R, sub(st, 'c'), toNum(src), 1);
  const ds = ema(R, sub(st, 'b'), ema(R, sub(st, 'a'), pc, longLen), shortLen);
  const da = ema(R, sub(st, 'd'), ema(R, sub(st, 'e'), Math.abs(pc), longLen), shortLen);
  return ds / da;
}
export function supertrend(R, st, factor, period) {
  const i = R.i;
  const a = atr(R, sub(st, 'a'), period);
  const hl2 = (R.high[i] + R.low[i]) / 2;
  let up = hl2 + factor * a, lo = hl2 - factor * a;
  const pl = nz(st.lb), pu = nz(st.ub);
  const pc = i > 0 ? R.close[i - 1] : NaN_;
  lo = lo > pl || pc < pl ? lo : pl;
  up = up < pu || pc > pu ? up : pu;
  let dir;
  if (isNa(st.atrPrev)) dir = 1;
  else if (st.st === pu) dir = R.close[i] > up ? -1 : 1;
  else dir = R.close[i] < lo ? 1 : -1;
  const s = dir === -1 ? lo : up;
  st.lb = lo; st.ub = up; st.st = s; st.atrPrev = a;
  return new Tuple([s, dir]);
}
export function dmi(R, st, diLen, adxLen) {
  const i = R.i;
  const up = i > 0 ? R.high[i] - R.high[i - 1] : NaN_;
  const down = i > 0 ? -(R.low[i] - R.low[i - 1]) : NaN_;
  const plusDM = isNa(up) ? NaN_ : (up > down && up > 0 ? up : 0);
  const minusDM = isNa(down) ? NaN_ : (down > up && down > 0 ? down : 0);
  const trur = rma(R, sub(st, 't'), trAt(R, i, false), diLen);
  const plus = fixnan(R, sub(st, 'fp'), 100 * rma(R, sub(st, 'p'), plusDM, diLen) / trur);
  const minus = fixnan(R, sub(st, 'fm'), 100 * rma(R, sub(st, 'm'), minusDM, diLen) / trur);
  const sum = plus + minus;
  const adx = 100 * rma(R, sub(st, 'x'), Math.abs(plus - minus) / (sum === 0 ? 1 : sum), adxLen);
  return new Tuple([plus, minus, adx]);
}
export function sar(R, st, start, inc, max) {
  const i = R.i, H = R.high, L = R.low, C = R.close;
  if (st.result === undefined) { st.result = NaN_; st.maxMin = NaN_; st.acc = NaN_; st.isBelow = NaN_; }
  let first = false;
  if (i === 1 || (st.bar0 === undefined && i >= 1)) {
    st.bar0 = true;
    if (C[i] > C[i - 1]) { st.isBelow = true; st.maxMin = H[i]; st.result = L[i - 1]; }
    else { st.isBelow = false; st.maxMin = L[i]; st.result = H[i - 1]; }
    first = true; st.acc = start;
  }
  if (i < 1) return NaN_;
  st.result = st.result + st.acc * (st.maxMin - st.result);
  if (st.isBelow) {
    if (st.result > L[i]) { first = true; st.isBelow = false; st.result = Math.max(H[i], st.maxMin); st.maxMin = L[i]; st.acc = start; }
  } else if (st.result < H[i]) { first = true; st.isBelow = true; st.result = Math.min(L[i], st.maxMin); st.maxMin = H[i]; st.acc = start; }
  if (!first) {
    if (st.isBelow) { if (H[i] > st.maxMin) { st.maxMin = H[i]; st.acc = Math.min(st.acc + inc, max); } }
    else if (L[i] < st.maxMin) { st.maxMin = L[i]; st.acc = Math.min(st.acc + inc, max); }
  }
  if (st.isBelow) { st.result = Math.min(st.result, L[i - 1]); if (i > 1) st.result = Math.min(st.result, L[i - 2]); }
  else { st.result = Math.max(st.result, H[i - 1]); if (i > 1) st.result = Math.max(st.result, H[i - 2]); }
  return st.result;
}
// pivothigh(src, left, right) / pivothigh(left, right): value of the pivot `right` bars ago, else na.
// The centre must be strictly above every bar on the left and at least equal to every bar on the right.
function pivot(R, st, args, hi) {
  let src, left, right;
  if (args.length >= 3 && args[2] !== undefined) [src, left, right] = args; else { src = hi ? R.high[R.i] : R.low[R.i]; [left, right] = args; }
  const b = buf(st, 'b', toNum(src));
  left = Math.trunc(left); right = Math.trunc(right);
  const m = b.length;
  if (m < left + right + 1) return NaN_;
  const c = b[m - 1 - right];
  if (c !== c) return NaN_;
  for (let k = 1; k <= left; k++) { const v = b[m - 1 - right - k]; if (!(hi ? c > v : c < v)) return NaN_; }
  for (let k = 1; k <= right; k++) { const v = b[m - 1 - right + k]; if (!(hi ? c >= v : c <= v)) return NaN_; }
  return c;
}
export function pivothigh(R, st, a, b, c) { return pivot(R, st, [a, b, c], true); }
export function pivotlow(R, st, a, b, c) { return pivot(R, st, [a, b, c], false); }

// ta.vwap(source, anchor, stdev_mult) - anchor defaults to a new session (day)
export function vwapFn(R, st, src, anchor, mult) {
  src = toNum(src === undefined ? (R.high[R.i] + R.low[R.i] + R.close[R.i]) / 3 : src);
  const newDay = R.i === 0 || R.dayKey(R.time[R.i]) !== R.dayKey(R.time[R.i - 1]);
  const reset = anchor === undefined ? newDay : (anchor === true || (typeof anchor === 'number' && anchor !== 0 && anchor === anchor));
  const v = R.volume[R.i];
  if (reset || st.sv === undefined) { st.sv = 0; st.spv = 0; st.sp2v = 0; }
  if (src === src && v === v) { st.sv += v; st.spv += src * v; st.sp2v += src * src * v; }
  const vw = st.sv ? st.spv / st.sv : NaN_;
  if (mult === undefined) return vw;
  const sd = st.sv ? Math.sqrt(Math.max(0, st.sp2v / st.sv - vw * vw)) : NaN_;
  return new Tuple([vw, vw + sd * mult, vw - sd * mult]);
}

// ---------------------------------------------------------------- whole-series built-in variables (depend only on bars)
export function seriesVar(R, name) {
  const n = R.n, out = new Float64Array(n).fill(NaN);
  const { open: O, high: H, low: L, close: C, volume: V } = R;
  if (name === 'tr') { for (let i = 0; i < n; i++) out[i] = trAt(R, i, false); return out; }
  if (name === 'obv') { let s = 0; for (let i = 0; i < n; i++) { if (i > 0) s += C[i] > C[i - 1] ? V[i] : C[i] < C[i - 1] ? -V[i] : 0; out[i] = s; } return out; }
  if (name === 'accdist') { let s = 0; for (let i = 0; i < n; i++) { const r = H[i] - L[i]; s += r ? ((C[i] - L[i]) - (H[i] - C[i])) / r * V[i] : 0; out[i] = s; } return out; }
  if (name === 'pvt') { let s = 0; for (let i = 0; i < n; i++) { if (i > 0 && C[i - 1]) s += (C[i] - C[i - 1]) / C[i - 1] * V[i]; out[i] = s; } return out; }
  if (name === 'iii') { for (let i = 0; i < n; i++) { const r = H[i] - L[i]; out[i] = (2 * C[i] - H[i] - L[i]) / (r * V[i]); } return out; }
  if (name === 'wad') { let s = 0; for (let i = 0; i < n; i++) { if (i > 0) { const pc = C[i - 1]; const trh = Math.max(H[i], pc), trl = Math.min(L[i], pc); s += C[i] > pc ? C[i] - trl : C[i] < pc ? C[i] - trh : 0; } out[i] = s; } return out; }
  if (name === 'nvi' || name === 'pvi') { let s = 1; for (let i = 0; i < n; i++) { if (i > 0 && C[i - 1]) { const cond = name === 'nvi' ? V[i] < V[i - 1] : V[i] > V[i - 1]; if (cond) s += (C[i] - C[i - 1]) / C[i - 1] * s; } out[i] = s; } return out; }
  if (name === 'vwap') { const st = {}; const save = R.i; for (let i = 0; i < n; i++) { R.i = i; out[i] = vwapFn(R, st); } R.i = save; return out; }
  throw new Error('unknown series ' + name);
}
