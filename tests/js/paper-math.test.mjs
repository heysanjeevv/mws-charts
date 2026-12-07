import test from 'node:test';
import assert from 'node:assert/strict';
import { orderTypeAt, bracketPrice, bracketInfo, riskQty, floorQty, roundTick, pnl, projected, fmtMoney, typeLabel } from '../../web/js/app/paper-math.js';
import { leg, segmentFor } from '../../web/js/app/charges.js';

const EQ = { exch: 'NSE', type: 'EQ', tick: 0.05, lot: 1 };
const FUT = { exch: 'NFO', type: 'FUT', tick: 0.1, lot: 75 };
const BTC = { exch: 'BINANCE', type: 'CRYPTO', tick: 0.01, step: 0.00001 };

test('price-level order type follows TradingView', () => {
  assert.equal(orderTypeAt('BUY', 99, 100), 'LIMIT');
  assert.equal(orderTypeAt('BUY', 101, 100), 'STOP');
  assert.equal(orderTypeAt('SELL', 101, 100), 'LIMIT');
  assert.equal(orderTypeAt('SELL', 99, 100), 'STOP');
});

test('TP / SL from ticks, percent and amount', () => {
  assert.equal(bracketPrice({ side: 'BUY', kind: 'tp', mode: 'ticks', value: 20, entry: 800, tick: 0.05 }), 801);
  assert.equal(bracketPrice({ side: 'BUY', kind: 'sl', mode: 'pct', value: 1, entry: 800, tick: 0.05 }), 792);
  assert.equal(bracketPrice({ side: 'SELL', kind: 'sl', mode: 'pct', value: 1, entry: 800, tick: 0.05 }), 808);
  assert.equal(bracketPrice({ side: 'SELL', kind: 'tp', mode: 'amount', value: 1000, entry: 800, qty: 100, tick: 0.05 }), 790);
  const i = bracketInfo({ side: 'BUY', entry: 800, price: 792, qty: 100, tick: 0.05 });
  assert.equal(i.ticks, 160); assert.equal(i.amount, -800); assert.ok(Math.abs(i.pct + 1) < 1e-9);
});

test('risk sizing floors to lot / step', () => {
  assert.equal(riskQty({ risk: 10000, entry: 800, stop: 790, ins: EQ }), 1000);
  assert.equal(riskQty({ risk: 10000, entry: 800, stop: 792.5, ins: EQ }), 1333);
  assert.equal(riskQty({ risk: 20000, entry: 26000, stop: 25900, ins: FUT }), 150);   // 200 units -> 2 lots
  assert.equal(riskQty({ risk: 5000, entry: 90000, stop: 89000, ins: BTC, k: 88 }), 0.05681);
  assert.equal(floorQty(74, FUT), 0);
  assert.equal(roundTick(800.03, 0.05), 800.05);
});

test('P&L helpers', () => {
  assert.equal(pnl({ qty: -10, avg: 100, mult: 1, fx: 1 }, 95), 50);
  assert.ok(Math.abs(pnl({ qty: 0.1, avg: 2650, mult: 100, fx: 88 }, 2640) + 8800) < 1e-6);
  assert.equal(projected('SELL', 100, 90, 5), 50);
  assert.equal(fmtMoney(-1234.5), '-₹1,234.50');
  assert.equal(typeLabel({ otype: 'SL-M', parent_id: 3 }), 'SL');
});

test('JS charges mirror covers the new segments', () => {
  assert.equal(segmentFor('FUT', 'NRML', 'MCX'), 'COM_FUT');
  assert.equal(segmentFor('INDEX', 'MIS', 'NSE'), 'NO_FEE');
  assert.equal(leg('SELL', 1, 100000, 'COM_FUT').stt, 10);
  assert.equal(leg('BUY', 0.1, 2650, 'NO_FEE', 100).turnover, 26500);
});
