// MWS Script tests. Bars are SYNTHETIC fixtures, never real market data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, ScriptError } from '../../web/js/quant/script/lexer.js';
import { parse } from '../../web/js/quant/script/parser.js';
import { runScript, compileScript, scriptToIndicatorDef } from '../../web/js/quant/script/interp.js';
import { EXAMPLES } from '../../web/js/quant/script/examples.js';
import * as lib from '../../web/js/indicators/lib.js';
import { computeIndicator } from '../../web/js/indicators/registry.js';
import { syntheticBars, barsFromCloses } from './fixtures.mjs';

const bars = syntheticBars({ n: 400, seed: 21 });
const sameArr = (a, b, msg) => {
  assert.equal(a.length, b.length, msg);
  for (let i = 0; i < a.length; i++) {
    if (Number.isNaN(a[i]) && Number.isNaN(b[i])) continue;
    assert.ok(Math.abs(a[i] - b[i]) <= 1e-9 * Math.max(1, Math.abs(b[i])), `${msg}[${i}] ${a[i]} vs ${b[i]}`);
  }
};
const errAt = (src, line, col, re) => {
  try { runScript(src, bars); } catch (e) {
    assert.ok(e instanceof ScriptError, `not a ScriptError: ${e}`);
    assert.equal(e.line, line, `line for ${JSON.stringify(src)}: ${e.message}`);
    assert.equal(e.col, col, `col for ${JSON.stringify(src)}: ${e.message}`);
    if (re) assert.match(e.message, re);
    return;
  }
  assert.fail(`expected an error for ${JSON.stringify(src)}`);
};
const plotOf = (src, b = bars, inputs) => runScript(src, b, { inputs }).plots[0].values;

test('lexer: tokens carry line:col, indentation produces INDENT/DEDENT, annotations are collected', () => {
  const { tokens, meta } = tokenize('//@name Test\nx = 1.5\nfn f(a) =>\n    a * 2\n');
  assert.equal(meta.name, 'Test');
  const x = tokens.find((t) => t.value === 'x');
  assert.deepEqual([x.line, x.col], [2, 1]);
  const num = tokens.find((t) => t.type === 'num' && t.value === 1.5);
  assert.deepEqual([num.line, num.col], [2, 5]);
  assert.ok(tokens.some((t) => t.type === 'indent'));
  assert.ok(tokens.some((t) => t.type === 'dedent'));
});

test('lexer and parser errors report line:column', () => {
  errAt('x = 1\ny = "abc', 2, 5, /unterminated string/);
  errAt('x = 1 $ 2', 1, 7, /unexpected character/);
  errAt('a = 1\nb = (a + 2', 2, 5, /never closed/);
  errAt('a = 1\nb = a +* 2', 2, 8, /unexpected "\*"/);
  errAt('a = 1\n    b = 2', 2, 1, /unexpected indentation/);
  errAt('x = sma(close 14)', 1, 15, /expected "\)"/);
  errAt('fn (a) => a', 1, 4, /function name/);
  errAt('var x = 1', 1, 1, /not supported/);
});

test('runtime errors report line:column', () => {
  errAt('x = 1\ny = foo + 1', 2, 5, /"foo" is not defined/);
  errAt('x = sma(close, close)', 1, 16, /constant/);
  errAt('x = close[1.5]', 1, 11, /whole number/);
  errAt('a = 1\na = 2', 2, 1, /already defined/);
  errAt('b := 1', 1, 1, /not defined/);
  errAt('x = nosuch(1)', 1, 11, /unknown function/);
  errAt('fn f(a) =>\n    plot(a)\nf(close)', 2, 9, /top level/);
  errAt('m = macd(close)\nplot(m.foo)', 2, 7, /no field "foo"/);
  errAt('strategy.close("X", close > open)', 1, 16, /no strategy.entry/);
});

test('built-ins match lib.js / registry: sma, ema, rsi, macd, atr, stdev', () => {
  sameArr(plotOf('plot(sma(close, 20))'), lib.sma(bars.close, 20), 'sma');
  sameArr(plotOf('plot(ema(close, 9))'), lib.ema(bars.close, 9), 'ema');
  sameArr(plotOf('plot(rsi(close, 14))'), computeIndicator('rsi', bars, { length: 14 }).plots.rsi, 'rsi');
  sameArr(plotOf('plot(ema(hl2, 5))'), lib.ema(lib.source(bars, 'hl2'), 5), 'ema hl2');
  const m = computeIndicator('macd', bars, {}).plots;
  const r = runScript('m = macd(close)\nplot(m.macd)\nplot(m.signal)\nplot(m.hist)', bars);
  sameArr(r.plots[0].values, m.macd, 'macd'); sameArr(r.plots[1].values, m.signal, 'signal'); sameArr(r.plots[2].values, m.hist, 'hist');
  sameArr(plotOf('plot(atr(14))'), lib.atr(bars, 14), 'atr');
  sameArr(plotOf('plot(stdev(close, 20))'), lib.stdev(bars.close, 20), 'stdev');
  const bb = computeIndicator('bb', bars, {}).plots;
  sameArr(plotOf('b = bb(close, 20, 2)\nplot(b.upper)'), bb.upper, 'bb upper');
});

test('inputs: defaults, overrides, clamping, source inputs', () => {
  const src = 'len = input("Length", 14, 2, 50)\nsrc = input.source("Source", "close")\nplot(sma(src, len))';
  const c = compileScript(src);
  assert.deepEqual(c.inputs.map((i) => [i.key, i.type, i.default]), [['length', 'int', 14], ['source', 'source', 'close']]);
  sameArr(plotOf(src, bars, { length: 10, source: 'high' }), lib.sma(bars.high, 10), 'override');
  sameArr(plotOf(src, bars, { length: 999 }), lib.sma(bars.close, 50), 'clamped');
});

