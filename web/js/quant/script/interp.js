// MWS Script - tree-walking interpreter (never eval / new Function). Series-oriented: every expression
// evaluates to a whole series (Float64Array over all bars) or a constant, so `x[1]` is a shift and
// `cond ? a : b` selects per bar. There is no hidden per-bar state, which also means a variable cannot
// refer to its own previous value while it is being defined (use built-ins instead).
//
// Semantics: na is NaN. Arithmetic with na gives na. Comparisons with na are false. In and/or/not/?:/if
// na counts as false. Booleans in series are 1/0. Lengths (sma(x, len) ...) must be constants.
// Only whitelisted built-ins are reachable; scopes are prototype-less maps; every evaluation step is
// charged to an operation budget (default 5,000,000) and fails with a line:column error when exceeded.

import { parse } from './parser.js';
import { ScriptError } from './lexer.js';
import * as L from '../../indicators/lib.js';
import { rsi as rsiFn, macd as macdFn, vwap as vwapFn, supertrend as stFn, toF64Bars } from '../rules.js';

export { ScriptError };
export const DEFAULT_BUDGET = 5_000_000;
const MAX_CALL_DEPTH = 64;
const PALETTE = ['#7c5cff', '#f59e0b', '#1fbf8f', '#3b82f6', '#f0485b', '#14b8a6', '#ec4899', '#a3e635'];

class Tuple { constructor(fields) { this.fields = fields; } }
class PlotRef { constructor(key) { this.key = key; } }

const isSeries = (v) => v instanceof Float64Array;
const isStrSeries = (v) => Array.isArray(v);
const isScalarNum = (v) => typeof v === 'number' || typeof v === 'boolean';
const num = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
const truthy = (x) => x === x && x !== 0;

function typeName(v) {
  if (isSeries(v)) return 'series';
  if (isStrSeries(v)) return 'color/string series';
  if (v instanceof Tuple) return 'tuple';
  if (v instanceof PlotRef) return 'plot';
  return typeof v;
}

// ------------------------------------------------------------------ built-in catalogue (also used by the editor)

export const BUILTIN_VARS = {
  open: 'Bar open', high: 'Bar high', low: 'Bar low', close: 'Bar close', volume: 'Bar volume', time: 'Bar open time (unix seconds)',
  hl2: '(high+low)/2', hlc3: '(high+low+close)/3', ohlc4: '(open+high+low+close)/4', bar_index: 'Bar number from 0', na: 'Missing value',
};

