// MWS Charts engine: canvas rendering, panes, price/time scales, crosshair, zoom/pan, indicators, compare,
// replay cut-off. Original implementation. Drawing tools live in ../drawings/manager.js and plug in via
// chart.drawings (pointer events are offered to it first).
import { visibleOnTf, Emitter, clamp, fmtPrice, fmtVol, fmtDate, fmtTime, parts, decimalsFor, hexA, niceStep, lowerBound, monthName, uid } from './util.js';
import { renderSeries, seriesRange, buildDisplay, CHART_TYPES } from './series.js';

export const THEMES = {
  dark: { bg: '#0f0f0f', grid: 'rgba(242,242,242,0.06)', text: '#b2b5be', textStrong: '#dbdbdb', axisBg: '#0f0f0f', border: '#2a2e39',
    up: '#089981', down: '#f23645', wickUp: '#089981', wickDown: '#f23645', borderUp: '#089981', borderDown: '#f23645',
    volUp: 'rgba(8,153,129,0.35)', volDown: 'rgba(242,54,69,0.35)', cross: '#9598a1', crossLabel: '#363a45',
    accent: '#2962ff', line: '#2962ff', watermark: 'rgba(178,181,190,0.06)', session: 'rgba(41,98,255,0.3)', bid: '#2962ff', ask: '#ff9800' },
  light: { bg: '#ffffff', grid: 'rgba(42,46,57,0.06)', text: '#131722', textStrong: '#131722', axisBg: '#ffffff', border: '#e0e3eb',
    up: '#089981', down: '#f23645', wickUp: '#089981', wickDown: '#f23645', borderUp: '#089981', borderDown: '#f23645',
    volUp: 'rgba(8,153,129,0.3)', volDown: 'rgba(242,54,69,0.3)', cross: '#9598a1', crossLabel: '#131722',
    accent: '#2962ff', line: '#2962ff', watermark: 'rgba(19,23,34,0.05)', session: 'rgba(41,98,255,0.3)', bid: '#2962ff', ask: '#ff9800' },
};
export const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

