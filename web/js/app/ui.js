// UI primitives: icons, toasts, popup menus, modals, forms.
import { esc } from '../core/util.js';

const S = (d, extra = '') => `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
export const ICON = {
  logo: S('<path d="M4 17l5-6 4 3 7-9"/>', 'stroke-width="2.4"'),
  search: S('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
  plusCircle: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>'),
  templates: S('<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><path d="M16.5 13v7M13 16.5h7"/>'),
  tLine: S('<path d="M4 17l5-6 4 3 7-8"/>'), tArea: S('<path d="M4 17l5-6 4 3 7-8v14H4z" fill="currentColor" fill-opacity=".15"/>'),
  tBars: S('<path d="M7 4v14M4 7h3M7 15h3M16 7v13M13 10h3M16 17h3"/>'),
  ruler: S('<path d="M3 15L15 3l6 6L9 21z"/><path d="M7 11l2 2M10 8l2 2M13 5l2 2"/>'),
  zoomin: S('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M8.5 11h5M11 8.5v5"/>'), zoomout: S('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M8.5 11h5"/>'),
  link: S('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  star: S('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  plus: S('<path d="M12 5v14M5 12h14"/>'),
  candles: S('<path d="M7 3v4M7 15v6M17 5v3M17 16v4"/><rect x="5" y="7" width="4" height="8" rx="1"/><rect x="15" y="8" width="4" height="8" rx="1"/>'),
  indicators: S('<path d="M3 17l5-5 4 3 8-9"/><path d="M3 21h18"/>'),
  alert: S('<path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6z"/><path d="M10 19a2 2 0 0 0 4 0"/>'),
  replay: S('<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v4h4"/><path d="M10 9l5 3-5 3z"/>'),
  compare: S('<path d="M4 18l5-6 4 3 7-8"/><path d="M4 12l5 2 4-4 7 2" stroke-dasharray="2 2"/>'),
  undo: S('<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  redo: S('<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>'),
  save: S('<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>'),
  layout: S('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/>'),
  full: S('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  settings: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.8-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  user: S('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  camera: S('<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  cursor: S('<path d="M5 3l14 7-6 2-2 6z"/>'), cross: S('<path d="M12 3v18M3 12h18"/>'), dot: S('<circle cx="12" cy="12" r="3"/>'),
  eraser: S('<path d="M15 4l5 5-10 10H5l-2-2 12-13z"/><path d="M9 20h11"/>'),
  Lines: S('<path d="M4 20L20 4"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="4" r="1.5"/>'),
  Channels: S('<path d="M3 16L17 4M7 20L21 8"/>'),
  Fibonacci: S('<path d="M3 5h18M3 10h18M3 14h18M3 19h18" /><path d="M5 19L19 5" stroke-dasharray="2 2"/>'),
  Gann: S('<path d="M4 20L20 4M4 20l16-8M4 20l8-16"/>'),
  Pitchfork: S('<path d="M4 12h6M10 12l10-7M10 12l10 7M10 12h10"/>'),
  Shapes: S('<rect x="3" y="6" width="11" height="9" rx="1"/><circle cx="16" cy="15" r="5"/>'),
  Patterns: S('<path d="M2 18l4-8 4 5 4-11 4 9 4-6"/>'),
  Measure: S('<path d="M4 20V4M4 20h16M8 16l3-4 3 2 4-6"/>'),
  Annotation: S('<path d="M4 6h16M12 6v14M8 20h8"/>'),
  'Trend tools': S('<path d="M4 20L20 4"/><circle cx="4" cy="20" r="1.6"/><circle cx="20" cy="4" r="1.6"/>'),
  'Gann and Fibonacci': S('<path d="M3 5h18M3 10h18M3 14h18M3 19h18"/><path d="M5 19L19 5" stroke-dasharray="2 2"/>'),
  'Forecasting and measurement': S('<path d="M4 4v16h16"/><rect x="8" y="6" width="9" height="5" fill="currentColor" fill-opacity=".12"/><rect x="8" y="11" width="9" height="4" fill="currentColor" fill-opacity=".3"/>'),
  'Geometric shapes': S('<path d="M5 18c3-1 4-6 7-8s5 1 7-3"/><path d="M14 19l6-6"/>'),
  screener: S('<path d="M4 5h16l-6 7v6l-4 2v-8z"/>'), code: S('<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13 6l-2 12"/>'),
  help: S('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17v.5"/>'),
  magnet: S('<path d="M6 3v8a6 6 0 0 0 12 0V3h-4v8a2 2 0 0 1-4 0V3z"/>'),
  lock: S('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  unlock: S('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>'),
  eye: S('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeoff: S('<path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.6 6.6C3.9 8.3 2 12 2 12s4 7 10 7a9.8 9.8 0 0 0 4.4-1"/>'),
  trash: S('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  stay: S('<path d="M12 3v6M8 9h8l-1 5H9zM12 14v7"/>'),
  watchlist: S('<path d="M4 6h16M4 12h16M4 18h10"/>'), details: S('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'),
  depth: S('<path d="M3 20h4V10H3zM10 20h4V4h-4zM17 20h4v-7h-4z"/>'), trade: S('<path d="M7 17l-4-4 4-4M17 7l4 4-4 4M3 13h18"/>'),
  objects: S('<path d="M4 5h6v6H4zM14 5h6M14 9h6M4 15h6v4H4zM14 15h6M14 19h6"/>'),
  news: S('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>'),
  calendar: S('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  ai: S('<path d="M12 3l2.2 5.3L20 10l-5.8 1.7L12 17l-2.2-5.3L4 10l5.8-1.7z"/><path d="M19 17l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'),
  chevron: S('<path d="M6 9l6 6 6-6"/>'), close: S('<path d="M6 6l12 12M18 6L6 18"/>'), play: S('<path d="M7 4l13 8-13 8z"/>'),
  pause: S('<path d="M7 4h4v16H7zM14 4h4v16h-4z"/>'), next: S('<path d="M5 4l10 8-10 8zM17 4v16"/>'), prev: S('<path d="M19 4L9 12l10 8zM7 4v16"/>'),
  admin: S('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  console: S('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>'),
  paper: S('<path d="M4 4h16v16H4z"/><path d="M8 15l3-3 2 2 4-5"/>'),
  theme: S('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  palette: S('<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7" r="1"/>'),
  keyboard: S('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
};

export function toast(msg, kind = 'info', ms = 4200) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg;
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

let _pop = null;
export function closePop() { if (_pop) { _pop.remove(); _pop = null; document.removeEventListener('pointerdown', _outside, true); } }
function _outside(e) { if (_pop && !_pop.contains(e.target)) closePop(); }
/** items: [{label, icon?, key?, on?, disabled?, action?, sep?, head?, html?}] */
export function menu(anchor, items, opts = {}) {
  closePop();
  const el = document.createElement('div'); el.className = 'pop';
  for (const it of items) {
    if (it.sep) { el.insertAdjacentHTML('beforeend', '<div class="msep"></div>'); continue; }
    if (it.head) { el.insertAdjacentHTML('beforeend', `<div class="mh">${esc(it.head)}</div>`); continue; }
    const m = document.createElement('div');
    m.className = 'mi' + (it.on ? ' on' : '') + (it.disabled ? ' dis' : '');
    m.innerHTML = (it.icon ? ICON[it.icon] || it.icon : '') + `<span>${it.html || esc(it.label)}</span>` + (it.key ? `<span class="k">${esc(it.key)}</span>` : '') + (it.star != null ? `<span class="star${it.star ? ' on' : ''}" data-star="1">★</span>` : '');
    if (it.title) m.title = it.title;
    m.onclick = e => {
      if (e.target.dataset.star) { e.stopPropagation(); it.onStar?.(); e.target.classList.toggle('on'); return; }
      if (it.disabled) { if (it.title) toast(it.title, 'warn'); return; }
      closePop(); it.action?.();
    };
    el.append(m);
  }
  document.body.append(el);
  let x, y;
  if (anchor instanceof Event || anchor?.clientX != null) { x = anchor.clientX; y = anchor.clientY; }
  else { const r = anchor.getBoundingClientRect(); x = opts.right ? r.right + 4 : r.left; y = opts.right ? r.top : r.bottom + 4; }
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px';
  el.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px';
  _pop = el;
  setTimeout(() => document.addEventListener('pointerdown', _outside, true));
  return el;
}

/** Modal. body: string|HTMLElement. buttons: [{label, value, primary?, danger?}]. Returns Promise(value|null). */
export function modal({ title, body, buttons = [{ label: 'Close', value: null }], wide = false, onOpen, cls = '', footLeft = '' }) {
  return new Promise(res => {
    const back = document.createElement('div'); back.className = 'modal-back';
    const m = document.createElement('div'); m.className = 'modal' + (wide ? ' wide' : '') + (cls ? ' ' + cls : '');
    m.innerHTML = `<div class="modal-h"><span>${esc(title)}</span><button class="x" aria-label="Close">×</button></div><div class="modal-b"></div><div class="modal-f"></div>`;
    const b = m.querySelector('.modal-b');
    if (typeof body === 'string') b.innerHTML = body; else if (body) b.append(body);
    const done = v => { back.remove(); document.removeEventListener('keydown', key, true); res(v); };
    if (footLeft) m.querySelector('.modal-f').insertAdjacentHTML('afterbegin', `<div style="margin-right:auto">${footLeft}</div>`);
    for (const bt of buttons) {
      const e = document.createElement('button'); e.className = 'btn' + (bt.primary ? ' primary' : '') + (bt.contrast ? ' contrast' : '') + (bt.danger ? ' danger' : ''); e.textContent = bt.label;
      e.onclick = async () => { if (bt.validate) { const ok = await bt.validate(m); if (!ok) return; } done(typeof bt.value === 'function' ? bt.value(m) : bt.value); };
      m.querySelector('.modal-f').append(e);
    }
    if (!buttons.length) m.querySelector('.modal-f').remove();
    m.querySelector('.x').onclick = () => done(null);
    back.onclick = e => { if (e.target === back) done(null); };
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); done(null); }
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && !e.target.closest('.no-enter')) { const p = buttons.find(x => x.primary || x.contrast); if (p) { e.preventDefault(); [...m.querySelectorAll('.modal-f > .btn')][buttons.indexOf(p)].click(); } }
    };
    document.addEventListener('keydown', key, true);
    back.append(m); document.body.append(back);
    onOpen?.(m, done);
    setTimeout(() => m.querySelector('input,select,textarea')?.focus(), 30);
  });
}

export async function promptText(title, label, value = '', multiline = false) {
  const id = 'p' + Math.random().toString(36).slice(2);
  const v = await modal({ title, body: `<div class="col"><label class="muted">${esc(label)}</label>${multiline ? `<textarea class="input" id="${id}" rows="5">${esc(value)}</textarea>` : `<input class="input" id="${id}" value="${esc(value)}">`}</div>`,
    buttons: [{ label: 'Cancel', value: null }, { label: 'OK', primary: true, value: m => m.querySelector('#' + id).value }] });
  return v;
}
export async function confirm(title, text, danger = false) {
  return await modal({ title, body: `<p>${esc(text)}</p>`, buttons: [{ label: 'Cancel', value: false }, { label: danger ? 'Delete' : 'OK', value: true, primary: !danger, danger }] });
}

/** Build a form from field specs; returns {el, values()} */
export function form(fields) {
  const el = document.createElement('div');
  for (const f of fields) {
    const row = document.createElement('div'); row.className = 'field';
    const id = 'f_' + f.key;
    let inp;
    if (f.type === 'select') inp = `<select class="select" id="${id}">${f.options.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`;
    else if (f.type === 'bool') inp = `<input type="checkbox" id="${id}" ${f.value ? 'checked' : ''}>`;
    else if (f.type === 'color') inp = `<input type="color" class="swatch" id="${id}" value="${esc(toHex(f.value))}">`;
    else if (f.type === 'textarea') inp = `<textarea class="input" id="${id}" rows="${f.rows || 4}">${esc(f.value ?? '')}</textarea>`;
    else if (f.type === 'html') inp = f.html;
    else inp = `<input class="input" id="${id}" type="${f.type === 'number' || f.type === 'int' || f.type === 'float' ? 'number' : f.type || 'text'}" ${f.step ? `step="${f.step}"` : f.type === 'float' ? 'step="any"' : ''} ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} value="${esc(f.value ?? '')}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>`;
    row.innerHTML = `<label for="${id}">${esc(f.label)}</label><div class="row">${inp}${f.hint ? `<span class="muted" style="font-size:11px">${esc(f.hint)}</span>` : ''}</div>`;
    el.append(row);
  }
  return {
    el, values() {
      const o = {};
      for (const f of fields) {
        if (f.type === 'html') continue;
        const e = el.querySelector('#f_' + f.key);
        if (f.type === 'bool') o[f.key] = e.checked;
        else if (f.type === 'int') o[f.key] = parseInt(e.value);
        else if (f.type === 'number' || f.type === 'float') o[f.key] = e.value === '' ? null : parseFloat(e.value);
        else o[f.key] = e.value;
      }
      return o;
    },
  };
}
export function toHex(c) {
  if (!c) return '#7c5cff';
  if (c.startsWith('#')) return c.length === 4 ? '#' + c.slice(1).split('').map(x => x + x).join('') : c.slice(0, 7);
  const m = c.match(/[\d.]+/g); if (!m) return '#7c5cff';
  return '#' + m.slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('');
}
export function download(name, content, type = 'text/plain') {
  const a = document.createElement('a'); a.href = content.startsWith?.('data:') ? content : URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click();
}