/** name -> {params, doc, kind:'series'|'math'|'output'|'input'|'strategy'} ; `?` marks optional params. */
export const BUILTINS = {
  sma: { params: ['source', 'length'], doc: 'Simple moving average', kind: 'series' },
  ema: { params: ['source', 'length'], doc: 'Exponential moving average (SMA seed)', kind: 'series' },
  wma: { params: ['source', 'length'], doc: 'Linearly weighted moving average', kind: 'series' },
  rma: { params: ['source', 'length'], doc: "Wilder's moving average", kind: 'series' },
  hma: { params: ['source', 'length'], doc: 'Hull moving average', kind: 'series' },
  vwma: { params: ['source', 'length'], doc: 'Volume-weighted moving average', kind: 'series' },
  rsi: { params: ['source', 'length'], doc: 'Relative strength index (Wilder)', kind: 'series' },
  atr: { params: ['length'], doc: 'Average true range (Wilder)', kind: 'series' },
  tr: { params: [], doc: 'True range', kind: 'series' },
  stdev: { params: ['source', 'length'], doc: 'Population standard deviation', kind: 'series' },
  highest: { params: ['source', 'length'], doc: 'Highest value of the last length bars', kind: 'series' },
  lowest: { params: ['source', 'length'], doc: 'Lowest value of the last length bars', kind: 'series' },
  sum: { params: ['source', 'length'], doc: 'Rolling sum', kind: 'series' },
  change: { params: ['source', 'length?'], doc: 'source - source[length] (length 1)', kind: 'series' },
  roc: { params: ['source', 'length'], doc: 'Rate of change in percent', kind: 'series' },
  crossover: { params: ['a', 'b'], doc: 'a crosses above b on this bar', kind: 'series' },
  crossunder: { params: ['a', 'b'], doc: 'a crosses below b on this bar', kind: 'series' },
  cross: { params: ['a', 'b'], doc: 'a crosses b in either direction', kind: 'series' },
  linreg: { params: ['source', 'length', 'offset?'], doc: 'Rolling least-squares end value', kind: 'series' },
  correlation: { params: ['a', 'b', 'length'], doc: 'Rolling Pearson correlation', kind: 'series' },
  vwap: { params: [], doc: 'VWAP of the typical price, resets each IST day', kind: 'series' },
  macd: { params: ['source', 'fast?', 'slow?', 'signal?'], doc: 'MACD tuple: .macd .signal .hist (12/26/9)', kind: 'series' },
  bb: { params: ['source', 'length?', 'mult?'], doc: 'Bollinger tuple: .basis .upper .lower (20/2)', kind: 'series' },
  supertrend: { params: ['length?', 'factor?'], doc: 'Supertrend tuple: .line .dir (+1 up, -1 down)', kind: 'series' },
  abs: { params: ['x'], doc: 'Absolute value', kind: 'math' },
  min: { params: ['a', 'b', '...'], doc: 'Smallest argument (per bar)', kind: 'math' },
  max: { params: ['a', 'b', '...'], doc: 'Largest argument (per bar)', kind: 'math' },
  sqrt: { params: ['x'], doc: 'Square root', kind: 'math' },
  log: { params: ['x', 'label?'], doc: 'Console log of x (value on the last bar)', kind: 'output' },
  ln: { params: ['x'], doc: 'Natural logarithm', kind: 'math' },
  exp: { params: ['x'], doc: 'e to the power x', kind: 'math' },
  pow: { params: ['base', 'exponent'], doc: 'Power', kind: 'math' },
  round: { params: ['x', 'decimals?'], doc: 'Round', kind: 'math' },
  floor: { params: ['x'], doc: 'Round down', kind: 'math' },
  ceil: { params: ['x'], doc: 'Round up', kind: 'math' },
  sign: { params: ['x'], doc: '-1, 0 or 1', kind: 'math' },
  nz: { params: ['x', 'replacement?'], doc: 'Replace na with replacement (0)', kind: 'math' },
  na: { params: ['x'], doc: 'true where x is na', kind: 'math' },
  input: { params: ['title', 'default', 'min?', 'max?'], doc: 'User input (number or bool)', kind: 'input' },
  'input.int': { params: ['title', 'default', 'min?', 'max?'], doc: 'Whole-number input', kind: 'input' },
  'input.float': { params: ['title', 'default', 'min?', 'max?'], doc: 'Decimal input', kind: 'input' },
  'input.bool': { params: ['title', 'default'], doc: 'On/off input', kind: 'input' },
  'input.source': { params: ['title', 'default'], doc: 'Price source input (close, open, hl2 ...)', kind: 'input' },
  plot: { params: ['series', 'title?', 'color?', 'linewidth?'], doc: 'Line plot', kind: 'output' },
  histogram: { params: ['series', 'title?', 'color?'], doc: 'Histogram plot', kind: 'output' },
  area: { params: ['series', 'title?', 'color?'], doc: 'Area plot', kind: 'output' },
  hline: { params: ['value', 'color?', 'title?'], doc: 'Horizontal level', kind: 'output' },
  fill: { params: ['plot1', 'plot2', 'color?'], doc: 'Fill between two plots', kind: 'output' },
  barcolor: { params: ['color'], doc: 'Per-bar candle colour (na = default)', kind: 'output' },
  bgcolor: { params: ['color'], doc: 'Per-bar background colour', kind: 'output' },
  signal: { params: ['condition', 'kind?', 'text?'], doc: 'Chart marker where condition is true; kind buy or sell', kind: 'output' },
  alert: { params: ['condition', 'message?'], doc: 'Alert condition (reported on the last bar)', kind: 'output' },
  'strategy.entry': { params: ['id', 'direction', 'condition'], doc: 'Enter long or short when condition is true', kind: 'strategy' },
  'strategy.close': { params: ['id', 'condition'], doc: 'Close the position opened by entry id', kind: 'strategy' },
};
export const KEYWORD_LIST = ['if', 'else', 'fn', 'and', 'or', 'not', 'true', 'false', 'na'];

// ------------------------------------------------------------------ public API

/** Parse + run. bars: {time, open, high, low, close, volume}; opts: {inputs, budget}. */
export function runScript(source, bars, opts = {}) {
  const ast = typeof source === 'string' ? parse(source) : source;
  return execute(ast, bars, opts);
}

/** Metadata (inputs, plots, levels...) without data: runs the script on zero bars. */
export function compileScript(source, opts = {}) {
  const ast = typeof source === 'string' ? parse(source) : source;
  const empty = { time: new Float64Array(0), open: new Float64Array(0), high: new Float64Array(0), low: new Float64Array(0), close: new Float64Array(0), volume: new Float64Array(0) };
  const r = execute(ast, empty, opts);
  return { ast, meta: r.meta, inputs: r.inputs, plots: r.plots.map(({ values, colors, ...p }) => p), levels: r.levels, fills: r.fills, hasStrategy: !!r.strategy, hasBarcolor: r.barcolor !== null, hasBgcolor: r.bgcolor !== null };
}

// ------------------------------------------------------------------ interpreter

