// MWS Charts - synthetic chart types and session profiles.
//
// Input: bars = { time, open, high, low, close, volume } parallel arrays
// (unix seconds). Output shapes:
//
//  heikinAshi, renko, lineBreak, rangeBars
//    -> bars-shaped object { time, open, high, low, close, volume: Float64Array,
//       srcIndex: Int32Array, synthetic: true, ... }.
//       srcIndex[k] = index of the ORIGINAL bar on which synthetic bar k was
//       completed (or, for the last still-forming brick/bar, last updated).
//       Renko / line break / range bars are not time-based: several synthetic
//       bars can share one `time`, so draw them on an index-based x axis and
//       use time only for labels.
//
//  kagi -> { lines: [{ time, srcIndex, from, to, dir: 'up'|'down',
//            parts: [{ from, to, yang: boolean }] }], srcIndex, synthetic: true,
//            reversal }
//       Draw line k as a vertical stroke at column x = k from price `from` to
//       `to`; consecutive lines are joined by a horizontal stroke at line
//       k's `from` (which equals line k-1's `to`). `parts` splits the vertical
//       stroke into thick (yang) and thin (yin) pieces: a rising line turns
//       yang above the previous shoulder (prior up-line top), a falling line
//       turns yin below the previous waist (prior down-line bottom).
//
//  pointFigure -> { columns: [{ type: 'X'|'O', top, bottom, boxes, startTime,
//            endTime, startIndex, endIndex }], boxSize, reversal, srcIndex,
//            synthetic: true }
//       top/bottom are box price levels (multiples of boxSize); a column has
//       boxes = (top-bottom)/boxSize + 1 marks.
//
//  tpoProfile -> [{ key, startIndex, endIndex, start, end, tickSize, rows:
//            [{ price, letters, count }] (low to high), poc, vah, val, ibHigh,
//            ibLow, open, close }]
//  sessionVolumeProfile -> [{ key, startIndex, endIndex, start, end, rows:
//            [{ lo, hi, up, down }], poc, vah, val, total }]
//
// Repaint notes: heikinAshi, lineBreak, kagi, P&F and range bars built with a
// FIXED size are causal (the completed part never changes when bars are
// appended; only the last, still-forming element may). When renko / P&F box
// size is derived from ATR (no boxSize given) it uses the ATR value of the
// FINAL bar, so the whole chart is redrawn whenever a new bar changes that
// ATR; for replay, pass an explicit boxSize.

import { atr, istSessionKey, parseHHMM, valueArea, volumeProfile } from '../indicators/lib.js';

const f64 = (a) => Float64Array.from(a);

function packBars(list, extra = {}) {
  const n = list.length;
  const out = {
    time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n),
    low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n),
    srcIndex: new Int32Array(n), synthetic: true, ...extra,
  };
  list.forEach((b, k) => {
    out.time[k] = b.time; out.open[k] = b.open; out.high[k] = b.high; out.low[k] = b.low;
    out.close[k] = b.close; out.volume[k] = b.volume; out.srcIndex[k] = b.srcIndex;
  });
  return out;
}

/** Box size from the last valid ATR(atrLength); falls back to 1% of the last close. */
function atrBox(bars, atrLength = 14) {
  const a = atr(bars, atrLength);
  for (let i = a.length - 1; i >= 0; i--) if (a[i] > 0) return a[i];
  const c = bars.close[bars.close.length - 1];
  return c > 0 ? c * 0.01 : 1;
}

// ---------------------------------------------------------------- Heikin Ashi

/**
 * Heikin Ashi: C' = (O+H+L+C)/4, O' = (O'[-1]+C'[-1])/2 (first: (O+C)/2),
 * H' = max(H, O', C'), L' = min(L, O', C'). Volume and time unchanged.
 */
export function heikinAshi(bars) {
  const n = bars.close.length;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    c[i] = (bars.open[i] + bars.high[i] + bars.low[i] + bars.close[i]) / 4;
    o[i] = i === 0 ? (bars.open[0] + bars.close[0]) / 2 : (o[i - 1] + c[i - 1]) / 2;
    h[i] = Math.max(bars.high[i], o[i], c[i]);
    l[i] = Math.min(bars.low[i], o[i], c[i]);
  }
  const srcIndex = new Int32Array(n);
  for (let i = 0; i < n; i++) srcIndex[i] = i;
  return { time: f64(bars.time), open: o, high: h, low: l, close: c, volume: f64(bars.volume), srcIndex, synthetic: true };
}

// ---------------------------------------------------------------- Renko

