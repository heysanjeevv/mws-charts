// Transform tests. All bar data here is SYNTHETIC test fixture data (seeded
// random walk or hand-written sequences), never real market data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heikinAshi, renko, lineBreak, kagi, pointFigure, rangeBars, tpoProfile, sessionVolumeProfile } from '../../web/js/core/transforms.js';
import { atr, istDayKey } from '../../web/js/indicators/lib.js';
import { syntheticBars, barsFromCloses, sliceBars } from './fixtures.mjs';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} expected ${b}, got ${a}`);
const fx = syntheticBars({ n: 600, seed: 11 });
const bricksOf = (r) => Array.from(r.open, (o, k) => [o, r.close[k], r.srcIndex[k]]);

test('Heikin Ashi formulas and properties', () => {
  const b = { time: Float64Array.from([0, 60]), open: Float64Array.from([10, 12]), high: Float64Array.from([13, 14]), low: Float64Array.from([9, 11]), close: Float64Array.from([12, 11]), volume: Float64Array.from([5, 6]) };
  const h = heikinAshi(b);
  near(h.close[0], (10 + 13 + 9 + 12) / 4); near(h.open[0], 11);
  near(h.open[1], (11 + 11) / 2); near(h.close[1], (12 + 14 + 11 + 11) / 4);
  assert.equal(h.synthetic, true);
  assert.deepEqual(Array.from(h.srcIndex), [0, 1]);
  const H = heikinAshi(fx);
  for (let i = 0; i < fx.close.length; i++) {
    assert.ok(H.high[i] >= Math.max(H.open[i], H.close[i]) && H.low[i] <= Math.min(H.open[i], H.close[i]));
    assert.equal(H.volume[i], fx.volume[i]);
  }
  const P = heikinAshi(sliceBars(fx, 250));
  for (let i = 0; i < 250; i++) assert.equal(P.open[i], H.open[i]);
});

test('Renko: hand sequence (box 1, two-box reversal)', () => {
  const r = renko(barsFromCloses([100, 101, 102.5, 103, 101, 99.9, 98]), { boxSize: 1 });
  assert.deepEqual(bricksOf(r), [[100, 101, 1], [101, 102, 2], [102, 103, 3], [102, 101, 4], [101, 100, 5], [100, 99, 6], [99, 98, 6]]);
  assert.equal(r.synthetic, true);
  assert.ok(r.srcIndex instanceof Int32Array);
});

test('Renko: brick size, continuity, volume conservation, prefix stability', () => {
  const box = 2.5;
  const r = renko(fx, { boxSize: box });
  assert.ok(r.close.length > 10);
  for (let k = 0; k < r.close.length; k++) {
    near(Math.abs(r.close[k] - r.open[k]), box, 1e-9);
    if (k) {
      const prevUp = r.close[k - 1] > r.open[k - 1], up = r.close[k] > r.open[k];
      if (prevUp === up) near(r.open[k], r.close[k - 1]); else near(r.open[k], r.open[k - 1]);
      assert.ok(r.srcIndex[k] >= r.srcIndex[k - 1]);
    }
  }
  const lastSrc = r.srcIndex[r.srcIndex.length - 1];
  const volToLast = fx.volume.slice(0, lastSrc + 1).reduce((s, v) => s + v, 0);
  near(r.volume.reduce((s, v) => s + v, 0), volToLast, 1e-12);
  const k = 333, p = renko(sliceBars(fx, k), { boxSize: box });
  const fullUpTo = bricksOf(r).filter((b) => b[2] < k);
  assert.deepEqual(bricksOf(p), fullUpTo);
  // ATR mode uses the final ATR value
  const auto = renko(fx, {});
  const a = atr(fx, 14);
  near(auto.boxSize, a[a.length - 1]);
  // hl source still produces exact boxes
  const hl = renko(fx, { boxSize: box, source: 'hl' });
  for (let j = 0; j < hl.close.length; j++) near(Math.abs(hl.close[j] - hl.open[j]), box);
});

test('Line break (3 lines): hand sequence', () => {
  const r = lineBreak(barsFromCloses([10, 11, 12, 13, 12.5, 11.5, 9.5, 10, 14]), { lines: 3 });
  assert.deepEqual(bricksOf(r), [[10, 11, 1], [11, 12, 2], [12, 13, 3], [12, 9.5, 6], [12, 14, 8]]);
  const f = lineBreak(fx), p = lineBreak(sliceBars(fx, 300));
  assert.deepEqual(bricksOf(p), bricksOf(f).filter((b) => b[2] < 300));
});

test('Kagi: hand sequence with yang/yin split', () => {
  const r = kagi(barsFromCloses([100, 101, 103, 102, 100, 99, 101, 104, 105, 102, 98]), { reversal: 2 });
  assert.equal(r.synthetic, true);
  assert.deepEqual(r.lines.map((l) => [l.dir, l.from, l.to, l.srcIndex]), [
    ['up', 100, 103, 2], ['down', 103, 99, 5], ['up', 99, 105, 8], ['down', 105, 98, 10],
  ]);
  assert.deepEqual(r.lines[3].parts, [{ from: 105, to: 99, yang: true }, { from: 99, to: 98, yang: false }]);
  for (let k = 1; k < r.lines.length; k++) assert.equal(r.lines[k].from, r.lines[k - 1].to);
  const pct = kagi(fx, { reversal: 1, percent: true });
  for (let k = 1; k < pct.lines.length; k++) assert.notEqual(pct.lines[k].dir, pct.lines[k - 1].dir);
});

test('Point & Figure: hand sequence (close, box 1, 3-box reversal)', () => {
  const r = pointFigure(barsFromCloses([100, 101.5, 103.2, 102, 100.4, 99.9, 101, 104]), { boxSize: 1, reversal: 3, source: 'close' });
  assert.deepEqual(r.columns.map((c) => [c.type, c.bottom, c.top, c.boxes, c.startIndex, c.endIndex]), [
    ['X', 100, 103, 4, 1, 2], ['O', 100, 102, 3, 5, 5], ['X', 101, 104, 4, 7, 7],
  ]);
  const f = pointFigure(fx, { boxSize: 2, reversal: 3 });
  for (let k = 1; k < f.columns.length; k++) {
    assert.notEqual(f.columns[k].type, f.columns[k - 1].type);
    assert.ok(f.columns[k].boxes >= 3);
  }
});

test('Range bars: full range per completed bar, volume conserved', () => {
  const R = 4;
  const r = rangeBars(fx, { range: R });
  assert.equal(r.synthetic, true);
  const n = r.close.length;
  assert.ok(n > 20);
  for (let k = 0; k < n - 1; k++) {
    near(r.high[k] - r.low[k], R, 1e-9, `bar ${k}`);
    assert.ok(r.close[k] === r.high[k] || r.close[k] === r.low[k]);
    near(r.open[k + 1], r.close[k]);
    assert.ok(r.srcIndex[k + 1] >= r.srcIndex[k]);
  }
  assert.ok(r.high[n - 1] - r.low[n - 1] <= R + 1e-9);
  near(r.volume.reduce((s, v) => s + v, 0), fx.volume.reduce((s, v) => s + v, 0), 1e-9);
  // up candle is walked O->L->H->C: a single bar 10 -> low 8 -> high 13 -> close 12 with range 2
  const one = { time: Float64Array.of(0), open: Float64Array.of(10), high: Float64Array.of(13), low: Float64Array.of(8), close: Float64Array.of(12), volume: Float64Array.of(9) };
  const o = rangeBars(one, { range: 2 });
  assert.deepEqual(Array.from(o.close).slice(0, 3), [8, 10, 12]);
});

test('TPO profile: letters, POC, value area, initial balance', () => {
  const t0 = Date.UTC(2026, 0, 19, 3, 45) / 1000; // 09:15 IST
  const b = {
    time: Float64Array.from([t0, t0 + 1800, t0 + 3600]),
    open: Float64Array.from([100, 102, 101]), high: Float64Array.from([102, 103, 101.5]),
    low: Float64Array.from([100, 101, 101]), close: Float64Array.from([102, 101, 101.2]), volume: Float64Array.from([1, 1, 1]),
  };
  const [s] = tpoProfile(b, { tickSize: 1 });
  assert.deepEqual(s.rows.map((r) => [r.price, r.letters]), [[100, 'A'], [101, 'ABC'], [102, 'AB'], [103, 'B']]);
  assert.equal(s.poc, 101); assert.equal(s.val, 101); assert.equal(s.vah, 102);
  assert.equal(s.ibHigh, 103); assert.equal(s.ibLow, 100);
  const all = tpoProfile(fx, {});
  const days = new Set(Array.from(fx.time, istDayKey));
  assert.equal(all.length, days.size);
  for (const x of all) assert.ok(x.val <= x.poc && x.poc <= x.vah);
});

test('Session volume profile: one per IST day, volume conserved', () => {
  const sv = sessionVolumeProfile(fx, { rows: 20 });
  const days = new Set(Array.from(fx.time, istDayKey));
  assert.equal(sv.length, days.size);
  for (const s of sv) {
    const v = fx.volume.slice(s.startIndex, s.endIndex + 1).reduce((a, b) => a + b, 0);
    near(s.rows.reduce((a, r) => a + r.up + r.down, 0), v, 1e-9);
    assert.equal(s.rows.length, 20);
    assert.ok(s.val <= s.poc && s.poc <= s.vah);
  }
});

test('empty input does not throw', () => {
  const e = { time: new Float64Array(0), open: new Float64Array(0), high: new Float64Array(0), low: new Float64Array(0), close: new Float64Array(0), volume: new Float64Array(0) };
  assert.equal(heikinAshi(e).close.length, 0);
  assert.equal(renko(e, { boxSize: 1 }).close.length, 0);
  assert.equal(lineBreak(e).close.length, 0);
  assert.equal(kagi(e, { reversal: 1 }).lines.length, 0);
  assert.equal(pointFigure(e, { boxSize: 1 }).columns.length, 0);
  assert.equal(rangeBars(e, { range: 1 }).close.length, 0);
  assert.equal(tpoProfile(e, { tickSize: 1 }).length, 0);
  assert.equal(sessionVolumeProfile(e).length, 0);
});
