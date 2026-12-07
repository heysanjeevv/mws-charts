// Small DOM helpers shared by the quant panels. Nothing here touches the DOM at import time.

export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (typeof v !== 'string' && k in e) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}

export function sel(options, value, props = {}) {
  const s = h('select', { class: 'select', ...props }, options.map((o) => (Array.isArray(o) ? h('option', { value: o[0], text: o[1] }) : h('option', { value: o, text: o }))));
  if (value != null) s.value = String(value);
  return s;
}

export function numIn(value, props = {}) {
  return h('input', { class: 'input', type: 'number', value: value ?? '', step: 'any', ...props });
}

export function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Opens a file chooser; resolves with the file's text (or null). */
export function pickFile(accept) {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    inp.onchange = async () => { const f = inp.files && inp.files[0]; inp.remove(); if (!f) return res(null); if (f.size > 2_000_000) return res({ error: 'File is larger than 2 MB' }); res({ name: f.name, text: await f.text() }); };
    document.body.append(inp); inp.click();
  });
}

const S = (p, sz = 18) => `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
export const QI = {
  builder: S('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><path d="M10 6.5h4a2 2 0 0 1 2 2V14"/><path d="M6.5 10v4a2 2 0 0 0 2 2H14"/>'),
  tester: S('<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/><circle cx="20" cy="7" r="1"/>'),
  script: S('<path d="M8 6l-5 6 5 6"/><path d="M16 6l5 6-5 6"/><path d="M13.5 4l-3 16"/>'),
  ai: S('<path d="M12 3l2.2 5.3L20 10l-5.8 1.7L12 17l-2.2-5.3L4 10l5.8-1.7z"/>'),
  up: S('<path d="M12 19V5M6 11l6-6 6 6"/>', 14),
  down: S('<path d="M12 5v14M6 13l6 6 6-6"/>', 14),
  x: S('<path d="M6 6l12 12M18 6L6 18"/>', 14),
  plus: S('<path d="M12 5v14M5 12h14"/>', 14),
  play: S('<path d="M7 5l12 7-12 7z"/>', 14),
  warn: S('<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>', 14),
};

export const fmt = {
  inr: (v, d = 0) => (v == null || !Number.isFinite(v) ? '-' : (v < 0 ? '-' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })),
  num: (v, d = 2) => (v == null || !Number.isFinite(v) ? (v === Infinity ? '∞' : '-') : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })),
  pct: (v, d = 2) => (v == null || !Number.isFinite(v) ? '-' : `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`),
  px: (v) => (v == null || !Number.isFinite(v) ? '-' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
  dt: (t) => { if (t == null) return '-'; const d = new Date((t + 19800) * 1000); const p = (x) => String(x).padStart(2, '0'); return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; },
  date: (t) => { const d = new Date((t + 19800) * 1000); return d.toISOString().slice(0, 10); },
};
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function cssVar(el, name, fb) { const v = getComputedStyle(el).getPropertyValue(name).trim(); return v || fb; }

/** Equity (top) + drawdown (bottom) on a canvas. */
export function drawEquity(canvas, res) {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth || 600, H = canvas.clientHeight || 220;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const c = canvas.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const eq = res.equity, dd = res.drawdown, n = eq.length;
  const text = cssVar(canvas, '--muted', '#8790a3'), border = cssVar(canvas, '--border', '#252a35');
  const up = cssVar(canvas, '--up', '#1fbf8f'), down = cssVar(canvas, '--down', '#f0485b'), acc = cssVar(canvas, '--accent', '#7c5cff');
  if (n < 2) { c.fillStyle = text; c.font = '12px system-ui'; c.fillText('No bars in range', 12, 20); return; }
  const padL = 70, padR = 10, eqH = Math.round(H * 0.66), gap = 8;
  const x = (i) => padL + ((W - padL - padR) * i) / (n - 1);
  let lo = Infinity, hi = -Infinity, ddLo = 0;
  for (let i = 0; i < n; i++) { if (eq[i] < lo) lo = eq[i]; if (eq[i] > hi) hi = eq[i]; if (dd[i] < ddLo) ddLo = dd[i]; }
  if (hi === lo) { hi += 1; lo -= 1; }
  const y = (v) => 6 + (eqH - 12) * (1 - (v - lo) / (hi - lo));
  c.font = '11px system-ui'; c.fillStyle = text; c.strokeStyle = border; c.lineWidth = 1;
  for (const v of [lo, (lo + hi) / 2, hi]) { const yy = Math.round(y(v)) + 0.5; c.beginPath(); c.moveTo(padL, yy); c.lineTo(W - padR, yy); c.stroke(); c.fillText(fmt.inr(v), 4, yy + 4); }
  const cap = res.config?.capital;
  if (cap != null && cap >= lo && cap <= hi) { c.setLineDash([3, 3]); c.beginPath(); c.moveTo(padL, y(cap)); c.lineTo(W - padR, y(cap)); c.stroke(); c.setLineDash([]); }
  c.strokeStyle = acc; c.lineWidth = 1.5; c.beginPath();
  for (let i = 0; i < n; i++) (i ? c.lineTo(x(i), y(eq[i])) : c.moveTo(x(i), y(eq[i])));
  c.stroke();
  const top = eqH + gap, bh = H - top - 4;
  const yd = (v) => top + (ddLo < 0 ? (bh * v) / ddLo : 0);
  c.fillStyle = down + '55'; c.beginPath(); c.moveTo(x(0), top);
  for (let i = 0; i < n; i++) c.lineTo(x(i), yd(dd[i]));
  c.lineTo(x(n - 1), top); c.closePath(); c.fill();
  c.fillStyle = text; c.fillText('Drawdown', 4, top + 12); c.fillText(fmt.inr(ddLo), 4, top + bh);
  void up;
}

/** el.replaceChildren(...) that skips null/false/undefined (DOM replaceChildren would print "null"). */
export function put(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((c) => c != null && c !== false).map((c) => (c.nodeType ? c : String(c))));
}

// ---------------------------------------------------------------------------------------------------------------
// TradingView-style bottom-panel kit (header row, title dropdown, text tabs, filter pills, popovers, metric blocks).
// Plain DOM + the .tvp-* classes in web/css/panels-market.css. Simple original line icons (stroke=currentColor).

const T = (p, sz = 18) => `<svg width="${sz}" height="${sz}" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
export const TI = {
  caret: T('<path d="M5 7.5l4 4 4-4"/>', 14),
  maximize: T('<path d="M3.5 7V3.5H7M11 3.5h3.5V7M14.5 11v3.5H11M7 14.5H3.5V11"/>'),
  restore: T('<path d="M7 3.5V7H3.5M11 3.5V7h3.5M14.5 11H11v3.5M3.5 11H7v3.5"/>'),
  collapse: T('<path d="M4.5 7l4.5 4.5L13.5 7"/>'),
  refresh: T('<path d="M14.5 9a5.5 5.5 0 1 1-1.6-3.9"/><path d="M14.5 3.5v3h-3"/>'),
  download: T('<path d="M9 3v8.5M5.5 8.5L9 12l3.5-3.5"/><path d="M3.5 13.5v1h11v-1"/>'),
  upload: T('<path d="M9 12.5V4M5.5 7L9 3.5 12.5 7"/><path d="M3.5 13.5v1h11v-1"/>'),
  plus: T('<path d="M9 4v10M4 9h10"/>', 16),
  gear: T('<circle cx="9" cy="9" r="2.2"/><path d="M9 2.5v2M9 13.5v2M2.5 9h2M13.5 9h2M4.4 4.4l1.4 1.4M12.2 12.2l1.4 1.4M4.4 13.6l1.4-1.4M12.2 5.8l1.4-1.4"/>'),
  table: T('<rect x="2.5" y="3.5" width="13" height="11" rx="1"/><path d="M2.5 7.5h13M2.5 11h13M7 7.5v7"/>'),
  grid: T('<rect x="2.5" y="2.5" width="6" height="7"/><rect x="10" y="2.5" width="5.5" height="4"/><rect x="10" y="8" width="5.5" height="7.5"/><rect x="2.5" y="11" width="6" height="4.5"/>'),
  play: T('<path d="M6 4.5l7 4.5-7 4.5z"/>', 16),
  save: T('<path d="M3.5 3.5h9l2 2v9h-11z"/><path d="M6 3.5v3.5h5V3.5M6 14.5v-4h6v4"/>'),
  chart: T('<path d="M3 14.5h12"/><path d="M4 11.5l3.5-3.5 2.5 2.5 4.5-5"/>'),
  x: T('<path d="M5 5l8 8M13 5l-8 8"/>', 14),
  check: T('<path d="M4 9.5l3.2 3L14 5.5"/>', 14),
  more: T('<circle cx="4.5" cy="9" r=".8"/><circle cx="9" cy="9" r=".8"/><circle cx="13.5" cy="9" r=".8"/>'),
};

