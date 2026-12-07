import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../../web/js/app/replay-engine.js';
import { ReplayBook, applyFill, newPos } from '../../web/js/app/replay-account.js';
import { leg } from '../../web/js/app/charges.js';

const CANDLES = [
  [100, 104, 98, 102], [100, 100.5, 95, 96], [50, 50, 50, 50], [10, 12, 9, 9], [200, 210, 199, 210], [100, 101, 90, 100.5], [100, 110, 99.95, 100],
];

test('path generator: starts at O, ends at C, hits H and L, never outside [L, H]', () => {
  for (const [o, h, l, c] of CANDLES) for (const seed of [1, 7, 12345, 99999]) for (const n of [4, 5, 10, 60, 300]) {
    const p = E.candlePath(o, h, l, c, n, { tick: 0.05, seed });
    assert.equal(p.length, n);
    assert.equal(p[0], o); assert.equal(p[n - 1], c);
    assert.equal(Math.max(...p), h, `high ${o},${h},${l},${c} n=${n}`);
    assert.equal(Math.min(...p), l, `low ${o},${h},${l},${c} n=${n}`);
    for (const x of p) { assert.ok(x <= h && x >= l); assert.ok(Math.abs(Math.round(x / 0.05) * 0.05 - x) < 1e-9, `tick ${x}`); }
  }
});

test('path generator: nearer extreme first', () => {
  const up = E.candlePath(100, 101, 90, 95, 60, { seed: 3 });       // O nearer H -> high then low
  assert.ok(up.indexOf(101) < up.indexOf(90));
  const dn = E.candlePath(100, 110, 99, 105, 60, { seed: 3 });      // O nearer L -> low then high
  assert.ok(dn.indexOf(99) < dn.indexOf(110));
});

test('path generator: deterministic for the same seed, different for another', () => {
  const a = E.candlePath(100, 104, 98, 102, 60, { tick: 0.05, seed: E.hashSeed('NSE:1:1700000000') });
  const b = E.candlePath(100, 104, 98, 102, 60, { tick: 0.05, seed: E.hashSeed('NSE:1:1700000000') });
  const c = E.candlePath(100, 104, 98, 102, 60, { tick: 0.05, seed: E.hashSeed('NSE:1:1700000060') });
  assert.deepEqual(a, b); assert.notDeepEqual(a, c);
});

test('volume split is proportional and exact', () => {
  const v = E.splitVolume(1234, 60); assert.equal(v.reduce((s, x) => s + x, 0), 1234); assert.ok(v.every(x => Number.isInteger(x)));
  assert.ok(Math.abs(E.splitVolume(1.5, 60).reduce((s, x) => s + x, 0) - 1.5) < 1e-9);
});

// 5-minute chart bars built from 1-minute candles
function fixture() {
  const t0 = 1_700_000_100 - (1_700_000_100 % 300), mins = [], raw = { time: [], open: [], high: [], low: [], close: [], volume: [] };
  let px = 100;
  for (let m = 0; m < 30; m++) { const o = px, c = +(px + ((m * 7) % 5 - 2) * 0.5).toFixed(2), h = Math.max(o, c) + 0.4, l = Math.min(o, c) - 0.35; mins.push([t0 + m * 60, o, +h.toFixed(2), +l.toFixed(2), c, 100 + m]); px = c; }
  for (let k = 0; k < 6; k++) { const g = mins.slice(k * 5, k * 5 + 5); raw.time.push(g[0][0]); raw.open.push(g[0][1]); raw.high.push(Math.max(...g.map(x => x[2]))); raw.low.push(Math.min(...g.map(x => x[3]))); raw.close.push(g[4][4]); raw.volume.push(g.reduce((s, x) => s + x[5], 0)); }
  return { raw, mins, t0 };
}

test('stream: 1-minute candles become 60 seconds each and a full chart bar re-aggregates to the 5m candle', () => {
  const { raw, mins } = fixture();
  const S = E.buildEntries(raw, 1, 6, 300, mins, 'min', { key: 'X', tick: 0.05 });
  assert.equal(S.t.length, 5 * 300);
  for (let i = 1; i < S.t.length; i++) assert.equal(S.t[i] - S.t[i - 1], 1);
  // at the last second of bar 1 the partial bar equals the 5m bar
  const pos = 299, v = E.replayView(raw, S, pos, raw.time[1], 0);
  assert.equal(v.cut, 0);
  assert.deepEqual([v.partial.open, v.partial.high, v.partial.low, v.partial.close, v.partial.volume], [raw.open[1], raw.high[1], raw.low[1], raw.close[1], raw.volume[1]]);
  // the 5m bar forms over 300 one-second updates
  let p = -1, n = 0; while (true) { const a = E.advance(S, p, '1s', raw, Infinity); if (a.pos < 0 || S.t[a.pos] >= raw.time[2]) break; p = a.pos; n++; }
  assert.equal(n, 300);
  // intervals: 1m -> 5 updates per bar, bar -> 1 update
  p = -1; n = 0; while (true) { const a = E.advance(S, p, '1m', raw, Infinity); if (a.pos < 0 || S.t[a.pos] >= raw.time[2]) break; p = a.pos; n++; }
  assert.equal(n, 5);
  assert.equal(E.advance(S, -1, 'bar', raw, Infinity).pos, 299);
});

