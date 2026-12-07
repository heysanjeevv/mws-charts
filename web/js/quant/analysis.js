// MWS Charts - objective chart analysis for the Chart assistant panel. Pure functions over bars
// ({time, open, high, low, close, volume}); no DOM, no network, no language model. Every result is a
// calculation on the bars passed in; interpretation text is generated from those numbers by fixed rules.
//
// Swing pivots are CONFIRMED pivots: a pivot at bar j needs `left` bars before and `right` bars after it,
// so it only becomes known at bar j + right (`confirmedAt`). Analyses that use pivots never use a pivot
// before it is confirmed.

import { ema, sma, atr as atrLib, volumeProfile, nanArray } from '../indicators/lib.js';
import { rsi, adx as adxFn, toF64Bars } from './rules.js';
import { roundTrip } from './charges.js';

const last = (a) => a[a.length - 1];
const fin = (x) => x === x && x !== Infinity && x !== -Infinity;

// ------------------------------------------------------------------ pivots

/**
 * Confirmed swing pivots. High at j: high[j] > every high in [j-left, j-1] and >= every high in [j+1, j+right]
 * (lows mirrored). Only emitted when bar j+right exists. Returns [{i, price, kind:'high'|'low', confirmedAt}]
 * sorted by i.
 */
export function pivots(bars, left = 5, right = 5) {
  const { high, low } = bars, n = high.length, out = [];
  for (let j = left; j + right < n; j++) {
    let isH = true, isL = true;
    for (let k = j - left; k < j && (isH || isL); k++) { if (!(high[j] > high[k])) isH = false; if (!(low[j] < low[k])) isL = false; }
    for (let k = j + 1; k <= j + right && (isH || isL); k++) { if (!(high[j] >= high[k])) isH = false; if (!(low[j] <= low[k])) isL = false; }
    if (isH) out.push({ i: j, price: high[j], kind: 'high', confirmedAt: j + right });
    if (isL) out.push({ i: j, price: low[j], kind: 'low', confirmedAt: j + right });
  }
  return out;
}

// ------------------------------------------------------------------ trend

export function trend(barsIn, { left = 5, right = 5 } = {}) {
  const bars = toF64Bars(barsIn), c = bars.close, n = c.length;
  if (n < 30) return { available: false, reason: `needs at least 30 bars (have ${n})` };
  const e20 = last(ema(c, 20)), e50 = last(ema(c, 50)), e200 = last(ema(c, 200));
  const a = adxFn(bars, 14);
  const adx = last(a.adx), pdi = last(a.plusDI), mdi = last(a.minusDI);
  const px = c[n - 1];
  let alignment = 'mixed';
  if (fin(e200)) {
    if (px > e20 && e20 > e50 && e50 > e200) alignment = 'bullish';
    else if (px < e20 && e20 < e50 && e50 < e200) alignment = 'bearish';
  } else if (fin(e50)) {
    if (px > e20 && e20 > e50) alignment = 'bullish (no EMA 200 yet)';
    else if (px < e20 && e20 < e50) alignment = 'bearish (no EMA 200 yet)';
  }
  const pv = pivots(bars, left, right);
  const hs = pv.filter((p) => p.kind === 'high').slice(-2), ls = pv.filter((p) => p.kind === 'low').slice(-2);
  const swingHighs = hs.length === 2 ? (hs[1].price > hs[0].price ? 'higher high' : hs[1].price < hs[0].price ? 'lower high' : 'equal highs') : 'not enough swings';
  const swingLows = ls.length === 2 ? (ls[1].price > ls[0].price ? 'higher low' : ls[1].price < ls[0].price ? 'lower low' : 'equal lows') : 'not enough swings';
  let score = 0;
  if (alignment.startsWith('bullish')) score++; if (alignment.startsWith('bearish')) score--;
  if (swingHighs === 'higher high') score++; if (swingHighs === 'lower high') score--;
  if (swingLows === 'higher low') score++; if (swingLows === 'lower low') score--;
  if (fin(pdi) && fin(mdi)) score += pdi > mdi ? 0.5 : -0.5;
  const strength = !fin(adx) ? 'unknown' : adx >= 25 ? 'trending (ADX >= 25)' : adx >= 20 ? 'borderline (ADX 20-25)' : 'weak / ranging (ADX < 20)';
  const bias = score >= 2 ? 'uptrend' : score <= -2 ? 'downtrend' : 'sideways / mixed';
  return { available: true, close: px, ema20: e20, ema50: e50, ema200: e200, alignment, adx, plusDI: pdi, minusDI: mdi, strength, swingHighs, swingLows, lastHighs: hs, lastLows: ls, score, bias, bars: n };
}

