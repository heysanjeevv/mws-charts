// Pine Script built-in functions and variables for MWS Charts (stateless and stateful).
// Function descriptor: { p: [param names] | null (varargs), f(R, st, ...args), st?: true (needs call-site state) }.
// Variable descriptor: { c: constant } | { at(R, i) } (series known for every bar; history = at(R, i - k)).

import * as TA from './ta.js';
import {
  Tuple, PArray, PMap, PObj, EnumVal, Label, Line, Box, Table, Linefill, ChartPoint,
  isNa, truthy, parseColor, makeColor, colorNew, colorTransp, NAMED_COLORS, typeOfValue,
} from './values.js';

export class PineRuntimeError extends Error { constructor(msg) { super(msg); this.name = 'PineRuntimeError'; this.rawMessage = msg; } }
const rtErr = (m) => { throw new PineRuntimeError(m); };
const num = (x) => (x === true ? 1 : x === false ? 0 : x == null ? NaN : x);
const NaN_ = NaN;

// ---------------------------------------------------------------- number / string formatting
function groupThousands(s) { const [a, b] = s.split('.'); const g = a.replace(/\B(?=(\d{3})+(?!\d))/g, ','); return b != null ? g + '.' + b : g; }
export function fmtPattern(v, pat) {
  // '#.##', '0.00', '#,##0.0#', '#%' ...
  const pct = pat.includes('%');
  if (pct) v *= 100;
  const core = pat.replace(/[^#0.,]/g, '');
  const [ip, dp = ''] = core.split('.');
  const minD = (dp.match(/0/g) || []).length, maxD = dp.length;
  let s = v.toFixed(maxD);
  if (maxD > minD) { s = s.replace(/0+$/, (z) => z.slice(0, Math.max(0, z.length - (maxD - minD)))); s = s.replace(/\.$/, ''); }
  if (minD > 0 && !s.includes('.')) s += '.' + '0'.repeat(minD);
  if (ip.includes(',')) s = groupThousands(s);
  const prefix = pat.slice(0, pat.search(/[#0.,]/) < 0 ? 0 : pat.search(/[#0.,]/));
  const suffix = pat.slice(pat.length - (pat.split('').reverse().join('').search(/[#0.,]/) < 0 ? 0 : pat.split('').reverse().join('').search(/[#0.,]/)));
  return prefix.replace(/'/g, '') + s + suffix.replace(/'/g, '');
}
function fmtVolume(v) {
  const a = Math.abs(v);
  const f = (x, s) => (Math.round(x * 1000) / 1000).toString() + s;
  if (a >= 1e9) return f(v / 1e9, 'B'); if (a >= 1e6) return f(v / 1e6, 'M'); if (a >= 1e3) return f(v / 1e3, 'K');
  return String(Math.round(v * 1000) / 1000);
}
export function decimalsOf(tick) { if (!(tick > 0)) return 2; const s = String(tick); if (s.includes('e-')) return Number(s.split('e-')[1]); const d = s.split('.')[1]; return d ? d.length : 0; }
export function toStr(R, v, format) {
  if (v === undefined) return 'NaN';
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof EnumVal) return v.title;
  if (v instanceof PArray) return '[' + v.a.map((x) => toStr(R, x)).join(', ') + ']';
  if (v == null) return 'NaN';
  if (typeof v !== 'number') return String(v);
  if (v !== v) return 'NaN';
  if (format != null && format !== '' && !isNa(format)) {
    if (format === 'mintick') return v.toFixed(decimalsOf(R.sym.mintick));
    if (format === 'percent') return v.toFixed(2) + '%';
    if (format === 'volume') return fmtVolume(v);
    if (format === 'price' || format === 'inherit') return v.toFixed(R.precision ?? decimalsOf(R.sym.mintick));
    return fmtPattern(v, String(format));
  }
  if (Number.isInteger(v)) return String(v);
  return String(Math.round(v * 1e8) / 1e8);
}
function fmtArg(R, v, kind, style) {
  if (kind === 'number') {
    const x = num(v);
    if (x !== x) return 'NaN';
    if (!style) return groupThousands(String(Math.round(x * 1000) / 1000));
    if (style === 'integer') return groupThousands(String(Math.round(x)));
    if (style === 'percent') return groupThousands(String(Math.round(x * 100))) + '%';
    if (style === 'currency') return groupThousands(x.toFixed(2));
    return fmtPattern(x, style);
  }
  if (kind === 'date' || kind === 'time') return formatTime(R, num(v), style || (kind === 'date' ? 'yyyy-MM-dd' : 'HH:mm:ss'));
  return toStr(R, v);
}
export function strFormat(R, fmt, args) {
  let out = '', i = 0;
  const s = String(fmt);
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'") { // quoted literal
      const j = s.indexOf("'", i + 1);
      if (j === i + 1) { out += "'"; i += 2; continue; }
      if (j < 0) { out += s.slice(i + 1); break; }
      out += s.slice(i + 1, j); i = j + 1; continue;
    }
    if (ch === '{') {
      const j = s.indexOf('}', i);
      if (j < 0) { out += s.slice(i); break; }
      const parts = s.slice(i + 1, j).split(',').map((x) => x.trim());
      const k = parseInt(parts[0], 10);
      const v = args[k];
      out += Number.isNaN(k) ? '' : fmtArg(R, v, parts[1] || (typeof v === 'number' ? 'number' : ''), parts[2]);
      i = j + 1; continue;
    }
    out += ch; i++;
  }
  return out;
}

// ---------------------------------------------------------------- time
const DAY = 86400;
export function tparts(ms, off) {
  const d = new Date(ms + off * 1000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay() + 1, ms: d.getUTCMilliseconds() };
}
export function tzOffset(R, tz) {
  if (tz == null || tz === '' || isNa(tz)) return R.tzOff;
  const s = String(tz).trim();
  let m = /^(?:UTC|GMT)\s*([+-])?\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(s);
  if (m) return (m[1] === '-' ? -1 : 1) * ((+m[2] || 0) * 3600 + (+m[3] || 0) * 60);
  if (/^(UTC|GMT|Etc\/UTC)$/i.test(s)) return 0;
  if (/Kolkata|Calcutta/i.test(s)) return 19800;
  if (s === 'syminfo.timezone') return R.tzOff;
  // other IANA zones: use the browser's Intl (DST aware) when available
  try {
    const dt = new Date(R.time[R.i] * 1000);
    const f = new Intl.DateTimeFormat('en-US', { timeZone: s, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    const p = Object.fromEntries(f.formatToParts(dt).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return Math.round((asUtc - dt.getTime()) / 1000);
  } catch { rtErr(`unknown timezone "${s}"`); }
  return 0;
}
export function formatTime(R, ms, fmt = "yyyy-MM-dd'T'HH:mm:ssZ", tz) {
  if (ms !== ms) return 'NaN';
  const off = tzOffset(R, tz);
  const p = tparts(ms, off);
  const pad = (x, k = 2) => String(x).padStart(k, '0');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const zs = (off >= 0 ? '+' : '-') + pad(Math.floor(Math.abs(off) / 3600)) + pad(Math.floor(Math.abs(off) % 3600 / 60));
  return String(fmt).replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|hh|h|mm|m|ss|s|SSS|EEEE|EEE|a|Z/g, (t, lit) => {
    if (lit !== undefined) return lit;
    switch (t) {
      case 'yyyy': return String(p.y); case 'yy': return String(p.y).slice(2);
      case 'MMMM': case 'MMM': return MON[p.mo - 1]; case 'MM': return pad(p.mo); case 'M': return String(p.mo);
      case 'dd': return pad(p.d); case 'd': return String(p.d);
      case 'HH': return pad(p.h); case 'H': return String(p.h);
      case 'hh': return pad(((p.h + 11) % 12) + 1); case 'h': return String(((p.h + 11) % 12) + 1);
      case 'mm': return pad(p.mi); case 'm': return String(p.mi);
      case 'ss': return pad(p.s); case 's': return String(p.s); case 'SSS': return pad(p.ms, 3);
      case 'EEEE': case 'EEE': return DOW[p.dow - 1]; case 'a': return p.h < 12 ? 'AM' : 'PM'; case 'Z': return zs;
      default: return t;
    }
  });
}
function timestampFn(R, ...a) {
  // timestamp(dateString) | timestamp(y, m, d, h, mi, s) | timestamp(tz, y, m, d, h, mi, s)
  if (a.length === 1 && typeof a[0] === 'string') {
    const s = a[0].trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2}|GMT[+-]\d+|UTC[+-]?\d*)?$/i.exec(s);
    if (m) {
      const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
      let off = R.tzOff;
      if (m[7]) off = /^Z$/i.test(m[7]) ? 0 : /^[+-]/.test(m[7]) ? (m[7][0] === '-' ? -1 : 1) * (parseInt(m[7].slice(1, 3), 10) * 3600 + parseInt(m[7].replace(':', '').slice(3, 5) || '0', 10) * 60) : tzOffset(R, m[7]);
      return base - off * 1000;
    }
    const t = Date.parse(s);
    if (t === t) return t;
    rtErr(`timestamp(): cannot parse "${s}"`);
  }
  let tz = null;
  if (typeof a[0] === 'string') tz = a.shift();
  const [y, mo, d, h = 0, mi = 0, s = 0] = a.map(num);
  if ([y, mo, d].some((x) => x !== x)) return NaN_;
  return Date.UTC(y, mo - 1, d, h, mi, s) - tzOffset(R, tz) * 1000;
}
// session "0915-1530" or "0915-1530:23456" -> is the bar inside?
export function inSession(R, ms, sess, tz) {
  if (sess == null || sess === '' || isNa(sess)) return true;
  const off = tzOffset(R, tz);
  const p = tparts(ms, off);
  const mins = p.h * 60 + p.mi;
  for (const part of String(sess).split(',')) {
    const m = /^\s*(\d{2})(\d{2})-(\d{2})(\d{2})(?::(\d+))?\s*$/.exec(part);
    if (!m) { if (/^(24x7|regular|extended)$/i.test(part.trim())) return true; rtErr(`bad session "${sess}" (expected HHMM-HHMM or HHMM-HHMM:1234567)`); }
    const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
    if (m[5] && !m[5].includes(String(p.dow))) continue;
    if (a <= b ? mins >= a && mins < b : mins >= a || mins < b) return true;
  }
  return false;
}

// ---------------------------------------------------------------- timeframes
export function appTf(pineTf, R) {
  // Pine timeframe string -> app tf ('5m', '1H', '1D', '1W', '1M', '15s')
  if (pineTf == null || pineTf === '' || isNa(pineTf)) return R.tf;
  const s = String(pineTf).trim().toUpperCase();
  let m;
  if ((m = /^(\d*)S$/.exec(s))) return (m[1] || '1') + 's';
  if ((m = /^(\d+)$/.exec(s))) { const n = +m[1]; return n % 60 === 0 ? n / 60 + 'H' : n + 'm'; }
  if ((m = /^(\d*)([DWM])$/.exec(s))) return (m[1] || '1') + m[2];
  if ((m = /^(\d+)H$/.exec(s))) return m[1] + 'H';
  if ((m = /^(\d+)MIN$/.exec(s))) return m[1] + 'm';
  rtErr(`unknown timeframe "${pineTf}"`);
}
const UNIT = { s: 1, m: 60, H: 3600, D: 86400, W: 604800, M: 2592000 };
export const tfSec = (tf) => parseInt(tf, 10) * UNIT[String(tf).slice(-1)];
export function pineTf(app, version) {
  const n = parseInt(app, 10), u = String(app).slice(-1);
  if (u === 's') return n + 'S';
  if (u === 'm') return String(n);
  if (u === 'H') return String(n * 60);
  return version >= 6 || n > 1 ? n + u : u;
}

// IST-anchored bucket key of a timeframe (used by timeframe.change and request.security)
export function bucketKey(R, t, tf) {
  const n = parseInt(tf, 10), u = String(tf).slice(-1);
  const off = R.tzOff, L = t + off;
  if (u === 's') return Math.floor(t / n);
  if (u === 'm' || u === 'H') {
    const step = n * (u === 'm' ? 60 : 3600);
    const day0 = Math.floor(L / DAY) * DAY, anchor = day0 + (R.sessionOpenMin || 0) * 60;
    const a = L < anchor ? anchor - DAY : anchor;
    return a + Math.floor((L - a) / step) * step;
  }
  const d = new Date(L * 1000);
  if (u === 'D') return Math.floor(Math.floor(L / DAY) / n);
  if (u === 'W') { const dow = (d.getUTCDay() + 6) % 7; const mon = Math.floor(L / DAY) - dow; return Math.floor((mon - 4) / (7 * n)); }
  const idx = d.getUTCFullYear() * 12 + d.getUTCMonth();
  return Math.floor(idx / n);
}

// ---------------------------------------------------------------- arrays
const arr = (a, fn) => { if (!(a instanceof PArray)) rtErr(`${fn}: the first argument must be an array${isNa(a) ? ' (it is na)' : ''}`); return a.a; };
const idx = (A, i, fn, allowEnd = false) => {
  i = Math.trunc(num(i));
  if (i < 0 && i >= -A.length) i += A.length;
  if (!(i >= 0 && (allowEnd ? i <= A.length : i < A.length))) rtErr(`${fn}: index ${i} is out of bounds, array size is ${A.length}`);
  return i;
};
const nums = (A) => A.map(num).filter((x) => x === x);
const MAX_ARRAY = 100000;
const grow = (A, fn) => { if (A.length >= MAX_ARRAY) rtErr(`${fn}: arrays are limited to ${MAX_ARRAY} elements`); };
function sortNum(A, desc) { return A.sort((x, y) => { const a = num(x), b = num(y); if (a !== a) return 1; if (b !== b) return -1; return desc ? b - a : a - b; }); }
function newArray(type, size = 0, init = NaN_) { size = Math.trunc(num(size)) || 0; if (size > MAX_ARRAY) rtErr(`array.new: size ${size} is above the ${MAX_ARRAY} limit`); return new PArray(type, Array.from({ length: Math.max(0, size) }, () => init)); }
function median(A) { const s = sortNum(nums(A).slice()); const n = s.length; if (!n) return NaN_; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
function variance(A, biased = true) { const s = nums(A); const n = s.length; if (!n) return NaN_; const m = s.reduce((x, y) => x + y, 0) / n; return s.reduce((x, y) => x + (y - m) ** 2, 0) / (biased || n < 2 ? n : n - 1); }

const ARRAY = {
  new: { p: ['size', 'initial_value'], f: (R, st, size, init, gen) => newArray(gen, size, init) },
  from: { p: null, f: (R, st, ...xs) => new PArray(typeOfValue(xs[0]), xs) },
  copy: { p: ['id'], f: (R, st, a) => new PArray(a.type, arr(a, 'array.copy').slice()) },
  size: { p: ['id'], f: (R, st, a) => arr(a, 'array.size').length },
  get: { p: ['id', 'index'], f: (R, st, a, i) => { const A = arr(a, 'array.get'); return A[idx(A, i, 'array.get')]; } },
  set: { p: ['id', 'index', 'value'], f: (R, st, a, i, v) => { const A = arr(a, 'array.set'); A[idx(A, i, 'array.set')] = v; } },
  push: { p: ['id', 'value'], f: (R, st, a, v) => { const A = arr(a, 'array.push'); grow(A, 'array.push'); A.push(v); } },
  pop: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.pop'); if (!A.length) rtErr('array.pop: the array is empty'); return A.pop(); } },
  shift: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.shift'); if (!A.length) rtErr('array.shift: the array is empty'); return A.shift(); } },
  unshift: { p: ['id', 'value'], f: (R, st, a, v) => { const A = arr(a, 'array.unshift'); grow(A, 'array.unshift'); A.unshift(v); } },
  insert: { p: ['id', 'index', 'value'], f: (R, st, a, i, v) => { const A = arr(a, 'array.insert'); grow(A, 'array.insert'); A.splice(idx(A, i, 'array.insert', true), 0, v); } },
  remove: { p: ['id', 'index'], f: (R, st, a, i) => { const A = arr(a, 'array.remove'); return A.splice(idx(A, i, 'array.remove'), 1)[0]; } },
  clear: { p: ['id'], f: (R, st, a) => { arr(a, 'array.clear').length = 0; } },
  concat: { p: ['id1', 'id2'], f: (R, st, a, b) => { const A = arr(a, 'array.concat'); A.push(...arr(b, 'array.concat')); return a; } },
  slice: { p: ['id', 'index_from', 'index_to'], f: (R, st, a, i, j) => { const A = arr(a, 'array.slice'); return new PArray(a.type, A.slice(idx(A, i, 'array.slice', true), idx(A, j, 'array.slice', true))); } },
  reverse: { p: ['id'], f: (R, st, a) => { arr(a, 'array.reverse').reverse(); } },
  sort: { p: ['id', 'order'], f: (R, st, a, o) => { const A = arr(a, 'array.sort'); if (a.type === 'string') { A.sort(); if (o === 'descending') A.reverse(); } else sortNum(A, o === 'descending'); } },
  sort_indices: { p: ['id', 'order'], f: (R, st, a, o) => { const A = arr(a, 'array.sort_indices'); const ix = A.map((_, k) => k); ix.sort((x, y) => (o === 'descending' ? num(A[y]) - num(A[x]) : num(A[x]) - num(A[y]))); return new PArray('int', ix); } },
  includes: { p: ['id', 'value'], f: (R, st, a, v) => arr(a, 'array.includes').some((x) => x === v || (isNa(x) && isNa(v))) },
  indexof: { p: ['id', 'value'], f: (R, st, a, v) => arr(a, 'array.indexof').findIndex((x) => x === v) },
  lastindexof: { p: ['id', 'value'], f: (R, st, a, v) => { const A = arr(a, 'array.lastindexof'); for (let k = A.length - 1; k >= 0; k--) if (A[k] === v) return k; return -1; } },
  sum: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.sum'); if (!A.length) return NaN_; let s = 0; for (const x of A) s += num(x); return s; } },
  avg: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.avg'); if (!A.length) return NaN_; let s = 0; for (const x of A) s += num(x); return s / A.length; } },
  min: { p: ['id', 'nth'], f: (R, st, a, nth = 0) => { const s = sortNum(nums(arr(a, 'array.min')).slice()); return s.length > nth ? s[nth] : NaN_; } },
  max: { p: ['id', 'nth'], f: (R, st, a, nth = 0) => { const s = sortNum(nums(arr(a, 'array.max')).slice(), true); return s.length > nth ? s[nth] : NaN_; } },
  median: { p: ['id'], f: (R, st, a) => median(arr(a, 'array.median')) },
  mode: { p: ['id'], f: (R, st, a) => { const c = new Map(); for (const x of nums(arr(a, 'array.mode'))) c.set(x, (c.get(x) || 0) + 1); let b = NaN_, bc = 0; for (const [v, k] of c) if (k > bc || (k === bc && v < b)) { b = v; bc = k; } return b; } },
  stdev: { p: ['id', 'biased'], f: (R, st, a, b = true) => Math.sqrt(variance(arr(a, 'array.stdev'), b)) },
  variance: { p: ['id', 'biased'], f: (R, st, a, b = true) => variance(arr(a, 'array.variance'), b) },
  range: { p: ['id'], f: (R, st, a) => { const s = nums(arr(a, 'array.range')); return s.length ? Math.max(...s) - Math.min(...s) : NaN_; } },
  abs: { p: ['id'], f: (R, st, a) => new PArray(a.type, arr(a, 'array.abs').map((x) => Math.abs(num(x)))) },
  fill: { p: ['id', 'value', 'index_from', 'index_to'], f: (R, st, a, v, i = 0, j) => { const A = arr(a, 'array.fill'); A.fill(v, i, j === undefined ? A.length : j); } },
  join: { p: ['id', 'separator'], f: (R, st, a, sep = '') => arr(a, 'array.join').map((x) => toStr(R, x)).join(sep) },
  first: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.first'); if (!A.length) rtErr('array.first: the array is empty'); return A[0]; } },
  last: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.last'); if (!A.length) rtErr('array.last: the array is empty'); return A[A.length - 1]; } },
  every: { p: ['id'], f: (R, st, a) => arr(a, 'array.every').every(truthy) },
  some: { p: ['id'], f: (R, st, a) => arr(a, 'array.some').some(truthy) },
  binary_search: { p: ['id', 'val'], f: (R, st, a, v) => { const A = arr(a, 'array.binary_search'); let lo = 0, hi = A.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (A[m] === v) return m; if (A[m] < v) lo = m + 1; else hi = m - 1; } return -1; } },
  binary_search_leftmost: { p: ['id', 'val'], f: (R, st, a, v) => { const A = arr(a, 'array.binary_search_leftmost'); let lo = 0, hi = A.length; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] < v) lo = m + 1; else hi = m; } return A[lo] === v ? lo : lo - 1; } },
  binary_search_rightmost: { p: ['id', 'val'], f: (R, st, a, v) => { const A = arr(a, 'array.binary_search_rightmost'); let lo = 0, hi = A.length; while (lo < hi) { const m = (lo + hi) >> 1; if (A[m] <= v) lo = m + 1; else hi = m; } return lo; } },
  percentrank: { p: ['id', 'index'], f: (R, st, a, i) => { const A = arr(a, 'array.percentrank'); const v = A[idx(A, i, 'array.percentrank')]; let c = 0; for (let k = 0; k < A.length; k++) if (k !== i && A[k] <= v) c++; return A.length > 1 ? c / (A.length - 1) * 100 : NaN_; } },
  percentile_nearest_rank: { p: ['id', 'percentage'], f: (R, st, a, p) => { const s = sortNum(nums(arr(a, 'array.percentile_nearest_rank')).slice()); if (!s.length) return NaN_; const k = Math.max(1, Math.ceil(p / 100 * s.length)); return s[Math.min(s.length, k) - 1]; } },
  percentile_linear_interpolation: { p: ['id', 'percentage'], f: (R, st, a, p) => { const s = sortNum(nums(arr(a, 'array.percentile_linear_interpolation')).slice()); const n = s.length; if (!n) return NaN_; const r = p / 100 * (n - 1); const lo = Math.floor(r), hi = Math.ceil(r); return s[lo] + (s[hi] - s[lo]) * (r - lo); } },
  covariance: { p: ['id1', 'id2', 'biased'], f: (R, st, a, b, biased = true) => { const A = arr(a, 'array.covariance').map(num), B = arr(b, 'array.covariance').map(num); const n = Math.min(A.length, B.length); if (!n) return NaN_; const ma = A.reduce((x, y) => x + y, 0) / n, mb = B.reduce((x, y) => x + y, 0) / n; let s = 0; for (let k = 0; k < n; k++) s += (A[k] - ma) * (B[k] - mb); return s / (biased || n < 2 ? n : n - 1); } },
  standardize: { p: ['id'], f: (R, st, a) => { const A = arr(a, 'array.standardize').map(num); const m = A.reduce((x, y) => x + y, 0) / A.length; const sd = Math.sqrt(variance(A)); return new PArray('float', A.map((x) => (x - m) / sd)); } },
};
for (const t of ['float', 'int', 'bool', 'string', 'color', 'line', 'label', 'box', 'table', 'linefill']) ARRAY['new_' + t] = { p: ['size', 'initial_value'], f: (R, st, size, init) => newArray(t, size, init === undefined ? (t === 'bool' ? false : NaN_) : init) };

// ---------------------------------------------------------------- maps
const mp = (m, fn) => { if (!(m instanceof PMap)) rtErr(`${fn}: the first argument must be a map`); return m.m; };
const MAP = {
  new: { p: [], f: (R, st, gen) => new PMap(gen?.[0], gen?.[1]) },
  put: { p: ['id', 'key', 'value'], f: (R, st, m, k, v) => { const M = mp(m, 'map.put'); const old = M.has(k) ? M.get(k) : NaN_; if (M.size >= 50000 && !M.has(k)) rtErr('map.put: maps are limited to 50,000 keys'); M.set(k, v); return old; } },
  get: { p: ['id', 'key'], f: (R, st, m, k) => { const M = mp(m, 'map.get'); return M.has(k) ? M.get(k) : NaN_; } },
  contains: { p: ['id', 'key'], f: (R, st, m, k) => mp(m, 'map.contains').has(k) },
  remove: { p: ['id', 'key'], f: (R, st, m, k) => { const M = mp(m, 'map.remove'); const old = M.has(k) ? M.get(k) : NaN_; M.delete(k); return old; } },
  keys: { p: ['id'], f: (R, st, m) => new PArray(m.kt, [...mp(m, 'map.keys').keys()]) },
  values: { p: ['id'], f: (R, st, m) => new PArray(m.vt, [...mp(m, 'map.values').values()]) },
  size: { p: ['id'], f: (R, st, m) => mp(m, 'map.size').size },
  clear: { p: ['id'], f: (R, st, m) => { mp(m, 'map.clear').clear(); } },
  copy: { p: ['id'], f: (R, st, m) => { const c = new PMap(m.kt, m.vt); c.m = new Map(mp(m, 'map.copy')); return c; } },
  put_all: { p: ['id', 'id2'], f: (R, st, m, m2) => { const M = mp(m, 'map.put_all'); for (const [k, v] of mp(m2, 'map.put_all')) M.set(k, v); } },
};

// ---------------------------------------------------------------- drawings
function register(R, list, obj, max) {
  if (R.mode !== 'main') return obj;
  list.push(obj);
  while (list.length > max) { const o = list.shift(); o.deleted = true; }
  return obj;
}
const xPt = (p) => (p instanceof ChartPoint ? p : null);
const del = (o) => { if (o && !isNa(o)) { o.deleted = true; } };
const removeFrom = (R, list, o) => { if (!o || isNa(o)) return; o.deleted = true; const k = list.indexOf(o); if (k >= 0) list.splice(k, 1); };
const need = (o, kind) => { if (isNa(o)) rtErr(`${kind}: the object is na`); return o; };
const pointX = (p, xloc) => (xloc === 'bt' ? p.time : p.index);

const LABEL = {
  new: { p: ['x', 'y', 'text', 'xloc', 'yloc', 'color', 'style', 'textcolor', 'size', 'textalign', 'tooltip', 'text_font_family', 'force_overlay', 'text_formatting'], f: (R, st, x, y, text, xloc, yloc, color, style, textcolor, size, textalign, tooltip) => {
    const pt = xPt(x);
    if (pt) { [text, xloc, yloc, color, style, textcolor, size, textalign, tooltip] = [y, text, xloc, yloc, color, style, textcolor, size, textalign]; xloc = xloc || 'bi'; x = pointX(pt, xloc); y = pt.price; }
    return register(R, R.draw.labels, new Label({ x: num(x), y: num(y), text: text == null || isNa(text) ? '' : String(text), xloc: xloc || 'bi', yloc: yloc || 'price', color: color === undefined ? '#2196f3' : color, style: style || 'label_down', textcolor: textcolor === undefined ? '#ffffff' : textcolor, size: size || 'normal', textalign: textalign || 'center', tooltip: tooltip ?? '' }), R.lim.labels);
  } },
  delete: { p: ['id'], f: (R, st, o) => removeFrom(R, R.draw.labels, o) },
  copy: { p: ['id'], f: (R, st, o) => register(R, R.draw.labels, new Label({ ...need(o, 'label.copy'), deleted: false }), R.lim.labels) },
  get_x: { p: ['id'], f: (R, st, o) => need(o, 'label.get_x').x },
  get_y: { p: ['id'], f: (R, st, o) => need(o, 'label.get_y').y },
  get_text: { p: ['id'], f: (R, st, o) => need(o, 'label.get_text').text },
  set_xy: { p: ['id', 'x', 'y'], f: (R, st, o, x, y) => { if (!isNa(o)) { o.x = num(x); o.y = num(y); } } },
  set_point: { p: ['id', 'point'], f: (R, st, o, p) => { if (!isNa(o) && p) { o.x = pointX(p, o.xloc); o.y = p.price; } } },
};
for (const [k, prop, conv] of [['x', 'x', num], ['y', 'y', num], ['text', 'text', (v) => (isNa(v) ? '' : String(v))], ['color', 'color'], ['textcolor', 'textcolor'], ['style', 'style'], ['size', 'size'], ['textalign', 'textalign'], ['tooltip', 'tooltip'], ['xloc', 'xloc'], ['yloc', 'yloc'], ['text_font_family', 'font']]) {
  LABEL['set_' + k] = { p: ['id', k], f: (R, st, o, v) => { if (!isNa(o)) o[prop] = conv ? conv(v) : v; } };
}
LABEL.set_xloc = { p: ['id', 'x', 'xloc'], f: (R, st, o, x, xl) => { if (!isNa(o)) { o.x = num(x); o.xloc = xl; } } };

const LINE = {
  new: { p: ['x1', 'y1', 'x2', 'y2', 'xloc', 'extend', 'color', 'style', 'width', 'force_overlay'], f: (R, st, x1, y1, x2, y2, xloc, extend, color, style, width) => {
    const p1 = xPt(x1), p2 = xPt(y1);
    if (p1 && p2) { [xloc, extend, color, style, width] = [x2, y2, xloc, extend, color]; xloc = xloc || 'bi'; x1 = pointX(p1, xloc); y1 = p1.price; x2 = pointX(p2, xloc); y2 = p2.price; }
    return register(R, R.draw.lines, new Line({ x1: num(x1), y1: num(y1), x2: num(x2), y2: num(y2), xloc: xloc || 'bi', extend: extend || 'none', color: color === undefined ? '#2196f3' : color, style: style || 'solid', width: width ?? 1 }), R.lim.lines);
  } },
  delete: { p: ['id'], f: (R, st, o) => removeFrom(R, R.draw.lines, o) },
  copy: { p: ['id'], f: (R, st, o) => register(R, R.draw.lines, new Line({ ...need(o, 'line.copy'), deleted: false }), R.lim.lines) },
  get_x1: { p: ['id'], f: (R, st, o) => need(o, 'line.get_x1').x1 }, get_x2: { p: ['id'], f: (R, st, o) => need(o, 'line.get_x2').x2 },
  get_y1: { p: ['id'], f: (R, st, o) => need(o, 'line.get_y1').y1 }, get_y2: { p: ['id'], f: (R, st, o) => need(o, 'line.get_y2').y2 },
  get_price: { p: ['id', 'x'], f: (R, st, o, x) => { need(o, 'line.get_price'); if (o.x2 === o.x1) return o.y1; return o.y1 + (o.y2 - o.y1) * (num(x) - o.x1) / (o.x2 - o.x1); } },
  set_xy1: { p: ['id', 'x', 'y'], f: (R, st, o, x, y) => { if (!isNa(o)) { o.x1 = num(x); o.y1 = num(y); } } },
  set_xy2: { p: ['id', 'x', 'y'], f: (R, st, o, x, y) => { if (!isNa(o)) { o.x2 = num(x); o.y2 = num(y); } } },
  set_first_point: { p: ['id', 'point'], f: (R, st, o, p) => { if (!isNa(o) && p) { o.x1 = pointX(p, o.xloc); o.y1 = p.price; } } },
  set_second_point: { p: ['id', 'point'], f: (R, st, o, p) => { if (!isNa(o) && p) { o.x2 = pointX(p, o.xloc); o.y2 = p.price; } } },
  set_xloc: { p: ['id', 'x1', 'x2', 'xloc'], f: (R, st, o, a, b, xl) => { if (!isNa(o)) { o.x1 = num(a); o.x2 = num(b); o.xloc = xl; } } },
};
for (const k of ['x1', 'x2', 'y1', 'y2']) LINE['set_' + k] = { p: ['id', k], f: (R, st, o, v) => { if (!isNa(o)) o[k] = num(v); } };
for (const k of ['color', 'style', 'width', 'extend']) LINE['set_' + k] = { p: ['id', k], f: (R, st, o, v) => { if (!isNa(o)) o[k] = v; } };

const BOX = {
  new: { p: ['left', 'top', 'right', 'bottom', 'border_color', 'border_width', 'border_style', 'extend', 'xloc', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap', 'text_font_family', 'force_overlay', 'text_formatting'], f: (R, st, left, top, right, bottom, bc, bw, bs, ext, xloc, bg, text, ts, tc, th, tv) => {
    const p1 = xPt(left), p2 = xPt(top);
    if (p1 && p2) { [bc, bw, bs, ext, xloc, bg, text, ts, tc, th, tv] = [right, bottom, bc, bw, bs, ext, xloc, bg, text, ts, tc]; xloc = xloc || 'bi'; left = pointX(p1, xloc); top = p1.price; right = pointX(p2, xloc); bottom = p2.price; }
    return register(R, R.draw.boxes, new Box({ left: num(left), top: num(top), right: num(right), bottom: num(bottom), border_color: bc === undefined ? '#2196f3' : bc, border_width: bw ?? 1, border_style: bs || 'solid', extend: ext || 'none', xloc: xloc || 'bi', bgcolor: bg === undefined ? '#2196f333' : bg, text: text == null || isNa(text) ? '' : String(text), text_size: ts || 'auto', text_color: tc === undefined ? '#000000' : tc, text_halign: th || 'center', text_valign: tv || 'center' }), R.lim.boxes);
  } },
  delete: { p: ['id'], f: (R, st, o) => removeFrom(R, R.draw.boxes, o) },
  copy: { p: ['id'], f: (R, st, o) => register(R, R.draw.boxes, new Box({ ...need(o, 'box.copy'), deleted: false }), R.lim.boxes) },
  set_lefttop: { p: ['id', 'left', 'top'], f: (R, st, o, l, t) => { if (!isNa(o)) { o.left = num(l); o.top = num(t); } } },
  set_rightbottom: { p: ['id', 'right', 'bottom'], f: (R, st, o, r, b) => { if (!isNa(o)) { o.right = num(r); o.bottom = num(b); } } },
  set_top_left_point: { p: ['id', 'point'], f: (R, st, o, p) => { if (!isNa(o) && p) { o.left = pointX(p, o.xloc); o.top = p.price; } } },
  set_bottom_right_point: { p: ['id', 'point'], f: (R, st, o, p) => { if (!isNa(o) && p) { o.right = pointX(p, o.xloc); o.bottom = p.price; } } },
  set_xloc: { p: ['id', 'left', 'right', 'xloc'], f: (R, st, o, l, r, xl) => { if (!isNa(o)) { o.left = num(l); o.right = num(r); o.xloc = xl; } } },
};
for (const k of ['left', 'top', 'right', 'bottom']) { BOX['set_' + k] = { p: ['id', k], f: (R, st, o, v) => { if (!isNa(o)) o[k] = num(v); } }; BOX['get_' + k] = { p: ['id'], f: (R, st, o) => need(o, 'box.get_' + k)[k] }; }
for (const k of ['border_color', 'border_width', 'border_style', 'extend', 'bgcolor', 'text', 'text_size', 'text_color', 'text_halign', 'text_valign', 'text_wrap', 'text_font_family']) BOX['set_' + k] = { p: ['id', k], f: (R, st, o, v) => { if (!isNa(o)) o[k] = v; } };

const TABLE = {
  new: { p: ['position', 'columns', 'rows', 'bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width', 'force_overlay'], f: (R, st, pos, cols, rows, bg, fc, fw, bc, bw) => {
    const t = new Table({ position: pos || 'top_right', columns: num(cols), rows: num(rows), bgcolor: bg, frame_color: fc, frame_width: fw ?? 0, border_color: bc, border_width: bw ?? 0, merges: [] });
    if (R.mode !== 'main') return t;
    for (const o of R.draw.tables) if (o.position === t.position) o.deleted = true;   // one table per position is shown
    R.draw.tables = R.draw.tables.filter((o) => !o.deleted);
    R.draw.tables.push(t);
    return t;
  } },
  cell: { p: ['table_id', 'column', 'row', 'text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip', 'text_font_family', 'text_formatting'], f: (R, st, t, c, r, text, w, h, tc, th, tv, ts, bg, tip) => {
    if (isNa(t)) return;
    c = num(c); r = num(r);
    if (!(c >= 0 && c < t.columns && r >= 0 && r < t.rows)) rtErr(`table.cell: cell (${c}, ${r}) is outside the ${t.columns}x${t.rows} table`);
    t.cells.set(r * 10000 + c, { text: text == null || isNa(text) ? '' : String(text), width: w ?? 0, height: h ?? 0, text_color: tc === undefined ? '#000000' : tc, text_halign: th || 'center', text_valign: tv || 'center', text_size: ts || 'normal', bgcolor: bg, tooltip: tip });
  } },
  delete: { p: ['table_id'], f: (R, st, t) => removeFrom(R, R.draw.tables, t) },
  clear: { p: ['table_id', 'start_column', 'start_row', 'end_column', 'end_row'], f: (R, st, t, c0 = 0, r0 = 0, c1, r1) => { if (isNa(t)) return; c1 = c1 ?? c0; r1 = r1 ?? r0; for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) t.cells.delete(r * 10000 + c); } },
  merge_cells: { p: ['table_id', 'start_column', 'start_row', 'end_column', 'end_row'], f: (R, st, t, c0, r0, c1, r1) => { if (!isNa(t)) t.merges.push([c0, r0, c1, r1]); } },
};
for (const k of ['text', 'width', 'height', 'text_color', 'text_halign', 'text_valign', 'text_size', 'bgcolor', 'tooltip', 'text_font_family']) {
  TABLE['cell_set_' + k] = { p: ['table_id', 'column', 'row', k], f: (R, st, t, c, r, v) => { if (isNa(t)) return; const key = num(r) * 10000 + num(c); const cell = t.cells.get(key) || { text: '', text_color: '#000000', text_halign: 'center', text_valign: 'center', text_size: 'normal' }; cell[k] = k === 'text' ? (isNa(v) ? '' : String(v)) : v; t.cells.set(key, cell); } };
}
for (const k of ['bgcolor', 'frame_color', 'frame_width', 'border_color', 'border_width', 'position']) TABLE['set_' + k] = { p: ['table_id', k], f: (R, st, t, v) => { if (!isNa(t)) t[k] = v; } };

const LINEFILL = {
  new: { p: ['line1', 'line2', 'color'], f: (R, st, a, b, c) => { const o = new Linefill({ line1: a, line2: b, color: c }); if (R.mode === 'main') { R.draw.linefills.push(o); while (R.draw.linefills.length > R.lim.lines) R.draw.linefills.shift().deleted = true; } return o; } },
  delete: { p: ['id'], f: (R, st, o) => removeFrom(R, R.draw.linefills, o) },
  set_color: { p: ['id', 'color'], f: (R, st, o, c) => { if (!isNa(o)) o.color = c; } },
  get_line1: { p: ['id'], f: (R, st, o) => need(o, 'linefill.get_line1').line1 },
  get_line2: { p: ['id'], f: (R, st, o) => need(o, 'linefill.get_line2').line2 },
};
const CHARTPOINT = {
  new: { p: ['time', 'index', 'price'], f: (R, st, t, i, p) => new ChartPoint(num(i), num(t), num(p)) },
  from_index: { p: ['index', 'price'], f: (R, st, i, p) => new ChartPoint(num(i), R.timeAtIndex(num(i)), num(p)) },
  from_time: { p: ['time', 'price'], f: (R, st, t, p) => new ChartPoint(R.indexAtTime(num(t)), num(t), num(p)) },
  now: { p: ['price'], f: (R, st, p) => new ChartPoint(R.i, R.time[R.i] * 1000, p === undefined ? R.close[R.i] : num(p)) },
  copy: { p: ['id'], f: (R, st, o) => new ChartPoint(o.index, o.time, o.price) },
};

// ---------------------------------------------------------------- strings
const S = (x) => (isNa(x) ? '' : String(x));
const STR = {
  tostring: { p: ['value', 'format'], f: (R, st, v, f) => toStr(R, v, f) },
  tonumber: { p: ['string'], f: (R, st, s) => { if (isNa(s)) return NaN_; const t = String(s).trim(); if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN_; return Number(t); } },
  format: { p: null, f: (R, st, fmt, ...a) => strFormat(R, fmt, a) },
  format_time: { p: ['time', 'format', 'timezone'], f: (R, st, t, f, tz) => formatTime(R, num(t), f === undefined ? "yyyy-MM-dd'T'HH:mm:ssZ" : f, tz) },
  length: { p: ['string'], f: (R, st, s) => S(s).length },
  contains: { p: ['source', 'str'], f: (R, st, s, x) => S(s).includes(S(x)) },
  startswith: { p: ['source', 'str'], f: (R, st, s, x) => S(s).startsWith(S(x)) },
  endswith: { p: ['source', 'str'], f: (R, st, s, x) => S(s).endsWith(S(x)) },
  pos: { p: ['source', 'str'], f: (R, st, s, x) => { const k = S(s).indexOf(S(x)); return k < 0 ? NaN_ : k; } },
  substring: { p: ['source', 'begin_pos', 'end_pos'], f: (R, st, s, a, b) => S(s).substring(a, b === undefined ? undefined : b) },
  replace: { p: ['source', 'target', 'replacement', 'occurrence'], f: (R, st, s, t, r, occ = 0) => { s = S(s); t = S(t); let k = -1; for (let i = 0; i <= occ; i++) { k = s.indexOf(t, k + 1); if (k < 0) return s; } return s.slice(0, k) + S(r) + s.slice(k + t.length); } },
  replace_all: { p: ['source', 'target', 'replacement'], f: (R, st, s, t, r) => (S(t) ? S(s).split(S(t)).join(S(r)) : S(s)) },
  lower: { p: ['source'], f: (R, st, s) => S(s).toLowerCase() },
  upper: { p: ['source'], f: (R, st, s) => S(s).toUpperCase() },
  split: { p: ['string', 'separator'], f: (R, st, s, sep) => new PArray('string', S(sep) === '' ? [...S(s)] : S(s).split(S(sep))) },
  trim: { p: ['source'], f: (R, st, s) => S(s).trim() },
  repeat: { p: ['source', 'repeat', 'separator'], f: (R, st, s, n, sep = '') => Array.from({ length: Math.max(0, Math.trunc(n)) }, () => S(s)).join(S(sep)) },
  match: { p: ['source', 'regex'], f: (R, st, s, re) => { try { const m = new RegExp(S(re)).exec(S(s)); return m ? m[0] : ''; } catch { rtErr(`str.match: bad regular expression "${re}"`); } } },
};

// ---------------------------------------------------------------- math
let rngState = 1;
const rnd = () => { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; };
export function seedRandom(s) { rngState = (s >>> 0) || 1; }
const roundHalfAway = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));
const MATH = {
  abs: { p: ['number'], f: (R, st, x) => Math.abs(num(x)) },
  acos: { p: ['angle'], f: (R, st, x) => Math.acos(x) }, asin: { p: ['angle'], f: (R, st, x) => Math.asin(x) },
  atan: { p: ['angle'], f: (R, st, x) => Math.atan(x) }, cos: { p: ['angle'], f: (R, st, x) => Math.cos(x) },
  sin: { p: ['angle'], f: (R, st, x) => Math.sin(x) }, tan: { p: ['angle'], f: (R, st, x) => Math.tan(x) },
  ceil: { p: ['number'], f: (R, st, x) => Math.ceil(x) }, floor: { p: ['number'], f: (R, st, x) => Math.floor(x) },
  exp: { p: ['number'], f: (R, st, x) => Math.exp(x) }, log: { p: ['number'], f: (R, st, x) => Math.log(x) },
  log10: { p: ['number'], f: (R, st, x) => Math.log10(x) }, sqrt: { p: ['number'], f: (R, st, x) => Math.sqrt(x) },
  pow: { p: ['base', 'exponent'], f: (R, st, a, b) => Math.pow(a, b) },
  sign: { p: ['number'], f: (R, st, x) => (x !== x ? NaN_ : Math.sign(x)) },
  round: { p: ['number', 'precision'], f: (R, st, x, p) => { x = num(x); if (x !== x) return NaN_; if (p === undefined || isNa(p)) return roundHalfAway(x); const k = 10 ** p; return roundHalfAway(x * k) / k; } },
  round_to_mintick: { p: ['number'], f: (R, st, x) => { const t = R.sym.mintick; return roundHalfAway(num(x) / t) * t; } },
  max: { p: null, f: (R, st, ...a) => { let m = -Infinity; for (const x of a) { const v = num(x); if (v !== v) return NaN_; if (v > m) m = v; } return m; } },
  min: { p: null, f: (R, st, ...a) => { let m = Infinity; for (const x of a) { const v = num(x); if (v !== v) return NaN_; if (v < m) m = v; } return m; } },
  avg: { p: null, f: (R, st, ...a) => { let s = 0; for (const x of a) s += num(x); return s / a.length; } },
  random: { p: ['min', 'max', 'seed'], f: (R, st, a = 0, b = 1, seed) => { if (seed !== undefined && !st.seeded) { seedRandom(seed); st.seeded = true; } return a + (b - a) * rnd(); }, st: true },
  todegrees: { p: ['radians'], f: (R, st, x) => x * 180 / Math.PI },
  toradians: { p: ['degrees'], f: (R, st, x) => x * Math.PI / 180 },
  sum: { p: ['source', 'length'], f: TA.msum, st: true },
};

