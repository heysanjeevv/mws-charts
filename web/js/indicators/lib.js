// MWS Charts - low-level series math.
// Plain ES module, no dependencies; works in the browser and in Node >= 18.
//
// Conventions
//  - A "series" is any indexable numeric array (Float64Array preferred). Every
//    function returns a new Float64Array of the same length.
//  - Missing values are NaN. A window-based function returns NaN unless its
//    whole window is valid (no NaN inside it).
//  - Recursive smoothers (ema, rma) seed with the simple average of the FIRST
//    window of `len` consecutive valid values, so a series that starts with
//    NaNs (e.g. an ema of an sma) seeds at its first full valid window. After
//    seeding, a NaN input produces a NaN output and the state is carried over
//    unchanged to the next valid value.
//  - Every function is causal: out[i] depends only on in[0..i]. Computing on a
//    prefix gives exactly the same first values (replay mode relies on this).

export const IST_OFFSET_SEC = 19800; // Asia/Kolkata = UTC+05:30, no DST

const isNaNv = (v) => v !== v;

export function nanArray(n) {
  return new Float64Array(n).fill(NaN);
}

function toLen(len) {
  len = Math.floor(Number(len));
  return len >= 1 ? len : 1;
}

// ---------------------------------------------------------------- sources

export function source(bars, name = 'close') {
  const { open: o, high: h, low: l, close: c } = bars;
  const n = c.length;
  const out = new Float64Array(n);
  switch (name) {
    case 'open': case 'high': case 'low': case 'close': case 'volume':
      out.set(bars[name]);
      return out;
    case 'hl2': for (let i = 0; i < n; i++) out[i] = (h[i] + l[i]) / 2; return out;
    case 'hlc3': for (let i = 0; i < n; i++) out[i] = (h[i] + l[i] + c[i]) / 3; return out;
    case 'ohlc4': for (let i = 0; i < n; i++) out[i] = (o[i] + h[i] + l[i] + c[i]) / 4; return out;
    case 'hlcc4': for (let i = 0; i < n; i++) out[i] = (h[i] + l[i] + 2 * c[i]) / 4; return out;
    default: throw new Error(`unknown source "${name}"`);
  }
}

export const SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume'];

// ---------------------------------------------------------------- moving sums / averages

/** Rolling sum over `len` values; NaN if any value in the window is NaN. */
export function sum(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  let s = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (isNaNv(v)) bad++; else s += v;
    if (i >= len) {
      const w = src[i - len];
      if (isNaNv(w)) bad--; else s -= w;
    }
    if (i >= len - 1 && bad === 0) out[i] = s;
  }
  return out;
}

/** Simple moving average. */
export function sma(src, len) {
  len = toLen(len);
  const out = sum(src, len);
  for (let i = 0; i < out.length; i++) out[i] /= len;
  return out;
}

function expSmooth(src, len, alpha) {
  const n = src.length, out = nanArray(n);
  let run = 0, seeded = false, prev = NaN;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!seeded) {
      if (isNaNv(v)) { run = 0; continue; }
      run++;
      if (run >= len) {
        let s = 0;
        for (let j = i - len + 1; j <= i; j++) s += src[j];
        prev = s / len;
        seeded = true;
        out[i] = prev;
      }
      continue;
    }
    if (isNaNv(v)) continue;
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

/** Exponential moving average, alpha = 2/(len+1), seeded with the SMA of the first valid window. */
export function ema(src, len) {
  len = toLen(len);
  return expSmooth(src, len, 2 / (len + 1));
}

/** Wilder's smoothing (RMA / SMMA), alpha = 1/len, seeded with the SMA of the first valid window. */
export function rma(src, len) {
  len = toLen(len);
  return expSmooth(src, len, 1 / len);
}