// ------------------------------------------------------------------ support / resistance

export function supportResistance(barsIn, { left = 5, right = 5, lookback = 400, tolAtr = 0.5, maxLevels = 6, rows = 24 } = {}) {
  const bars = toF64Bars(barsIn), n = bars.close.length;
  if (n < left + right + 5) return { available: false, reason: 'not enough bars' };
  const from = Math.max(0, n - lookback);
  const a = last(atrLib(bars, 14));
  const tol = fin(a) && a > 0 ? a * tolAtr : bars.close[n - 1] * 0.005;
  const pv = pivots(bars, left, right).filter((p) => p.i >= from).sort((x, y) => x.price - y.price);
  const clusters = [];
  for (const p of pv) {
    const cl = clusters[clusters.length - 1];
    if (cl && Math.abs(p.price - cl.sum / cl.items.length) <= tol) { cl.items.push(p); cl.sum += p.price; } else clusters.push({ items: [p], sum: p.price });
  }
  const px = bars.close[n - 1];
  const levels = clusters.map((cl) => {
    const level = cl.sum / cl.items.length;
    return { level, touches: cl.items.length, highs: cl.items.filter((p) => p.kind === 'high').length, lows: cl.items.filter((p) => p.kind === 'low').length, lastI: Math.max(...cl.items.map((p) => p.i)), lastTime: bars.time[Math.max(...cl.items.map((p) => p.i))], type: level < px ? 'support' : 'resistance', distancePct: ((level - px) / px) * 100 };
  }).sort((x, y) => y.touches - x.touches || y.lastI - x.lastI).slice(0, maxLevels).sort((x, y) => y.level - x.level);
  let poc = null;
  let volTotal = 0;
  for (let i = from; i < n; i++) volTotal += bars.volume[i] > 0 ? bars.volume[i] : 0;
  if (volTotal > 0) {
    const vp = volumeProfile(bars, from, n - 1, rows);
    if (vp) poc = { price: vp.poc, vah: vp.vah, val: vp.val, from: bars.time[from], bars: n - from };
  }
  return { available: true, levels, poc, pocNote: poc ? null : 'Volume profile not available: these bars carry no volume (typical for indices).', tolerance: tol, atr: a, close: px, lookbackBars: n - from };
}

// ------------------------------------------------------------------ RSI divergence

export function divergences(barsIn, { rsiLength = 14, left = 5, right = 5, maxGap = 60, minGap = 3, lookback = 300 } = {}) {
  const bars = toF64Bars(barsIn), n = bars.close.length;
  const r = rsi(bars.close, rsiLength);
  const pv = pivots(bars, left, right).filter((p) => p.i >= n - lookback);
  const out = [];
  for (const kind of ['low', 'high']) {
    const ps = pv.filter((p) => p.kind === kind);
    for (let k = 1; k < ps.length; k++) {
      const a = ps[k - 1], b = ps[k], gap = b.i - a.i;
      if (gap < minGap || gap > maxGap || !fin(r[a.i]) || !fin(r[b.i])) continue;
      let type = null;
      if (kind === 'low') {
        if (b.price < a.price && r[b.i] > r[a.i]) type = 'bullish regular';
        else if (b.price > a.price && r[b.i] < r[a.i]) type = 'bullish hidden';
      } else {
        if (b.price > a.price && r[b.i] < r[a.i]) type = 'bearish regular';
        else if (b.price < a.price && r[b.i] > r[a.i]) type = 'bearish hidden';
      }
      if (type) out.push({ type, kind, i1: a.i, i2: b.i, t1: bars.time[a.i], t2: bars.time[b.i], price1: a.price, price2: b.price, rsi1: r[a.i], rsi2: r[b.i], confirmedAt: b.confirmedAt, barsAgo: n - 1 - b.confirmedAt });
    }
  }
  return out.sort((x, y) => y.confirmedAt - x.confirmedAt);
}

// ------------------------------------------------------------------ breakouts