test('no look-ahead: what the chart shows at T does not depend on any data after T', () => {
  const { raw, mins } = fixture();
  const S = E.buildEntries(raw, 1, 6, 300, mins, 'min', { key: 'X', tick: 0.05 });
  // change every future minute (and the future 5m bars) drastically
  const mins2 = mins.map((m, i) => i >= 13 ? [m[0], m[1] * 3, m[2] * 3, m[3] * 3, m[4] * 3, m[5] * 9] : m);
  const raw2 = JSON.parse(JSON.stringify(raw)); for (let k = 3; k < 6; k++) { raw2.open[k] *= 3; raw2.high[k] *= 3; raw2.low[k] *= 3; raw2.close[k] *= 3; }
  const S2 = E.buildEntries(raw2, 1, 6, 300, mins2, 'min', { key: 'X', tick: 0.05 });
  // up to the end of minute 12 (inside bar 2), the paths and the displayed bars are identical
  const T = mins[12][0] + 59;
  for (let pos = 0; S.t[pos] <= T; pos++) {
    const a = E.replayView(raw, S, pos, raw.time[1], 0), b = E.replayView(raw2, S2, pos, raw.time[1], 0);
    assert.deepEqual(a, b);
    assert.ok(a.partial.time <= a.T && a.T === S.t[pos]);
  }
});

test('stream: chart bars without finer data are simulated inside the bar', () => {
  const { raw } = fixture();
  const S = E.buildEntries(raw, 0, 2, 300, [], 'min', { key: 'X', tick: 0.05 });
  assert.ok(S.src.every(s => s === E.SRC_BAR));
  const v = E.replayView(raw, S, E.lastLE(S.t, raw.time[1] - 1), raw.time[0], -1);
  assert.deepEqual([v.partial.open, v.partial.high, v.partial.low, v.partial.close], [raw.open[0], raw.high[0], raw.low[0], raw.close[0]]);
});

test('speed table: Nx = N updates per second', () => {
  assert.equal(E.speedMs(10), 100); assert.equal(E.speedMs(1), 1000); assert.equal(E.speedMs(0.5), 2000); assert.equal(E.speedMs(0.2), 5000); assert.equal(E.speedMs(0.1), 10000);
});

// ---------------------------------------------------------------- replay account
const EQ = { key: 'NSE:2885', display: 'RELIANCE', type: 'EQ', exch: 'NSE', tick: 0.05 };
const tick = (b, t, p) => b.onEntry({ t, o: p, h: p, l: p, c: p });

test('account: market buy, add, partial close, reversal (average-price method like paper.py)', () => {
  const b = new ReplayBook({ ins: EQ, product: 'MIS' });
  b.place({ side: 'BUY', qty: 10, otype: 'MARKET' }, 100, 1);
  b.place({ side: 'BUY', qty: 10, otype: 'MARKET' }, 110, 2);
  assert.equal(b.pos.qty, 20); assert.equal(b.pos.avg, 105);
  b.place({ side: 'SELL', qty: 5, otype: 'MARKET' }, 120, 3);
  assert.equal(b.pos.qty, 15); assert.equal(b.pos.realized, 75);
  b.place({ side: 'SELL', qty: 20, otype: 'MARKET' }, 100, 4);          // closes 15 (-75), opens 5 short at 100
  assert.equal(b.pos.qty, -5); assert.equal(b.pos.avg, 100); assert.equal(b.pos.realized, 0);
  const ch = [[10, 100, 'BUY'], [10, 110, 'BUY'], [5, 120, 'SELL'], [20, 100, 'SELL']].reduce((s, [q, p, sd]) => s + leg(sd, q, p, 'EQ_INTRADAY').total, 0);
  assert.ok(Math.abs(b.pos.charges - ch) < 1e-9);
  const s = b.summary(90);
  assert.equal(s.unrealized, 50); assert.equal(s.balance, +(1_000_000 - ch).toFixed(2)); assert.equal(s.equity, +(1_000_000 - ch + 50).toFixed(2));
});

test('account: applyFill matches the paper.py worked example', () => {
  const p = newPos();
  applyFill(p, 'BUY', 100, 800, 0, 1, 0); applyFill(p, 'BUY', 50, 830, 0, 1, 1);
  assert.equal(p.avg, 810);
  const segs = applyFill(p, 'SELL', 60, 820, 0, 1, 2);
  assert.equal(segs[0].gross, 600); assert.equal(p.qty, 90);
});