// ---------------------------------------------------------------- colour
const COLOR = {
  new: { p: ['color', 'transp'], f: (R, st, c, t) => colorNew(c, t) },
  rgb: { p: ['red', 'green', 'blue', 'transp'], f: (R, st, r, g, b, t = 0) => makeColor(r, g, b, 1 - num(t) / 100) },
  r: { p: ['color'], f: (R, st, c) => parseColor(c)?.[0] ?? NaN_ },
  g: { p: ['color'], f: (R, st, c) => parseColor(c)?.[1] ?? NaN_ },
  b: { p: ['color'], f: (R, st, c) => parseColor(c)?.[2] ?? NaN_ },
  t: { p: ['color'], f: (R, st, c) => colorTransp(c) },
  from_gradient: { p: ['value', 'bottom_value', 'top_value', 'bottom_color', 'top_color'], f: (R, st, v, lo, hi, c0, c1) => {
    v = num(v);
    if (v !== v || lo !== lo || hi !== hi) return NaN_;
    const a = parseColor(c0), b = parseColor(c1);
    if (!a || !b) return NaN_;
    const t = hi === lo ? 1 : Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    return makeColor(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t);
  } },
};

// ---------------------------------------------------------------- ta
const TAF = {
  sma: { p: ['source', 'length'], f: TA.sma, st: true }, ema: { p: ['source', 'length'], f: TA.ema, st: true },
  rma: { p: ['source', 'length'], f: TA.rma, st: true }, wma: { p: ['source', 'length'], f: TA.wma, st: true },
  vwma: { p: ['source', 'length'], f: TA.vwma, st: true }, hma: { p: ['source', 'length'], f: TA.hma, st: true },
  alma: { p: ['series', 'length', 'offset', 'sigma', 'floor'], f: TA.alma, st: true }, swma: { p: ['source'], f: TA.swma, st: true },
  rsi: { p: ['source', 'length'], f: TA.rsi, st: true }, macd: { p: ['source', 'fastlen', 'slowlen', 'siglen'], f: TA.macd, st: true },
  stoch: { p: ['source', 'high', 'low', 'length'], f: TA.stoch, st: true }, atr: { p: ['length'], f: TA.atr, st: true },
  tr: { p: ['handle_na'], f: TA.tr, st: true }, bb: { p: ['series', 'length', 'mult'], f: TA.bb, st: true },
  bbw: { p: ['series', 'length', 'mult'], f: TA.bbw, st: true }, kc: { p: ['series', 'length', 'mult', 'useTrueRange'], f: TA.kc, st: true },
  kcw: { p: ['series', 'length', 'mult', 'useTrueRange'], f: TA.kcw, st: true }, cci: { p: ['source', 'length'], f: TA.cci, st: true },
  mfi: { p: ['series', 'length'], f: TA.mfi, st: true }, supertrend: { p: ['factor', 'atrPeriod'], f: TA.supertrend, st: true },
  dmi: { p: ['diLength', 'adxSmoothing'], f: TA.dmi, st: true },
  adx: { p: ['diLength', 'adxSmoothing'], f: (R, st, a, b) => TA.dmi(R, st, a, b).items[2], st: true },
  sar: { p: ['start', 'inc', 'max'], f: TA.sar, st: true }, stdev: { p: ['source', 'length', 'biased'], f: TA.stdev, st: true },
  variance: { p: ['source', 'length', 'biased'], f: TA.variance, st: true }, dev: { p: ['source', 'length'], f: TA.dev, st: true },
  highest: { p: ['source', 'length'], f: TA.highest, st: true }, lowest: { p: ['source', 'length'], f: TA.lowest, st: true },
  highestbars: { p: ['source', 'length'], f: TA.highestbars, st: true }, lowestbars: { p: ['source', 'length'], f: TA.lowestbars, st: true },
  change: { p: ['source', 'length'], f: TA.change, st: true }, mom: { p: ['source', 'length'], f: TA.mom, st: true },
  roc: { p: ['source', 'length'], f: TA.roc, st: true }, crossover: { p: ['source1', 'source2'], f: TA.crossover, st: true },
  crossunder: { p: ['source1', 'source2'], f: TA.crossunder, st: true }, cross: { p: ['source1', 'source2'], f: TA.cross, st: true },
  rising: { p: ['source', 'length'], f: TA.rising, st: true }, falling: { p: ['source', 'length'], f: TA.falling, st: true },
  pivothigh: { p: ['source', 'leftbars', 'rightbars'], f: TA.pivothigh, st: true }, pivotlow: { p: ['source', 'leftbars', 'rightbars'], f: TA.pivotlow, st: true },
  valuewhen: { p: ['condition', 'source', 'occurrence'], f: TA.valuewhen, st: true }, barssince: { p: ['condition'], f: TA.barssince, st: true },
  cum: { p: ['source'], f: TA.cum, st: true }, linreg: { p: ['source', 'length', 'offset'], f: TA.linreg, st: true },
  correlation: { p: ['source1', 'source2', 'length'], f: TA.correlation, st: true }, percentrank: { p: ['source', 'length'], f: TA.percentrank, st: true },
  median: { p: ['source', 'length'], f: TA.median, st: true }, mode: { p: ['source', 'length'], f: TA.mode, st: true },
  range: { p: ['source', 'length'], f: TA.range, st: true }, wpr: { p: ['length'], f: TA.wpr, st: true },
  cmo: { p: ['series', 'length'], f: TA.cmo, st: true }, tsi: { p: ['source', 'short_length', 'long_length'], f: TA.tsi, st: true },
  vwap: { p: ['source', 'anchor', 'stdev_mult'], f: TA.vwapFn, st: true }, cog: { p: ['source', 'length'], f: TA.cog, st: true },
  max: { p: ['source'], f: TA.tmax, st: true }, min: { p: ['source'], f: TA.tmin, st: true },
};