function execute(ast, barsIn, opts) {
  const bars = toF64Bars(barsIn);
  const n = bars.close.length;
  const budget = opts.budget || DEFAULT_BUDGET;
  const ctx = {
    n, bars, budget, ops: 0, depth: 0, callDepth: 0,
    inputValues: opts.inputs || {}, inputs: [], inputKeys: new Set(),
    plots: [], levels: [], fills: [], markers: [], bgcolor: null, barcolor: null, alerts: [], logs: [],
    strategy: null, entries: new Map(), fns: Object.create(null), vars: Object.create(null),
    cache: new Map(),
  };
  const meta = {
    name: (ast.meta && ast.meta.name) || 'My script',
    overlay: String((ast.meta && ast.meta.overlay) || 'false').toLowerCase() === 'true',
    description: (ast.meta && ast.meta.description) || '',
  };
  const global = newScope(null);
  for (const st of ast.body) {
    ctx.topStmt = st;
    execStmt(st, global, ctx);
  }
  for (const k of Object.keys(global.vars)) {
    const v = global.vars[k];
    if (isSeries(v)) ctx.vars[k] = v;
    else if (isScalarNum(v)) ctx.vars[k] = num(v);
  }
  return {
    meta, inputs: ctx.inputs, plots: ctx.plots, levels: ctx.levels, fills: ctx.fills, markers: ctx.markers,
    bgcolor: ctx.bgcolor, barcolor: ctx.barcolor, alerts: ctx.alerts, logs: ctx.logs, strategy: ctx.strategy,
    vars: ctx.vars, ops: ctx.ops, bars: n,
  };
}

function newScope(parent) { return { vars: Object.create(null), parent }; }
function lookup(scope, name) {
  for (let s = scope; s; s = s.parent) if (Object.prototype.hasOwnProperty.call(s.vars, name)) return s;
  return null;
}

function charge(ctx, k, node) {
  ctx.ops += k;
  if (ctx.ops > ctx.budget) throw new ScriptError(`operation budget exceeded (${ctx.budget.toLocaleString('en-US')} operations); simplify the script or use fewer bars`, node?.line || 0, node?.col || 0);
}

function err(node, msg) { return new ScriptError(msg, node?.line || 0, node?.col || 0); }

function execStmt(st, scope, ctx) {
  charge(ctx, 1, st);
  switch (st.type) {
    case 'Assign': {
      if (BUILTIN_VARS[st.name] || BUILTINS[st.name] || st.name === 'strategy' || st.name === 'input') throw err(st, `"${st.name}" is a built-in name and cannot be assigned`);
      const v = evalExpr(st.value, scope, ctx);
      if (st.op === '=') {
        if (Object.prototype.hasOwnProperty.call(scope.vars, st.name)) throw err(st, `"${st.name}" is already defined; use := to reassign it`);
        scope.vars[st.name] = v;
      } else {
        const s = lookup(scope, st.name);
        if (!s) throw err(st, `"${st.name}" is not defined; use = to declare it`);
        s.vars[st.name] = v;
      }
      return v;
    }
    case 'FnDef': {
      if (ctx.depth > 0) throw err(st, 'functions must be defined at the top level');
      if (BUILTINS[st.name] || BUILTIN_VARS[st.name]) throw err(st, `"${st.name}" is a built-in function name`);
      if (ctx.fns[st.name]) throw err(st, `function "${st.name}" is already defined`);
      ctx.fns[st.name] = st;
      return undefined;
    }
    case 'ExprStmt': return evalExpr(st.expr, scope, ctx);
    default: throw err(st, `unknown statement ${st.type}`);
  }
}

function evalBlock(block, scope, ctx) {
  const s = newScope(scope);
  let v = NaN;
  ctx.depth++;
  try {
    for (const st of block.body) v = execStmt(st, s, ctx);
  } finally { ctx.depth--; }
  return v === undefined ? NaN : v;
}

function evalExpr(node, scope, ctx) {
  charge(ctx, 1, node);
  switch (node.type) {
    case 'Num': return node.value;
    case 'Str': return node.value;
    case 'Bool': return node.value;
    case 'Ident': return ident(node, scope, ctx);
    case 'Unary': return unaryOp(node, evalExpr(node.arg, scope, ctx), ctx);
    case 'Binary': return binaryOp(node, evalExpr(node.left, scope, ctx), evalExpr(node.right, scope, ctx), ctx);
    case 'Ternary': return conditional(node, node.test, () => evalExpr(node.cons, scope, ctx), () => evalExpr(node.alt, scope, ctx), scope, ctx);
    case 'If': return conditional(node, node.test, () => evalBlock(node.cons, scope, ctx), () => (node.alt ? (node.alt.type === 'Block' ? evalBlock(node.alt, scope, ctx) : evalExpr(node.alt, scope, ctx)) : NaN), scope, ctx);
    case 'Index': return indexOp(node, evalExpr(node.object, scope, ctx), evalExpr(node.index, scope, ctx), ctx);
    case 'Member': {
      const dotted = dottedName(node);
      if (dotted && (BUILTINS[dotted])) throw err(node, `${dotted} is a function; call it with ()`);
      const obj = evalExpr(node.object, scope, ctx);
      if (obj instanceof Tuple) {
        if (!Object.prototype.hasOwnProperty.call(obj.fields, node.prop)) throw err(node, `no field "${node.prop}" (available: ${Object.keys(obj.fields).join(', ')})`);
        return obj.fields[node.prop];
      }
      throw err(node, `cannot read ".${node.prop}" of a ${typeName(obj)}`);
    }
    case 'Call': return callExpr(node, scope, ctx);
    default: throw err(node, `unknown expression ${node.type}`);
  }
}

function dottedName(node) {
  if (node.type === 'Ident') return node.name;
  if (node.type === 'Member') { const o = dottedName(node.object); return o ? `${o}.${node.prop}` : null; }
  return null;
}