/**
 * Traditional Renko. boxSize fixed, or (if omitted) ATR(atrLength) of the
 * final bar (see repaint note at the top). source: 'close' (default) or 'hl'
 * (each bar walked O->L->H->C for up candles, O->H->L->C for down candles).
 * Bricks are anchored at the first price. A continuation needs a move of one
 * box beyond the last brick; a reversal needs two boxes (one past the
 * opposite end of the last brick). Volume of bars that form no brick is
 * carried to the next brick; the volume of a bar forming several bricks goes
 * to the first of them.
 */
export function renko(bars, { boxSize, atrLength = 14, source = 'close' } = {}) {
  const n = bars.close.length;
  const box = boxSize > 0 ? boxSize : n ? atrBox(bars, atrLength) : 1;
  const bricks = [];
  if (!n) return packBars(bricks, { boxSize: box });
  const eps = box * 1e-9;
  let top = NaN, bottom = NaN, dir = 0, pendingVol = 0;
  const base = source === 'hl' ? bars.open[0] : bars.close[0];
  top = bottom = base;
  const add = (o, c, i) => {
    bricks.push({ time: bars.time[i], open: o, close: c, high: Math.max(o, c), low: Math.min(o, c), volume: pendingVol, srcIndex: i });
    pendingVol = 0;
  };
  const feed = (price, i) => {
    if (price !== price) return;
    for (;;) {
      if (dir >= 0 && price >= top + box - eps) { add(top, top + box, i); bottom = top; top += box; dir = 1; continue; }
      if (dir <= 0 && price <= bottom - box + eps) { add(bottom, bottom - box, i); top = bottom; bottom -= box; dir = -1; continue; }
      if (dir === 1 && price <= bottom - box + eps) { add(bottom, bottom - box, i); top = bottom; bottom -= box; dir = -1; continue; }
      if (dir === -1 && price >= top + box - eps) { add(top, top + box, i); bottom = top; top += box; dir = 1; continue; }
      break;
    }
  };
  for (let i = 0; i < n; i++) {
    pendingVol += bars.volume[i] === bars.volume[i] ? bars.volume[i] : 0;
    if (source === 'hl') {
      const up = bars.close[i] >= bars.open[i];
      for (const p of up ? [bars.low[i], bars.high[i], bars.close[i]] : [bars.high[i], bars.low[i], bars.close[i]]) feed(p, i);
    } else feed(bars.close[i], i);
  }
  return packBars(bricks, { boxSize: box });
}

// ---------------------------------------------------------------- Line break

/**
 * N-line break on closes. The first line starts at close[0]. A new line in
 * the same direction is drawn when the close exceeds the last line's close; a
 * reversal line needs the close to break the extreme of the last `lines`
 * lines (all lines if fewer exist). A reversal line starts at the open of the
 * last line. Volume accumulates until a line is drawn.
 */
export function lineBreak(bars, { lines = 3 } = {}) {
  const n = bars.close.length, out = [];
  let vol = 0;
  if (!n) return packBars(out, { lines });
  let ref = bars.close[0];
  for (let i = 0; i < n; i++) {
    vol += bars.volume[i] === bars.volume[i] ? bars.volume[i] : 0;
    const c = bars.close[i];
    if (c !== c) continue;
    let o = NaN;
    if (!out.length) {
      if (c !== ref) o = ref;
    } else {
      const last = out[out.length - 1];
      const recent = out.slice(-lines);
      const up = last.close > last.open;
      if (up) {
        if (c > last.close) o = last.close;
        else if (c < Math.min(...recent.map((b) => b.low))) o = last.open;
      } else {
        if (c < last.close) o = last.close;
        else if (c > Math.max(...recent.map((b) => b.high))) o = last.open;
      }
    }
    if (o === o) {
      out.push({ time: bars.time[i], open: o, close: c, high: Math.max(o, c), low: Math.min(o, c), volume: vol, srcIndex: i });
      vol = 0;
    }
  }
  return packBars(out, { lines });
}

// ---------------------------------------------------------------- Kagi

/**
 * Kagi on closes. `reversal` is an absolute price amount, or a percent of the
 * current line end when percent=true. Default: 4% when nothing is given.
 */