/** Linearly weighted moving average (newest weight = len). */
export function wma(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  const denom = (len * (len + 1)) / 2;
  for (let i = len - 1; i < n; i++) {
    let s = 0, ok = true;
    for (let k = 0; k < len; k++) {
      const v = src[i - len + 1 + k];
      if (isNaNv(v)) { ok = false; break; }
      s += v * (k + 1);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

/** Volume-weighted moving average: sum(src*vol)/sum(vol). */
export function vwma(src, vol, len) {
  len = toLen(len);
  const n = src.length, pv = new Float64Array(n);
  for (let i = 0; i < n; i++) pv[i] = src[i] * vol[i];
  const a = sum(pv, len), b = sum(vol, len), out = nanArray(n);
  for (let i = 0; i < n; i++) if (b[i] !== 0) out[i] = a[i] / b[i];
  return out;
}

/** Hull MA: wma(2*wma(src, len/2) - wma(src, len), floor(sqrt(len))). */
export function hma(src, len) {
  len = toLen(len);
  const half = Math.max(1, Math.floor(len / 2));
  const sq = Math.max(1, Math.floor(Math.sqrt(len)));
  const a = wma(src, half), b = wma(src, len);
  const diff = new Float64Array(src.length);
  for (let i = 0; i < diff.length; i++) diff[i] = 2 * a[i] - b[i];
  return wma(diff, sq);
}

/** Double EMA: 2*e1 - ema(e1). */
export function dema(src, len) {
  const e1 = ema(src, len), e2 = ema(e1, len);
  const out = new Float64Array(src.length);
  for (let i = 0; i < out.length; i++) out[i] = 2 * e1[i] - e2[i];
  return out;
}

/** Triple EMA: 3*e1 - 3*e2 + e3. */
export function tema(src, len) {
  const e1 = ema(src, len), e2 = ema(e1, len), e3 = ema(e2, len);
  const out = new Float64Array(src.length);
  for (let i = 0; i < out.length; i++) out[i] = 3 * e1[i] - 3 * e2[i] + e3[i];
  return out;
}

/** Moving average by name: 'SMA'|'EMA'|'WMA'|'RMA'|'HMA'|'DEMA'|'TEMA'. */
export function ma(type, src, len) {
  switch (String(type).toUpperCase()) {
    case 'SMA': return sma(src, len);
    case 'EMA': return ema(src, len);
    case 'WMA': return wma(src, len);
    case 'RMA': return rma(src, len);
    case 'HMA': return hma(src, len);
    case 'DEMA': return dema(src, len);
    case 'TEMA': return tema(src, len);
    default: throw new Error(`unknown MA type "${type}"`);
  }
}

// ---------------------------------------------------------------- dispersion / extremes

/** Population standard deviation over the window (divides by len, the usual charting convention). */
export function stdev(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len - 1; i < n; i++) {
    let s = 0, ok = true;
    for (let j = i - len + 1; j <= i; j++) {
      if (isNaNv(src[j])) { ok = false; break; }
      s += src[j];
    }
    if (!ok) continue;
    const m = s / len;
    let ss = 0;
    for (let j = i - len + 1; j <= i; j++) { const d = src[j] - m; ss += d * d; }
    out[i] = Math.sqrt(ss / len);
  }
  return out;
}

/** Highest value of the last `len` values (NaNs inside the window are skipped; needs i >= len-1). */
export function highest(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len - 1; i < n; i++) {
    let m = -Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] > m) m = src[j];
    if (m !== -Infinity) out[i] = m;
  }
  return out;
}

/** Lowest value of the last `len` values (NaNs inside the window are skipped; needs i >= len-1). */
export function lowest(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len - 1; i < n; i++) {
    let m = Infinity;
    for (let j = i - len + 1; j <= i; j++) if (src[j] < m) m = src[j];
    if (m !== Infinity) out[i] = m;
  }
  return out;
}

/** src[i] - src[i-len]. */
export function change(src, len = 1) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len; i < n; i++) out[i] = src[i] - src[i - len];
  return out;
}

/** Rate of change in percent: 100*(src[i]-src[i-len])/src[i-len]. */
export function roc(src, len) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len; i < n; i++) {
    const p = src[i - len];
    if (p !== 0) out[i] = (100 * (src[i] - p)) / p;
  }
  return out;
}

/**
 * True range. On bar 0 (no previous close) returns high-low when handleNa is
 * true (as most ATR implementations do), NaN otherwise (DMI/ADX convention).
 */
