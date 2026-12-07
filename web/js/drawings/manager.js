// Drawing manager: creation, selection, anchors, dragging, styles, lock/hide, z-order, persistence hooks.
// Points are stored as {t, p} (time, price) so drawings survive timeframe changes; anchored text uses {fx, fy}.
// Interaction follows TradingView: click-click or press-drag-release for 2-point tools, one click per point (with a
// live preview) for 3+ point tools, double-click / Enter to finish a polyline, Esc to cancel; Shift constrains lines
// to 0/45/90 degrees; Ctrl/Cmd held flips the magnet; Shift+click with the cursor is a throw-away measure.
import { TOOLS } from './tools.js';
import { visibleOnTf, Emitter, uid, hexA, fmtPrice, fmtDate, fmtTime, clamp } from '../core/util.js';

export const DEFAULT_STYLE = { color: '#2962ff', width: 2, dash: 'solid', fill: '#2962ff', fillOpacity: 0.12, extendL: false, extendR: false, fontSize: 14, text: '' };
const DASH = { solid: [], dashed: [6, 4], dotted: [1.5, 3] };
const FONT = '-apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, sans-serif';
const CURSOR_TOOLS = new Set(['cursor', 'cross', 'dot']);
const CLICK_SLOP = 6;     // px a press may move and still count as a click
let MC = null;            // shared measuring context for text boxes (hit-testing needs the same box as drawing)
function measureCtx() { if (!MC && typeof document !== 'undefined') MC = document.createElement('canvas').getContext('2d'); return MC; }

export class DrawingStore extends Emitter {
  constructor(list = []) { super(); this.list = list; }
  forSymbol(key) { return this.list.filter(d => d.symbol === key); }
  add(d) { this.list.push(d); this.emit('change', 'add', d); }
  remove(id) { this.list = this.list.filter(d => d.id !== id); this.emit('change', 'remove', id); }
  update(d, why = 'edit') { this.emit('change', why, d); }
  replaceAll(list) { this.list = list; this.emit('change', 'load'); }
}

export class DrawingManager extends Emitter {
  constructor(chart, store) {
    super();
    this.ch = chart; this.store = store;
    this.tool = 'cursor'; this.magnet = false; this.magnetStrong = false; this.stay = false; this.locked = false;   // locked = 'Lock all drawings'
    this.zoomBox = null;   // Zoom In tool: the rectangle being dragged
    this.sel = null; this.creating = null; this.drag = null; this.hoverId = null; this.measure = null;
    this.mods = { shift: false, ctrl: false };
    this.styleDefaults = {};
    chart.drawings = this;
    this._off = store.on('change', () => { if (this.sel && !this.store.list.some(d => d.id === this.sel)) this.sel = null; chart.invalidate(); });
  }
  destroy() { this._off?.(); }
  get key() { return this.ch.meta.instrument?.key; }
  get items() { return this.store.forSymbol(this.key); }
  get visibleItems() { return this.items.filter(d => !d.hidden && visibleOnTf(d.vis, this.ch.meta.tf)); }

  setTool(t) { this.tool = t; this.creating = null; this.measure = null; this.emit('tool', t); this.ch.invalidate(); }