export function kagi(bars, { reversal, percent = false } = {}) {
  if (!(reversal > 0)) { reversal = 4; percent = true; }
  const n = bars.close.length, lines = [];
  const rev = (p) => (percent ? (Math.abs(p) * reversal) / 100 : reversal);
  let start = NaN;
  for (let i = 0; i < n; i++) {
    const c = bars.close[i];
    if (c !== c) continue;
    if (start !== start) { start = c; continue; }
    if (!lines.length) {
      if (Math.abs(c - start) >= rev(start)) lines.push({ time: bars.time[i], srcIndex: i, from: start, to: c, dir: c > start ? 'up' : 'down' });
      continue;
    }
    const L = lines[lines.length - 1];
    if (L.dir === 'up') {
      if (c > L.to) { L.to = c; L.time = bars.time[i]; L.srcIndex = i; }
      else if (L.to - c >= rev(L.to)) lines.push({ time: bars.time[i], srcIndex: i, from: L.to, to: c, dir: 'down' });
    } else {
      if (c < L.to) { L.to = c; L.time = bars.time[i]; L.srcIndex = i; }
      else if (c - L.to >= rev(L.to)) lines.push({ time: bars.time[i], srcIndex: i, from: L.to, to: c, dir: 'up' });
    }
  }
  // thickness pass
  let yang = lines.length ? lines[0].dir === 'up' : true;
  let shoulder = NaN, waist = NaN; // last up-line top, last down-line bottom
  for (const L of lines) {
    L.parts = [];
    if (L.dir === 'up') {
      if (!yang && shoulder === shoulder && L.to > shoulder && L.from < shoulder) {
        L.parts.push({ from: L.from, to: shoulder, yang: false }, { from: shoulder, to: L.to, yang: true });
        yang = true;
      } else {
        if (!yang && shoulder === shoulder && L.from >= shoulder) yang = true;
        L.parts.push({ from: L.from, to: L.to, yang });
      }
      shoulder = L.to;
    } else {
      if (yang && waist === waist && L.to < waist && L.from > waist) {
        L.parts.push({ from: L.from, to: waist, yang: true }, { from: waist, to: L.to, yang: false });
        yang = false;
      } else {
        if (yang && waist === waist && L.from <= waist) yang = false;
        L.parts.push({ from: L.from, to: L.to, yang });
      }
      waist = L.to;
    }
  }
  return { lines, srcIndex: Int32Array.from(lines.map((l) => l.srcIndex)), synthetic: true, reversal, percent };
}

// ---------------------------------------------------------------- Point & Figure

/**
 * Point & Figure. source 'hl' uses highs/lows, 'close' uses closes only.
 * Box levels are multiples of boxSize. In an X column a new X is added when
 * price reaches the next level up; a reversal to O needs price at or below
 * top - reversal*boxSize, and the O column starts one box below the top X
 * (mirror for O->X). Extension is checked before reversal on every bar.
 * boxSize defaults to ATR(14) of the final bar (repaints, see top).
 */
export function pointFigure(bars, { boxSize, reversal = 3, source = 'hl', atrLength = 14 } = {}) {
  const n = bars.close.length;
  const bs = boxSize > 0 ? boxSize : n ? atrBox(bars, atrLength) : 1;
  const e = 1e-9;
  const fl = (p) => Math.floor(p / bs + e) * bs;
  const ce = (p) => Math.ceil(p / bs - e) * bs;
  const cols = [];
  let anchor = NaN;
  for (let i = 0; i < n; i++) {
    const hi = source === 'close' ? bars.close[i] : bars.high[i];
    const lo = source === 'close' ? bars.close[i] : bars.low[i];
    if (hi !== hi || lo !== lo) continue;
    const t = bars.time[i];
    if (!cols.length) {
      if (anchor !== anchor) { anchor = fl(bars.close[i]); }
      const up = fl(hi), dn = ce(lo);
      if (up >= anchor + bs - e * bs) cols.push({ type: 'X', bottom: anchor, top: up, startTime: t, endTime: t, startIndex: i, endIndex: i });
      else if (dn <= anchor - bs + e * bs) cols.push({ type: 'O', top: anchor, bottom: dn, startTime: t, endTime: t, startIndex: i, endIndex: i });
      continue;
    }
    const c = cols[cols.length - 1];
    if (c.type === 'X') {
      const up = fl(hi);
      if (up >= c.top + bs - e * bs) { c.top = up; c.endTime = t; c.endIndex = i; }
      else if (lo <= c.top - reversal * bs + e * bs) {
        cols.push({ type: 'O', top: c.top - bs, bottom: ce(lo), startTime: t, endTime: t, startIndex: i, endIndex: i });
      }
    } else {
      const dn = ce(lo);
      if (dn <= c.bottom - bs + e * bs) { c.bottom = dn; c.endTime = t; c.endIndex = i; }
      else if (hi >= c.bottom + reversal * bs - e * bs) {
        cols.push({ type: 'X', bottom: c.bottom + bs, top: fl(hi), startTime: t, endTime: t, startIndex: i, endIndex: i });
      }
    }
  }
  for (const c of cols) c.boxes = Math.round((c.top - c.bottom) / bs) + 1;
  return { columns: cols, boxSize: bs, reversal, srcIndex: Int32Array.from(cols.map((c) => c.endIndex)), synthetic: true };
}