const SV = d => `<svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const EYE_SVG = SV('<path d="M1.5 9S4.5 3.5 9 3.5 16.5 9 16.5 9 13.5 14.5 9 14.5 1.5 9 1.5 9z"/><circle cx="9" cy="9" r="2.3"/>');
const EYEOFF_SVG = SV('<path d="M2 2l14 14M7.5 4A7 7 0 0 1 9 3.5C13.5 3.5 16.5 9 16.5 9a13 13 0 0 1-2.2 2.9M5 5.4C2.8 6.9 1.5 9 1.5 9S4.5 14.5 9 14.5a6.7 6.7 0 0 0 3-.7"/>');
const GEAR_SVG = SV('<circle cx="9" cy="9" r="2.2"/><path d="M9 1.8v2M9 14.2v2M1.8 9h2M14.2 9h2M3.9 3.9l1.4 1.4M12.7 12.7l1.4 1.4M3.9 14.1l1.4-1.4M12.7 5.3l1.4-1.4"/>');
const X_SVG = SV('<path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/>');
const MORE_SVG = SV('<circle cx="4" cy="9" r=".8" fill="currentColor"/><circle cx="9" cy="9" r=".8" fill="currentColor"/><circle cx="14" cy="9" r=".8" fill="currentColor"/>');
const AXIS_W = 70, TIME_H = 28, SEP = 4, MIN_PANE = 40;

export class Chart extends Emitter {
  constructor(el, opts = {}) {
    super();
    this.el = el;
    this.id = opts.id || uid('c');
    this.settings = Object.assign({
      theme: 'dark', type: 'candles', typeParams: {}, grid: true, gridV: true, crosshair: 'cross', showVolume: true,
      priceLine: true, countdown: true, hiLo: true, prevClose: false, sessionBreaks: true, watermark: false,
      bidAsk: true, leftAxis: false, rightOffset: 10, autoScroll: true, magnet: false, magnetStrong: false,
      colors: {}, candleWidth: 0.72, volumeHeight: 0.18, logScale: false, scaleMode: 'normal', inverted: false,
      lockScale: false, showLegend: true, legendValues: true, precision: 'default', marginTop: 8, marginBottom: 8, colorByPrev: false,
      lgTitle: true, lgOHLC: true, lgChange: true, lgVolume: true, lgIndTitles: true, lgIndInputs: true, lgIndValues: true, buySell: true,
      alertLines: true, axisFont: 12, textColor: null, axisLineColor: null, crossColor: null,
      newsEvents: true,
      wmContent: 'symbol', wmText: '', wmColor: null, wmOpacity: 0.08,   // symbol watermark (Chart settings > Status line)
    }, opts.settings || {});
    if (!(opts.settings && 'wmContent' in opts.settings)) this.settings.watermark = true;   // charts saved before the watermark options: symbol watermark on
    this.raw = emptyBars(); this.bars = emptyBars(); this.disp = null;
    this.meta = { tf: '1D', tfSec: 86400, instrument: null, intraday: false };
    this.panes = [{ id: 'main', h: 1, auto: true, min: 0, max: 1, ind: [] }];
    this.indicators = new Map();
    this.compares = [];
    this.view = { spacing: 8, end: 0 };
    this.follow = true;          // auto-follow new bars (TradingView): only while the latest bar is visible at the right edge
    this.replayCut = null;
    this.live = null;            // latest tick {ltp, bid, ask}
    this.hover = null;           // {x,y,i,pane,price}
    this.hiddenDrawings = false; this.hiddenIndicators = false;
    this.drawings = null;        // set by DrawingManager
    this.trading = null;         // paper-trading layer, set by app/trading-overlay.js
    this.events = null;          // news & corporate events row, set by app/events-overlay.js
    this._dirty = true; this._raf = 0; this.dpr = window.devicePixelRatio || 1;
    this._build();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(this.el);
    this.resize();
  }

  get theme() {
    const t = Object.assign({}, THEMES[this.settings.theme] || THEMES.dark, this.settings.colors);
    if (this.settings.textColor) t.text = t.textStrong = this.settings.textColor;
    if (this.settings.crossColor) t.cross = this.settings.crossColor;
    return t;
  }

  // ------------------------------------------------------------------ DOM
  _build() {
    this.el.classList.add('chart-root');
    this.el.innerHTML = '';
    this.cv = document.createElement('canvas'); this.cv.className = 'cv-base';
    this.top = document.createElement('canvas'); this.top.className = 'cv-top';
    this.legend = document.createElement('div'); this.legend.className = 'chart-legend';
    this.badges = document.createElement('div'); this.badges.className = 'chart-badges';
    this.nav = document.createElement('div'); this.nav.className = 'chart-nav';
    this.nav.innerHTML = ['zoomout:−:Zoom out', 'zoomin:+:Zoom in', 'left:‹:Scroll left', 'right:›:Scroll right', 'reset:⟲:Reset chart view'].map(x => { const [a, t, h] = x.split(':'); return `<button data-nav="${a}" title="${h}">${t}</button>`; }).join('');
    this.plus = document.createElement('button'); this.plus.className = 'chart-plus'; this.plus.textContent = '+'; this.plus.title = 'Add alert / order / line at this price';
    this.rt = document.createElement('button'); this.rt.className = 'chart-rt'; this.rt.title = 'Scroll to the most recent bar'; this.rt.style.display = 'none';
    this.rt.innerHTML = '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5l4 4-4 4M9 5l4 4-4 4"/></svg>';
    this.el.append(this.cv, this.top, this.legend, this.badges, this.nav, this.plus, this.rt);
    this.rt.addEventListener('pointerdown', e => e.stopPropagation());
    this.rt.addEventListener('click', e => { e.stopPropagation(); this.scrollToEnd(); this.emit('viewport', this.visibleRange()); });
    this.nav.addEventListener('click', e => { const a = e.target.closest('[data-nav]')?.dataset.nav; if (!a) return; const v = this.view;
      if (a === 'zoomin' || a === 'zoomout') { const anchor = this.n - 1, ax = this.xOf(anchor); v.spacing = clamp(v.spacing * (a === 'zoomin' ? 1.25 : 0.8), 0.5, 80); v.end = anchor + (this.plotX0 + this.plotW - v.spacing / 2 - ax) / v.spacing; }
      if (a === 'left' || a === 'right') v.end += (a === 'left' ? -1 : 1) * Math.max(3, this.plotW / v.spacing / 6);
      if (a === 'reset') this.fit();
      this._userView(); this.invalidate(); this.emit('viewport', this.visibleRange()); });
    this.plus.addEventListener('pointerdown', e => e.stopPropagation());
    this.plus.addEventListener('click', e => { e.stopPropagation(); this.emit('plus', this._plusPrice, e); });
    this.el.addEventListener('pointerleave', () => { this.plus.style.display = 'none'; });
    this.ctx = this.cv.getContext('2d'); this.tctx = this.top.getContext('2d');
    const t = this.top;
    t.addEventListener('pointerdown', e => this._down(e));
    t.addEventListener('pointermove', e => this._move(e));
    t.addEventListener('pointerup', e => this._up(e));
    t.addEventListener('pointerleave', () => { if (!this._drag) { this.hover = null; this._drawTop(); this.emit('crosshair', null); this._legend(); } });
    t.addEventListener('wheel', e => this._wheel(e), { passive: false });
    t.addEventListener('dblclick', e => this._dbl(e));
    t.addEventListener('contextmenu', e => { e.preventDefault(); this.emit('contextmenu', this._hit(e), e); });
    this.badges.addEventListener('click', e => { const b = e.target.closest('[data-pane]'); if (b) { e.stopPropagation(); this.paneAction(b.dataset.pane, +b.dataset.k); return; } const l = e.target.closest('[data-act]'); if (l) { e.stopPropagation(); this.emit('legend', l.dataset.act, l.dataset.id); } });
    this.legend.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      e.stopPropagation();
      this.emit('legend', b.dataset.act, b.dataset.id);
    });
  }

  destroy() { this._ro.disconnect(); cancelAnimationFrame(this._raf); this.el.innerHTML = ''; this._h = {}; }

  resize() {
    const r = this.el.getBoundingClientRect();
    this.W = Math.max(50, Math.floor(r.width)); this.H = Math.max(50, Math.floor(r.height));
    this.dpr = window.devicePixelRatio || 1;
    for (const c of [this.cv, this.top]) {
      c.width = this.W * this.dpr; c.height = this.H * this.dpr;
      c.style.width = this.W + 'px'; c.style.height = this.H + 'px';
    }
    this.invalidate();
  }

  // ------------------------------------------------------------------ data
  setData(bars, meta = {}) {
    const wasEmpty = this.raw.time.length === 0 || meta.reset;
    this.raw = bars; this._rawN = bars.time.length; Object.assign(this.meta, meta);
    this.meta.intraday = this.meta.tfSec < 86400;
    if (this.replayCut != null) this.replayCut = Math.min(this.replayCut, bars.time.length - 1);
    this._rebuild();
    if (wasEmpty || meta.fit) this.fit();
    this.invalidate();
    this.emit('data');
  }

  /** Live update: replace or append the last bar. */
  upsertBar(b) {
    const r = this.raw, n = r.time.length;
    if (n && b.time === r.time[n - 1]) {
      r.open[n - 1] = b.open; r.high[n - 1] = b.high; r.low[n - 1] = b.low; r.close[n - 1] = b.close; r.volume[n - 1] = b.volume;
    } else if (!n || b.time > r.time[n - 1]) {
      for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) r[k].push(b[k]);
    } else return; // older than last bar: ignore (out of order)
    // the feed may already have pushed the bar into the shared arrays, so count appended bars by length
    const added = r.time.length - (this._rawN ?? r.time.length); this._rawN = r.time.length;
    if (added > 0 && this.replayCut == null && this.settings.autoScroll && this.follow) this._shiftView(added);
    if (this.replayCut == null) { this._needRebuild = true; this.invalidate(); this.emit('tick'); }   // coalesced per frame
  }

  _atEnd() { return this.view.end >= this.bars.time.length - 1 - 0.5; }
  /** New bars move the view only while following; a pan in progress moves with it so the drag stays under the mouse. */
  _shiftView(k) { this.view.end += k; if (this._drag?.kind === 'pan') this._drag.end += k; }
  followNewBars(n0) { if (this.follow && this.settings.autoScroll && this.n !== n0) { this._shiftView(this.n - n0); this.invalidate(); } }
  /** After a user pan / zoom / scroll: follow again only if the latest bar is visible at the right edge. */
  _userView() { this.follow = this.view.end >= this.n - 1 - 0.5; this._rtShow(); }
  _rtShow() { if (this.rt) this.rt.style.display = this.follow || !this.n ? 'none' : 'grid'; }

  _rebuild() {
    const r = this.raw;
    if (this.replayCut != null) {
      const n = this.replayCut + 1;
      this.bars = { time: r.time.slice(0, n), open: r.open.slice(0, n), high: r.high.slice(0, n), low: r.low.slice(0, n), close: r.close.slice(0, n), volume: r.volume.slice(0, n) };
      const pb = this.replayBar;                                  // replay: the bar being formed (built tick by tick)
      if (pb && (!n || pb.time > this.bars.time[n - 1])) for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) this.bars[k].push(pb[k]);
    } else this.bars = r;
    this.disp = buildDisplay(this.bars, this.settings.type, this.settings.typeParams, this.meta);
    this._calcIndicators();
  }

  setType(type, params) {
    this.settings.type = type; if (params) this.settings.typeParams = params;
    const wasSyn = this.disp?.synthetic;
    this._rebuild();
    if (wasSyn || this.disp?.synthetic) this.fit();
    this.invalidate(); this.emit('change', 'type');
  }

  get n() { return this.disp ? this.disp.time.length : 0; }

  // ------------------------------------------------------------------ indicators
  addIndicator(def, inputs = {}, style = {}, opts = {}) {
    const id = opts.id || uid('ind');
    const inst = { id, def, inputs: Object.assign(defaults(def), inputs), style: Object.assign({}, style), visible: opts.visible !== false, result: null, pane: null };
    if (def.overlay && !opts.newPane) inst.pane = 'main';
    else {
      const pid = opts.pane && this.panes.find(p => p.id === opts.pane) ? opts.pane : uid('p');
      if (!this.panes.find(p => p.id === pid)) this.panes.push({ id: pid, h: 0.28, auto: true, min: 0, max: 1, ind: [] });
      inst.pane = pid;
    }
    this.panes.find(p => p.id === inst.pane).ind.push(id);
    this.indicators.set(id, inst);
    this._calcOne(inst);
    this.invalidate(); this.emit('change', 'indicators');
    return id;
  }
  updateIndicator(id, inputs, style, visible) {
    const inst = this.indicators.get(id); if (!inst) return;
    if (inputs) Object.assign(inst.inputs, inputs);
    if (style) Object.assign(inst.style, style);
    if (visible != null) inst.visible = visible;
    this._calcOne(inst); this.invalidate(); this.emit('change', 'indicators');
  }
  removeIndicator(id) {
    const inst = this.indicators.get(id); if (!inst) return;
    this.indicators.delete(id);
    const p = this.panes.find(p => p.id === inst.pane);
    if (p) { p.ind = p.ind.filter(x => x !== id); if (p.id !== 'main' && !p.ind.length) this.panes = this.panes.filter(x => x !== p); }
    this.invalidate(); this.emit('change', 'indicators');
  }
  _calcIndicators() { for (const inst of this.indicators.values()) this._calcOne(inst); }
  _calcOne(inst) {
    if (!this.disp || !this.disp.time.length) { inst.result = null; return; }
    try {
      const b = this.disp.bars || this.disp;
      const ctx = { tfSec: this.meta.tfSec, visibleRange: this.W ? this.visibleRange() : null, compare: this.compares[0] ? alignCompare(b.time, this.compares[0].bars) : null };
      inst.result = this.computeFn ? this.computeFn(inst.def, b, inst.inputs, ctx) : inst.def.calc(b, inst.inputs, ctx);
      inst.error = inst.result?.error || null;
    } catch (e) { inst.result = null; inst.error = String(e.message || e); console.error(e); }
  }

  // ------------------------------------------------------------------ compare
  addCompare(key, label, bars, color) {
    this.compares = this.compares.filter(c => c.key !== key);
    this.compares.push({ key, label, bars, color: color || ['#f59e0b', '#3b82f6', '#ec4899', '#14b8a6', '#a3e635'][this.compares.length % 5] });
    this.invalidate(); this.emit('change', 'compare');
  }
  removeCompare(key) { this.compares = this.compares.filter(c => c.key !== key); this.invalidate(); this.emit('change', 'compare'); }

  /** alert lines of the symbol shown (a line keeps its key, so a symbol switch never shows the old symbol's alerts) */
  _symbolAlerts() { const k = this.meta.instrument?.key; return (this.alertLines || []).filter(a => !a.key || a.key === k); }

  // ------------------------------------------------------------------ replay
  /** cut = last history bar shown (-1 = none); partial = the replay bar being formed {time, open, high, low, close, volume};
   *  now = replay clock (seconds) for the bar countdown. cut null ends replay. */
  setReplay(cut, partial = null, now = null) {
    this.replayCut = cut == null ? null : clamp(Math.round(cut), -1, this.raw.time.length - 1);
    this.replayBar = this.replayCut == null ? null : partial; this.replayNow = this.replayCut == null ? null : now;
    this._rebuild();
    if (this.replayCut != null) this.view.end = Math.max(this.view.end, 0), this.view.end = Math.min(this.view.end, this.n - 1 + this.settings.rightOffset);
    this.invalidate(); this.emit('replay', this.replayCut);
  }

  // ------------------------------------------------------------------ viewport
  get plotW() { return this.W - AXIS_W - (this.settings.leftAxis ? AXIS_W : 0); }
  get plotX0() { return this.settings.leftAxis ? AXIS_W : 0; }
  fit() {
    const n = this.n;
    this.view.spacing = clamp(this.plotW / Math.min(Math.max(n, 20), 160), 2, 40);
    this.view.end = n - 1 + this.settings.rightOffset;
    for (const p of this.panes) p.auto = true;
    this.follow = true; this._rtShow();
    this.invalidate();
  }
  fitAll() { const n = this.n; this.view.spacing = clamp(this.plotW / Math.max(n + this.settings.rightOffset, 10), 0.5, 40); this.view.end = n - 1 + this.settings.rightOffset; this.follow = true; this._rtShow(); this.invalidate(); }
  scrollToEnd() { this.view.end = this.n - 1 + this.settings.rightOffset; this.follow = true; this._rtShow(); this.invalidate(); }
  goToTime(t) { const i = this.timeToIndex(t); this.view.end = i + Math.floor(this.plotW / this.view.spacing / 2); this._userView(); this.invalidate(); }
  setVisibleRange(t0, t1) {
    const a = this.timeToIndex(t0), b = this.timeToIndex(t1);
    if (b <= a) return;
    this.view.spacing = clamp(this.plotW / (b - a + 1), 0.5, 60); this.view.end = b; this._userView(); this.invalidate();
  }
  visibleRange() { const sp = this.view.spacing; const to = Math.floor(this.view.end); const from = Math.ceil(this.view.end - this.plotW / sp); return { from, to, t0: this.indexToTime(from), t1: this.indexToTime(to) }; }

  xOf(i) { return this.plotX0 + this.plotW - (this.view.end - i) * this.view.spacing - this.view.spacing / 2; }
  indexAtX(x) { return this.view.end - (this.plotX0 + this.plotW - this.view.spacing / 2 - x) / this.view.spacing; }

  /** fractional bar index for a timestamp (extrapolated beyond the data with the timeframe). */
  /** time axis for index<->time: in bar replay the shown bars are a prefix of the full history, so the future area maps to
   *  the real later bars (no calendar extrapolation across nights / weekends); drawings placed there keep their bar. */
  _timeAxis() {
    const T = this.disp?.time || this.bars.time, R = this.raw?.time, n = T.length;
    if (this.replayCut != null && R && n && R.length > n && R[0] === T[0] && R[n - 1] === T[n - 1]) return R;
    return T;
  }
  timeToIndex(t) {
    const T = this._timeAxis(), n = T.length, tf = this.meta.tfSec || 60;
    if (!n) return 0;
    if (t >= T[n - 1]) return n - 1 + (t - T[n - 1]) / tf;
    if (t <= T[0]) return (t - T[0]) / tf;
    const i = lowerBound(T, t);
    if (T[i] === t) return i;
    return i - 1 + (t - T[i - 1]) / (T[i] - T[i - 1]);
  }
  indexToTime(i) {
    const T = this._timeAxis(), n = T.length, tf = this.meta.tfSec || 60;
    if (!n) return 0;
    if (i >= n - 1) return T[n - 1] + (i - (n - 1)) * tf;
    if (i <= 0) return T[0] + i * tf;
    const a = Math.floor(i), f = i - a;
    return T[a] + f * (T[a + 1] - T[a]);
  }

  // ------------------------------------------------------------------ panes & price scales
  layoutPanes() {
    const H = this.H - TIME_H;
    const tot = this.panes.reduce((s, p) => s + p.h, 0);
    let y = 0;
    this.panes.forEach((p, k) => {
      p.top = y; p.height = Math.max(MIN_PANE, Math.round(H * p.h / tot) - (k < this.panes.length - 1 ? SEP : 0));
      y += p.height + SEP;
    });
    const last = this.panes[this.panes.length - 1];
    last.height = H - last.top;
  }

  _baseValue() {
    const { from } = this.visibleRange();
    const i = clamp(from, 0, this.n - 1);
    return this.disp?.close?.[i] || this.disp?.close?.[0] || 1;
  }

  _mode(p) { return p.id === 'main' ? (this.compares.length && this.settings.scaleMode === 'normal' ? 'percent' : this.settings.scaleMode) : 'normal'; }
  _tf(p, v) {
    const m = this._mode(p);
    if (m === 'log') return v > 0 ? Math.log(v) : NaN;
    if (m === 'percent') return (v / this._base - 1) * 100;
    if (m === 'indexed') return v / this._base * 100;
    return v;
  }
  _inv(p, f) {
    const m = this._mode(p);
    if (m === 'log') return Math.exp(f);
    if (m === 'percent') return (f / 100 + 1) * this._base;
    if (m === 'indexed') return f / 100 * this._base;
    return f;
  }
  yOf(p, v) {
    const f = this._tf(p, v), h = p.height, [pt, pb] = this._pads(p);
    let r = (f - p.min) / (p.max - p.min || 1);
    if (p.id === 'main' && this.settings.inverted) r = 1 - r;
    return p.top + h * pt + (1 - r) * h * (1 - pt - pb);
  }
  priceAt(p, y) {
    const h = p.height, [pt, pb] = this._pads(p);
    let r = 1 - (y - p.top - h * pt) / (h * (1 - pt - pb));
    if (p.id === 'main' && this.settings.inverted) r = 1 - r;
    return this._inv(p, p.min + r * (p.max - p.min));
  }
  _pads(p) { return p.id === 'main' ? [this.settings.marginTop / 100, this.settings.marginBottom / 100] : [0.1, 0.1]; }
  paneAt(y) { return this.panes.find(p => y >= p.top && y < p.top + p.height + SEP) || this.panes[0]; }
  get mainPane() { return this.panes[0]; }

  _autoscale() {
    const { from, to } = this.visibleRange();
    const a = clamp(from, 0, this.n - 1), b = clamp(to, 0, this.n - 1);
    this._base = this._baseValue();
    for (const p of this.panes) {
      if (!p.auto) continue;
      let lo = Infinity, hi = -Infinity;
      const upd = v => { if (v != null && isFinite(v)) { const f = this._tf(p, v); if (isFinite(f)) { if (f < lo) lo = f; if (f > hi) hi = f; } } };
      if (p.id === 'main' && this.n) {
        const [l, h] = seriesRange(this.disp, a, b, this.settings.type);
        upd(l); upd(h);
        for (const c of this.compares) {
          const al = alignCompare(this.disp.time, c.bars);
          const base = firstFinite(al, a);
          for (let i = a; i <= b; i++) if (isFinite(al[i]) && base) { const v = al[i] / base * this._base; upd(v); }
        }
      }
      for (const id of p.ind) {
        const inst = this.indicators.get(id);
        if (!inst || !inst.visible || !inst.result || this.hiddenIndicators) continue;
        if (inst.def.range && p.id !== 'main') { upd(inst.def.range[0]); upd(inst.def.range[1]); }
        if (p.id === 'main' && inst.def.noScale) continue;
        for (const pl of inst.def.plots || []) {
          const arr = inst.result.plots?.[pl.key]; if (!arr) continue;
          const off = pl.offset || 0;
          for (let i = a; i <= b; i++) upd(arr[i - off]);
          if (pl.type === 'histogram' || pl.type === 'columns') upd(0);
        }
        for (const lv of inst.def.levels || []) if (p.id !== 'main') upd(lv.value);
      }
      if (lo === Infinity) { lo = 0; hi = 1; }
      if (hi - lo < 1e-9) { const d = Math.abs(hi) * 0.01 || 1; lo -= d; hi += d; }
      p.min = lo; p.max = hi;
    }
  }

  // ------------------------------------------------------------------ rendering
  invalidate() { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); }); }

  render() {
    if (!this.W) return;
    if (this._needRebuild) { this._needRebuild = false; this._rebuild(); }
    this.layoutPanes();
    for (const inst of this.indicators.values()) if (inst.def.id === 'vp' && inst.inputs.range === 'Visible') {
      const vr = this.visibleRange(), k = vr.from + ':' + vr.to + ':' + this.n;
      if (inst._vk !== k) { inst._vk = k; this._calcOne(inst); }
    }
    this._autoscale();
    const c = this.ctx, th = this.theme, dpr = this.dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = th.bg; c.fillRect(0, 0, this.W, this.H);
    c.font = '12px ' + FONT;
    const { from, to } = this.visibleRange();
    const a = Math.max(0, from - 1), b = Math.min(this.n - 1, to + 1);
    this._timeTicks = this._computeTimeTicks(a, b);
    for (const p of this.panes) this._renderPane(c, p, a, b);
    this._renderTimeAxis(c);
    if (this.events) this.events.render(c);   // news & events icons just above the time axis (app/events-overlay.js)
    this._drawTop();
    this._legend();
    this.emit('render');
  }

  _renderPane(c, p, a, b) {
    const th = this.theme, x0 = this.plotX0, w = this.plotW;
    c.save();
    c.beginPath(); c.rect(x0, p.top, w, p.height); c.clip();
    // grid
    if (this.settings.grid) {
      c.strokeStyle = th.grid; c.lineWidth = 1; c.beginPath();
      for (const tk of this._priceTicks(p)) { const y = Math.round(this.yOf(p, tk)) + 0.5; c.moveTo(x0, y); c.lineTo(x0 + w, y); }
      if (this.settings.gridV) for (const t of this._timeTicks) { const x = Math.round(this.xOf(t.i)) + 0.5; c.moveTo(x, p.top); c.lineTo(x, p.top + p.height); }
      c.stroke();
    }
    if (p.id === 'main') {
      // session separators
      if (this.settings.sessionBreaks && this.meta.intraday && !this.disp?.synthetic) {
        c.strokeStyle = th.session; c.setLineDash([3, 4]); c.beginPath();
        const T = this.disp.time;
        for (let i = Math.max(1, a); i <= b; i++) if (dayKey(T[i]) !== dayKey(T[i - 1])) { const x = Math.round(this.xOf(i) - this.view.spacing / 2) + 0.5; c.moveTo(x, p.top); c.lineTo(x, p.top + p.height); }
        c.stroke(); c.setLineDash([]);
      }
      if (this.settings.watermark && this.meta.instrument) this._renderWatermark(c, p, x0, w);
      if (this.n) {
        if (this.settings.showVolume && !this.disp.synthetic && this.settings.type !== 'volcandles') this._renderVolume(c, p, a, b);
        renderSeries(this, c, p, a, b);
        for (const cmp of this.compares) this._renderCompare(c, p, cmp, a, b);
      }
    }
    if (!this.hiddenIndicators) for (const id of p.ind) { const inst = this.indicators.get(id); if (inst?.visible && inst.result && visibleOnTf(inst.vis, this.meta.tf)) this._renderIndicator(c, p, inst, a, b); }
    if (p.id === 'main' && this.drawings && !this.hiddenDrawings) this.drawings.render(c, p);
    if (p.id === 'main' && this.n) this._renderPriceLines(c, p);
    if (p.id === 'main' && this.trading && !this.hiddenTrading) this.trading.render(c, p);
    c.restore();
    // price axis
    this._renderPriceAxis(c, p);
    if (p !== this.panes[this.panes.length - 1]) { c.fillStyle = th.border; c.fillRect(0, p.top + p.height + 1, this.W, 1); }
  }

  _priceTicks(p) {
    const lo = this.priceAt(p, p.top + p.height), hi = this.priceAt(p, p.top);
    const mn = Math.min(lo, hi), mx = Math.max(lo, hi);
    const target = Math.max(2, Math.floor(p.height / 46));
    const out = [];
    if (this._mode(p) === 'log' && mx / mn > 3) {
      for (let e = Math.floor(Math.log10(mn)); e <= Math.ceil(Math.log10(mx)); e++) for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= mn && v <= mx) out.push(v); }
      return out;
    }
    if (this._mode(p) === 'percent' || this._mode(p) === 'indexed') {
      const fl = this._tf(p, mn), fh = this._tf(p, mx), st = niceStep(fh - fl, target);
      for (let f = Math.ceil(fl / st) * st; f <= fh; f += st) out.push(this._inv(p, f));
      return out;
    }
    const st = niceStep(mx - mn, target);
    for (let v = Math.ceil(mn / st) * st; v <= mx + 1e-9; v += st) out.push(+v.toFixed(10));
    return out;
  }

  get priceDec() { const p = this.settings.precision; return p != null && p !== 'default' ? +p : decimalsFor(this.meta.instrument?.tick || 0.05); }
  get decimals() { return p => p.id === 'main' ? decimalsFor(this.meta.instrument?.tick || 0.05) : 2; }
  fmtAxis(p, v) {
    const m = this._mode(p);
    if (p.id === 'main' && m === 'percent') return (this._tf(p, v) >= 0 ? '+' : '') + this._tf(p, v).toFixed(2) + '%';
    if (p.id === 'main' && m === 'indexed') return this._tf(p, v).toFixed(2);
    if (p.id !== 'main') { const a = Math.abs(v); return a >= 1e5 ? fmtVol(v) : v.toFixed(a >= 100 ? 1 : 2); }
    return fmtPrice(v, this.priceDec);
  }

  _renderPriceAxis(c, p) {
    const th = this.theme, x = this.plotX0 + this.plotW;
    c.fillStyle = th.axisBg; c.fillRect(x, p.top, AXIS_W, p.height);
    c.fillStyle = th.border; c.fillRect(x, p.top, 1, p.height);
    c.fillStyle = th.text; c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = '12px ' + FONT;
    for (const v of this._priceTicks(p)) { const y = this.yOf(p, v); if (y > p.top + 6 && y < p.top + p.height - 6) c.fillText(this.fmtAxis(p, v), x + 6, y); }
    if (this.settings.leftAxis) { c.fillStyle = th.axisBg; c.fillRect(0, p.top, AXIS_W, p.height); c.fillStyle = th.text; c.textAlign = 'right'; for (const v of this._priceTicks(p)) { const y = this.yOf(p, v); if (y > p.top + 6 && y < p.top + p.height - 6) c.fillText(this.fmtAxis(p, v), AXIS_W - 6, y); } }
    // last value labels
    const labels = [];
    if (p.id === 'main' && this.n) {
      const i = this.n - 1, cl = this.disp.close[i], op = this.disp.open[i];
      if (this.settings.priceLine) labels.push({ v: cl, color: cl >= op ? th.up : th.down, text: this.fmtAxis(p, cl), sub: this._countdown() });
      if (this.settings.bidAsk && this.live?.bid && this.replayCut == null) { labels.push({ v: this.live.bid, color: th.bid, text: this.fmtAxis(p, this.live.bid) }); labels.push({ v: this.live.ask, color: th.ask, text: this.fmtAxis(p, this.live.ask) }); }
      if (this.settings.alertLines && this.replayCut == null) for (const a of this._symbolAlerts()) labels.push({ v: a.price, color: '#ff9800', text: this.fmtAxis(p, a.price) });
      for (const cmp of this.compares) { const al = alignCompare(this.disp.time, cmp.bars); const base = firstFinite(al, Math.max(0, this.visibleRange().from)); const lv = lastFinite(al); if (base && lv) labels.push({ v: lv / base * this._base, color: cmp.color, text: this.fmtAxis(p, lv / base * this._base) }); }
    }
    if (!this.hiddenIndicators) for (const id of p.ind) {
      const inst = this.indicators.get(id); if (!inst?.visible || !inst.result) continue;
      for (const pl of inst.def.plots || []) {
        const arr = inst.result.plots?.[pl.key]; if (!arr || pl.type === 'zigzag') continue;
        const v = lastFinite(arr); if (v == null) continue;
        labels.push({ v, color: inst.style[pl.key]?.color || pl.color, text: this.fmtAxis(p, v) });
      }
    }
    for (const L of labels) {
      const y = this.yOf(p, L.v); if (y < p.top || y > p.top + p.height) continue;
      const h = L.sub ? 30 : 17;
      c.fillStyle = L.color; roundRect(c, x + 1, y - 8.5, AXIS_W - 2, h, 2); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(L.text, x + 6, y);
      if (L.sub) { c.font = '10px ' + FONT; c.fillText(L.sub, x + 6, y + 13); c.font = '12px ' + FONT; }
    }
    if (p.id === 'main' && this.drawings && !this.hiddenDrawings) this.drawings.renderAxisLabels(c, p, x);
    if (p.id === 'main' && this.trading && !this.hiddenTrading) this.trading.renderAxisLabels(c, p, x);
  }

  _countdown() {
    if (!this.settings.countdown || !this.meta.intraday || (this.replayCut != null && this.replayNow == null) || !this.n) return null;
    const end = this.disp.time[this.n - 1] + this.meta.tfSec, left = Math.round(end - (this.replayNow != null ? this.replayNow + 1 : Date.now() / 1000));
    if (left < 0 || left > this.meta.tfSec) return null;
    const h = Math.floor(left / 3600), m = Math.floor(left % 3600 / 60), s = left % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
  }

  _renderPriceLines(c, p) {
    const th = this.theme, x0 = this.plotX0, w = this.plotW;
    const i = this.n - 1, cl = this.disp.close[i];
    if (this.settings.priceLine) {
      c.strokeStyle = cl >= this.disp.open[i] ? th.up : th.down; c.setLineDash([2, 3]); c.lineWidth = 1;
      const y = Math.round(this.yOf(p, cl)) + 0.5; c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke();
    }
    if (this.settings.bidAsk && this.live?.bid && this.replayCut == null) {
      for (const [v, col] of [[this.live.bid, th.bid], [this.live.ask, th.ask]]) { c.strokeStyle = hexA(col, 0.7); const y = Math.round(this.yOf(p, v)) + 0.5; c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); }
    }
    this._alertHit = [];
    if (this.settings.alertLines && this._symbolAlerts().length && this.replayCut == null) {
      // TradingView-style alert lines: dashed orange line + a label (alarm clock, text, X) at the right of the plot
      for (const a of this._symbolAlerts()) {
        const y = Math.round(this.yOf(p, a.price)) + 0.5; if (!isFinite(y) || y < p.top || y > p.top + p.height) continue;
        const drag = this._drag?.kind === 'alert' && this._drag.a === a;
        c.setLineDash([4, 3]); c.strokeStyle = drag ? '#ff9800' : 'rgba(255,152,0,0.85)'; c.lineWidth = drag ? 1.5 : 1;
        c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); c.setLineDash([]); c.lineWidth = 1;
        c.font = '11px ' + FONT; const txt = a.text || 'Alert', tw = c.measureText(txt).width, lw = tw + 44, lx = x0 + w - lw - 8, ly = y - 10;
        c.fillStyle = '#ff9800'; roundRect(c, lx, ly, lw, 20, 3); c.fill();
        alarmIcon(c, lx + 10, y, '#fff');
        c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(txt, lx + 20, y + 0.5);
        const xx = lx + lw - 12; c.strokeStyle = '#fff'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(xx - 3.5, y - 3.5); c.lineTo(xx + 3.5, y + 3.5); c.moveTo(xx + 3.5, y - 3.5); c.lineTo(xx - 3.5, y + 3.5); c.stroke(); c.lineWidth = 1;
        this._alertHit.push({ a, y, label: [lx, ly, lw - 22, 20], x: [lx + lw - 22, ly, 22, 20] });
      }
    }
    if (this.settings.prevClose && this.meta.prevClose) { c.strokeStyle = hexA(th.text, 0.6); const y = Math.round(this.yOf(p, this.meta.prevClose)) + 0.5; c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); }
    c.setLineDash([]);
    if (this.settings.hiLo) {
      const { from, to } = this.visibleRange(); const a = clamp(from, 0, i), b = clamp(to, 0, i);
      let hi = -Infinity, lo = Infinity, hi_i = a, lo_i = a;
      for (let k = a; k <= b; k++) { if (this.disp.high[k] > hi) { hi = this.disp.high[k]; hi_i = k; } if (this.disp.low[k] < lo) { lo = this.disp.low[k]; lo_i = k; } }
      if (isFinite(hi)) {
        c.fillStyle = th.text; c.font = '10px ' + FONT;
        const dec = decimalsFor(this.meta.instrument?.tick || 0.05);
        c.textAlign = 'center';
        c.textBaseline = 'bottom'; c.fillText('H ' + fmtPrice(hi, dec), clamp(this.xOf(hi_i), x0 + 30, x0 + w - 30), this.yOf(p, hi) - 3);
        c.textBaseline = 'top'; c.fillText('L ' + fmtPrice(lo, dec), clamp(this.xOf(lo_i), x0 + 30, x0 + w - 30), this.yOf(p, lo) + 3);
        c.font = '12px ' + FONT;
      }
    }
  }

  _renderVolume(c, p, a, b) {
    const th = this.theme, d = this.disp, sp = this.view.spacing;
    let mx = 0; for (let i = a; i <= b; i++) if (d.volume[i] > mx) mx = d.volume[i];
    if (!mx) return;
    const hh = p.height * this.settings.volumeHeight, base = p.top + p.height;
    const bw = Math.max(1, sp * this.settings.candleWidth);
    for (let i = a; i <= b; i++) {
      const v = d.volume[i]; if (!v) continue;
      const h = v / mx * hh, x = this.xOf(i);
      c.fillStyle = d.close[i] >= d.open[i] ? th.volUp : th.volDown;
      c.fillRect(Math.round(x - bw / 2), base - h, Math.max(1, Math.round(bw)), h);
    }
  }

  _renderCompare(c, p, cmp, a, b) {
    const al = alignCompare(this.disp.time, cmp.bars); const base = firstFinite(al, Math.max(0, this.visibleRange().from));
    if (!base) return;
    c.strokeStyle = cmp.color; c.lineWidth = 1.5; c.beginPath(); let started = false;
    for (let i = a; i <= b; i++) { const v = al[i]; if (!isFinite(v)) continue; const x = this.xOf(i), y = this.yOf(p, v / base * this._base); started ? c.lineTo(x, y) : (c.moveTo(x, y), started = true); }
    c.stroke();
  }

  _renderIndicator(c, p, inst, a, b) {
    const R = inst.result, def = inst.def, sp = this.view.spacing;
    // fills first
    for (const f of def.fills || []) {
      const A = R.plots?.[f.from], B = R.plots?.[f.to]; if (!A || !B) continue;
      const offA = (def.plots.find(x => x.key === f.from)?.offset) || 0, offB = (def.plots.find(x => x.key === f.to)?.offset) || 0;
      c.fillStyle = inst.style['fill:' + f.from]?.color || f.color;
      let seg = [];
      const flush = () => {
        if (seg.length > 1) { c.beginPath(); seg.forEach(([x, ya], k) => k ? c.lineTo(x, ya) : c.moveTo(x, ya)); for (let k = seg.length - 1; k >= 0; k--) c.lineTo(seg[k][0], seg[k][2]); c.closePath(); c.fill(); }
        seg = [];
      };
      for (let i = a; i <= b + Math.max(offA, offB); i++) { const va = A[i - offA], vb = B[i - offB]; if (isFinite(va) && isFinite(vb)) seg.push([this.xOf(i), this.yOf(p, va), this.yOf(p, vb)]); else flush(); }
      flush();
    }
    for (const lv of def.levels || []) {
      if (p.id === 'main') continue;
      c.strokeStyle = hexA(lv.color || this.theme.text, 0.6); c.setLineDash(lv.dash === false ? [] : [4, 4]); c.lineWidth = 1;
      const y = Math.round(this.yOf(p, lv.value)) + 0.5; c.beginPath(); c.moveTo(this.plotX0, y); c.lineTo(this.plotX0 + this.plotW, y); c.stroke(); c.setLineDash([]);
    }
    for (const pl of def.plots || []) {
      const st = inst.style[pl.key] || {};
      if (st.visible === false) continue;
      const arr = R.plots?.[pl.key]; if (!arr) continue;
      const col = st.color || pl.color || this.theme.line, lw = st.lineWidth || pl.lineWidth || 1.5, off = pl.offset || 0;
      const colors = R.colors?.[pl.key];
      const type = st.type || pl.type || 'line';
      c.lineWidth = lw; c.strokeStyle = col; c.fillStyle = col;
      if (type === 'histogram' || type === 'columns') {
        const y0 = this.yOf(p, 0), bw = Math.max(1, sp * (type === 'columns' ? 0.7 : 0.5));
        for (let i = a; i <= b; i++) { const v = arr[i - off]; if (!isFinite(v)) continue; c.fillStyle = colors?.[i - off] || col; const y = this.yOf(p, v); c.fillRect(Math.round(this.xOf(i) - bw / 2), Math.min(y, y0), Math.max(1, Math.round(bw)), Math.max(1, Math.abs(y0 - y))); }
      } else if (type === 'dots' || type === 'cross') {
        const r = Math.max(1.5, Math.min(3, sp / 4));
        for (let i = a; i <= b; i++) { const v = arr[i - off]; if (!isFinite(v)) continue; c.fillStyle = colors?.[i - off] || col; const x = this.xOf(i), y = this.yOf(p, v); if (type === 'dots') { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); } else { c.strokeStyle = colors?.[i - off] || col; c.beginPath(); c.moveTo(x - r, y); c.lineTo(x + r, y); c.moveTo(x, y - r); c.lineTo(x, y + r); c.stroke(); } }
      } else if (type === 'zigzag') {
        c.beginPath(); let st0 = false;
        for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (!isFinite(v)) continue; const x = this.xOf(i + off), y = this.yOf(p, v); st0 ? c.lineTo(x, y) : (c.moveTo(x, y), st0 = true); }
        c.stroke();
      } else {
        c.beginPath(); let started = false, py = 0, pcol = null;
        const area = type === 'area';
        const pts = [];
        for (let i = a; i <= b + Math.max(0, off); i++) {
          const v = arr[i - off];
          if (!isFinite(v)) { if (started) { c.stroke(); c.beginPath(); } started = false; continue; }
          const x = this.xOf(i), y = this.yOf(p, v);
          const cc = colors?.[i - off];
          if (cc && cc !== pcol && started) { c.lineTo(x, y); c.stroke(); c.beginPath(); c.moveTo(x, y); c.strokeStyle = cc; pcol = cc; continue; }
          if (cc && !started) { c.strokeStyle = cc; pcol = cc; }
          if (!started) { c.moveTo(x, y); started = true; } else if (type === 'step') { c.lineTo(x, py); c.lineTo(x, y); } else c.lineTo(x, y);
          py = y; if (area) pts.push([x, y]);
        }
        if (started) c.stroke();
        if (area && pts.length > 1) { c.fillStyle = hexA(col, 0.15); c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.lineTo(pts[pts.length - 1][0], p.top + p.height); c.lineTo(pts[0][0], p.top + p.height); c.fill(); }
      }
    }
    if (R.markers) {
      c.font = '10px ' + FONT; c.textAlign = 'center';
      for (const m of R.markers) {
        if (m.i < a || m.i > b) continue;
        const x = this.xOf(m.i), y = this.yOf(p, m.price);
        const up = m.kind === 'low' || m.kind === 'buy';
        c.fillStyle = m.color || (up ? this.theme.up : this.theme.down);
        c.beginPath();
        if (up) { c.moveTo(x, y + 4); c.lineTo(x - 4, y + 11); c.lineTo(x + 4, y + 11); } else { c.moveTo(x, y - 4); c.lineTo(x - 4, y - 11); c.lineTo(x + 4, y - 11); }
        c.fill();
        if (m.text) { c.textBaseline = up ? 'top' : 'bottom'; c.fillText(m.text, x, up ? y + 13 : y - 13); }
      }
    }
    if (R.profile && p.id === 'main') this._renderProfile(c, p, R.profile, inst);
    if (R.bgcolor) {
      const sp2 = this.view.spacing;
      for (let i = a; i <= b; i++) { const col = R.bgcolor[i]; if (!col) continue; c.fillStyle = col; c.fillRect(this.xOf(i) - sp2 / 2, p.top, sp2, p.height); }
    }
  }

  _renderProfile(c, p, prof, inst) {
    if (!prof.rows?.length) return;
    const mx = Math.max(...prof.rows.map(r => r.up + r.down)); if (!mx) return;
    const W = this.plotW * (inst.inputs.width || 25) / 100, xr = this.plotX0 + this.plotW;
    const th = this.theme;
    for (const r of prof.rows) {
      const y1 = this.yOf(p, r.hi), y2 = this.yOf(p, r.lo), h = Math.max(1, Math.abs(y2 - y1) - 1);
      const inVA = prof.val != null && r.lo >= prof.val - 1e-9 && r.hi <= prof.vah + 1e-9;
      const wu = r.up / mx * W, wd = r.down / mx * W;
      c.fillStyle = hexA(th.up, inVA ? 0.45 : 0.2); c.fillRect(xr - wu - wd, Math.min(y1, y2), wu, h);
      c.fillStyle = hexA(th.down, inVA ? 0.45 : 0.2); c.fillRect(xr - wd, Math.min(y1, y2), wd, h);
    }
    if (prof.poc != null) { c.strokeStyle = '#f59e0b'; c.lineWidth = 1.5; const y = this.yOf(p, prof.poc); c.beginPath(); c.moveTo(xr - W, y); c.lineTo(xr, y); c.stroke(); }
  }

  _computeTimeTicks(a, b) {
    if (!this.n || b < a) return [];
    const T = this.disp.time, intr = this.meta.intraday && !this.disp.synthetic;
    const cands = [];
    for (let i = Math.max(0, a); i <= b; i++) {
      const t = T[i], pt = parts(t), pp = i > 0 ? parts(T[i - 1]) : null;
      let w = 0, label;
      if (!pp || pt.y !== pp.y) { w = 6; label = String(pt.y); }
      else if (pt.mo !== pp.mo) { w = 5; label = monthName(pt.mo); }
      else if (pt.d !== pp.d) { w = 4; label = String(pt.d); }
      else if (intr && pt.h !== pp.h && pt.mi === 0) { w = 2; label = fmtTime(t); }
      else if (intr && pt.mi % 15 === 0 && pt.mi !== pp.mi) { w = 1; label = fmtTime(t); }
      else if (intr && pt.mi !== pp.mi) { w = 0.5; label = fmtTime(t); }
      if (w) cands.push({ i, w, label, x: this.xOf(i) });
    }
    cands.sort((x, y) => y.w - x.w || x.i - y.i);
    const acc = [];
    for (const cd of cands) if (acc.every(o => Math.abs(o.x - cd.x) > 72)) acc.push(cd);
    return acc.sort((x, y) => x.i - y.i);
  }

  _renderTimeAxis(c) {
    const th = this.theme, y = this.H - TIME_H;
    c.fillStyle = th.axisBg; c.fillRect(0, y, this.W, TIME_H);
    c.fillStyle = th.border; c.fillRect(0, y, this.W, 1);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const t of this._timeTicks) {
      if (t.x < this.plotX0 + 10 || t.x > this.plotX0 + this.plotW - 10) continue;
      c.fillStyle = t.w >= 4 ? th.textStrong : th.text; c.font = t.w >= 5 ? '600 11px ' + FONT : '12px ' + FONT;
      c.fillText(t.label, t.x, y + TIME_H / 2);
    }
    c.font = '12px ' + FONT;
    if (this.drawings?.renderTimeLabels && !this.hiddenDrawings) { c.save(); this.drawings.renderTimeLabels(c, y, TIME_H); c.restore(); }
    if (this.disp?.synthetic) { c.fillStyle = th.accent; c.textAlign = 'right'; c.fillText(this.disp.label || 'synthetic', this.W - 6, y + TIME_H / 2); }
  }

  // ------------------------------------------------------------------ crosshair / overlay
  _drawTop() {
    const c = this.tctx, th = this.theme;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    if (this.drawings) this.drawings.renderTop(c);
    const h = this.hover; if (!h || this.settings.crosshair === 'none') return;
    const x = h.snapX ?? h.x, y = h.snapY ?? h.y;
    c.strokeStyle = th.cross; c.lineWidth = 1; c.setLineDash(this.settings.crosshair === 'dot' ? [1, 3] : [4, 4]);
    c.beginPath();
    if (x >= this.plotX0 && x <= this.plotX0 + this.plotW) { c.moveTo(Math.round(x) + 0.5, 0); c.lineTo(Math.round(x) + 0.5, this.H - TIME_H); }
    if (h.pane && y < this.H - TIME_H) { c.moveTo(this.plotX0, Math.round(y) + 0.5); c.lineTo(this.plotX0 + this.plotW, Math.round(y) + 0.5); }
    c.stroke(); c.setLineDash([]);
    c.font = '12px ' + FONT; c.textBaseline = 'middle';
    if (h.pane && y < this.H - TIME_H) {
      const v = this.priceAt(h.pane, y), txt = this.fmtAxis(h.pane, v), ax = this.plotX0 + this.plotW;
      c.fillStyle = th.crossLabel; roundRect(c, ax + 1, y - 9, AXIS_W - 2, 18, 2); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'left'; c.fillText(txt, ax + 6, y);
    }
    if (this.n && x >= this.plotX0 && x <= this.plotX0 + this.plotW) {
      const i = Math.round(this.indexAtX(x)), t = this.indexToTime(i);
      const txt = this.disp.synthetic ? `#${i}` : (this.meta.intraday ? `${fmtDate(t)}  ${fmtTime(t, this.meta.tfSec < 60)}` : fmtDate(t));
      const tw = c.measureText(txt).width + 14, yy = this.H - TIME_H;
      c.fillStyle = th.crossLabel; roundRect(c, clamp(x - tw / 2, 0, this.W - tw), yy + 2, tw, TIME_H - 4, 2); c.fill();
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(txt, clamp(x, tw / 2, this.W - tw / 2), yy + TIME_H / 2);
    }
  }

  setCrosshairFromSync(t, price) { // from another chart (sync crosshair)
    if (t == null) { this.hover = null; this._drawTop(); return; }
    const i = this.timeToIndex(t); const x = this.xOf(Math.round(i));
    this.hover = { x, y: price != null ? this.yOf(this.mainPane, price) : -1, pane: price != null ? this.mainPane : null, i: Math.round(i), synced: true };
    this._drawTop(); this._legend();
  }

  _hit(e) {
    const r = this.top.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const area = y >= this.H - TIME_H ? 'time' : (x >= this.plotX0 + this.plotW || x < this.plotX0) ? 'price' : 'plot';
    const pane = this.paneAt(y);
    const i = Math.round(this.indexAtX(x));
    return { x, y, area, pane, i, t: this.indexToTime(i), price: pane ? this.priceAt(pane, y) : null, sep: this._sepAt(y) };
  }
  _sepAt(y) { for (let k = 0; k < this.panes.length - 1; k++) { const p = this.panes[k], s = p.top + p.height; if (y >= s - 2 && y <= s + SEP + 2) return k; } return -1; }

  _snap(h) {
    if (!this.n) return h;
    const i = Math.max(0, h.i);   // the crosshair may go into the future area (drawings can be placed there)
    h.snapX = this.xOf(i);
    if ((this.settings.magnet || this.drawings?.magnet) && h.pane?.id === 'main' && i < this.n) {
      const d = this.disp; let best = null, bd = Infinity;
      for (const v of [d.open[i], d.high[i], d.low[i], d.close[i]]) { const yy = this.yOf(h.pane, v), dd = Math.abs(yy - h.y); if (dd < bd) { bd = dd; best = yy; } }
      if (best != null && (this.settings.magnetStrong || this.drawings?.magnetStrong || bd < 30)) h.snapY = best;
    }
    return h;
  }

  _down(e) {
    this.top.setPointerCapture(e.pointerId);
    const h = this._hit(e);
    this.emit('focus');
    if (e.button === 0 && h.area === 'plot' && h.pane?.id === 'main' && !(this.drawings && this.drawings.tool !== 'cursor' && this.drawings.tool !== 'cross' && this.drawings.tool !== 'dot')) {
      const al = alertAt(this._alertHit, h.x, h.y);
      if (al) {
        if (al.part === 'x') { this.emit('alertline', 'delete', al.h.a); return; }
        this._drag = { kind: 'alert', a: al.h.a, part: al.part, y: h.y, price0: al.h.a.price, moved: false }; return;
      }
    }
    if (e.button === 0 && h.area === 'plot' && this.events?.pointerDown(h, e)) return;   // news & events icons (app/events-overlay.js)
    if (e.button === 0 && h.area === 'plot' && !this.hiddenTrading && this.trading?.pointerDown(h, e)) { this._drag = { kind: 'trading' }; return; }   // paper-trading lines (app/trading-overlay.js)
    if (e.button === 0 && h.area === 'plot' && this.drawings?.pointerDown(h, e)) { this._drag = { kind: 'drawing' }; return; }
    if (e.button !== 0) return;
    if (h.sep >= 0) { this._drag = { kind: 'sep', k: h.sep, y: h.y, h0: this.panes[h.sep].h, h1: this.panes[h.sep + 1].h }; return; }
    if (h.area === 'price') { this._drag = { kind: 'pscale', y: h.y, pane: h.pane, min: h.pane.min, max: h.pane.max }; h.pane.auto = false; return; }
    if (h.area === 'time') { this._drag = { kind: 'tscale', x: h.x, sp: this.view.spacing }; return; }
    this._drag = { kind: 'pan', x: h.x, y: h.y, end: this.view.end, pane: h.pane, min: h.pane.min, max: h.pane.max, moved: false };
  }
  _move(e) {
    const h = this._hit(e);
    const d = this._drag;
    if (d?.kind === 'drawing') { this.hover = this._snap(h); this.drawings.pointerMove(this.hover, e); this.invalidate(); return; }
    if (d?.kind === 'trading') { this.trading.pointerMove(h, e); this.hover = this._snap(h); this.top.style.cursor = 'ns-resize'; this._drawTop(); return; }
    if (d?.kind === 'alert') {
      if (Math.abs(h.y - d.y) > 2) d.moved = true;
      if (d.moved) { d.a.price = +this.priceAt(this.mainPane, clamp(h.y, this.mainPane.top, this.mainPane.top + this.mainPane.height)).toFixed(this.priceDec); this.top.style.cursor = 'ns-resize'; }
      this.hover = this._snap(h); this.invalidate(); return;
    }
    if (d?.kind === 'sep') {
      const tot = d.h0 + d.h1, H = this.H - TIME_H, total = this.panes.reduce((s, p) => s + p.h, 0);
      const dh = (h.y - d.y) / H * total;
      this.panes[d.k].h = clamp(d.h0 + dh, 0.05 * total, tot - 0.05 * total); this.panes[d.k + 1].h = tot - this.panes[d.k].h;
      this.invalidate(); return;
    }
    if (d?.kind === 'pscale' && !this.settings.lockScale) {
      const f = Math.exp((h.y - d.y) / 120), mid = (d.min + d.max) / 2, half = (d.max - d.min) / 2 * f;
      d.pane.min = mid - half; d.pane.max = mid + half; this.invalidate(); return;
    }
    if (d?.kind === 'tscale') { this.view.spacing = clamp(d.sp * Math.exp((h.x - d.x) / 150), 0.5, 80); this._userView(); this.invalidate(); return; }
    if (d?.kind === 'pan') {
      const dx = h.x - d.x; if (Math.abs(dx) > 2 || Math.abs(h.y - d.y) > 2) d.moved = true;
      this.view.end = clamp(d.end - dx / this.view.spacing, -5, this.n - 1 + 0.9 * this.plotW / this.view.spacing);
      if (d.moved) this._userView();
      if (!d.pane.auto) { const dy = (h.y - d.y) / (d.pane.height * 0.84) * (d.max - d.min); d.pane.min = d.min + dy; d.pane.max = d.max + dy; }
      this.top.style.cursor = 'grabbing';
      this.invalidate(); this.emit('viewport', this.visibleRange());
    }
    this.hover = this._snap(h);
    const alh = h.area === 'plot' && (!this.drawings || ['cursor', 'cross', 'dot'].includes(this.drawings.tool)) ? alertAt(this._alertHit, h.x, h.y) : null;
    this.top.style.cursor = h.sep >= 0 ? 'row-resize' : h.area === 'price' ? 'ns-resize' : h.area === 'time' ? 'ew-resize' : alh ? (alh.part === 'x' ? 'pointer' : 'ns-resize') : (this.trading?.cursor(h) || this.drawings?.cursor(h) || 'crosshair');
    if (!d && this.events?.hover(h)) this.top.style.cursor = 'pointer';   // news & events icons
    if (this.drawings) this.drawings.hover(this.hover, e);
    if (h.pane?.id === 'main' && h.area === 'plot') { this._plusPrice = h.price; this.plus.style.display = 'grid'; this.plus.style.top = (h.y - 9) + 'px'; this.plus.style.left = (this.plotX0 + this.plotW - 22) + 'px'; }
    else if (h.area !== 'price') this.plus.style.display = 'none';
    this._drawTop(); this._legend();
    this.emit('crosshair', h.area === 'plot' ? { t: this.indexToTime(h.i), price: h.pane?.id === 'main' ? h.price : null, i: h.i } : null);
  }
  _up(e) {
    const d = this._drag; this._drag = null;
    try { this.top.releasePointerCapture(e.pointerId); } catch (_) { /* */ }
    this.top.style.cursor = 'crosshair';
    if (d?.kind === 'drawing') { this.drawings.pointerUp(this._snap(this._hit(e)), e); this.invalidate(); return; }
    if (d?.kind === 'trading') { this.trading.pointerUp(this._hit(e), e); this.invalidate(); return; }
    if (d?.kind === 'alert') { if (d.moved && d.a.price !== d.price0) this.emit('alertline', 'move', d.a, d.a.price, d.price0); else if (!d.moved && d.part === 'label') this.emit('alertline', 'edit', d.a); this.invalidate(); return; }
    if (d?.kind === 'pan' && !d.moved) this.emit('click', this._hit(e), e);
  }
  _wheel(e) {
    e.preventDefault();
    const h = this._hit(e);
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
      const dx = (e.shiftKey ? e.deltaY : e.deltaX);
      this.view.end = clamp(this.view.end + dx / this.view.spacing, -5, this.n - 1 + 0.9 * this.plotW / this.view.spacing);
    } else if (h.area === 'price' && !this.settings.lockScale) {
      const p = h.pane; p.auto = false; const f = Math.exp(e.deltaY / 400), mid = (p.min + p.max) / 2, half = (p.max - p.min) / 2 * f; p.min = mid - half; p.max = mid + half;
    } else {
      const f = Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 300));
      const anchor = this.settings.autoScroll && this._atEnd() ? this.n - 1 : this.indexAtX(h.x);
      const ax = this.xOf(anchor);
      this.view.spacing = clamp(this.view.spacing * f, 0.5, 80);
      this.view.end = anchor + (this.plotX0 + this.plotW - this.view.spacing / 2 - ax) / this.view.spacing;
    }
    this._userView(); this.invalidate(); this.emit('viewport', this.visibleRange());
  }
  _dbl(e) {
    const h = this._hit(e);
    if (h.area === 'price') { h.pane.auto = true; this.invalidate(); return; }
    if (h.area === 'time') { this.fit(); return; }
    if (this.drawings?.dblclick(h, e)) return;
    this.emit('dblclick', h, e);
  }

  resetScales() { for (const p of this.panes) p.auto = true; this.invalidate(); }

  // ------------------------------------------------------------------ legend
  _legend() {
    if (!this.settings.showLegend) { this.legend.innerHTML = ''; this.badges.innerHTML = ''; return; }
    const S = this.settings, d = this.disp, n = this.n, th = this.theme;
    const i = this.hover && this.hover.i != null ? clamp(this.hover.i, 0, n - 1) : n - 1;
    const ins = this.meta.instrument;
    let html = '';
    const dec = this.priceDec;
    if (ins) {
      html += `<div class="lg-row lg-main">`;
      if (S.lgTitle) html += `<span class="lg-sym" data-act="symbol">${esc(ins.type === 'EQ' && ins.name && ins.name !== ins.display ? ins.name : ins.display)} · ${esc(this.meta.tf)} · ${esc(ins.exch)}</span>`;
      if (this.meta.mstatus) html += `<span class="lg-status ${this.meta.mstatus === 'open' ? 'open' : ''}">${this.meta.mstatus === 'open' ? 'Market open' : 'Closed'}</span>`;
      if (this.disp?.synthetic) html += `<span class="lg-badge">${esc(this.disp.label)} (synthetic prices)</span>`;
      if (this.meta.source) html += `<span class="lg-badge lg-src">${esc(this.meta.source)}</span>`;
      if (this.replayCut != null) html += `<span class="lg-badge lg-replay">REPLAY</span>`;
      if (n && i >= 0 && (S.lgOHLC || S.lgChange || S.lgVolume)) {
        const o = d.open[i], h = d.high[i], l = d.low[i], c = d.close[i], pc = i > 0 ? d.close[i - 1] : o;
        const col = c >= o ? th.up : th.down, ch = c - pc, chp = pc ? ch / pc * 100 : 0;
        html += `<span class="lg-ohlc" style="--c:${col}">`;
        if (S.lgOHLC) html += `O<b>${fmtPrice(o, dec)}</b>H<b>${fmtPrice(h, dec)}</b>L<b>${fmtPrice(l, dec)}</b>C<b>${fmtPrice(c, dec)}</b>`;
        if (S.lgChange) html += `<b>${ch >= 0 ? '+' : ''}${fmtPrice(ch, dec)} (${chp >= 0 ? '+' : ''}${chp.toFixed(2)}%)</b>`;
        html += `</span>`;
      }
      html += `</div>`;
      if (S.buySell && (this.replayCut == null || this.replayTrading) && n) {
        const rp = this.replayCut != null, bid = rp ? null : this.live?.bid, ask = rp ? null : this.live?.ask, last = d.close[n - 1];
        html += `<div class="lg-row lg-bs"><button class="lg-sell" data-act="sell"><span>${fmtPrice(bid || last, dec)}</span><small>SELL</small></button><span class="lg-spread">${bid && ask ? fmtPrice(ask - bid, dec) : ''}</span><button class="lg-buy" data-act="buy"><span>${fmtPrice(ask || last, dec)}</span><small>BUY</small></button></div>`;
      }
      if (S.lgVolume && !d?.synthetic && n && d.volume[i]) html += `<div class="lg-row lg-ind"><span class="lg-name">Volume</span><b style="color:${d.close[i] >= d.open[i] ? th.up : th.down}">${fmtVol(d.volume[i])}</b></div>`;
    }
    for (const cmp of this.compares) html += `<div class="lg-row lg-ind"><span style="color:${cmp.color}">${esc(cmp.label)}</span><span class="lg-tools"><button class="lg-btn" data-act="rmcompare" data-id="${esc(cmp.key)}" title="Remove">${X_SVG}</button></span></div>`;
    for (const inst of this.indicators.values()) if (inst.pane === 'main') html += this._indLegend(inst, i);
    this.legend.innerHTML = html;
    this.badges.innerHTML = this.panes.slice(1).map((p, k) => `<div class="pane-legend" style="top:${p.top + 4}px">${p.ind.map(id => this._indLegend(this.indicators.get(id), i)).join('')}</div>`
      + `<div class="pane-btns" style="top:${p.top + 4}px;right:${AXIS_W + 8}px">${k > 0 ? `<button data-pane="up" data-k="${k + 1}" title="Move pane up">↑</button>` : ''}${k < this.panes.length - 2 ? `<button data-pane="down" data-k="${k + 1}" title="Move pane down">↓</button>` : ''}<button data-pane="max" data-k="${k + 1}" title="${p._max ? 'Restore' : 'Maximize'} pane">${p._max ? '▭' : '□'}</button><button data-pane="close" data-k="${k + 1}" title="Remove pane">×</button></div>`).join('');
  }
  paneAction(act, k) {
    const P = this.panes, p = P[k]; if (!p) return;
    if (act === 'up' && k > 1) [P[k - 1], P[k]] = [P[k], P[k - 1]];
    if (act === 'down' && k < P.length - 1) [P[k + 1], P[k]] = [P[k], P[k + 1]];
    if (act === 'max') { if (p._max) { for (const q of P) { q.h = q._h0 ?? q.h; delete q._h0; } p._max = false; } else { for (const q of P) { q._h0 = q.h; q.h = q === p ? 1 : 0.0001; } p._max = true; } }
    if (act === 'close') { for (const id of [...p.ind]) this.removeIndicator(id); }
    this.invalidate(); this.emit('change', 'panes');
  }
  _indLegend(inst, i) {
    if (!inst) return '';
    const S = this.settings, vals = [];
    if (S.lgIndValues && S.legendValues && inst.result) for (const pl of inst.def.plots || []) {
      const arr = inst.result.plots?.[pl.key]; if (!arr || pl.type === 'zigzag') continue;
      const v = arr[i - (pl.offset || 0)];
      const col = inst.style[pl.key]?.color || pl.color;
      vals.push(`<b style="color:${col}">${isFinite(v) ? (Math.abs(v) >= 1e5 ? fmtVol(v) : (+v).toFixed(2)) : '∅'}</b>`);
    }
    const ins = S.lgIndInputs ? (inst.def.inputs || []).filter(x => x.type !== 'color' && x.type !== 'bool').map(x => inst.inputs[x.key]).join(' ') : '';
    return `<div class="lg-row lg-ind${inst.visible ? '' : ' lg-off'}">${S.lgIndTitles ? `<span class="lg-name" data-act="settings" data-id="${inst.id}">${esc(inst.def.short || inst.def.name)}${ins ? ` <span class="lg-dim">${esc(ins)}</span>` : ''}</span>` : ''}${vals.join(' ')}`
      + `${inst.error ? `<span class="lg-err" title="${esc(inst.error)}">⚠</span>` : ''}${inst.def.repaint ? `<span class="lg-warn" title="${esc(inst.def.repaint)}">ⓘ</span>` : ''}`
      + `<span class="lg-tools"><button class="lg-btn" data-act="toggle" data-id="${inst.id}" title="${inst.visible ? 'Hide' : 'Show'}">${inst.visible ? EYE_SVG : EYEOFF_SVG}</button><button class="lg-btn" data-act="settings" data-id="${inst.id}" title="Settings">${GEAR_SVG}</button><button class="lg-btn" data-act="remove" data-id="${inst.id}" title="Remove">${X_SVG}</button><button class="lg-btn" data-act="more" data-id="${inst.id}" title="More">${MORE_SVG}</button></span></div>`;
  }

  // ------------------------------------------------------------------ state
  getState() {
    return {
      settings: JSON.parse(JSON.stringify(this.settings)),
      panes: this.panes.map(p => ({ id: p.id, h: p.h })),
      indicators: [...this.indicators.values()].map(x => ({ id: x.id, def: x.def.id, inputs: x.inputs, style: x.style, visible: x.visible, pane: x.pane, vis: x.vis || null })),
      compares: this.compares.map(c => ({ key: c.key, label: c.label, color: c.color })),
      view: { spacing: this.view.spacing },
    };
  }

  /** symbol watermark: Symbol / Symbol + timeframe / Symbol + description / Custom text, colour and opacity from settings */
  watermarkLines() {
    const S = this.settings, ins = this.meta.instrument; if (!ins) return [];
    const sym = ins.display || '';
    switch (S.wmContent) {
      case 'symbol_tf': return [`${sym}, ${this.meta.tf}`];
      case 'symbol_desc': { const desc = ins.company || ins.name; return desc && desc !== sym ? [sym, desc] : [sym]; }
      case 'custom': return String(S.wmText || '').split('\n').map(t => t.trim()).filter(Boolean).slice(0, 3);
      default: return [sym];
    }
  }
  _renderWatermark(c, p, x0, w) {
    const S = this.settings, lines = this.watermarkLines(); if (!lines.length) return;
    const base = S.wmColor || (THEMES[S.theme] || THEMES.dark).text;
    c.save(); c.fillStyle = hexA(base, clamp(S.wmOpacity ?? 0.08, 0, 1)); c.textAlign = 'center'; c.textBaseline = 'middle';
    const fit = (t, size, weight) => { c.font = `${weight} ${size}px ${FONT}`; const m = c.measureText(t).width; return m > w * 0.9 ? Math.max(10, Math.floor(size * w * 0.9 / m)) : size; };
    const big = fit(lines[0], Math.min(72, Math.max(14, w / 10)), 700);
    const small = Math.max(10, Math.round(big * 0.38));
    const sizes = lines.map((t, k) => k ? fit(t, small, 500) : big);
    const total = sizes.reduce((a, b) => a + b * 1.15, 0);
    let y = p.top + p.height / 2 - total / 2;
    lines.forEach((t, k) => { c.font = `${k ? 500 : 700} ${sizes[k]}px ${FONT}`; y += sizes[k] * 1.15 / 2; c.fillText(t, x0 + w / 2, y); y += sizes[k] * 1.15 / 2; });
    c.restore(); c.font = '12px ' + FONT;
  }

  /** image of the chart for snapshots: canvas + status line (legend) drawn in, no crosshair */
  snapshotCanvas({ legend = true } = {}) {
    this.render();
    const out = document.createElement('canvas'); out.width = this.cv.width; out.height = this.cv.height;
    const x = out.getContext('2d'); x.drawImage(this.cv, 0, 0);
    if (legend && this.settings.showLegend) this._paintLegend(x);
    return out;
  }
  snapshotPNG() { return this.snapshotCanvas().toDataURL('image/png'); }
  _paintLegend(x) {
    const S = this.settings, th = this.theme, d = this.disp, n = this.n, ins = this.meta.instrument, dec = this.priceDec, i = n - 1;
    x.save(); x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); x.textBaseline = 'middle'; x.textAlign = 'left';
    const maxX = this.W - AXIS_W - 8;
    let cx = 10, y = 16;
    const put = (t, col, font = `13px ${FONT}`, gap = 0) => { if (!t) return; x.font = font; if (cx + x.measureText(t).width > maxX && cx > 10) { cx = 10; y += 18; } x.fillStyle = col; x.fillText(t, cx, y); cx += x.measureText(t).width + gap; };
    const nl = () => { cx = 10; y += 20; };
    const indRow = inst => {
      if (!inst || !inst.visible || this.hiddenIndicators) return;
      const inputs = S.lgIndInputs ? (inst.def.inputs || []).filter(q => q.type !== 'color' && q.type !== 'bool').map(q => inst.inputs[q.key]).join(' ') : '';
      if (S.lgIndTitles) { put(inst.def.short || inst.def.name, th.textStrong, `13px ${FONT}`, 4); if (inputs) put(inputs, th.text, `13px ${FONT}`, 8); }
      if (S.lgIndValues && S.legendValues && inst.result) for (const pl of inst.def.plots || []) {
        const arr = inst.result.plots?.[pl.key]; if (!arr || pl.type === 'zigzag') continue;
        const v = arr[i - (pl.offset || 0)]; if (!isFinite(v)) continue;
        put(Math.abs(v) >= 1e5 ? fmtVol(v) : (+v).toFixed(2), inst.style[pl.key]?.color || pl.color, `13px ${FONT}`, 8);
      }
      nl();
    };
    if (ins) {
      if (S.lgTitle) put(`${ins.type === 'EQ' && ins.name && ins.name !== ins.display ? ins.name : ins.display} · ${this.meta.tf} · ${ins.exch}`, th.textStrong, `600 14px ${FONT}`, 12);
      if (n && i >= 0 && (S.lgOHLC || S.lgChange)) {
        const o = d.open[i], h = d.high[i], l = d.low[i], c = d.close[i], pc = i > 0 ? d.close[i - 1] : o, col = c >= o ? th.up : th.down, ch = c - pc, chp = pc ? ch / pc * 100 : 0;
        if (S.lgOHLC) for (const [k, v] of [['O', o], ['H', h], ['L', l], ['C', c]]) { put(k, th.text, `13px ${FONT}`, 2); put(fmtPrice(v, dec), col, `13px ${FONT}`, 8); }
        if (S.lgChange) put(`${ch >= 0 ? '+' : ''}${fmtPrice(ch, dec)} (${chp >= 0 ? '+' : ''}${chp.toFixed(2)}%)`, col, `13px ${FONT}`, 8);
      }
      nl();
      if (S.lgVolume && !d?.synthetic && n && d.volume[i]) { put('Volume', th.text, `13px ${FONT}`, 6); put(fmtVol(d.volume[i]), d.close[i] >= d.open[i] ? th.up : th.down); nl(); }
    }
    for (const cmp of this.compares) { put(cmp.label, cmp.color); nl(); }
    for (const inst of this.indicators.values()) if (inst.pane === 'main') indRow(inst);
    for (const p of this.panes.slice(1)) { if (p.height < 24) continue; cx = 10; y = p.top + 14; for (const id of p.ind) indRow(this.indicators.get(id)); }
    x.restore();
  }
}