function source(ctx, name) {
  const key = 'src:' + name;
  if (!ctx.cache.has(key)) {
    let v;
    if (name === 'bar_index') { v = new Float64Array(ctx.n); for (let i = 0; i < ctx.n; i++) v[i] = i; }
    else if (name === 'time') v = Float64Array.from(ctx.bars.time);
    else v = L.source(ctx.bars, name);
    ctx.cache.set(key, v);
  }
  return ctx.cache.get(key);
}

function ident(node, scope, ctx) {
  const name = node.name;
  if (name === 'na') return NaN;
  const s = lookup(scope, name);
  if (s) return s.vars[name];
  if (BUILTIN_VARS[name]) return source(ctx, name);
  if (BUILTINS[name] || ctx.fns[name]) throw err(node, `${name} is a function; call it with ()`);
  throw err(node, `"${name}" is not defined`);
}

function toSeries(v, ctx, node) {
  if (isSeries(v)) return v;
  if (isScalarNum(v)) return new Float64Array(ctx.n).fill(num(v));
  throw err(node, `expected a number or series, got ${typeName(v)}`);
}

function mapNum(node, ctx, a, b, f) {
  if (isStrSeries(a) || isStrSeries(b) || a instanceof Tuple || b instanceof Tuple || a instanceof PlotRef || b instanceof PlotRef) throw err(node, `operator "${node.op}" needs numbers, got ${typeName(isScalarNum(a) || isSeries(a) ? b : a)}`);
  if (typeof a === 'string' || typeof b === 'string') throw err(node, `operator "${node.op}" needs numbers, got a string`);
  if (!isSeries(a) && !isSeries(b)) return f(num(a), num(b));
  const n = ctx.n, out = new Float64Array(n);
  charge(ctx, n, node);
  if (isSeries(a) && isSeries(b)) for (let i = 0; i < n; i++) out[i] = f(a[i], b[i]);
  else if (isSeries(a)) { const y = num(b); for (let i = 0; i < n; i++) out[i] = f(a[i], y); }
  else { const x = num(a); for (let i = 0; i < n; i++) out[i] = f(x, b[i]); }
  return out;
}

