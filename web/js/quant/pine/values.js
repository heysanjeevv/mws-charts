// Pine Script runtime value types for MWS Charts.
// na is NaN for numbers (and is accepted for every other type); null is also treated as na.

export class Tuple { constructor(items) { this.items = items; } }
export class PArray { constructor(type, a) { this.type = type || 'float'; this.a = a || []; } }
export class PMap { constructor(kt, vt) { this.kt = kt; this.vt = vt; this.m = new Map(); } }
export class PObj { constructor(type, f) { this.type = type; this.f = f; } }
export class EnumVal { constructor(en, name, title) { this.enum = en; this.name = name; this.title = title; } toString() { return this.title; } }
export class PlotRef { constructor(kind, k) { this.kind = kind; this.k = k; } }   // kind 'plot' | 'hline'

export class Label { constructor(o) { Object.assign(this, o); this.kind = 'label'; } }
export class Line { constructor(o) { Object.assign(this, o); this.kind = 'line'; } }
export class Box { constructor(o) { Object.assign(this, o); this.kind = 'box'; } }
export class Table { constructor(o) { Object.assign(this, o); this.kind = 'table'; this.cells = new Map(); } }
export class Linefill { constructor(o) { Object.assign(this, o); this.kind = 'linefill'; } }
export class ChartPoint { constructor(index, time, price) { this.index = index; this.time = time; this.price = price; } }

export const isNa = (x) => x == null || x !== x;
export const truthy = (x) => x === true || (typeof x === 'number' && x === x && x !== 0);

// ---------------------------------------------------------------- colours: canonical '#rrggbb' or '#rrggbbaa'
const cache = new Map();
export function parseColor(c) {
  if (isNa(c)) return null;
  let r = cache.get(c);
  if (r) return r;
  const s = String(c).trim();
  let m;
  if ((m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s))) {
    const v = parseInt(m[1], 16);
    r = [(v >> 16) & 255, (v >> 8) & 255, v & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  } else if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
    const h = m[1];
    r = [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
  } else if ((m = /^rgba?\(([^)]+)\)$/i.exec(s))) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    r = [p[0] | 0, p[1] | 0, p[2] | 0, p.length > 3 ? p[3] : 1];
  } else return null;
  if (cache.size > 5000) cache.clear();
  cache.set(c, r);
  return r;
}
const hx = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
export function makeColor(r, g, b, a = 1) {
  if ([r, g, b, a].some((x) => x !== x)) return NaN;
  const base = '#' + hx(r) + hx(g) + hx(b);
  return a >= 0.999 ? base : base + hx(a * 255);
}
/** color.new(c, transp 0..100) */
export function colorNew(c, transp) {
  const p = parseColor(c);
  if (!p) return NaN;
  if (isNa(transp)) return c;
  return makeColor(p[0], p[1], p[2], 1 - Math.max(0, Math.min(100, transp)) / 100);
}
export function colorTransp(c) { const p = parseColor(c); return p ? Math.round((1 - p[3]) * 100 * 100) / 100 : NaN; }

// TradingView v5+ palette for the named colours
export const NAMED_COLORS = {
  aqua: '#00bcd4', black: '#363a45', blue: '#2196f3', fuchsia: '#e040fb', gray: '#787b86', green: '#4caf50',
  lime: '#00e676', maroon: '#880e4f', navy: '#311b92', olive: '#808000', orange: '#ff9800', purple: '#9c27b0',
  red: '#ff5252', silver: '#b2b5be', teal: '#00897b', white: '#ffffff', yellow: '#ffeb3b',
};

export function typeOfValue(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'string') return v[0] === '#' && parseColor(v) ? 'color' : 'string';
  if (v instanceof PArray) return 'array';
  if (v instanceof PMap) return 'map';
  if (v instanceof PObj) return v.type;
  if (v instanceof Label) return 'label';
  if (v instanceof Line) return 'line';
  if (v instanceof Box) return 'box';
  if (v instanceof Table) return 'table';
  if (v instanceof Linefill) return 'linefill';
  if (v instanceof ChartPoint) return 'chart.point';
  return 'na';
}