// ---------------------------------------------------------------- assemble the function table
export const FUNCS = Object.create(null);
const addNs = (ns, tbl) => { for (const [k, v] of Object.entries(tbl)) FUNCS[ns ? ns + '.' + k : k] = v; };
addNs('ta', TAF); addNs('math', MATH); addNs('str', STR); addNs('color', COLOR); addNs('array', ARRAY); addNs('map', MAP);
addNs('label', LABEL); addNs('line', LINE); addNs('box', BOX); addNs('table', TABLE); addNs('linefill', LINEFILL); addNs('chart.point', CHARTPOINT);
addNs('', {
  nz: { p: ['source', 'replacement'], f: (R, st, x, d) => (isNa(x) ? (d === undefined ? (typeof x === 'number' || x === undefined ? 0 : x) : d) : x) },
  fixnan: { p: ['source'], f: TA.fixnan, st: true },
  int: { p: ['x'], f: (R, st, x) => { x = num(x); return x !== x ? NaN_ : Math.trunc(x); } },
  float: { p: ['x'], f: (R, st, x) => num(x) },
  bool: { p: ['x'], f: (R, st, x) => truthy(x) },
  string: { p: ['x'], f: (R, st, x) => x },
  color: { p: ['x'], f: (R, st, x) => x },
  line: { p: ['x'], f: (R, st, x) => x }, label: { p: ['x'], f: (R, st, x) => x }, box: { p: ['x'], f: (R, st, x) => x },
  table: { p: ['x'], f: (R, st, x) => x }, linefill: { p: ['x'], f: (R, st, x) => x },
  timestamp: { p: null, f: (R, st, ...a) => timestampFn(R, ...a) },
  year: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).y },
  month: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).mo },
  dayofmonth: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).d },
  dayofweek: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).dow },
  hour: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).h },
  minute: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).mi },
  second: { p: ['time', 'timezone'], f: (R, st, t, tz) => tparts(num(t), tzOffset(R, tz)).s },
  weekofyear: { p: ['time', 'timezone'], f: (R, st, t, tz) => weekOfYear(num(t), tzOffset(R, tz)) },
  time: { p: ['timeframe', 'session', 'timezone'], f: (R, st, tf, sess, tz) => { const t = R.time[R.i] * 1000; const k = appTf(tf, R); const b = bucketStart(R, R.time[R.i], k); return inSession(R, t, sess, tz) ? b * 1000 : NaN_; } },
  time_close: { p: ['timeframe', 'session', 'timezone'], f: (R, st, tf, sess, tz) => { const t = R.time[R.i] * 1000; const k = appTf(tf, R); return inSession(R, t, sess, tz) ? (bucketStart(R, R.time[R.i], k) + tfSec(k)) * 1000 : NaN_; } },
  max_bars_back: { p: ['var', 'num'], f: () => undefined },
});
FUNCS['timeframe.in_seconds'] = { p: ['timeframe'], f: (R, st, tf) => tfSec(appTf(tf, R)) };
FUNCS['timeframe.from_seconds'] = { p: ['seconds'], f: (R, st, s) => { s = num(s); if (s % 2592000 === 0) return s / 2592000 + 'M'; if (s % 604800 === 0) return s / 604800 + 'W'; if (s % 86400 === 0) return s / 86400 + 'D'; if (s % 60 === 0) return String(s / 60); return s + 'S'; } };
FUNCS['timeframe.change'] = { p: ['timeframe'], st: true, f: (R, st, tf) => { const k = bucketKey(R, R.time[R.i], appTf(tf, R)); const ch = st.k !== undefined && st.k !== k; st.k = k; return R.i === 0 ? true : ch; } };
FUNCS['log.info'] = { p: null, f: (R, st, m, ...a) => logMsg(R, 'info', m, a) };
FUNCS['log.warning'] = { p: null, f: (R, st, m, ...a) => logMsg(R, 'warning', m, a) };
FUNCS['log.error'] = { p: null, f: (R, st, m, ...a) => logMsg(R, 'error', m, a) };
FUNCS['runtime.error'] = { p: ['message'], f: (R, st, m) => rtErr(String(m)) };
function logMsg(R, level, m, a) { if (R.mode !== 'main') return; if (R.out.logs.length < 500) R.out.logs.push({ i: R.i, level, msg: a.length ? strFormat(R, m, a) : toStr(R, m) }); }
function weekOfYear(ms, off) { const d = new Date(ms + off * 1000); const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); const dn = (new Date(t).getUTCDay() + 6) % 7; const th = t - dn * 864e5 + 3 * 864e5; const y0 = Date.UTC(new Date(th).getUTCFullYear(), 0, 4); return 1 + Math.round(((th - y0) / 864e5 - 3 + ((new Date(y0).getUTCDay() + 6) % 7)) / 7); }
export function bucketStart(R, t, tf) {
  const n = parseInt(tf, 10), u = String(tf).slice(-1), off = R.tzOff, L = t + off;
  if (u === 's') return Math.floor(t / n) * n;
  if (u === 'm' || u === 'H') { const step = n * (u === 'm' ? 60 : 3600); const day0 = Math.floor(L / DAY) * DAY, anchor = day0 + (R.sessionOpenMin || 0) * 60; const a = L < anchor ? anchor - DAY : anchor; return a + Math.floor((L - a) / step) * step - off; }
  const d = new Date(L * 1000), y = d.getUTCFullYear(), mo = d.getUTCMonth(), day = d.getUTCDate();
  if (u === 'D') return Date.UTC(y, mo, day) / 1000 - off;
  if (u === 'W') { const dow = (d.getUTCDay() + 6) % 7; return Date.UTC(y, mo, day - dow) / 1000 - off; }
  let ix = y * 12 + mo; ix -= ix % n; return Date.UTC(Math.floor(ix / 12), ix % 12, 1) / 1000 - off;
}