const B = (x) => (x ? 1 : 0);
function binaryOp(node, a, b, ctx) {
  const op = node.op;
  if ((op === '==' || op === '!=') && (typeof a === 'string' || typeof b === 'string')) {
    if (typeof a !== 'string' || typeof b !== 'string') return op === '!=';
    return op === '==' ? a === b : a !== b;
  }
  if (op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
  switch (op) {
    case '+': return mapNum(node, ctx, a, b, (x, y) => x + y);
    case '-': return mapNum(node, ctx, a, b, (x, y) => x - y);
    case '*': return mapNum(node, ctx, a, b, (x, y) => x * y);
    case '/': return mapNum(node, ctx, a, b, (x, y) => (y === 0 ? NaN : x / y));
    case '%': return mapNum(node, ctx, a, b, (x, y) => (y === 0 ? NaN : x % y));
    case '<': return mapNum(node, ctx, a, b, (x, y) => B(x < y));
    case '>': return mapNum(node, ctx, a, b, (x, y) => B(x > y));
    case '<=': return mapNum(node, ctx, a, b, (x, y) => B(x <= y));
    case '>=': return mapNum(node, ctx, a, b, (x, y) => B(x >= y));
    case '==': return mapNum(node, ctx, a, b, (x, y) => B(x === y));
    case '!=': return mapNum(node, ctx, a, b, (x, y) => B(x === x && y === y && x !== y));
    case 'and': return mapNum(node, ctx, a, b, (x, y) => B(truthy(x) && truthy(y)));
    case 'or': return mapNum(node, ctx, a, b, (x, y) => B(truthy(x) || truthy(y)));
    default: throw err(node, `unknown operator ${op}`);
  }
}

function unaryOp(node, v, ctx) {
  if (node.op === 'not') {
    if (isSeries(v)) { charge(ctx, ctx.n, node); return v.map((x) => B(!truthy(x))); }
    if (isScalarNum(v)) return !truthy(num(v));
    throw err(node, `"not" needs a condition, got ${typeName(v)}`);
  }
  if (isSeries(v)) { charge(ctx, ctx.n, node); return node.op === '-' ? v.map((x) => -x) : v; }
  if (isScalarNum(v)) return node.op === '-' ? -num(v) : num(v);
  throw err(node, `unary "${node.op}" needs a number, got ${typeName(v)}`);
}

function conditional(node, testNode, consF, altF, scope, ctx) {
  const t = evalExpr(testNode, scope, ctx);
  if (isScalarNum(t)) return truthy(num(t)) ? consF() : altF();
  if (!isSeries(t)) throw err(testNode, `condition must be a boolean or series, got ${typeName(t)}`);
  const a = consF(), b = altF(), n = ctx.n;
  charge(ctx, n, node);
  const strish = (v) => typeof v === 'string' || isStrSeries(v);
  if (strish(a) || strish(b)) {
    const pick = (v, i) => (typeof v === 'string' ? v : isStrSeries(v) ? v[i] : null);
    for (const v of [a, b]) if (!(strish(v) || (isScalarNum(v) && num(v) !== num(v)))) throw err(node, 'both branches must be colours/strings (or na)');
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = truthy(t[i]) ? pick(a, i) : pick(b, i);
    return out;
  }
  if (a instanceof Tuple || b instanceof Tuple) throw err(node, 'a tuple cannot be selected per bar; select its fields instead');
  const A = toSeries(a, ctx, node), Bv = toSeries(b, ctx, node), out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = truthy(t[i]) ? A[i] : Bv[i];
  return out;
}

function indexOp(node, v, k, ctx) {
  if (!isScalarNum(k)) throw err(node.index, 'history offset must be a constant whole number');
  k = num(k);
  if (!(k >= 0) || Math.floor(k) !== k) throw err(node.index, 'history offset must be a whole number >= 0');
  if (isScalarNum(v)) return v;
  const n = ctx.n;
  charge(ctx, n, node);
  if (isSeries(v)) { const out = L.nanArray(n); for (let i = k; i < n; i++) out[i] = v[i - k]; return out; }
  if (isStrSeries(v)) { const out = new Array(n).fill(null); for (let i = k; i < n; i++) out[i] = v[i - k]; return out; }
  throw err(node, `cannot take history of a ${typeName(v)}`);
}

// ------------------------------------------------------------------ calls

function bindArgs(node, spec, args, name) {
  const fixed = spec.filter((p) => p !== '...');
  const variadic = spec.includes('...');
  const out = new Array(fixed.length).fill(undefined);
  let pos = 0;
  const extra = [];
  for (const a of args) {
    if (a.name) {
      const idx = fixed.findIndex((p) => p.replace('?', '') === a.name);
      if (idx < 0) throw err(a, `${name}() has no parameter "${a.name}"`);
      if (out[idx] !== undefined) throw err(a, `parameter "${a.name}" given twice`);
      out[idx] = a;
    } else {
      while (pos < fixed.length && out[pos] !== undefined) pos++;
      if (pos < fixed.length) out[pos++] = a;
      else if (variadic) extra.push(a);
      else throw err(a, `${name}() takes at most ${fixed.length} arguments`);
    }
  }
  fixed.forEach((p, i) => { if (!p.endsWith('?') && out[i] === undefined && !(variadic && i >= 2)) throw err(node, `${name}() is missing "${p}"`); });
  return out.concat(extra);
}

function callExpr(node, scope, ctx) {
  const name = dottedName(node.callee);
  if (!name) throw err(node, 'only named functions can be called');
  if (ctx.fns[name]) return callUser(node, ctx.fns[name], scope, ctx);
  const spec = BUILTINS[name];
  if (!spec) {
    if (lookup(scope, name)) throw err(node, `"${name}" is a variable, not a function`);
    throw err(node, `unknown function "${name}"`);
  }
  if ((spec.kind === 'output' && name !== 'log') || spec.kind === 'input' || spec.kind === 'strategy') {
    if (ctx.depth > 0) throw err(node, `${name}() must be used at the top level (not inside a function or if block)`);
  }
  const bound = bindArgs(node, spec.params, node.args, name);
  const ev = (i) => (bound[i] === undefined ? undefined : evalExpr(bound[i].value, scope, ctx));
  return callBuiltin(name, node, bound, ev, ctx);
}

function callUser(node, def, scope, ctx) {
  if (node.args.some((a) => a.name)) throw err(node, 'user functions take positional arguments only');
  if (node.args.length !== def.params.length) throw err(node, `${def.name}() takes ${def.params.length} argument(s), got ${node.args.length}`);
  if (ctx.callDepth >= MAX_CALL_DEPTH) throw err(node, `call depth limit (${MAX_CALL_DEPTH}) reached in ${def.name}()`);
  const vals = node.args.map((a) => evalExpr(a.value, scope, ctx));
  let root = scope; while (root.parent) root = root.parent;
  const s = newScope(root);
  def.params.forEach((p, i) => { s.vars[p] = vals[i]; });
  ctx.callDepth++; ctx.depth++;
  try {
    if (def.body.type === 'Block') {
      let v = NaN;
      for (const st of def.body.body) v = execStmt(st, s, ctx);
      return v === undefined ? NaN : v;
    }
    return evalExpr(def.body, s, ctx);
  } finally { ctx.callDepth--; ctx.depth--; }
}

function constInt(v, node, what = 'length', min = 1) {
  if (!isScalarNum(v)) throw err(node, `${what} must be a constant number (not a series)`);
  v = num(v);
  if (!Number.isFinite(v) || Math.floor(v) !== v || v < min) throw err(node, `${what} must be a whole number >= ${min}`);
  if (v > 5000) throw err(node, `${what} must be <= 5000`);
  return v;
}
function constNum(v, node, what) {
  if (!isScalarNum(v)) throw err(node, `${what} must be a constant number`);
  return num(v);
}
function constStr(v, node, what) {
  if (typeof v !== 'string') throw err(node, `${what} must be a string`);
  return v;
}
const boolArr = (arr) => { const o = new Float64Array(arr.length); for (let i = 0; i < arr.length; i++) o[i] = arr[i] ? 1 : 0; return o; };

function colorArg(v, node, ctx) {
  if (v === undefined) return { color: null, colors: null };
  if (typeof v === 'string') return { color: v, colors: null };
  if (isScalarNum(v) && num(v) !== num(v)) return { color: null, colors: null };
  if (isStrSeries(v)) { charge(ctx, ctx.n, node); return { color: null, colors: v.map((c) => c || null) }; }
  throw err(node, `colour must be a string like "#7c5cff" or a colour series, got ${typeName(v)}`);
}

function slug(title, set) {
  let k = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'input';
  let kk = k, j = 2;
  while (set.has(kk)) kk = `${k}_${j++}`;
  set.add(kk);
  return kk;
}

function callBuiltin(name, node, bound, ev, ctx) {
  const n = ctx.n, bars = ctx.bars;
  const argNode = (i) => (bound[i] ? bound[i].value : node);
  const S = (i) => toSeries(ev(i), ctx, argNode(i));
  const LEN = (i, def) => { const v = ev(i); return v === undefined ? def : constInt(v, argNode(i)); };
  const win = (k) => charge(ctx, n * Math.max(1, Math.min(k, 50)), node);
  const unaryMath = (f) => { const v = ev(0); if (isScalarNum(v)) return f(num(v)); const s = toSeries(v, ctx, argNode(0)); charge(ctx, n, node); return s.map(f); };
  switch (name) {
    case 'sma': case 'ema': case 'wma': case 'rma': case 'hma': {
      const s = S(0), len = LEN(1); win(name === 'wma' || name === 'hma' ? len : 2);
      return L[name](s, len);
    }
    case 'vwma': { const s = S(0), len = LEN(1); win(2); return L.vwma(s, bars.volume, len); }
    case 'rsi': { const s = S(0), len = LEN(1); win(3); return rsiFn(s, len); }
    case 'atr': { const len = LEN(0); win(2); return L.atr(bars, len); }
    case 'tr': { win(1); return L.tr(bars, true); }
    case 'stdev': case 'highest': case 'lowest': { const s = S(0), len = LEN(1); win(len); return L[name](s, len); }
    case 'sum': { const s = S(0), len = LEN(1); win(1); return L.sum(s, len); }
    case 'change': { const s = S(0), len = LEN(1, 1); win(1); return L.change(s, len); }
    case 'roc': { const s = S(0), len = LEN(1); win(1); return L.roc(s, len); }
    case 'crossover': case 'crossunder': case 'cross': {
      const a = S(0), bv = ev(1); win(2);
      const b = isScalarNum(bv) ? num(bv) : toSeries(bv, ctx, argNode(1));
      return boolArr(L[name](a, b));
    }
    case 'linreg': { const s = S(0), len = LEN(1); const off = bound[2] ? constNum(ev(2), argNode(2), 'offset') : 0; win(len); return L.linreg(s, len, off); }
    case 'correlation': { const a = S(0), b = S(1), len = LEN(2); win(len); return L.correlation(a, b, len); }
    case 'vwap': { win(1); return vwapFn(bars); }
    case 'macd': {
      const s = S(0), f = LEN(1, 12), sl = LEN(2, 26), sg = LEN(3, 9); win(4);
      const m = macdFn(s, f, sl, sg);
      return new Tuple({ macd: m.macd, signal: m.signal, hist: m.hist });
    }
    case 'bb': {
      const s = S(0), len = LEN(1, 20), mult = bound[2] ? constNum(ev(2), argNode(2), 'mult') : 2; win(len);
      const basis = L.sma(s, len), d = L.stdev(s, len);
      const up = new Float64Array(n), lo = new Float64Array(n);
      for (let i = 0; i < n; i++) { up[i] = basis[i] + mult * d[i]; lo[i] = basis[i] - mult * d[i]; }
      return new Tuple({ basis, upper: up, lower: lo });
    }
    case 'supertrend': {
      const len = LEN(0, 10), f = bound[1] ? constNum(ev(1), argNode(1), 'factor') : 3; win(3);
      const r = stFn(bars, len, f);
      return new Tuple({ line: r.st, dir: r.dir });
    }
    case 'abs': return unaryMath(Math.abs);
    case 'sqrt': return unaryMath((x) => (x < 0 ? NaN : Math.sqrt(x)));
    case 'ln': return unaryMath((x) => (x <= 0 ? NaN : Math.log(x)));
    case 'exp': return unaryMath(Math.exp);
    case 'floor': return unaryMath(Math.floor);
    case 'ceil': return unaryMath(Math.ceil);
    case 'sign': return unaryMath((x) => (x === x ? Math.sign(x) : NaN));
    case 'pow': return mapNum({ ...node, op: 'pow' }, ctx, ev(0), ev(1), Math.pow);
    case 'round': {
      const d = bound[1] ? constInt(ev(1), argNode(1), 'decimals', 0) : 0, p = 10 ** d;
      return unaryMath((x) => Math.round(x * p) / p);
    }
    case 'min': case 'max': {
      const vals = bound.filter((b) => b !== undefined).map((b) => evalExprBound(b));
      if (vals.length < 2) throw err(node, `${name}() needs at least two arguments`);
      const f = name === 'min' ? (x, y) => (x !== x || y !== y ? NaN : Math.min(x, y)) : (x, y) => (x !== x || y !== y ? NaN : Math.max(x, y));
      let acc = vals[0];
      for (let k = 1; k < vals.length; k++) acc = mapNum({ ...node, op: name }, ctx, acc, vals[k], f);
      return acc;
    }
    case 'nz': {
      const v = ev(0), r = bound[1] ? ev(1) : 0;
      if (isScalarNum(v) && isScalarNum(r)) return num(v) === num(v) ? v : num(r);
      return mapNum({ ...node, op: 'nz' }, ctx, v, r, (x, y) => (x === x ? x : y));
    }
    case 'na': {
      const v = ev(0);
      if (isScalarNum(v)) return num(v) !== num(v);
      const s = toSeries(v, ctx, argNode(0)); charge(ctx, n, node);
      return s.map((x) => B(x !== x));
    }
    case 'input': case 'input.int': case 'input.float': case 'input.bool': case 'input.source': {
      const title = constStr(ev(0), argNode(0), 'input title');
      const def = ev(1);
      let type;
      if (name === 'input.source') type = 'source';
      else if (name === 'input.bool' || typeof def === 'boolean') type = 'bool';
      else if (name === 'input.int') type = 'int';
      else if (name === 'input.float') type = 'float';
      else if (typeof def === 'string') type = 'source';
      else type = Number.isInteger(def) ? 'int' : 'float';
      const key = slug(title, ctx.inputKeys);
      const inp = { key, label: title, type, default: def };
      if (type === 'source') {
        if (!L.SOURCES.includes(def)) throw err(argNode(1), `source must be one of ${L.SOURCES.join(', ')}`);
        inp.options = L.SOURCES;
      } else if (type === 'bool') {
        if (typeof def !== 'boolean') throw err(argNode(1), 'default must be true or false');
      } else {
        if (!isScalarNum(def) || !Number.isFinite(num(def))) throw err(argNode(1), 'default must be a number');
        if (bound[2]) inp.min = constNum(ev(2), argNode(2), 'min');
        if (bound[3]) inp.max = constNum(ev(3), argNode(3), 'max');
        inp.step = type === 'int' ? 1 : 0.1;
      }
      ctx.inputs.push(inp);
      let v = Object.prototype.hasOwnProperty.call(ctx.inputValues, key) ? ctx.inputValues[key] : def;
      if (type === 'int' || type === 'float') {
        v = Number(v); if (!Number.isFinite(v)) v = def;
        if (type === 'int') v = Math.round(v);
        if (inp.min !== undefined) v = Math.max(inp.min, v);
        if (inp.max !== undefined) v = Math.min(inp.max, v);
        return v;
      }
      if (type === 'bool') return Boolean(v);
      if (!L.SOURCES.includes(v)) v = def;
      return source(ctx, v);
    }
    case 'plot': case 'histogram': case 'area': {
      const v = ev(0);
      const s = toSeries(v, ctx, argNode(0));
      const title = bound[1] ? constStr(ev(1), argNode(1), 'title') : `Plot ${ctx.plots.length + 1}`;
      const { color, colors } = colorArg(ev(2), argNode(2), ctx);
      const lw = name === 'plot' && bound[3] ? constNum(ev(3), argNode(3), 'linewidth') : 1.5;
      const key = `p${ctx.plots.length}`;
      ctx.plots.push({ key, title, type: name === 'plot' ? 'line' : name, color: color || PALETTE[ctx.plots.length % PALETTE.length], lineWidth: lw, values: s, colors });
      return new PlotRef(key);
    }
    case 'hline': {
      const value = constNum(ev(0), argNode(0), 'hline value');
      const { color } = colorArg(ev(1), argNode(1), ctx);
      const title = bound[2] ? constStr(ev(2), argNode(2), 'title') : '';
      ctx.levels.push({ value, color: color || '#8a8f98', title });
      return NaN;
    }
    case 'fill': {
      const a = ev(0), b = ev(1);
      if (!(a instanceof PlotRef) || !(b instanceof PlotRef)) throw err(node, 'fill() needs two plots, e.g. p1 = plot(...), p2 = plot(...), fill(p1, p2)');
      const { color } = colorArg(ev(2), argNode(2), ctx);
      ctx.fills.push({ from: a.key, to: b.key, color: color || 'rgba(124,92,255,0.12)' });
      return NaN;
    }
    case 'barcolor': case 'bgcolor': {
      const v = ev(0);
      let arr;
      if (typeof v === 'string') arr = new Array(n).fill(v);
      else if (isStrSeries(v)) arr = v.map((c) => c || null);
      else if (isScalarNum(v) && num(v) !== num(v)) arr = new Array(n).fill(null);
      else throw err(argNode(0), `${name}() needs a colour or a colour series (cond ? "#hex" : na)`);
      charge(ctx, n, node);
      const prev = ctx[name];
      ctx[name] = prev ? prev.map((c, i) => arr[i] || c) : arr;
      return NaN;
    }
    case 'signal': {
      const c = toSeries(ev(0), ctx, argNode(0));
      const kind = bound[1] ? constStr(ev(1), argNode(1), 'kind') : 'buy';
      if (!['buy', 'sell', 'high', 'low'].includes(kind)) throw err(argNode(1), 'kind must be "buy", "sell", "high" or "low"');
      const text = bound[2] ? constStr(ev(2), argNode(2), 'text') : '';
      charge(ctx, n, node);
      const up = kind === 'buy' || kind === 'low';
      for (let i = 0; i < n; i++) if (truthy(c[i])) ctx.markers.push({ i, price: up ? bars.low[i] : bars.high[i], kind, text, confirmedAt: i });
      return NaN;
    }
    case 'alert': {
      const c = toSeries(ev(0), ctx, argNode(0));
      const message = bound[1] ? constStr(ev(1), argNode(1), 'message') : 'Alert';
      const hits = [];
      for (let i = 0; i < n; i++) if (truthy(c[i])) hits.push(i);
      ctx.alerts.push({ message, line: node.line, bars: hits, lastBar: n > 0 && truthy(c[n - 1]) });
      return NaN;
    }
    case 'log': {
      const v = ev(0);
      const label = bound[1] ? constStr(ev(1), argNode(1), 'label') : null;
      let value, series = null;
      if (isSeries(v)) { value = n ? v[n - 1] : NaN; series = v; }
      else if (isStrSeries(v)) value = n ? v[n - 1] : null;
      else if (v instanceof Tuple) value = Object.fromEntries(Object.entries(v.fields).map(([k, s]) => [k, isSeries(s) && n ? s[n - 1] : s]));
      else value = isScalarNum(v) ? num(v) : v;
      ctx.logs.push({ line: node.line, col: node.col, label, value, series });
      return v;
    }
    case 'strategy.entry': {
      const id = constStr(ev(0), argNode(0), 'entry id');
      const dir = constStr(ev(1), argNode(1), 'direction');
      if (dir !== 'long' && dir !== 'short') throw err(argNode(1), 'direction must be "long" or "short"');
      const prev = ctx.entries.get(id);
      if (prev && prev !== dir) throw err(node, `entry "${id}" is already used for ${prev}`);
      ctx.entries.set(id, dir);
      const c = toSeries(ev(2), ctx, argNode(2));
      const st = ensureStrategy(ctx);
      const tgt = dir === 'long' ? st.entryLong : st.entryShort;
      charge(ctx, n, node);
      for (let i = 0; i < n; i++) if (truthy(c[i])) tgt[i] = 1;
      st.entries.push({ id, direction: dir });
      return NaN;
    }
    case 'strategy.close': {
      const id = constStr(ev(0), argNode(0), 'entry id');
      const dir = ctx.entries.get(id);
      if (!dir) throw err(argNode(0), `strategy.close: no strategy.entry with id "${id}" above this line`);
      const c = toSeries(ev(1), ctx, argNode(1));
      const st = ensureStrategy(ctx);
      const tgt = dir === 'long' ? st.exitLong : st.exitShort;
      charge(ctx, n, node);
      for (let i = 0; i < n; i++) if (truthy(c[i])) tgt[i] = 1;
      return NaN;
    }
    default: throw err(node, `unknown function "${name}"`);
  }
  function evalExprBound(b) { return ev(bound.indexOf(b)); }
}

function ensureStrategy(ctx) {
  if (!ctx.strategy) {
    const n = ctx.n;
    ctx.strategy = { entryLong: new Uint8Array(n), exitLong: new Uint8Array(n), entryShort: new Uint8Array(n), exitShort: new Uint8Array(n), entries: [] };
  }
  return ctx.strategy;
}

// ------------------------------------------------------------------ chart indicator definition

/**
 * Build a chart indicator definition (CONTRACT.md shape) from source. calc() re-runs the interpreter
 * synchronously on the main thread with the same operation budget.
 */
export function scriptToIndicatorDef(source, opts = {}) {
  const c = compileScript(source, opts);
  const ast = c.ast;
  const id = opts.id || 'mws_script_' + hashStr(source);
  return {
    id, name: c.meta.name, short: c.meta.name, overlay: c.meta.overlay, group: 'Scripts', script: true,
    inputs: c.inputs.map((i) => ({ ...i })),
    plots: c.plots.map((p) => ({ key: p.key, title: p.title, type: p.type, color: p.color, lineWidth: p.lineWidth })),
    levels: c.levels.map((l) => ({ value: l.value, color: l.color })),
    fills: c.fills,
    notes: 'MWS Script, evaluated in the browser on the chart bars (non-repainting unless the script uses future-looking logic, which the language does not allow).',
    calc(bars, inputs) {
      const r = execute(ast, bars, { inputs, budget: opts.budget });
      const plots = {}, colors = {};
      for (const p of r.plots) { plots[p.key] = p.values; if (p.colors) colors[p.key] = p.colors; }
      const out = { plots, markers: r.markers };
      if (Object.keys(colors).length) out.colors = colors;
      if (r.bgcolor) out.bgcolor = r.bgcolor;
      if (r.barcolor) out.barcolor = r.barcolor;
      return out;
    },
  };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