test('account: limit fills when the path touches it, at the limit', () => {
  const b = new ReplayBook({ ins: EQ });
  const o = b.place({ side: 'BUY', qty: 1, otype: 'LIMIT', price: 99 }, 100, 0);
  assert.equal(o.status, 'OPEN');
  tick(b, 1, 99.5); assert.equal(o.status, 'OPEN');
  tick(b, 2, 98.9); assert.equal(o.status, 'FILLED'); assert.equal(o.fill_price, 99);
  const m = b.place({ side: 'SELL', qty: 1, otype: 'LIMIT', price: 98 }, 98.9, 3);       // marketable: fills now at the market
  assert.equal(m.status, 'FILLED'); assert.equal(m.fill_price, 98.9);
});

test('account: stop triggers at the trigger; wrong-side stop is rejected', () => {
  const b = new ReplayBook({ ins: EQ });
  assert.equal(b.place({ side: 'BUY', qty: 1, otype: 'SL-M', trigger: 99 }, 100, 0).status, 'REJECTED');
  const o = b.place({ side: 'BUY', qty: 1, otype: 'SL-M', trigger: 101 }, 100, 0);
  tick(b, 1, 100.5); assert.equal(o.status, 'OPEN');
  tick(b, 2, 101.2); assert.equal(o.status, 'FILLED'); assert.equal(o.fill_price, 101);
});

test('account: TP hit closes the position and cancels the SL (OCO)', () => {
  const b = new ReplayBook({ ins: EQ });
  const e = b.place({ side: 'BUY', qty: 10, otype: 'MARKET', tp: 105, sl: 97 }, 100, 0);
  assert.equal(e.status, 'FILLED');
  const kids = b.working(); assert.equal(kids.length, 2);
  tick(b, 1, 103); tick(b, 2, 105.3);
  assert.equal(b.pos.qty, 0);
  const tp = b.orders.find(o => o.parent_id && o.otype === 'LIMIT'), sl = b.orders.find(o => o.parent_id && o.otype === 'SL-M');
  assert.equal(tp.status, 'FILLED'); assert.equal(tp.fill_price, 105); assert.equal(sl.status, 'CANCELLED');
  assert.equal(b.pos.realized, 50);
  assert.ok(b.fills[1].bracket && b.fills[1].realized === 50);
});

test('account: TP / SL on the wrong side of the entry is rejected; position brackets', () => {
  const b = new ReplayBook({ ins: EQ });
  assert.equal(b.place({ side: 'BUY', qty: 1, otype: 'MARKET', tp: 99 }, 100, 0).status, 'REJECTED');
  b.place({ side: 'SELL', qty: 4, otype: 'MARKET' }, 100, 0);
  assert.ok(b.setBrackets({ sl: 99 }, 100, 1).error);
  assert.ok(b.setBrackets({ sl: 102, tp: 95 }, 100, 1).ok);
  tick(b, 2, 102.5);
  assert.equal(b.pos.qty, 0); assert.equal(b.pos.realized, -8);   // short 4 @100, stopped at 102
});

test('account: crypto charges in quote currency, fractional quantity', () => {
  const b = new ReplayBook({ ins: { key: 'BINANCE:BTCUSDT', display: 'BTCUSDT', type: 'CRYPTO', exch: 'BINANCE', tick: 0.01 }, ccy: 'USDT' });
  b.place({ side: 'BUY', qty: 0.01, otype: 'MARKET' }, 90000, 0);
  b.place({ side: 'SELL', qty: 0.01, otype: 'MARKET' }, 91000, 1);
  assert.ok(Math.abs(b.pos.realized - 10) < 1e-9);
  assert.ok(Math.abs(b.pos.charges - (0.9 + 0.91)) < 1e-6);
});

test('account: a session gap through a limit / stop fills at the opening price', () => {
  const b = new ReplayBook({ ins: EQ });
  b.place({ side: 'BUY', qty: 10, otype: 'MARKET', tp: 105, sl: 95 }, 100, 0);
  tick(b, 1, 101); tick(b, 2, 102);
  tick(b, 2 + 18 * 3600, 108);                                    // next morning opens at 108, above the TP
  assert.equal(b.fills[1].price, 108); assert.equal(b.pos.realized, 80);
  const s = new ReplayBook({ ins: EQ });
  s.place({ side: 'BUY', qty: 10, otype: 'MARKET', sl: 95 }, 100, 0);
  tick(s, 1, 99); tick(s, 1 + 3600 * 17, 90);                    // gap down through the stop: filled at 90, not 95
  assert.equal(s.fills[1].price, 90);
  const c = new ReplayBook({ ins: EQ });                          // inside the session: a jump between seconds still fills at the limit
  c.place({ side: 'BUY', qty: 1, otype: 'LIMIT', price: 99 }, 100, 0); tick(c, 1, 98.5);
  assert.equal(c.fills[0].price, 99);
});