// ---------------------------------------------------------------- Range bars

/**
 * Range bars from OHLC (APPROXIMATION). True range bars need tick data; here
 * each source bar is assumed to trade along O->L->H->C when close >= open and
 * O->H->L->C otherwise, in straight lines. A range bar closes the moment its
 * high-low span reaches `range`, at exactly low+range (up) or high-range
 * (down); the next range bar opens at that price. Each source bar's volume is
 * split over the range bars in proportion to the path length travelled in
 * each. The last bar is still forming (result.lastForming = true when it has
 * not reached the full range).
 */
export function rangeBars(bars, { range } = {}) {
  const n = bars.close.length, out = [];
  if (!n) return packBars(out, { range, lastForming: false });
  const R = range > 0 ? range : atrBox(bars, 14);
  const eps = R * 1e-9;
  let cur = { time: bars.time[0], open: bars.open[0], high: bars.open[0], low: bars.open[0], close: bars.open[0], volume: 0, srcIndex: 0 };
  let price = bars.open[0];
  for (let i = 0; i < n; i++) {
    const { open: O, high: H, low: L, close: Cl } = { open: bars.open[i], high: bars.high[i], low: bars.low[i], close: bars.close[i] };
    if (Cl !== Cl) continue;
    const path = Cl >= O ? [O, L, H, Cl] : [O, H, L, Cl];
    let total = Math.abs(price - O);
    for (let k = 1; k < path.length; k++) total += Math.abs(path[k] - path[k - 1]);
    const vol = bars.volume[i] === bars.volume[i] ? bars.volume[i] : 0;
    const perUnit = total > 0 ? vol / total : 0;
    if (total === 0) cur.volume += vol;
    const walk = [price, ...path]; // gap from previous close to this open is walked too
    for (let k = 1; k < walk.length; k++) {
      let p = walk[k - 1];
      const target = walk[k];
      while (p !== target) {
        if (target > p) {
          const cap = cur.low + R;
          if (target >= cap - eps) {
            cur.volume += (cap - p) * perUnit;
            cur.high = cap; cur.close = cap; cur.time = bars.time[i]; cur.srcIndex = i;
            out.push(cur);
            p = cap;
            cur = { time: bars.time[i], open: p, high: p, low: p, close: p, volume: 0, srcIndex: i };
          } else {
            cur.volume += (target - p) * perUnit;
            p = target; if (p > cur.high) cur.high = p;
          }
        } else {
          const cap = cur.high - R;
          if (target <= cap + eps) {
            cur.volume += (p - cap) * perUnit;
            cur.low = cap; cur.close = cap; cur.time = bars.time[i]; cur.srcIndex = i;
            out.push(cur);
            p = cap;
            cur = { time: bars.time[i], open: p, high: p, low: p, close: p, volume: 0, srcIndex: i };
          } else {
            cur.volume += (p - target) * perUnit;
            p = target; if (p < cur.low) cur.low = p;
          }
        }
      }
    }
    price = Cl;
    cur.close = Cl; cur.time = bars.time[i]; cur.srcIndex = i;
  }
  const forming = cur.high - cur.low < R - eps;
  if (cur.high > cur.low || cur.volume > 0 || !out.length) out.push(cur);
  return packBars(out, { range: R, lastForming: forming, approximation: true });
}

// ---------------------------------------------------------------- session grouping

function groupSessions(bars, startMinutes) {
  const groups = [];
  let key = null;
  for (let i = 0; i < bars.close.length; i++) {
    const k = istSessionKey(bars.time[i], startMinutes);
    if (k !== key) { groups.push({ key: k, startIndex: i, endIndex: i }); key = k; }
    else groups[groups.length - 1].endIndex = i;
  }
  return groups;
}