export function breakouts(barsIn, { length = 20, volLength = 20, scan = 10 } = {}) {
  const bars = toF64Bars(barsIn), { high, low, close, volume, time } = bars, n = close.length;
  const vavg = sma(volume, volLength);
  const out = [];
  for (let i = Math.max(length, n - scan); i < n; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let k = i - length; k < i; k++) { if (high[k] > hh) hh = high[k]; if (low[k] < ll) ll = low[k]; }
    const va = vavg[i - 1], volOk = fin(va) && va > 0 ? volume[i] > va : null;
    if (close[i] > hh) out.push({ i, time: time[i], dir: 'up', close: close[i], level: hh, volume: volume[i], avgVolume: va, volumeConfirmed: volOk });
    else if (close[i] < ll) out.push({ i, time: time[i], dir: 'down', close: close[i], level: ll, volume: volume[i], avgVolume: va, volumeConfirmed: volOk });
  }
  return out.reverse();
}

// ------------------------------------------------------------------ market structure

export function marketStructure(barsIn, { left = 5, right = 5 } = {}) {
  const bars = toF64Bars(barsIn), { close, time } = bars, n = close.length;
  const pv = pivots(bars, left, right);
  const byConf = new Map();
  for (const p of pv) { if (!byConf.has(p.confirmedAt)) byConf.set(p.confirmedAt, []); byConf.get(p.confirmedAt).push(p); }
  let hi = null, lo = null, bias = 0;
  const events = [];
  for (let i = 0; i < n; i++) {
    for (const p of byConf.get(i) || []) { if (p.kind === 'high') hi = { ...p, broken: false }; else lo = { ...p, broken: false }; }
    if (hi && !hi.broken && close[i] > hi.price) {
      events.push({ i, time: time[i], kind: bias === -1 ? 'CHoCH' : 'BOS', dir: 'up', level: hi.price, swingI: hi.i });
      hi.broken = true; bias = 1;
    }
    if (lo && !lo.broken && close[i] < lo.price) {
      events.push({ i, time: time[i], kind: bias === 1 ? 'CHoCH' : 'BOS', dir: 'down', level: lo.price, swingI: lo.i });
      lo.broken = true; bias = -1;
    }
  }
  return { events, bias: bias === 1 ? 'bullish' : bias === -1 ? 'bearish' : 'undetermined', lastSwingHigh: hi, lastSwingLow: lo };
}

// ------------------------------------------------------------------ historical pattern matching

function zwin(c, from, len) {
  let m = 0; for (let k = 0; k < len; k++) m += c[from + k]; m /= len;
  let v = 0; for (let k = 0; k < len; k++) v += (c[from + k] - m) ** 2;
  const sd = Math.sqrt(v / len);
  const out = new Float64Array(len);
  if (!(sd > 0)) return null;
  for (let k = 0; k < len; k++) out[k] = (c[from + k] - m) / sd;
  return out;
}

const quantile = (s, q) => { if (!s.length) return NaN; const p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); };

/**
 * Correlate the z-normalised last `window` closes with every earlier window whose following `horizon` bars
 * end before the current window starts (no overlap with the present). Returns the top `top` non-overlapping
 * matches with their forward return, and the distribution of forward returns over the best `pool` matches.
 */
export function patternMatch(barsIn, { window = 30, horizon = 10, top = 5, pool = 30 } = {}) {
  const c = Float64Array.from(barsIn.close, Number), time = barsIn.time, n = c.length;
  const qFrom = n - window;
  const lastEnd = n - window - horizon - 1; // analogue end index j: j + horizon <= n - window - 1
  if (lastEnd < window - 1 + 10) return { available: false, reason: `needs more history (have ${n} bars; window ${window} + horizon ${horizon} needs ~${2 * window + horizon + 10})` };
  const q = zwin(c, qFrom, window);
  if (!q) return { available: false, reason: 'the last window is flat' };
  const cands = [];
  for (let j = window - 1; j <= lastEnd; j++) {
    const z = zwin(c, j - window + 1, window);
    if (!z) continue;
    let s = 0; for (let k = 0; k < window; k++) s += z[k] * q[k];
    cands.push({ j, corr: s / window });
  }
  cands.sort((a, b) => b.corr - a.corr);
  const picked = [];
  for (const cd of cands) {
    if (picked.every((p) => Math.abs(p.j - cd.j) >= window)) picked.push(cd);
    if (picked.length >= pool) break;
  }
  const withRet = picked.map((p) => ({ endIndex: p.j, startTime: time[p.j - window + 1], endTime: time[p.j], corr: p.corr, forwardReturnPct: (c[p.j + horizon] / c[p.j] - 1) * 100 }));
  const rets = withRet.map((m) => m.forwardReturnPct).sort((a, b) => a - b);
  const dist = rets.length ? {
    count: rets.length, mean: rets.reduce((s, x) => s + x, 0) / rets.length, median: quantile(rets, 0.5),
    q25: quantile(rets, 0.25), q75: quantile(rets, 0.75), min: rets[0], max: rets[rets.length - 1],
    pctPositive: (rets.filter((x) => x > 0).length / rets.length) * 100,
  } : null;
  return { available: true, window, horizon, candidates: cands.length, top: withRet.slice(0, top), distribution: dist, note: 'Past analogues are not predictive: similar shapes have been followed by very different outcomes, as the spread shows.' };
}