export function tr(bars, handleNa = true) {
  const { high: h, low: l, close: c } = bars;
  const n = c.length, out = nanArray(n);
  if (n && handleNa) out[0] = h[0] - l[0];
  for (let i = 1; i < n; i++) {
    const pc = c[i - 1];
    out[i] = Math.max(h[i] - l[i], Math.abs(h[i] - pc), Math.abs(l[i] - pc));
  }
  return out;
}

/** Average true range with Wilder smoothing (RMA). */
export function atr(bars, len) {
  return rma(tr(bars, true), len);
}

// ---------------------------------------------------------------- crosses

const at = (x, i) => (typeof x === 'number' ? x : x[i]);

/** true where a crosses above b (a[i] > b[i] and a[i-1] <= b[i-1]); b may be a number. */
export function crossover(a, b) {
  const n = a.length, out = new Array(n).fill(false);
  for (let i = 1; i < n; i++) out[i] = a[i] > at(b, i) && a[i - 1] <= at(b, i - 1);
  return out;
}

/** true where a crosses below b (a[i] < b[i] and a[i-1] >= b[i-1]); b may be a number. */
export function crossunder(a, b) {
  const n = a.length, out = new Array(n).fill(false);
  for (let i = 1; i < n; i++) out[i] = a[i] < at(b, i) && a[i - 1] >= at(b, i - 1);
  return out;
}

/** true where a crosses b in either direction. */
export function cross(a, b) {
  const o = crossover(a, b), u = crossunder(a, b);
  return o.map((v, i) => v || u[i]);
}

// ---------------------------------------------------------------- regression / correlation

/** Least-squares fit of y over x = 0..n-1 (oldest = 0). Returns {slope, intercept} or null. */
export function fitLine(y, from, len) {
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let k = 0; k < len; k++) {
    const v = y[from + k];
    if (isNaNv(v)) return null;
    sx += k; sy += v; sxx += k * k; sxy += k * v;
  }
  const den = len * sxx - sx * sx;
  const slope = den === 0 ? 0 : (len * sxy - sx * sy) / den;
  const intercept = (sy - slope * sx) / len;
  return { slope, intercept };
}

/**
 * Linear regression value: fit the last `len` values, evaluate the line at the
 * newest bar minus `offset` (intercept + slope*(len-1-offset)).
 */
export function linreg(src, len, offset = 0) {
  len = toLen(len);
  const n = src.length, out = nanArray(n);
  for (let i = len - 1; i < n; i++) {
    const f = fitLine(src, i - len + 1, len);
    if (f) out[i] = f.intercept + f.slope * (len - 1 - offset);
  }
  return out;
}

/** Pearson correlation coefficient of a and b over the last `len` values. */
export function correlation(a, b, len) {
  len = toLen(len);
  const n = Math.min(a.length, b.length), out = nanArray(a.length);
  for (let i = len - 1; i < n; i++) {
    let sa = 0, sb = 0, ok = true;
    for (let j = i - len + 1; j <= i; j++) {
      if (isNaNv(a[j]) || isNaNv(b[j])) { ok = false; break; }
      sa += a[j]; sb += b[j];
    }
    if (!ok) continue;
    const ma_ = sa / len, mb = sb / len;
    let cov = 0, va = 0, vb = 0;
    for (let j = i - len + 1; j <= i; j++) {
      const da = a[j] - ma_, db = b[j] - mb;
      cov += da * db; va += da * da; vb += db * db;
    }
    if (va > 0 && vb > 0) out[i] = cov / Math.sqrt(va * vb);
  }
  return out;
}

// ---------------------------------------------------------------- IST calendar keys

/** IST calendar day number (days since 1970-01-01 IST). */
export function istDayKey(t) {
  return Math.floor((t + IST_OFFSET_SEC) / 86400);
}

/** IST week number, weeks start Monday 00:00 IST. */
export function istWeekKey(t) {
  return Math.floor((istDayKey(t) + 3) / 7); // 1970-01-01 was a Thursday
}