function niceStep(x) {
  if (!(x > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// ---------------------------------------------------------------- TPO

/**
 * Market Profile (TPO) per IST session. Sessions start at sessionStartIST
 * (default 09:15) and run until the next day's start. Each periodMinutes
 * block after the session start gets a letter (A-Z then a-z, cycling). A
 * price row (multiple of tickSize) gets the letter of every period whose bars
 * traded through it. POC = row with most letters (ties: nearest the session's
 * mid price); value area = 70% of all TPOs, grown from the POC. ibHigh/ibLow =
 * initial balance (first two periods). If tickSize is omitted, a round step of
 * about 1/40 of the average session range is used.
 */
export function tpoProfile(bars, { tickSize, periodMinutes = 30, sessionStartIST = '09:15', valueAreaPct = 70 } = {}) {
  const startMin = parseHHMM(sessionStartIST);
  const groups = groupSessions(bars, startMin);
  if (!(tickSize > 0)) {
    let s = 0, k = 0;
    for (const g of groups) {
      let hi = -Infinity, lo = Infinity;
      for (let i = g.startIndex; i <= g.endIndex; i++) { hi = Math.max(hi, bars.high[i]); lo = Math.min(lo, bars.low[i]); }
      if (hi > lo) { s += hi - lo; k++; }
    }
    tickSize = niceStep(k ? s / k / 40 : 1);
  }
  const ts = tickSize, e = 1e-9;
  return groups.map((g) => {
    const rows = new Map(); // level index -> Set of letters
    const sessStart = (g.key * 86400) - 19800 + startMin * 60; // unix seconds of session start
    let ibH = -Infinity, ibL = Infinity, hi = -Infinity, lo = Infinity;
    for (let i = g.startIndex; i <= g.endIndex; i++) {
      const h = bars.high[i], l = bars.low[i];
      if (h !== h || l !== l) continue;
      const period = Math.max(0, Math.floor((bars.time[i] - sessStart) / (periodMinutes * 60)));
      const letter = LETTERS[period % LETTERS.length];
      if (period < 2) { ibH = Math.max(ibH, h); ibL = Math.min(ibL, l); }
      hi = Math.max(hi, h); lo = Math.min(lo, l);
      const k0 = Math.floor(l / ts + e), k1 = Math.floor(h / ts + e);
      for (let k = k0; k <= k1; k++) {
        if (!rows.has(k)) rows.set(k, new Set());
        rows.get(k).add(letter);
      }
    }
    const keys = [...rows.keys()].sort((a, b) => a - b);
    const outRows = keys.map((k) => {
      const set = rows.get(k);
      return { price: k * ts, letters: [...set].join(''), count: set.size };
    });
    let poc = NaN, vah = NaN, val = NaN;
    if (outRows.length) {
      const mid = (hi + lo) / 2;
      let pi = 0;
      for (let r = 1; r < outRows.length; r++) {
        const better = outRows[r].count > outRows[pi].count ||
          (outRows[r].count === outRows[pi].count && Math.abs(outRows[r].price - mid) < Math.abs(outRows[pi].price - mid));
        if (better) pi = r;
      }
      const [a, b] = valueArea(outRows.map((r) => r.count), pi, valueAreaPct / 100);
      poc = outRows[pi].price; val = outRows[a].price; vah = outRows[b].price;
    }
    return {
      key: g.key, startIndex: g.startIndex, endIndex: g.endIndex,
      start: bars.time[g.startIndex], end: bars.time[g.endIndex], tickSize: ts,
      rows: outRows, poc, vah, val,
      ibHigh: ibH === -Infinity ? NaN : ibH, ibLow: ibL === Infinity ? NaN : ibL,
      open: bars.open[g.startIndex], close: bars.close[g.endIndex],
    };
  });
}

// ---------------------------------------------------------------- session volume profile

/**
 * Volume profile per IST session (session boundary = sessionStartIST, default
 * 00:00 i.e. the IST calendar day). Same row/value-area method as the 'vp'
 * indicator: `rows` equal rows between the session low and high, each bar's
 * volume spread over its high-low range.
 */
export function sessionVolumeProfile(bars, { rows = 24, valueAreaPct = 70, sessionStartIST = '00:00' } = {}) {
  const groups = groupSessions(bars, parseHHMM(sessionStartIST));
  return groups.map((g) => {
    const vp = volumeProfile(bars, g.startIndex, g.endIndex, rows, valueAreaPct / 100);
    return {
      key: g.key, startIndex: g.startIndex, endIndex: g.endIndex,
      start: bars.time[g.startIndex], end: bars.time[g.endIndex],
      rows: vp ? vp.rows : [], poc: vp ? vp.poc : NaN, vah: vp ? vp.vah : NaN, val: vp ? vp.val : NaN,
      total: vp ? vp.total : 0,
    };
  });
}