let openPop = null;
/** Opens a floating popover under `anchor` (fixed position, closes on outside click / Escape). Returns close(). */
export function popover(anchor, content, { cls = '', align = 'left', onClose } = {}) {
  if (openPop) openPop();
  const pop = h('div', { class: 'tvp-pop ' + cls });
  pop.append(content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = align === 'right' ? r.right - pw : r.left;
  left = Math.max(6, Math.min(left, innerWidth - pw - 6));
  let top = r.bottom + 4;
  if (top + ph > innerHeight - 6) top = Math.max(6, r.top - ph - 4);
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
  anchor.classList.add('open');
  const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  setTimeout(() => { document.addEventListener('mousedown', away, true); document.addEventListener('keydown', key, true); });
  function close() {
    if (!pop.isConnected) return;
    pop.remove(); anchor.classList.remove('open');
    document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true);
    if (openPop === close) openPop = null;
    onClose?.();
  }
  openPop = close;
  return close;
}

/** Dropdown menu. items: [{label, onclick, checked?, disabled?, hint?} | {section: 'Title'} | 'sep']. */
export function menu(anchor, items, opts = {}) {
  let close = null;
  const list = h('div', { class: 'tvp-menu' }, items.filter(Boolean).map((it) => {
    if (it === 'sep') return h('div', { class: 'tvp-msep' });
    if (it.section) return h('div', { class: 'tvp-msec', text: it.section });
    return h('button', { class: 'tvp-mi' + (it.checked ? ' on' : ''), disabled: !!it.disabled, title: it.title || null, onclick: () => { close?.(); it.onclick?.(); } },
      h('span', { class: 'tvp-mchk', html: it.checked ? TI.check : '' }), h('span', { class: 'tvp-mlabel', text: it.label }), it.hint ? h('span', { class: 'tvp-mhint', text: it.hint }) : null);
  }));
  close = popover(anchor, list, opts);
  return close;
}