  // ---------- coordinates
  toPx(pt) {
    if (pt.fx != null) return [this.ch.plotX0 + pt.fx * this.ch.plotW, pt.fy * (this.ch.mainPane.height)];
    return [this.ch.xOf(this.ch.timeToIndex(pt.t)), this.ch.yOf(this.ch.mainPane, pt.p)];
  }
  /** pixel -> stored point. Time snaps to the nearest bar (also beyond the last bar, extrapolated with the timeframe);
   *  price snaps to the nearest OHLC when the magnet is on (Ctrl/Cmd held flips it). free = no bar snapping. */
  fromPx(x, y, { anchored = false, free = false } = {}) {
    const ch = this.ch;
    if (anchored) return { fx: (x - ch.plotX0) / ch.plotW, fy: y / ch.mainPane.height };
    const fi = ch.indexAtX(x), i = free ? fi : Math.round(fi);
    return { t: ch.indexToTime(i), p: ch.priceAt(ch.mainPane, free ? y : this._magnetY(Math.round(fi), y)) };
  }
  fromHit(h, anchored = false, free = false) { return this.fromPx(h.x, h.y, { anchored, free }); }
  _magnetOn() { const on = !!(this.magnet || this.ch.settings.magnet); return this.mods.ctrl ? !on : on; }
  _magnetY(i, y) {
    const ch = this.ch, d = ch.disp;
    if (!this._magnetOn() || !d || i < 0 || i >= ch.n) return y;
    let best = null, bd = Infinity;
    for (const v of [d.open[i], d.high[i], d.low[i], d.close[i]]) { if (!isFinite(v)) continue; const yy = ch.yOf(ch.mainPane, v), dd = Math.abs(yy - y); if (dd < bd) { bd = dd; best = yy; } }
    return best != null && (this.magnetStrong || ch.settings.magnetStrong || this.mods.ctrl || bd < 30) ? best : y;
  }
  _mods(e) { if (e) this.mods = { shift: !!e.shiftKey, ctrl: !!(e.ctrlKey || e.metaKey) }; }
  /** Shift: constrain point k of a line tool to horizontal / vertical / 45 degrees around its partner point. */
  _constrain(d, k, pt) {
    const T = TOOLS[d.tool];
    if (!this.mods.shift || !T?.lineLike || d.pts.length < 2 || pt.fx != null) return pt;
    const o = this.toPx(d.pts[k === 0 ? 1 : 0]), [x, y] = this.toPx(pt), dx = x - o[0], dy = y - o[1];
    const ang = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI), a = Math.min(ang, 180 - ang);
    if (a < 22.5) return { t: pt.t, p: d.pts[k === 0 ? 1 : 0].p };
    if (a > 67.5) return { t: d.pts[k === 0 ? 1 : 0].t, p: pt.p };
    const r = Math.max(Math.abs(dx), Math.abs(dy)), nx = o[0] + Math.sign(dx || 1) * r, ny = o[1] + Math.sign(dy || 1) * r;
    return this.fromPx(nx, ny, { free: false });
  }

  geom(d) {
    const T = TOOLS[d.tool]; if (!T) return [];
    let P = d.pts.map(p => this.toPx(p));
    // preview of a drawing still being placed: pad the missing points with the last one so every tool renders
    if (T.n > 0 && P.length < T.n && !T.partial && P.length) while (P.length < T.n) P.push(P[P.length - 1]);
    try { return T.geom(P, d, this.ch) || []; } catch (e) { return []; }
  }
  /** pixel positions of a drawing's handles; handle k edits d.pts[k] unless the tool says otherwise */
  handles(d, g = null) {
    const T = TOOLS[d.tool]; const P = d.pts.map(p => this.toPx(p));
    if (T?.handles) { try { return T.handles(P, d, this.ch, g || this.geom(d)); } catch (_) { /* fall through */ } }
    return P;
  }

  // ---------- rendering
  render(c) {
    for (const d of this.visibleItems) this._draw(c, d);
    if (this.creating) this._draw(c, this.creating);
    if (this.measure) this._draw(c, this.measure);
    if (this.zoomBox) { const z = this.zoomBox, x = Math.min(z.x0, z.x1), y = Math.min(z.y0, z.y1); c.save(); c.fillStyle = hexA(this.ch.theme.accent || '#2962ff', 0.15); c.strokeStyle = this.ch.theme.accent || '#2962ff'; c.lineWidth = 1; c.fillRect(x, y, Math.abs(z.x1 - z.x0), Math.abs(z.y1 - z.y0)); c.strokeRect(x + 0.5, y + 0.5, Math.abs(z.x1 - z.x0), Math.abs(z.y1 - z.y0)); c.restore(); }
  }
  renderTop(c) {
    const show = (d, strong) => {
      if (!d || d.hidden) return;
      c.save();
      for (const [x, y] of this.handles(d)) { c.fillStyle = this.ch.theme.bg; c.strokeStyle = this.isLocked(d) ? '#9aa3b5' : this.ch.theme.accent; c.globalAlpha = strong ? 1 : 0.7; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, strong ? 5 : 4, 0, 7); c.fill(); c.stroke(); }
      c.restore();
    };
    const sel = this.selected();
    show(sel, true);
    if (this.hoverId && this.hoverId !== this.sel && CURSOR_TOOLS.has(this.tool)) show(this.items.find(x => x.id === this.hoverId), false);
    if (this.creating) show(this.creating, true);
  }
  renderAxisLabels(c, p, ax) {
    const d = this.selected() || this.creating;
    const lab = (price, col) => { const y = this.ch.yOf(p, price); if (!isFinite(y) || y < p.top || y > p.top + p.height) return; c.fillStyle = col; c.fillRect(ax + 1, y - 8.5, 69, 17); c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.font = '12px ' + FONT; c.fillText(fmtPrice(price, this.ch.priceDec), ax + 6, y); };
    for (const x of this.visibleItems) if (TOOLS[x.tool]?.axisPrice && x !== d) lab(x.pts[0].p, x.style.color);
    if (d && !d.hidden) for (const pt of this._axisPts(d)) if (pt.p != null) lab(pt.p, this.ch.theme.accent);
  }
  /** labels on the time axis: vertical / cross lines always, every anchor of the selected drawing */
  renderTimeLabels(c, y0, h) {
    const ch = this.ch, d = this.selected() || this.creating;
    const lab = (t, col) => {
      const x = ch.xOf(ch.timeToIndex(t)); if (!isFinite(x) || x < ch.plotX0 || x > ch.plotX0 + ch.plotW) return;
      c.font = '12px ' + FONT; const txt = ch.meta.intraday ? `${fmtDate(t)}  ${fmtTime(t)}` : fmtDate(t), tw = c.measureText(txt).width + 12;
      c.fillStyle = col; c.fillRect(clamp(x - tw / 2, 0, ch.W - tw), y0 + 3, tw, h - 6); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(txt, clamp(x, tw / 2, ch.W - tw / 2), y0 + h / 2);
    };
    for (const x of this.visibleItems) if (TOOLS[x.tool]?.axisTime && x !== d) lab(x.pts[0].t, x.style.color);
    if (d && !d.hidden) for (const pt of this._axisPts(d)) if (pt.t != null) lab(pt.t, ch.theme.accent);
  }
  _axisPts(d) {
    const T = TOOLS[d.tool];
    if (T?.position) return [d.pts[0], { p: d.pts[1].p, t: d.pts[1].t }, { p: d.pts[2].p }];
    if (T?.lock === 'p') return [{ p: d.pts[0].p }];
    if (T?.lock === 't') return [{ t: d.pts[0].t }];
    return d.pts;
  }

  _draw(c, d) {
    const st = Object.assign({}, DEFAULT_STYLE, d.style);
    const g = this.geom(d), ch = this.ch;
    const X0 = ch.plotX0, X1 = ch.plotX0 + ch.plotW, Y0 = 0, Y1 = ch.mainPane.top + ch.mainPane.height;
    c.save();
    c.beginPath(); c.rect(X0, 0, X1 - X0, Y1); c.clip();
    c.globalAlpha = st.opacity ?? 1;
    const hov = this.hoverId === d.id || this.sel === d.id;
    for (const pr of g) {
      const col = pr.color || st.color, w = (pr.width || st.width) + (hov && !pr.width ? 0.5 : 0);
      c.strokeStyle = col; c.lineWidth = w; c.setLineDash(pr.dash || DASH[st.dash] || []); c.lineCap = pr.cap || 'butt'; c.lineJoin = 'round';
      if (pr.k === 'line') {
        const [a, b] = extendSeg(pr.a, pr.b, pr.ext || [], X0, X1, Y0, Y1);
        c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
        if (pr.arrow) arrowHead(c, pr.a, pr.b, col);
      } else if (pr.k === 'poly') {
        if (pr.pts.length < 2) continue;
        c.beginPath(); pr.pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); if (pr.closed) c.closePath();
        if (pr.fill) { c.fillStyle = pr.solid ? (typeof pr.fill === 'string' ? pr.fill : st.color) : hexA(st.fill || st.color, st.fillOpacity); c.fill(); }
        if (!pr.noStroke && !pr.solid) { if (pr.color) c.strokeStyle = pr.color; c.stroke(); }
      } else if (pr.k === 'rect') {
        const [rx, rw] = rectX(pr, X0, X1);
        if (pr.fill) { c.fillStyle = typeof pr.fill === 'string' ? pr.fill : hexA(st.fill || st.color, st.fillOpacity); c.fillRect(rx, pr.y, rw, pr.h); }
        if (pr.stroke && !pr.noStroke) c.strokeRect(rx, pr.y, rw, pr.h);
      } else if (pr.k === 'ellipse') {
        c.beginPath(); c.ellipse(pr.cx, pr.cy, Math.max(0.1, pr.rx), Math.max(0.1, pr.ry), pr.rot || 0, pr.start ?? 0, pr.end ?? Math.PI * 2);
        if (pr.fill && !pr.noFill) { c.fillStyle = hexA(st.fill || st.color, st.fillOpacity); c.fill(); }
        c.stroke();
      } else if (pr.k === 'text') {
        const b = textBox(pr, st), size = pr.size || st.fontSize, lh = size * 1.25;
        c.font = `${pr.bold ? '600 ' : ''}${size}px ${FONT}`;
        if (pr.bg) { c.fillStyle = typeof pr.bg === 'string' ? pr.bg : hexA(ch.theme.bg, 0.85); c.fillRect(b[0], b[1], b[2], b[3]); }
        c.fillStyle = pr.color || (typeof pr.bg === 'string' ? '#fff' : st.color); c.textBaseline = 'top'; c.textAlign = pr.align || 'left';
        const pad = pr.bg ? 5 : 0, tx = pr.align === 'center' ? b[0] + b[2] / 2 : pr.align === 'right' ? b[0] + b[2] - pad : b[0] + pad;
        String(pr.text).split('\n').forEach((l, k) => c.fillText(l, tx, b[1] + (pr.bg ? 3 : 0) + k * lh + size * 0.1));
      }
    }
    c.restore();
  }

  // ---------- hit testing
  hitTest(x, y) {
    const items = this.visibleItems;
    for (let k = items.length - 1; k >= 0; k--) { const d = items[k]; if (this._hitOne(d, x, y)) return d; }
    return null;
  }
  _hitOne(d, x, y) {
    const ch = this.ch, X0 = ch.plotX0, X1 = ch.plotX0 + ch.plotW, Y1 = ch.mainPane.top + ch.mainPane.height;
    const tol = 5, st = Object.assign({}, DEFAULT_STYLE, d.style);
    if (x < X0 || x > X1 || y > Y1) return false;
    for (const pr of this.geom(d)) {
      if (pr.k === 'line') { const [a, b] = extendSeg(pr.a, pr.b, pr.ext || [], X0, X1, 0, Y1); if (segDist(x, y, a, b) < tol + (pr.width || st.width) / 2) return true; }
      else if (pr.k === 'poly') {
        for (let i = 1; i < pr.pts.length; i++) if (segDist(x, y, pr.pts[i - 1], pr.pts[i]) < tol + (pr.width || st.width) / 2) return true;
        if (pr.closed && (pr.fill || pr.solid) && pointInPoly(x, y, pr.pts)) return true;
      } else if (pr.k === 'rect') { const [rx, w] = rectX(pr, X0, X1); if (x >= rx - tol && x <= rx + w + tol && y >= pr.y - tol && y <= pr.y + pr.h + tol && (pr.fill || Math.min(Math.abs(x - rx), Math.abs(x - rx - w), Math.abs(y - pr.y), Math.abs(y - pr.y - pr.h)) < tol)) return true; }
      else if (pr.k === 'ellipse') {
        const nx = (x - pr.cx) / (pr.rx || 1), ny = (y - pr.cy) / (pr.ry || 1), r = Math.hypot(nx, ny);
        let inArc = true; if (pr.start != null || pr.end != null) { const a = ((Math.atan2(y - pr.cy, x - pr.cx) - (pr.start ?? 0)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); inArc = a <= (pr.end ?? 2 * Math.PI) - (pr.start ?? 0) + 0.05; }
        if (inArc && ((pr.fill && !pr.noFill && r <= 1) || Math.abs(r - 1) * Math.min(pr.rx, pr.ry) < tol)) return true;
      } else if (pr.k === 'text' && pr.hitBox !== false && String(pr.text).length) { const b = textBox(pr, st); if (x >= b[0] - 2 && x <= b[0] + b[2] + 2 && y >= b[1] - 2 && y <= b[1] + b[3] + 2) return true; }
    }
    return false;
  }
  _anchorAt(d, x, y) { const H = this.handles(d); for (let k = H.length - 1; k >= 0; k--) { const [ax, ay] = H[k]; if (Math.hypot(ax - x, ay - y) < 8) return k; } return -1; }

  cursor(h) {
    if (this.tool === 'eraser') return 'not-allowed';
    if (this.tool === 'zoomin') return 'zoom-in';
    if (!CURSOR_TOOLS.has(this.tool)) return 'crosshair';
    if (this.measure) return 'crosshair';
    const a = this._anchorUnder(h.x, h.y);
    if (a) { const T = TOOLS[a.d.tool]; if (T?.position) return a.k === 3 ? 'ew-resize' : a.k === 0 ? 'move' : 'ns-resize'; return T?.lock === 'p' ? 'ns-resize' : T?.lock === 't' ? 'ew-resize' : 'move'; }
    const d = this.hitTest(h.x, h.y);
    if (!d) return null;
    return d.id === this.sel && !this.isLocked(d) ? 'move' : 'pointer';
  }
  /** an editable anchor under the pointer: the selected drawing first, then the drawing under the pointer */
  _anchorUnder(x, y) {
    const sel = this.selected();
    if (sel && !this.isLocked(sel) && !sel.hidden) { const k = this._anchorAt(sel, x, y); if (k >= 0) return { d: sel, k }; }
    const items = this.visibleItems;
    for (let i = items.length - 1; i >= 0; i--) { const d = items[i]; if (this.isLocked(d) || d === sel) continue; const k = this._anchorAt(d, x, y); if (k >= 0) return { d, k }; }
    return null;
  }

  // ---------- pointer
  pointerDown(h, e) {
    this._mods(e);
    const tool = TOOLS[this.tool];
    // a throw-away measure: Shift+click starts it, the next click fixes it, the click after removes it
    if (this.measure) {
      if (this.measure._live) { this.measure._live = false; this.ch.invalidate(); return true; }
      this.measure = null; this.ch.invalidate();
    }
    if (!tool && this.tool !== 'eraser' && e?.shiftKey && e.button === 0) {
      const pt = this.fromHit(h);
      this.measure = { id: '_measure', tool: 'datepricerange', pts: [pt, { ...pt }], style: { ...DEFAULT_STYLE }, _live: true, _downX: h.x, _downY: h.y };
      this.ch.invalidate(); return true;
    }
    if (this.tool === 'zoomin') { this.zoomBox = { x0: h.x, y0: h.y, x1: h.x, y1: h.y }; this.ch.invalidate(); return true; }
    if (this.tool === 'eraser') { const d = this.hitTest(h.x, h.y); if (d && !this.isLocked(d)) { this.store.remove(d.id); if (this.sel === d.id) { this.sel = null; this.emit('select', null); } this.emit('commit'); } return true; }
    if (tool) {
      const pt = this.fromHit(h, tool.anchored, tool.free);
      if (this.creating) {
        const c = this.creating;
        c._downX = h.x; c._downY = h.y;
        if (tool.n === -1) { c.pts[c.pts.length - 1] = pt; c.pts.push({ ...pt }); c._k = c.pts.length - 1; this.ch.invalidate(); return true; }
        c.pts[c._k] = this._constrain(c, c._k, pt);   // the click itself places the point (touch / pen send no hover first)
        this._advance(c);
        return true;
      }
      if (this.sel) { this.sel = null; this.emit('select', null); }
      const d = { id: uid('d'), tool: this.tool, symbol: this.key, pts: [pt], style: Object.assign({}, DEFAULT_STYLE, this.styleDefaults[this.tool] || {}), locked: false, hidden: false, created: Date.now() };
      if (tool.defColor && !this.styleDefaults[this.tool]?.color) d.style.color = tool.defColor;
      if (tool.position) {
        // TradingView: one click places a position; stop 1 box below (long), target 2 boxes above, ~a fifth of the width
        const ch = this.ch, y = ch.yOf(ch.mainPane, pt.p), dir = tool.position === 'long' ? 1 : -1, box = Math.max(20, ch.mainPane.height * 0.06);
        const i0 = ch.timeToIndex(pt.t), w = Math.max(5, Math.round(Math.min(ch.plotW * 0.18, 180) / ch.view.spacing)), t2 = ch.indexToTime(Math.round(i0) + w);
        d.pts = [pt, { t: t2, p: ch.priceAt(ch.mainPane, y + dir * box) }, { t: t2, p: ch.priceAt(ch.mainPane, y - dir * 2 * box) }];
        this.creating = d; this._finish(); return true;
      }
      if (tool.n === 1) { this.creating = d; this._finish(); return true; }
      d.pts.push({ ...pt }); d._k = 1; d._downX = h.x; d._downY = h.y;
      this.creating = d;
      this.ch.invalidate();
      return true;
    }
    // cursor mode: an anchor (selected drawing first, then any hovered one), then any drawing
    const a = this._anchorUnder(h.x, h.y);
    if (a) {
      if (this.sel !== a.d.id) { this.sel = a.d.id; this.emit('select', a.d); }
      this.drag = this._startDrag(a.d, a.k, h); this.ch.invalidate(); return true;
    }
    const d = this.hitTest(h.x, h.y);
    if (d) {
      if (this.sel !== d.id) { this.sel = d.id; this.emit('select', d); }
      if (!this.isLocked(d)) this.drag = this._startDrag(d, -1, h);
      this.ch.invalidate();
      return true;
    }
    if (this.sel) { this.sel = null; this.emit('select', null); this.ch.invalidate(); }
    return false;
  }
  _startDrag(d, k, h) {
    const anchored = d.pts[0]?.fx != null;
    return { d, k, x0: h.x, y0: h.y, start: this.fromPx(h.x, h.y, { anchored, free: true }), pts0: JSON.parse(JSON.stringify(d.pts)), before: JSON.stringify(d.pts) };
  }
  _advance(c) {
    const T = TOOLS[c.tool];
    c._k++;
    if (c._k >= T.n) { c.pts.length = T.n; this._finish(); return; }
    c.pts[c._k] = { ...c.pts[c._k - 1] }; c.pts.length = c._k + 1;
    this.ch.invalidate();
  }
  pointerMove(h, e) {
    this._mods(e);
    if (this.measure?._live) { this.measure.pts[1] = this.fromHit(h); return; }
    if (this.zoomBox) { this.zoomBox.x1 = h.x; this.zoomBox.y1 = h.y; this.ch.invalidate(); return; }
    const c = this.creating;
    if (c) {
      const T = TOOLS[c.tool];
      if (T.n === -2) { const pt = this.fromHit(h, false, true); const last = this.toPx(c.pts[c.pts.length - 1]); if (Math.hypot(last[0] - h.x, last[1] - h.y) >= 2) c.pts.push(pt); }
      else c.pts[c._k] = this._constrain(c, c._k, this.fromHit(h, T.anchored, T.free));
      return;
    }
    const dr = this.drag; if (!dr) return;
    const d = dr.d, T = TOOLS[d.tool];
    if (dr.k >= 0 && !(T?.position && dr.k === 0)) {
      const anchored = d.pts[dr.k]?.fx != null, pt = this.fromHit(h, anchored, T?.free);
      if (T?.position) {
        if (dr.k === 1 || dr.k === 2) d.pts[dr.k] = { t: d.pts[dr.k].t, p: pt.p };
        else { const t = Math.max(pt.t, this.ch.indexToTime(Math.round(this.ch.timeToIndex(d.pts[0].t)) + 1)); d.pts[1] = { t, p: d.pts[1].p }; d.pts[2] = { t, p: d.pts[2].p }; }
      } else if (T?.lock === 'p') d.pts[dr.k] = { t: dr.pts0[dr.k].t, p: pt.p };
      else if (T?.lock === 't') d.pts[dr.k] = { t: pt.t, p: dr.pts0[dr.k].p };
      else d.pts[dr.k] = this._constrain(d, dr.k, pt);
    } else this._translate(d, dr, h);
    this.ch.invalidate();
  }
  /** move the whole drawing in bar-time (whole bars) + price space so it keeps its shape on any zoom / timeframe */
  _translate(d, dr, h) {
    const ch = this.ch, T = TOOLS[d.tool];
    const cur = this.fromPx(h.x, h.y, { anchored: dr.pts0[0]?.fx != null, free: true });
    const dI = T?.lock === 'p' ? 0 : Math.round(ch.indexAtX(h.x) - ch.indexAtX(dr.x0));
    let dP = T?.lock === 't' ? 0 : cur.p - dr.start.p;
    if (this._magnetOn() && dr.pts0[0]?.p != null && T?.lock !== 't') {   // magnet: snap the first point, carry the rest
      const p0 = dr.pts0[0], i = Math.round(ch.timeToIndex(p0.t) + dI), y = ch.yOf(ch.mainPane, p0.p + dP), sy = this._magnetY(i, y);
      if (sy !== y) dP = ch.priceAt(ch.mainPane, sy) - p0.p;
    }
    d.pts = dr.pts0.map(p => p.fx != null ? { fx: p.fx + (cur.fx - dr.start.fx), fy: p.fy + (cur.fy - dr.start.fy) }
      : { t: dI ? ch.indexToTime(ch.timeToIndex(p.t) + dI) : p.t, p: p.p + dP });
  }
  pointerUp(h, e) {
    this._mods(e);
    const m = this.measure;
    if (m?._live && Math.hypot(h.x - m._downX, h.y - m._downY) > CLICK_SLOP) { m._live = false; this.ch.invalidate(); return; }
    if (this.zoomBox) { const z = this.zoomBox; this.zoomBox = null; z.x1 = h.x; this._zoomTo(z); return; }
    const c = this.creating;
    if (c) {
      const T = TOOLS[c.tool];
      if (T.n === -2) { this._finish(); return; }
      // press-drag-release places the current point (a plain click leaves it following the pointer)
      if (T.n > 1 && c._downX != null && Math.hypot(h.x - c._downX, h.y - c._downY) > CLICK_SLOP) { c._downX = null; this._advance(c); }
      return;
    }
    if (this.drag) { const d = this.drag.d; const changed = JSON.stringify(d.pts) !== this.drag.before; this.drag = null; if (changed) { this.store.update(d, 'move'); this.emit('commit'); } }
  }
  hover(h, e) {
    this._mods(e);
    if (this.measure?._live) { this.measure.pts[1] = this.fromHit(h); this.ch.invalidate(); return; }
    if (this.creating && TOOLS[this.creating.tool].n !== -2) { const c = this.creating, T = TOOLS[c.tool]; c.pts[c._k] = this._constrain(c, c._k, this.fromHit(h, T.anchored, T.free)); this.ch.invalidate(); return; }
    if (CURSOR_TOOLS.has(this.tool) || this.tool === 'eraser') {
      const a = this._anchorUnder(h.x, h.y), d = a?.d || this.hitTest(h.x, h.y); const id = d?.id || null;
      if (id !== this.hoverId) { this.hoverId = id; this.ch.invalidate(); }
    }
  }
  dblclick(h) {
    if (this.creating && TOOLS[this.creating.tool].n === -1) { this.finishPoly(); return true; }
    if (!CURSOR_TOOLS.has(this.tool)) return !!TOOLS[this.tool];
    const d = this.hitTest(h.x, h.y);
    if (d) { this.sel = d.id; if (TOOLS[d.tool].text) this.emit('edittext', d); else this.emit('edit', d); return true; }
    return false;
  }
  /** finish a polyline / path (double-click or Enter): drop the floating preview point and duplicate clicks */
  finishPoly() {
    const c = this.creating; if (!c || TOOLS[c.tool].n !== -1) return false;
    c.pts.pop();
    const out = [];
    for (const p of c.pts) { const q = out[out.length - 1]; if (q) { const a = this.toPx(p), b = this.toPx(q); if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 3) continue; } out.push(p); }
    c.pts = out;
    if (c.pts.length < 2) { this.cancel(); return true; }
    this._finish(); return true;
  }
  _finish() {
    const d = this.creating; this.creating = null;
    if (!d) return;
    const T = TOOLS[d.tool];
    delete d._k; delete d._downX; delete d._downY;
    if (T.n > 0 && d.pts.length < T.n) return;
    if (T.n < 0 && d.pts.length < 2) return;
    this.store.add(d); this.sel = d.id;
    if (!this.stay) this.setTool('cursor');
    this.emit('select', d);
    // text tools open the editor at once; the dialog commits (one undo step) or removes an empty drawing on cancel
    if (T.text) { d._fresh = true; this.emit('edittext', d); }
    else this.emit('commit');
    this.ch.invalidate();
  }
  cancel() {
    const had = !!(this.creating || this.measure || this.zoomBox);
    this.creating = null; this.measure = null; this.zoomBox = null; this.ch.invalidate();
    return had;
  }

  // ---------- Zoom In / Zoom Out (TradingView): drag a box -> show that time range (price auto-scales); each zoom is pushed
  // on the chart's zoom stack and Zoom Out pops it. A plain click (no box) zooms in 2x around the click.
  _zoomTo(z) {
    const ch = this.ch, a = ch.indexAtX(Math.min(z.x0, z.x1)), b = ch.indexAtX(Math.max(z.x0, z.x1));
    const st = ch.zoomStack || (ch.zoomStack = []);
    st.push({ spacing: ch.view.spacing, end: ch.view.end, scales: ch.panes.map(p => ({ id: p.id, auto: p.auto, min: p.min, max: p.max })) });
    if (Math.abs(z.x1 - z.x0) < CLICK_SLOP) { const ax = (z.x0 + z.x1) / 2, ai = ch.indexAtX(ax); ch.view.spacing = clamp(ch.view.spacing * 2, 0.5, 80); ch.view.end = ai + (ch.plotX0 + ch.plotW - ch.view.spacing / 2 - ax) / ch.view.spacing; }
    else { const bars = Math.max(2, b - a); ch.view.spacing = clamp(ch.plotW / bars, 0.5, 80); ch.view.end = b; }
    for (const p of ch.panes) p.auto = true;
    this.setTool('cursor');
    ch.invalidate(); ch.emit?.('viewport', ch.visibleRange()); this.emit('zoom', st.length);
  }
  zoomOut() {
    const ch = this.ch, v = ch.zoomStack?.pop(); if (!v) return false;
    ch.view.spacing = v.spacing; ch.view.end = v.end;
    for (const s of v.scales || []) { const p = ch.panes.find(x => x.id === s.id); if (p) Object.assign(p, { auto: s.auto, min: s.min, max: s.max }); }
    ch.invalidate(); ch.emit?.('viewport', ch.visibleRange()); this.emit('zoom', ch.zoomStack.length);
    return true;
  }

  // ---------- commands
  selected() { return this.sel && this.items.find(x => x.id === this.sel); }
  deselect() { if (this.sel) { this.sel = null; this.emit('select', null); this.ch.invalidate(); } }
  /** Delete key / eraser respect locks; force (the floating toolbar's Remove button) removes a locked drawing too */
  deleteSelected(force = false) { const d = this.selected(); if (d && (force || !this.isLocked(d))) { this.store.remove(d.id); this.sel = null; this.emit('select', null); this.emit('commit'); } }
  _clone(src, bars) {
    const c = JSON.parse(JSON.stringify(src)); c.id = uid('d'); c.symbol = this.key; c.created = Date.now(); delete c._fresh;
    c.pts = c.pts.map(p => p.fx != null ? { fx: p.fx + 0.02, fy: p.fy + 0.02 } : { t: this.ch.indexToTime(this.ch.timeToIndex(p.t) + bars), p: p.p });
    return c;
  }
  duplicate(d = this.selected()) {
    if (!d) return;
    const c = this._clone(d, 3);
    this.store.add(c); this.sel = c.id; this.emit('select', c); this.emit('commit');
    return c;
  }
  /** Ctrl/Cmd+C: remember the selected drawing (shared by every chart cell) */
  copy() { const d = this.selected(); if (!d) return false; DrawingManager.clipboard = { d: JSON.parse(JSON.stringify(d)), n: 0 }; return true; }
  /** Ctrl/Cmd+V: paste a clone a few bars to the right of the original (further right on each paste) */
  paste() {
    const cb = DrawingManager.clipboard; if (!cb) return null;
    cb.n++;
    const c = this._clone(cb.d, 3 * cb.n); c.locked = false;
    this.store.add(c); this.sel = c.id; this.emit('select', c); this.emit('commit');
    return c;
  }
  setStyle(d, style) { Object.assign(d.style, style); delete d._fresh; this.store.update(d, 'style'); this.emit('commit'); }
  toggleLock(d) { d.locked = !d.locked; this.store.update(d); this.emit('commit'); }
  toggleHide(d) { d.hidden = !d.hidden; if (d.hidden && this.sel === d.id) { this.sel = null; this.emit('select', null); } this.store.update(d); this.emit('commit'); }
  isLocked(d) { return !!(d && (d.locked || this.locked)); }
  /** remove every drawing on this symbol; locked ones only when includeLocked (TradingView: 'Always remove locked drawings') */
  removeAll(includeLocked = true) { for (const d of this.items) if (includeLocked || !d.locked) this.store.remove(d.id); this.sel = null; this.emit('select', null); this.emit('commit'); }
  bringToFront(d) { this.store.list = this.store.list.filter(x => x !== d).concat([d]); this.store.update(d); this.emit('commit'); }
  sendToBack(d) { this.store.list = [d].concat(this.store.list.filter(x => x !== d)); this.store.update(d); this.emit('commit'); }
  fitAll() {
    const ts = this.items.flatMap(d => d.pts.filter(p => p.t != null).map(p => p.t)); if (!ts.length) return;
    this.ch.setVisibleRange(Math.min(...ts), Math.max(...ts));
  }
  /** a line drawing as an alert definition (time-price segment, left to right, with its extensions), or null */
  lineAlertParams(d) {
    const T = TOOLS[d.tool]; if (!T?.lineAlert || d.pts.length < 2 || d.pts[0].t == null) return null;
    let [a, b] = d.pts, el, er;
    if (d.tool === 'ray') { el = false; er = true; }
    else if (d.tool === 'extended') { el = er = true; }
    else { el = !!d.style.extendL; er = !!d.style.extendR; }
    if (Math.abs(a.t - b.t) < 1) return null;                      // vertical: no price as a function of time
    if (b.t < a.t) { [a, b] = [b, a]; [el, er] = [er, el]; }
    return { t1: a.t, p1: +a.p.toFixed(6), t2: b.t, p2: +b.p.toFixed(6), extend_left: el, extend_right: er };
  }
}
DrawingManager.clipboard = null;