// ---------------------------------------------------------------- constants & variables
export const VARS = Object.create(null);
const C = (name, c) => { VARS[name] = { c }; };
const bar = (k) => ({ at: (R, i) => (i >= 0 && i < R.n ? R[k][i] : NaN_) });
for (const k of ['open', 'high', 'low', 'close', 'volume']) VARS[k] = bar(k);
VARS.hl2 = { at: (R, i) => (i >= 0 ? (R.high[i] + R.low[i]) / 2 : NaN_) };
VARS.hlc3 = { at: (R, i) => (i >= 0 ? (R.high[i] + R.low[i] + R.close[i]) / 3 : NaN_) };
VARS.ohlc4 = { at: (R, i) => (i >= 0 ? (R.open[i] + R.high[i] + R.low[i] + R.close[i]) / 4 : NaN_) };
VARS.hlcc4 = { at: (R, i) => (i >= 0 ? (R.high[i] + R.low[i] + 2 * R.close[i]) / 4 : NaN_) };
VARS.time = { at: (R, i) => (i >= 0 ? R.time[i] * 1000 : NaN_) };
VARS.time_close = { at: (R, i) => (i >= 0 ? (i + 1 < R.n ? Math.min(R.time[i] + R.tfSec, R.time[i + 1]) : R.time[i] + R.tfSec) * 1000 : NaN_) };
VARS.time_tradingday = { at: (R, i) => (i >= 0 ? bucketStart(R, R.time[i], '1D') * 1000 : NaN_) };
VARS.timenow = { at: () => Date.now() };
VARS.bar_index = { at: (R, i) => (i >= 0 ? i : NaN_) };
VARS.last_bar_index = { at: (R) => R.n - 1 };
VARS.last_bar_time = { at: (R) => R.time[R.n - 1] * 1000 };
const tp = (k) => ({ at: (R, i) => (i >= 0 ? tparts(R.time[i] * 1000, R.tzOff)[k] : NaN_) });
VARS.year = tp('y'); VARS.month = tp('mo'); VARS.dayofmonth = tp('d'); VARS.dayofweek = tp('dow'); VARS.hour = tp('h'); VARS.minute = tp('mi'); VARS.second = tp('s');
VARS.weekofyear = { at: (R, i) => weekOfYear(R.time[i] * 1000, R.tzOff) };
VARS.na = { c: NaN_ };
for (const k of ['tr', 'obv', 'accdist', 'pvt', 'iii', 'wad', 'nvi', 'pvi', 'vwap']) VARS['ta.' + k] = { series: k };
VARS['barstate.isfirst'] = { at: (R, i) => i === 0 };
VARS['barstate.islast'] = { at: (R, i) => i === R.n - 1 };
VARS['barstate.ishistory'] = { at: (R, i) => i < R.n - 1 || R.lastClosed };
VARS['barstate.isrealtime'] = { at: (R, i) => i === R.n - 1 && !R.lastClosed };
VARS['barstate.isnew'] = { at: () => true };
VARS['barstate.isconfirmed'] = { at: (R, i) => i < R.n - 1 || R.lastClosed };
VARS['barstate.islastconfirmedhistory'] = { at: (R, i) => (R.lastClosed ? i === R.n - 1 : i === R.n - 2) };
VARS['timeframe.period'] = { at: (R) => pineTf(R.tf, R.version) };
VARS['timeframe.main_period'] = VARS['timeframe.period'];
VARS['timeframe.multiplier'] = { at: (R) => { const n = parseInt(R.tf, 10), u = R.tf.slice(-1); return u === 'H' ? n * 60 : n; } };
VARS['timeframe.isintraday'] = { at: (R) => /[smH]$/.test(R.tf) };
VARS['timeframe.isminutes'] = { at: (R) => /[mH]$/.test(R.tf) };
VARS['timeframe.isseconds'] = { at: (R) => /s$/.test(R.tf) };
VARS['timeframe.isdaily'] = { at: (R) => /D$/.test(R.tf) };
VARS['timeframe.isweekly'] = { at: (R) => /W$/.test(R.tf) };
VARS['timeframe.ismonthly'] = { at: (R) => /M$/.test(R.tf) };
VARS['timeframe.isdwm'] = { at: (R) => /[DWM]$/.test(R.tf) };
VARS['timeframe.isticks'] = { c: false };
for (const k of ['ticker', 'tickerid', 'mintick', 'pointvalue', 'currency', 'type', 'timezone', 'session', 'root', 'description', 'prefix', 'basecurrency', 'volumetype', 'pricescale', 'minmove', 'country', 'isin', 'sector', 'industry', 'main_tickerid']) {
  VARS['syminfo.' + k] = { at: (R) => R.sym[k] };
}
VARS['chart.bg_color'] = { at: (R) => R.chartBg || '#ffffff' };
VARS['chart.fg_color'] = { at: (R) => R.chartFg || '#000000' };
VARS['chart.is_standard'] = { c: true }; VARS['chart.is_heikinashi'] = { c: false };
VARS['session.ismarket'] = { c: true }; VARS['session.ispremarket'] = { c: false }; VARS['session.ispostmarket'] = { c: false };
VARS['session.isfirstbar'] = { at: (R, i) => i === 0 || bucketKey(R, R.time[i], '1D') !== bucketKey(R, R.time[i - 1], '1D') };
VARS['session.isfirstbar_regular'] = VARS['session.isfirstbar'];
VARS['session.islastbar'] = { at: (R, i) => i === R.n - 1 || bucketKey(R, R.time[i], '1D') !== bucketKey(R, R.time[i + 1], '1D') };
VARS['session.islastbar_regular'] = VARS['session.islastbar'];
VARS['math.pi'] = { c: Math.PI }; VARS['math.e'] = { c: Math.E }; VARS['math.phi'] = { c: 1.618033988749895 }; VARS['math.rphi'] = { c: 0.6180339887498948 };
for (const [k, v] of Object.entries(NAMED_COLORS)) C('color.' + k, v);
const consts = {
  xloc: { bar_index: 'bi', bar_time: 'bt' }, yloc: { price: 'price', abovebar: 'abovebar', belowbar: 'belowbar' },
  extend: { none: 'none', left: 'left', right: 'right', both: 'both' },
  size: { auto: 'auto', tiny: 'tiny', small: 'small', normal: 'normal', large: 'large', huge: 'huge' },
  position: Object.fromEntries(['top_left', 'top_center', 'top_right', 'middle_left', 'middle_center', 'middle_right', 'bottom_left', 'bottom_center', 'bottom_right'].map((k) => [k, k])),
  text: { align_left: 'left', align_center: 'center', align_right: 'right', align_top: 'top', align_bottom: 'bottom', wrap_auto: 'auto', wrap_none: 'none', format_bold: 'bold', format_italic: 'italic', format_none: 'none' },
  shape: Object.fromEntries(['xcross', 'cross', 'triangleup', 'triangledown', 'flag', 'circle', 'arrowup', 'arrowdown', 'labelup', 'labeldown', 'square', 'diamond'].map((k) => [k, k])),
  location: { abovebar: 'abovebar', belowbar: 'belowbar', top: 'top', bottom: 'bottom', absolute: 'absolute' },
  plot: { style_line: 'line', style_linebr: 'linebr', style_stepline: 'step', style_stepline_diamond: 'step', style_steplinebr: 'step', style_histogram: 'histogram', style_columns: 'columns', style_circles: 'circles', style_cross: 'cross', style_area: 'area', style_areabr: 'area' },
  hline: { style_solid: 'solid', style_dotted: 'dotted', style_dashed: 'dashed' },
  line: { style_solid: 'solid', style_dotted: 'dotted', style_dashed: 'dashed', style_arrow_left: 'arrow_left', style_arrow_right: 'arrow_right', style_arrow_both: 'arrow_both' },
  label: Object.fromEntries(['none', 'xcross', 'cross', 'triangleup', 'triangledown', 'flag', 'circle', 'arrowup', 'arrowdown', 'label_up', 'label_down', 'label_left', 'label_right', 'label_lower_left', 'label_lower_right', 'label_upper_left', 'label_upper_right', 'label_center', 'square', 'diamond', 'text_outline'].map((k) => ['style_' + k, k])),
  display: { all: 'all', none: 'none', pane: 'pane', data_window: 'data_window', price_scale: 'price_scale', status_line: 'status_line' },
  format: { price: 'price', volume: 'volume', percent: 'percent', mintick: 'mintick', inherit: 'inherit' },
  order: { ascending: 'ascending', descending: 'descending' },
  barmerge: { gaps_on: 'gaps_on', gaps_off: 'gaps_off', lookahead_on: 'lookahead_on', lookahead_off: 'lookahead_off' },
  scale: { right: 'right', left: 'left', none: 'none' },
  font: { family_default: 'default', family_monospace: 'monospace' },
  alert: { freq_once_per_bar: 'once_per_bar', freq_once_per_bar_close: 'once_per_bar_close', freq_all: 'all' },
  dayofweek: { sunday: 1, monday: 2, tuesday: 3, wednesday: 4, thursday: 5, friday: 6, saturday: 7 },
  session: { regular: 'regular', extended: 'extended' },
  adjustment: { none: 'none', splits: 'splits', dividends: 'dividends' },
  currency: Object.fromEntries(['NONE', 'USD', 'EUR', 'INR', 'GBP', 'JPY', 'USDT', 'BTC', 'AUD', 'CAD', 'CHF', 'CNY', 'HKD', 'SGD'].map((k) => [k, k])),
  'strategy': { long: 'long', short: 'short', fixed: 'fixed', cash: 'cash', percent_of_equity: 'percent_of_equity' },
  'strategy.commission': { percent: 'percent', cash_per_contract: 'cash_per_contract', cash_per_order: 'cash_per_order' },
  'strategy.direction': { all: 'all', long: 'long', short: 'short' },
  'strategy.oca': { none: 'none', cancel: 'cancel', reduce: 'reduce' },
  'input': { integer: 'int', float: 'float', bool: 'bool', string: 'string', source: 'source', resolution: 'timeframe', session: 'session', color: 'color', symbol: 'symbol', time: 'time', price: 'price' },
};
for (const [ns, tbl] of Object.entries(consts)) for (const [k, v] of Object.entries(tbl)) C(ns + '.' + k, v);
for (const k of ['label', 'line', 'box', 'table', 'linefill']) VARS[k + '.all'] = { at: (R) => new PArray(k, (R.draw[k === 'box' ? 'boxes' : k === 'linefill' ? 'linefills' : k + 's'] || []).filter((o) => !o.deleted)) };

// functions/namespaces that exist in Pine but are not supported here: a clear error instead of wrong output
export const UNSUPPORTED = [
  [/^request\.(security_lower_tf|financial|quandl|splits|dividends|earnings|economic|seed|currency_rate|footprint)$/, 'is not supported in MWS Charts (only request.security for the same or a higher timeframe)'],
  [/^ticker\./, 'is not supported (custom tickers / Heikin Ashi / Renko tickers cannot be requested)'],
  [/^matrix\./, 'is not supported (matrices are not implemented; use arrays)'],
  [/^polyline\./, 'is not supported (polylines are not implemented; use line.new)'],
  [/^strategy\.risk\./, 'is not supported (strategy risk rules are not emulated)'],
  [/^(library|request\.security_lower_tf)$/, 'is not supported (libraries cannot be published or imported)'],
  [/^ta\.(rci|pivot_point_levels)$/, 'is not supported yet'],
  [/^footprint\.|^volume_row\./, 'is not supported (needs tick data)'],
];
export function unsupportedMsg(name) {
  for (const [re, msg] of UNSUPPORTED) if (re.test(name)) return `'${name}' ${msg}`;
  return null;
}
export { Tuple, PArray, PMap, PObj, EnumVal, isNa, truthy, num };