// ------------------------------------------------------------------ risk / reward

export function riskReward({ entry, stop, target, qty = 1, segment = 'EQ_INTRADAY' }) {
  entry = Number(entry); stop = Number(stop); target = Number(target); qty = Math.max(0, Math.floor(Number(qty) || 0));
  if (!(entry > 0 && stop > 0 && target > 0)) return { ok: false, error: 'Enter positive entry, stop and target prices.' };
  const side = target > entry ? 'long' : 'short';
  if ((side === 'long' && stop >= entry) || (side === 'short' && stop <= entry)) return { ok: false, error: 'The stop must be on the other side of the entry from the target.' };
  const risk = Math.abs(entry - stop), reward = Math.abs(target - entry);
  const out = { ok: true, side, riskPerUnit: risk, rewardPerUnit: reward, rMultiple: reward / risk, riskPct: (risk / entry) * 100, rewardPct: (reward / entry) * 100, breakevenWinRatePct: (risk / (risk + reward)) * 100, qty };
  if (qty > 0) {
    const [b1, s1] = side === 'long' ? [entry, target] : [target, entry];
    const [b2, s2] = side === 'long' ? [entry, stop] : [stop, entry];
    const win = roundTrip(qty, b1, s1, segment), loss = roundTrip(qty, b2, s2, segment);
    out.rupeeRisk = risk * qty; out.rupeeReward = reward * qty;
    out.netIfTarget = win.net; out.netIfStop = loss.net; out.chargesIfTarget = win.charges; out.chargesIfStop = loss.charges;
    out.netRMultiple = loss.net < 0 ? win.net / -loss.net : null;
  }
  return out;
}

// ------------------------------------------------------------------ chart patterns

