// Shared helpers: formatting, time (IST), events, colors.
export const IST_OFFSET = 19800; // seconds (UTC+5:30, no DST)

export class Emitter {
  constructor() { this._h = {}; }
  on(ev, fn) { (this._h[ev] ||= new Set()).add(fn); return () => this._h[ev]?.delete(fn); }
  emit(ev, ...a) { this._h[ev]?.forEach(f => { try { f(...a); } catch (e) { console.error(e); } }); }
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

let TZ = 'Asia/Kolkata';
export function setTimezone(tz) { TZ = tz; _fmtCache.clear(); }
export function getTimezone() { return TZ; }
const _fmtCache = new Map();
function fmt(opts) {
  const k = JSON.stringify(opts);
  let f = _fmtCache.get(k);
  if (!f) { f = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', ...opts }); _fmtCache.set(k, f); }
  return f;
}
export function parts(t) {
  const o = {};
  for (const p of fmt({ year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }).formatToParts(new Date(t * 1000))) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second, wd: o.weekday };
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(t) { const p = parts(t); return `${String(p.d).padStart(2, '0')} ${MON[p.mo - 1]} ${String(p.y).slice(2)}`; }
export function fmtTime(t, sec = false) { const p = parts(t); return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}${sec ? ':' + String(p.s).padStart(2, '0') : ''}`; }
export function fmtDateTime(t, intraday = true) { return intraday ? `${fmtDate(t)} ${fmtTime(t)}` : fmtDate(t); }
export function monthName(m) { return MON[m - 1]; }

export function decimalsFor(tick) {
  if (!tick || tick >= 1) return tick >= 1 ? 0 : 2;
  return Math.min(6, Math.max(2, Math.ceil(-Math.log10(tick) - 1e-9)));
}
export function fmtPrice(v, dec = 2) {
  if (v == null || !isFinite(v)) return '—';
  return v.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
export function fmtNum(v, dec = 2) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e7) return (v / 1e7).toFixed(2) + ' Cr';
  if (a >= 1e5) return (v / 1e5).toFixed(2) + ' L';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(dec);
}
export function fmtVol(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(2) + 'K';
  return String(Math.round(v));
}
export function pct(a, b) { return b ? (a / b - 1) * 100 : 0; }

export function hexA(c, a) {
  if (!c) return `rgba(128,128,128,${a})`;
  if (c.startsWith('rgba') || c.startsWith('rgb')) {
    const m = c.match(/[\d.]+/g); return `rgba(${m[0]},${m[1]},${m[2]},${a})`;
  }
  let h = c.replace('#', '');
  if (h.length === 3) h = h.split('').map(x => x + x).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
}

export function uid(p = 'id') { return p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); }

export function lowerBound(arr, v) { // first index with arr[i] >= v
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; }
  return lo;
}

export function niceStep(range, target) {
  const raw = range / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 3.5 ? 2.5 : n < 7.5 ? 5 : 10) * mag;
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/** TradingView-style visibility: {s:{on,min,max}, m:{...}, H, D, W, M}. Missing = visible. */
export function visibleOnTf(vis, tf) {
  if (!vis || !tf) return true;
  const n = parseInt(tf), u = tf.slice(-1), v = vis[u];
  if (!v) return true;
  return v.on && n >= (v.min || 0) && n <= (v.max || 1e9);
}