/** Header icon button. */
export function iconBtn(icon, title, onclick, extra = '') {
  return h('button', { class: 'tvp-ib ' + extra, title, 'aria-label': title, html: icon, onclick });
}
/** Header text button (optionally with a caret, for dropdowns). */
export function textBtn(label, onclick, { caret = false, icon = '', title = null, cls = '' } = {}) {
  const b = h('button', { class: 'tvp-tb ' + cls, title, onclick });
  b.innerHTML = icon;
  b.append(h('span', { class: 'tvp-tb-label', text: label }));
  if (caret) b.insertAdjacentHTML('beforeend', TI.caret);
  b.setLabel = (t) => { b.querySelector('.tvp-tb-label').textContent = t; };
  return b;
}

/** Maximize / collapse controls for the bottom dock (no main.js changes: uses the dock's own toggle and --bottomh). */
let maxPrev = null;
const maxBtns = new Set();
function syncMaxBtns() {
  for (const b of maxBtns) {
    if (!b.isConnected) { maxBtns.delete(b); continue; }
    b.innerHTML = maxPrev == null ? TI.maximize : TI.restore;
    b.title = maxPrev == null ? 'Maximize panel' : 'Restore panel size';
  }
}
export function dockControls() {
  const root = document.documentElement;
  const max = iconBtn(maxPrev == null ? TI.maximize : TI.restore, maxPrev == null ? 'Maximize panel' : 'Restore panel size', () => {
    if (maxPrev == null) {
      maxPrev = root.style.getPropertyValue('--bottomh') || '';
      root.style.setProperty('--bottomh', Math.max(160, innerHeight - 200) + 'px');
    } else {
      if (maxPrev) root.style.setProperty('--bottomh', maxPrev); else root.style.removeProperty('--bottomh');
      maxPrev = null;
    }
    syncMaxBtns();
  });
  maxBtns.add(max);
  const col = iconBtn(TI.collapse, 'Collapse panel', () => document.querySelector('#bottom-tabs [data-x="toggle"]')?.click());
  return [max, col];
}