export function chartPatterns(barsIn, { left = 5, right = 5, lookback = 250, tolAtr = 0.6, depthAtr = 1.5 } = {}) {
  const bars = toF64Bars(barsIn), { close, time } = bars, n = close.length;
  const a = last(atrLib(bars, 14));
  if (!fin(a) || a <= 0) return { available: false, reason: 'not enough bars for ATR(14)', patterns: [] };
  const pv = pivots(bars, left, right).filter((p) => p.i >= n - lookback);
  const out = [];
  // double top / bottom: two consecutive same-kind pivots at a similar price with a meaningful opposite swing between
  for (const kind of ['high', 'low']) {
    const ps = pv.filter((p) => p.kind === kind);
    for (let k = 1; k < ps.length; k++) {
      const p1 = ps[k - 1], p2 = ps[k];
      if (Math.abs(p1.price - p2.price) > tolAtr * a || p2.i - p1.i < 5) continue;
      const between = pv.filter((p) => p.kind !== kind && p.i > p1.i && p.i < p2.i);
      if (!between.length) continue;
      const neck = kind === 'high' ? between.reduce((m, p) => (p.price < m.price ? p : m)) : between.reduce((m, p) => (p.price > m.price ? p : m));
      const depth = kind === 'high' ? Math.min(p1.price, p2.price) - neck.price : neck.price - Math.max(p1.price, p2.price);
      if (depth < depthAtr * a) continue;
      let brokeAt = -1;
      for (let i = p2.confirmedAt; i < n; i++) if (kind === 'high' ? close[i] < neck.price : close[i] > neck.price) { brokeAt = i; break; }
      out.push({ type: kind === 'high' ? 'double top' : 'double bottom', status: brokeAt >= 0 ? 'neckline broken' : 'forming (neckline not broken)', p1, p2, neckline: neck.price, depthAtr: depth / a, brokeAt, brokeTime: brokeAt >= 0 ? time[brokeAt] : null, confirmedAt: p2.confirmedAt });
    }
  }
  // triangles from the last 3 pivot highs and lows
  const hs = pv.filter((p) => p.kind === 'high').slice(-3), ls = pv.filter((p) => p.kind === 'low').slice(-3);
  if (hs.length === 3 && ls.length === 3) {
    const fit = (ps) => {
      const xs = ps.map((p) => p.i), ys = ps.map((p) => p.price), m = 3;
      const mx = xs.reduce((s, x) => s + x, 0) / m, my = ys.reduce((s, x) => s + x, 0) / m;
      let num = 0, den = 0; for (let k = 0; k < m; k++) { num += (xs[k] - mx) * (ys[k] - my); den += (xs[k] - mx) ** 2; }
      const slope = den ? num / den : 0;
      return { slope, at: (i) => my + slope * (i - mx) };
    };
    const H = fit(hs), Lw = fit(ls);
    const start = Math.min(hs[0].i, ls[0].i), end = n - 1, span = end - start;
    const flat = (s) => Math.abs(s * span) < 0.75 * a;
    const wStart = H.at(start) - Lw.at(start), wEnd = H.at(end) - Lw.at(end);
    let type = null;
    if (wEnd > 0 && wEnd < wStart * 0.85) {
      if (flat(H.slope) && Lw.slope > 0 && !flat(Lw.slope)) type = 'ascending triangle';
      else if (flat(Lw.slope) && H.slope < 0 && !flat(H.slope)) type = 'descending triangle';
      else if (H.slope < 0 && Lw.slope > 0 && !flat(H.slope) && !flat(Lw.slope)) type = 'symmetrical triangle';
    }
    if (type) {
      const upper = H.at(end), lower = Lw.at(end), px = close[end];
      out.push({ type, status: px > upper ? 'closed above the upper line' : px < lower ? 'closed below the lower line' : 'price inside the triangle', highs: hs, lows: ls, upperNow: upper, lowerNow: lower, upperSlope: H.slope, lowerSlope: Lw.slope, confirmedAt: Math.max(hs[2].confirmedAt, ls[2].confirmedAt),
        lines: [{ pts: [{ i: start, t: time[start], p: H.at(start) }, { i: end, t: time[end], p: upper }] }, { pts: [{ i: start, t: time[start], p: Lw.at(start) }, { i: end, t: time[end], p: lower }] }] });
    }
  }
  return { available: true, atr: a, patterns: out.sort((x, y) => y.confirmedAt - x.confirmedAt) };
}

// ------------------------------------------------------------------ trendlines

/**
 * Trendlines through >= minTouches confirmed pivots. Support lines use pivot lows, resistance lines pivot highs.
 * A line is kept only if no close from its first pivot to the last bar is beyond it by more than the tolerance.
 */
export function trendlines(barsIn, { left = 3, right = 3, maxPivots = 14, tolAtr = 0.3, minTouches = 3, perSide = 3 } = {}) {
  const bars = toF64Bars(barsIn), { close, time } = bars, n = close.length;
  const a = last(atrLib(bars, 14));
  if (!fin(a) || a <= 0) return { available: false, reason: 'not enough bars for ATR(14)', lines: [] };
  const tol = tolAtr * a;
  const pv = pivots(bars, left, right);
  const lines = [];
  for (const kind of ['low', 'high']) {
    const ps = pv.filter((p) => p.kind === kind).slice(-maxPivots);
    const found = [];
    for (let x = 0; x < ps.length; x++) for (let y = x + 1; y < ps.length; y++) {
      const A = ps[x], Bp = ps[y];
      const slope = (Bp.price - A.price) / (Bp.i - A.i);
      const at = (i) => A.price + slope * (i - A.i);
      const touches = ps.filter((p) => p.i >= A.i && Math.abs(p.price - at(p.i)) <= tol);
      if (touches.length < minTouches) continue;
      let ok = true;
      for (let i = A.i; i < n && ok; i++) if (kind === 'low' ? close[i] < at(i) - tol : close[i] > at(i) + tol) ok = false;
      if (!ok) continue;
      const lastTouch = touches[touches.length - 1];
      found.push({ kind: kind === 'low' ? 'support' : 'resistance', slope, touches: touches.length, touchIdx: touches.map((p) => p.i), first: A.i, lastTouch: lastTouch.i, nowPrice: at(n - 1), distancePct: ((at(n - 1) - close[n - 1]) / close[n - 1]) * 100,
        pts: [{ t: time[A.i], p: A.price }, { t: time[lastTouch.i], p: at(lastTouch.i) }], score: touches.length * 1000 + lastTouch.i });
    }
    found.sort((p, q) => q.score - p.score);
    const keep = [];
    for (const f of found) {
      if (keep.some((k) => Math.abs(k.nowPrice - f.nowPrice) < tol && Math.abs(k.slope - f.slope) * (n - f.first) < tol)) continue;
      keep.push(f);
      if (keep.length >= perSide) break;
    }
    lines.push(...keep);
  }
  return { available: true, lines, tolerance: tol };
}