/** IST month number (year*12 + month0). */
export function istMonthKey(t) {
  const d = new Date((t + IST_OFFSET_SEC) * 1000);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

/**
 * Session key for a session that starts at `startMinutes` after IST midnight
 * (e.g. 555 for 09:15). Bars before the start belong to the previous session.
 */
export function istSessionKey(t, startMinutes = 0) {
  return Math.floor((t + IST_OFFSET_SEC - startMinutes * 60) / 86400);
}

/** Period key by name: 'Session'|'Day'|'Week'|'Month' (all IST). */
export function istPeriodKey(t, period) {
  switch (period) {
    case 'Week': return istWeekKey(t);
    case 'Month': return istMonthKey(t);
    default: return istDayKey(t);
  }
}

/** Parse 'HH:MM' into minutes after midnight. */
export function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m) throw new Error(`bad time "${s}", expected HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

// ---------------------------------------------------------------- profiles

/**
 * Value area around the point of control: starting at pocIdx, repeatedly add
 * the neighbouring row (above or below) with more weight until `pct` (0..1) of
 * the total is covered; ties extend upward. Returns [loIdx, hiIdx].
 */
export function valueArea(weights, pocIdx, pct = 0.7) {
  const m = weights.length;
  let total = 0;
  for (let i = 0; i < m; i++) total += weights[i];
  let lo = pocIdx, hi = pocIdx, acc = weights[pocIdx];
  const target = total * pct;
  while (acc < target && (lo > 0 || hi < m - 1)) {
    const up = hi < m - 1 ? weights[hi + 1] : -1;
    const dn = lo > 0 ? weights[lo - 1] : -1;
    if (up >= dn) acc += weights[++hi];
    else acc += weights[--lo];
  }
  return [lo, hi];
}

/**
 * Volume profile of bars[from..to] (inclusive) in `rows` equal price rows
 * between the lowest low and highest high. Each bar's volume is spread over
 * its high-low range in proportion to the overlap with each row (an OHLC
 * approximation: intrabar distribution is unknown). Up volume = bars with
 * close >= open. Returns {rows:[{lo,hi,up,down}], poc, pocIndex, vah, val,
 * from, to, total} or null when there is no data.
 */
export function volumeProfile(bars, from, to, rows = 24, vaPct = 0.7) {
  const { open: o, high: h, low: l, close: c, volume: v } = bars;
  from = Math.max(0, from | 0);
  to = Math.min(c.length - 1, to | 0);
  rows = Math.max(1, rows | 0);
  let lo = Infinity, hi = -Infinity;
  for (let i = from; i <= to; i++) {
    if (l[i] < lo) lo = l[i];
    if (h[i] > hi) hi = h[i];
  }
  if (!(hi >= lo)) return null;
  if (hi === lo) { hi = lo + Math.max(Math.abs(lo) * 1e-6, 1e-9); }
  const step = (hi - lo) / rows;
  const up = new Float64Array(rows), down = new Float64Array(rows);
  const rowOf = (p) => Math.min(rows - 1, Math.max(0, Math.floor((p - lo) / step)));
  let total = 0;
  for (let i = from; i <= to; i++) {
    const vol = v[i];
    if (!(vol > 0)) continue;
    const isUp = c[i] >= o[i];
    const dst = isUp ? up : down;
    total += vol;
    const range = h[i] - l[i];
    if (!(range > 0)) { dst[rowOf(c[i])] += vol; continue; }
    const r0 = rowOf(l[i]), r1 = rowOf(h[i]);
    for (let r = r0; r <= r1; r++) {
      const a = Math.max(l[i], lo + r * step);
      const b = Math.min(h[i], r === rows - 1 ? hi : lo + (r + 1) * step);
      if (b > a) dst[r] += (vol * (b - a)) / range;
    }
  }
  const tot = new Float64Array(rows);
  let pocIndex = 0;
  for (let r = 0; r < rows; r++) {
    tot[r] = up[r] + down[r];
    if (tot[r] > tot[pocIndex]) pocIndex = r;
  }
  const [vaLo, vaHi] = valueArea(tot, pocIndex, vaPct);
  const out = [];
  for (let r = 0; r < rows; r++) out.push({ lo: lo + r * step, hi: lo + (r + 1) * step, up: up[r], down: down[r] });
  return {
    rows: out,
    poc: lo + (pocIndex + 0.5) * step,
    pocIndex,
    vah: lo + (vaHi + 1) * step,
    val: lo + vaLo * step,
    from, to, total,
  };
}