/**
 * Panel header row (38px): title dropdown + left controls, spacer, right controls, dock controls.
 * title: string; menu: () => items (see menu()) or null. Returns the row; row.setTitle(text) updates the title.
 */
export function panelHead({ title, menu: items = null, left = [], right = [], dock = true }) {
  const tb = h('button', { class: 'tvp-title' + (items ? '' : ' static') });
  const label = h('span', { class: 'tvp-title-text', text: title });
  tb.append(label);
  if (items) { tb.insertAdjacentHTML('beforeend', TI.caret); tb.onclick = () => menu(tb, typeof items === 'function' ? items() : items); }
  const row = h('div', { class: 'tvp-head' }, tb, ...left, h('span', { class: 'tvp-sp' }), ...right, dock ? h('span', { class: 'tvp-vsep' }) : null, dock ? dockControls() : null);
  row.setTitle = (t) => { label.textContent = t; };
  return row;
}

/** Text tabs with an active underline. items: [[key, label, badge?]]. Returns el with .set(key) and .items(newItems). */
export function tvTabs(items, active, onpick, cls = '') {
  const el = h('div', { class: 'tvp-tabs ' + cls });
  let cur = active, list = items;
  const draw = () => put(el, ...list.map(([k, l, badge]) => h('button', { class: 'tvp-tab' + (k === cur ? ' on' : ''), onclick: () => { cur = k; draw(); onpick(k); } }, l, badge != null && badge !== '' ? h('span', { class: 'tvp-badge-n', text: String(badge) }) : null)));
  el.set = (k) => { cur = k; draw(); };
  el.items = (it) => { list = it; draw(); };
  el.extra = (...nodes) => { el.append(h('span', { class: 'tvp-sp' }), ...nodes); };
  draw();
  return el;
}

/** Rounded filter pill: "Label value ▾". */
export function pill(label, value, onclick, { on = false, caret = true, title = null } = {}) {
  const b = h('button', { class: 'tvp-pill' + (on ? ' on' : ''), title, onclick: (e) => onclick(b, e) }, h('span', { text: label }), value ? h('b', { text: value }) : null);
  if (caret) b.insertAdjacentHTML('beforeend', TI.caret);
  return b;
}

/** Symbol cell: round letter badge + bold ticker + muted name. */
export function symCell(symbol, name) {
  const s = String(symbol || '?');
  return h('div', { class: 'tvp-sym' }, h('span', { class: 'tvp-badge', text: s.replace(/^[^A-Za-z0-9]+/, '').charAt(0).toUpperCase() || '?' }),
    h('span', { class: 'tvp-tick', text: s }), name ? h('span', { class: 'tvp-name', text: name, title: name }) : null);
}

/** Big metric block: small muted label above a 16-18px value (optional coloured class and a small sub line). */
export function metric(label, value, cls = '', sub = null, title = null) {
  return h('div', { class: 'tvp-metric', title }, h('div', { class: 'tvp-metric-l', text: label }), h('div', { class: 'tvp-metric-v ' + cls, text: value }), sub != null ? h('div', { class: 'tvp-metric-s ' + cls, text: sub }) : null);
}