// ------------------------------------------------------------------ indicator explanations (README table)

export function parseIndicatorReadme(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('|') || line.startsWith('|---') || line.startsWith('| id')) continue;
    const cells = line.split('|').slice(1, -1).map((s) => s.trim());
    if (cells.length >= 4) rows.push({ id: cells[0], name: cells[1], formula: cells[2], repaint: cells[3] });
  }
  return rows;
}

export function findIndicators(rows, question) {
  const q = ` ${String(question).toLowerCase().replace(/[^a-z0-9%+\- ]/g, ' ')} `;
  return rows.filter((r) => q.includes(` ${r.id.toLowerCase()} `) || q.includes(r.name.toLowerCase()) || r.name.toLowerCase().split(/[ /()]+/).filter((w) => w.length > 4).some((w) => q.includes(` ${w} `)));
}

// ------------------------------------------------------------------ question routing

export const ANALYZERS = {
  trend: { label: 'Trend', words: ['trend', 'direction', 'bullish', 'bearish', 'uptrend', 'downtrend', 'ema'] },
  sr: { label: 'Support and resistance', words: ['support', 'resistance', 'level', 'levels', 'poc', 'demand', 'supply'] },
  divergence: { label: 'RSI divergence', words: ['divergence', 'diverge', 'diverging'] },
  breakout: { label: 'Breakout candidates', words: ['breakout', 'break out', 'breaking', 'breakdown', 'range break'] },
  structure: { label: 'Market structure', words: ['structure', 'bos', 'choch', 'break of structure', 'change of character', 'swing'] },
  mtf: { label: 'Multi-timeframe', words: ['timeframe', 'time frame', 'multi', 'mtf', 'higher tf', 'daily', 'hourly', 'weekly'] },
  explain: { label: 'Indicator explanation', words: ['what is', 'explain', 'meaning', 'how does', 'how is', 'formula', 'calculated'] },
  analogues: { label: 'Historical pattern matching', words: ['similar', 'analog', 'analogue', 'historical', 'history', 'happened before', 'pattern match', 'past'] },
  rr: { label: 'Risk / reward', words: ['risk', 'reward', 'r:r', 'rr', 'r multiple', 'stop loss', 'position size'] },
  patterns: { label: 'Chart patterns', words: ['double top', 'double bottom', 'triangle', 'chart pattern', 'patterns', 'pattern'] },
  trendlines: { label: 'Trendlines', words: ['trendline', 'trend line', 'trendlines', 'trend lines'] },
};

/** Keyword router: question -> analyzer keys (ordered by first match position). Defaults to trend + levels. */
export function routeQuestion(question) {
  const q = ` ${String(question || '').toLowerCase()} `;
  const hits = [];
  for (const [k, a] of Object.entries(ANALYZERS)) {
    let pos = Infinity;
    for (const w of a.words) { const p = q.indexOf(w.includes(' ') ? w : ` ${w}`); if (p >= 0 && p < pos) pos = p; }
    if (pos < Infinity) hits.push([pos, k]);
  }
  if (hits.some(([, k]) => k === 'trendlines')) for (let i = hits.length - 1; i >= 0; i--) if (hits[i][1] === 'trend') hits.splice(i, 1);
  if (hits.some(([, k]) => k === 'analogues' || k === 'patterns')) for (let i = hits.length - 1; i >= 0; i--) if (hits[i][1] === 'patterns' && hits.some(([, k]) => k === 'analogues') && /pattern match/.test(q)) hits.splice(i, 1);
  hits.sort((x, y) => x[0] - y[0]);
  return hits.length ? [...new Set(hits.map(([, k]) => k))] : ['trend', 'sr'];
}

export { nanArray };