test('history references shift the series and pad with na', () => {
  const b = barsFromCloses([10, 11, 12, 13, 14]);
  const v = plotOf('plot(close[2])', b);
  assert.ok(Number.isNaN(v[0]) && Number.isNaN(v[1]));
  assert.deepEqual(Array.from(v.slice(2)), [10, 11, 12]);
  const d = plotOf('x = close - close[1]\nplot(x[1])', b);
  assert.deepEqual(Array.from(d.slice(2)), [1, 1, 1]);
  assert.ok(Number.isNaN(d[1]));
});

test('ternary and na semantics', () => {
  const b = barsFromCloses([10, 12, 11, 13, 9]);
  assert.deepEqual(Array.from(plotOf('plot(close > close[1] ? 1 : -1)', b)), [-1, 1, -1, 1, -1]); // bar 0: na comparison -> false
  const n = plotOf('plot(close[1] + 1)', b);
  assert.ok(Number.isNaN(n[0]));
  assert.deepEqual(Array.from(plotOf('plot(nz(close[1], 0))', b)), [0, 10, 12, 11, 13]);
  assert.deepEqual(Array.from(plotOf('plot(na(close[1]) ? 1 : 0)', b)), [1, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(plotOf('plot(close[1] == na ? 1 : 0)', b)), [0, 0, 0, 0, 0]);
  assert.ok(plotOf('plot(na)', b).every((x) => Number.isNaN(x)));
  const colors = runScript('barcolor(close > 11 ? "#ff0000" : na)', b).barcolor;
  assert.deepEqual(colors, [null, '#ff0000', null, '#ff0000', null]);
  assert.deepEqual(Array.from(plotOf('plot(close > 10 and close < 13 ? 1 : 0)', b)), [0, 1, 1, 0, 0]);
  assert.deepEqual(Array.from(plotOf('plot(not (close > 11) ? 1 : 0)', b)), [1, 0, 1, 0, 1]);
});

test('user functions (single-line and block), if expressions, := reassignment', () => {
  const b = barsFromCloses([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(plotOf('fn twice(x) => x * 2\nplot(twice(close))', b)), [2, 4, 6, 8, 10, 12]);
  const blk = 'fn spread(x, n) =>\n    m = sma(x, n)\n    x - m\nplot(spread(close, 3))';
  assert.deepEqual(Array.from(plotOf(blk, b)).slice(2), [1, 1, 1, 1]);
  const iff = 'y = if close > 4\n    1\nelse if close > 2\n    0\nelse\n    -1\nplot(y)';
  assert.deepEqual(Array.from(plotOf(iff, b)), [-1, -1, 0, 0, 1, 1]);
  assert.deepEqual(Array.from(plotOf('a = close\na := a + 1\nplot(a)', b)), [2, 3, 4, 5, 6, 7]);
  // scalar recursion terminates through the lazily evaluated scalar branch
  assert.equal(runScript('fn fact(k) => k <= 1 ? 1 : k * fact(k - 1)\nx = fact(5)\nlog(x)', b).logs[0].value, 120);
});

test('outputs: plot/hline/fill/signal/alert/log and strategy signals', () => {
  const r = runScript(EXAMPLES[0].source, bars);
  assert.equal(r.plots.length, 1);
  assert.deepEqual(r.levels.map((l) => l.value), [70, 30]);
  const rs = computeIndicator('rsi', bars, { length: 14 }).plots.rsi;
  const expBuys = lib.crossover(rs, 30).reduce((s, x, i) => (x ? s.concat(i) : s), []);
  assert.deepEqual(r.markers.map((m) => m.i), expBuys);
  assert.equal(r.alerts.length, 1);
  assert.equal(r.logs[0].label, 'RSI');
  const s = runScript(EXAMPLES[1].source, bars);
  assert.ok(s.strategy);
  assert.equal(s.fills.length, 1);
  assert.equal(s.strategy.entryLong.length, bars.close.length);
  for (const ex of EXAMPLES) {
    const def = scriptToIndicatorDef(ex.source);
    const out = def.calc(bars, {});
    assert.equal(Object.keys(out.plots).length, def.plots.length, ex.name);
  }
});

test('indicator def is causal: values on a prefix equal the first values on the full data', () => {
  const def = scriptToIndicatorDef(EXAMPLES[3].source);
  const full = def.calc(bars, {});
  const k = 250, pre = {};
  for (const key of ['time', 'open', 'high', 'low', 'close', 'volume']) pre[key] = bars[key].subarray(0, k);
  const part = def.calc(pre, {});
  for (const key of Object.keys(part.plots)) sameArr(part.plots[key], full.plots[key].subarray(0, k), key);
});

test('operation budget exceeded raises an error with a position', () => {
  const big = syntheticBars({ n: 3000, seed: 2 });
  let src = 'x = close\n';
  for (let i = 0; i < 60; i++) src += `x := x + highest(close, 50)\n`;
  assert.throws(() => runScript(src, big, { budget: 1_000_000 }), (e) => e instanceof ScriptError && /budget exceeded/.test(e.message) && e.line > 1);
  // the same script runs within the default 5M budget on fewer bars
  assert.ok(runScript(src, syntheticBars({ n: 300 })).ops < 5_000_000);
});

test('the AST is plain data (no functions) and parse is pure', () => {
  const ast = parse(EXAMPLES[3].source);
  const json = JSON.stringify(ast);
  assert.ok(json.length > 100);
  assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(parse(EXAMPLES[3].source))));
});