// ------------------------------------------------------------------ helpers
export function emptyBars() { return { time: [], open: [], high: [], low: [], close: [], volume: [] }; }
function defaults(def) { const o = {}; for (const i of def.inputs || []) o[i.key] = i.default; return o; }
function dayKey(t) { return Math.floor((t + 19800) / 86400); }
function lastFinite(a) { for (let i = a.length - 1; i >= 0; i--) if (isFinite(a[i])) return a[i]; return null; }
function firstFinite(a, from = 0) { for (let i = Math.max(0, from); i < a.length; i++) if (isFinite(a[i])) return a[i]; return null; }
function alarmIcon(c, x, y, col) {
  c.save(); c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.3;
  c.beginPath(); c.arc(x, y + 0.5, 4.2, 0, 7); c.stroke();
  c.beginPath(); c.moveTo(x, y - 2); c.lineTo(x, y + 0.7); c.lineTo(x + 1.8, y + 1.8); c.stroke();
  c.beginPath(); c.arc(x - 4, y - 4, 1.6, 0, 7); c.arc(x + 4, y - 4, 1.6, 0, 7); c.fill();
  c.restore();
}
/** alert line under a point: {h, part: 'x'|'label'|'line'} */
function alertAt(hits, x, y) {
  const inR = (r) => x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3];
  for (const h of hits || []) { if (inR(h.x)) return { h, part: 'x' }; if (inR(h.label)) return { h, part: 'label' }; }
  for (const h of hits || []) if (Math.abs(y - h.y) <= 4) return { h, part: 'line' };
  return null;
}
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
const _alignCache = new WeakMap();
export function alignCompare(times, bars) {
  let m = _alignCache.get(bars);
  if (!m || m.times !== times || m.len !== times.length) {
    const out = new Float64Array(times.length).fill(NaN);
    let j = 0;
    for (let i = 0; i < times.length; i++) {
      while (j < bars.time.length - 1 && bars.time[j + 1] <= times[i]) j++;
      if (bars.time[j] <= times[i]) out[i] = bars.close[j];
    }
    m = { times, len: times.length, out }; _alignCache.set(bars, m);
  }
  return m.out;
}
export { CHART_TYPES };