function rectX(pr, X0, X1) {
  const e = Array.isArray(pr.ext) ? pr.ext : [false, !!pr.ext];
  const l = e[0] ? X0 - 10 : pr.x, r = e[1] ? X1 + 10 : pr.x + pr.w;
  return [l, r - l];
}
function textBox(pr, st) {
  const size = pr.size || st.fontSize || 14, lh = size * 1.25, lines = String(pr.text).split('\n');
  const c = measureCtx(); let w;
  if (c) { c.font = `${pr.bold ? '600 ' : ''}${size}px ${FONT}`; w = Math.max(...lines.map(l => c.measureText(l).width)); }
  else w = Math.max(...lines.map(l => l.length)) * size * 0.55;
  const pad = pr.bg ? 5 : 0, W = w + pad * 2, H = lines.length * lh + (pr.bg ? 6 : 0);
  const x = pr.align === 'center' ? pr.x - W / 2 : pr.align === 'right' ? pr.x - W + pad : pr.x - pad;
  const b = pr.baseline || 'alphabetic';
  const y = b === 'middle' ? pr.y - H / 2 : b === 'top' ? pr.y : b === 'bottom' ? pr.y - H : pr.y - size * 0.95 - (pr.bg ? 3 : 0);
  return [x, y, W, H];
}
function extendSeg(a, b, ext, X0, X1, Y0, Y1) {
  let [x1, y1] = a, [x2, y2] = b;
  const dx = x2 - x1, dy = y2 - y1;
  if (!ext[0] && !ext[1]) return [a, b];
  const big = 1e5;
  if (Math.abs(dx) < 1e-9) { // vertical
    if (Math.abs(dy) < 1e-9) return [a, b];
    return [[x1, ext[0] ? (dy > 0 ? Y0 - big : Y1 + big) : y1], [x2, ext[1] ? (dy > 0 ? Y1 + big : Y0 - big) : y2]].map(p => [p[0], clamp(p[1], Y0 - 10, Y1 + 10)]);
  }
  const m = dy / dx;
  const at = x => [x, y1 + m * (x - x1)];
  const L = dx > 0 ? X0 - 10 : X1 + 10, R = dx > 0 ? X1 + 10 : X0 - 10;
  return [ext[0] ? at(L) : a, ext[1] ? at(R) : b];
}
function segDist(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
function pointInPoly(x, y, pts) { let ins = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
function arrowHead(c, a, b, col) { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), s = 9; c.setLineDash([]); c.fillStyle = col; c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(b[0] - s * Math.cos(ang - 0.4), b[1] - s * Math.sin(ang - 0.4)); c.lineTo(b[0] - s * Math.cos(ang + 0.4), b[1] - s * Math.sin(ang + 0.4)); c.closePath(); c.fill(); }
export { fmtDate, fmtTime };
