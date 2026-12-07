// Strategy model shared by the builder and tester: rule trees in the shared rule format plus risk settings.
import { countConditions, cleanRule, ruleTimeframes, describeRule } from './rules.js';

export const SIDES = [['entryLong', 'Entry long'], ['exitLong', 'Exit long'], ['entryShort', 'Entry short'], ['exitShort', 'Exit short']];

export function emptyStrategy(name = 'Untitled strategy') {
  return {
    v: 1, name,
    entryLong: { all: [] }, exitLong: { all: [] }, entryShort: { all: [] }, exitShort: { all: [] },
    stop: { type: 'none', value: 2, atrLength: 14 },
    target: { type: 'none', value: 2 },
    trail: { type: 'none', value: 2, atrLength: 14 },
    timeExit: 0,
    sizing: { mode: 'fixed_qty', qty: 1, pct: 100, risk: 1000 },
  };
}

/** The one-click example: RSI crosses above 50 AND EMA 9 > EMA 21 AND volume > 20-period average volume -> buy. */
export function exampleStrategy() {
  const s = emptyStrategy('RSI 50 cross + EMA trend + volume');
  s.entryLong = { all: [
    { left: { ind: 'rsi', params: { length: 14 } }, op: 'crosses_above', right: 50 },
    { left: { ind: 'ema', params: { length: 9 } }, op: '>', right: { ind: 'ema', params: { length: 21 } } },
    { left: { ind: 'volume' }, op: '>', right: { ind: 'volume_sma', params: { length: 20 } } },
  ] };
  s.exitLong = { any: [{ left: { ind: 'ema', params: { length: 9 } }, op: 'crosses_below', right: { ind: 'ema', params: { length: 21 } } }] };
  s.stop = { type: 'atr', value: 2, atrLength: 14 };
  s.target = { type: 'r', value: 2 };
  return s;
}

export function direction(s) {
  const L = countConditions(s.entryLong) > 0, S = countConditions(s.entryShort) > 0;
  return L && S ? 'both' : S ? 'short' : 'long';
}

export function strategyTimeframes(s) {
  const set = new Set();
  for (const [k] of SIDES) ruleTimeframes(s[k], set);
  return [...set];
}

/** Validate an imported object; returns a normalised strategy or throws. */
export function normaliseStrategy(o) {
  if (!o || typeof o !== 'object') throw new Error('not a strategy object');
  const s = { ...emptyStrategy(o.name || 'Imported strategy'), ...o };
  for (const [k] of SIDES) {
    const t = s[k];
    if (t == null) { s[k] = { all: [] }; continue; }
    if (!(Array.isArray(t.all) || Array.isArray(t.any) || t.op)) throw new Error(`${k} is not a rule tree`);
    if (t.op) s[k] = { all: [t] };
  }
  return s;
}

export function exportable(s, baseTf = null) {
  const o = JSON.parse(JSON.stringify(s));
  for (const [k] of SIDES) o[k] = cleanRule(o[k], baseTf);
  return o;
}

export function summary(s) {
  return SIDES.filter(([k]) => countConditions(s[k]) > 0).map(([k, label]) => `${label}: ${describeRule(s[k])}`);
}
