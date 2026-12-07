// On-chart paper-trading objects (TradingView "Trading" layer): execution arrows, the position line with live P&L,
// working order lines and TP/SL bracket lines. Lines are dragged to change price, TP/SL handles are dragged out of a
// position or entry-order line, the X closes / cancels. Drawn on the chart's base canvas through chart.trading hooks.
import { fmtPrice, decimalsFor } from '../core/util.js';
import { pnl, projected, fmtMoney as fmtMoneyINR, fmtQty, typeLabel, orderPrice, roundTick } from './paper-math.js';

const FONT = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
const C = { buy: '#2962ff', sell: '#f23645', tp: '#089981', sl: '#f23645', up: '#089981', down: '#f23645' };
const H = 20;                      // label height

function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

export class TradingOverlay {
  constructor(chart, cell, actions) {
    this.chart = chart; this.cell = cell; this.actions = actions;
    this.data = { pos: null, orders: [], fills: [], meta: null };
    this.hits = []; this.lines = []; this.drag = null; this.hot = null;
    chart.trading = this;
    const s = chart.settings;
    for (const k of ['tradePositions', 'tradeOrders', 'tradeExecutions']) if (s[k] === undefined) s[k] = true;
  }
  setData(d) { if (this.mode === 'replay') { this._saved = d; return; } this.data = d; this.chart.invalidate(); }
  /** Bar Replay: draw the replay account instead of the paper account (d = {pos, orders, fills, meta, fmtMoney}); null restores paper. */
  setReplayData(d, actions) {
    if (d == null) { if (this.mode === 'replay') { this.mode = null; this.data = this._saved || { pos: null, orders: [], fills: [], meta: null }; this.actions = this._savedActions || this.actions; } this.drag = null; this.chart.invalidate(); return; }
    if (this.mode !== 'replay') { this._saved = this.data; this._savedActions = this.actions; this.mode = 'replay'; }
    this.data = d; this.actions = actions || this.actions; this.chart.invalidate();
  }
  get on() { const ch = this.chart; if (this.mode === 'replay') return ch.replayCut != null && ch.n > 0; return ch.replayCut == null && !!this.cell.ins && this.data.key === this.cell.ins.key && ch.n > 0; }
  get tick() { return this.cell.ins?.tick || 0.05; }
  get dec() { return this.chart.priceDec ?? decimalsFor(this.tick); }
  ltp() { const ch = this.chart, r = ch.raw; if (this.mode === 'replay') { const b = ch.bars; return b.close.length ? b.close[b.close.length - 1] : null; } return ch.live?.ltp ?? (r.close.length ? r.close[r.close.length - 1] : null); }
  k() { const m = this.data.meta, p = this.data.pos; return p ? (p.mult || 1) * (p.fx || 1) : m ? (m.mult || 1) * (m.fx || 1) : 1; }

  // ---------------------------------------------------------------- model -> lines
  _build() {
    const S = this.chart.settings, out = [], { pos, orders } = this.data, d = this.drag;
    const live = o => d && d.line && d.line.id === o ? d.price : null;
    const kids = orders.filter(o => o.parent_id && pos && pos.qty);
    if (S.tradePositions !== false && pos && pos.qty) {
      out.push({ id: 'pos', kind: 'pos', price: pos.avg, color: pos.qty > 0 ? C.buy : C.sell, solid: true, qty: pos.qty,
        canTP: !kids.some(o => o.otype === 'LIMIT'), canSL: !kids.some(o => o.otype !== 'LIMIT') });
    }
    if (S.tradeOrders !== false) for (const o of orders) {
      const isKid = !!o.parent_id, p = live(o) ?? orderPrice(o);
      if (isKid && !(pos && pos.qty)) continue;
      out.push({ id: o, kind: isKid ? (o.otype === 'LIMIT' ? 'tp' : 'sl') : 'order', o, price: p, qty: o.qty, drag: true,
        color: isKid ? (o.otype === 'LIMIT' ? C.tp : C.sl) : (o.side === 'BUY' ? C.buy : C.sell), canTP: !isKid && !o.tp, canSL: !isKid && !o.sl });
      if (!isKid) for (const f of ['tp', 'sl']) if (o[f]) {
        const ghost = { id: o.id + ':' + f, kind: 'p' + f, o, field: f, qty: o.qty, drag: true, color: f === 'tp' ? C.tp : C.sl };
        ghost.price = d && d.line && d.line.id === ghost.id ? d.price : o[f];
        out.push(ghost);
      }
    }
    if (d && d.kind === 'handle') out.push({ id: 'new', kind: 'n' + d.field, from: d.line, field: d.field, price: d.price, qty: d.line.qty, color: d.field === 'tp' ? C.tp : C.sl });
    for (const L of out) if (L.id === (d?.line?.id) && d.kind === 'move') L.price = d.price;
    return out;
  }
  _entryFor(L) {            // entry price/side a TP/SL is measured against
    const { pos } = this.data;
    if (L.kind === 'tp' || L.kind === 'sl') return pos ? { side: pos.qty > 0 ? 'BUY' : 'SELL', entry: pos.avg } : null;
    if (L.kind === 'ptp' || L.kind === 'psl') return { side: L.o.side, entry: orderPrice(L.o) || this.ltp() };
    if (L.kind === 'ntp' || L.kind === 'nsl') { const f = L.from; return f.kind === 'pos' ? { side: pos.qty > 0 ? 'BUY' : 'SELL', entry: pos.avg } : { side: f.o.side, entry: orderPrice(f.o) || this.ltp() }; }
    return null;
  }
  _text(L) {
    const fmtMoney = this.data.fmtMoney || fmtMoneyINR;
    if (L.kind === 'pos') {
      const v = pnl(this.data.pos, this.ltp()), cost = Math.abs(L.qty) * L.price * this.k();
      return { t: `${fmtMoney(v)}${cost ? ` (${v >= 0 ? '+' : ''}${(v / cost * 100).toFixed(2)}%)` : ''}`, col: v > 0 ? C.up : v < 0 ? C.down : null };
    }
    if (L.kind === 'order') return { t: typeLabel(L.o) + (this.drag?.line === L || this.drag?.line?.id === L.id ? ' ' + fmtPrice(L.price, this.dec) : '') };
    const e = this._entryFor(L); if (!e) return { t: '' };
    const v = projected(e.side, e.entry, L.price, Math.abs(L.qty), this.k()), pct = e.entry ? (L.price - e.entry) / e.entry * 100 * (e.side === 'BUY' ? 1 : -1) : 0;
    const name = L.kind.endsWith('tp') ? 'TP' : 'SL';
    return { t: `${name} ${fmtMoney(v)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, col: v > 0 ? C.up : v < 0 ? C.down : null };
  }

  // ---------------------------------------------------------------- render
  render(c, p) {
    this.hits = []; this.lines = [];
    if (!this.on) return;
    const ch = this.chart, x0 = ch.plotX0, w = ch.plotW;
    c.save(); c.font = '11px ' + FONT; c.textBaseline = 'middle';
    if (ch.settings.tradeExecutions !== false && !ch.disp?.synthetic) this._renderFills(c, p);
    const lines = this.lines = this._build(), placed = [];
    for (const L of lines) {
      const y = Math.round(ch.yOf(p, L.price)) + 0.5; L.y = y;
      if (y < p.top - 2 || y > p.top + p.height + 2) continue;
      c.strokeStyle = L.color; c.lineWidth = 1; c.setLineDash(L.solid ? [] : [5, 4]); c.globalAlpha = L.kind.startsWith('n') ? 0.8 : 1;
      c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); c.setLineDash([]);
      let right = x0 + w - 30;                                  // labels sit left of the price scale; overlapping ones step left
      for (let moved = true; moved;) { moved = false; for (const q of placed) if (Math.abs(q.y - y) < H && right > q.left - 4 && right - 40 < q.right) { right = q.left - 4; moved = true; } }
      placed.push({ y, right, left: this._label(c, L, right, y) });
      c.globalAlpha = 1;
    }
    c.restore();
  }
  _label(c, L, right, y) {
    const segs = [], tx = this._text(L);
    if (L.canSL && !this.drag) segs.push({ t: 'SL', act: 'sl', bg: null, fg: C.sl, border: C.sl });
    if (L.canTP && !this.drag) segs.push({ t: 'TP', act: 'tp', bg: null, fg: C.tp, border: C.tp });
    const th = this.chart.theme;
    if (tx.t) segs.push({ t: tx.t, act: L.kind === 'pos' ? 'info' : 'body', bg: th.bg, fg: tx.col || th.textStrong, border: L.color });
    segs.push({ t: fmtQty(L.qty), act: 'body', bg: L.color, fg: '#fff', border: L.color });
    if (!L.kind.startsWith('n')) segs.push({ t: '×', act: 'x', bg: th.bg, fg: L.color, border: L.color });
    for (const s of segs) s.w = Math.ceil(c.measureText(s.t).width) + (s.t === '×' ? 12 : 12);
    let x = right - segs.reduce((a, s) => a + s.w, 0); const left = x;
    const top = Math.round(y - H / 2) + 0.5;
    for (const s of segs) {
      rr(c, x, top, s.w, H, 2);
      c.fillStyle = s.bg || (this.chart.theme.bg); c.fill(); c.strokeStyle = s.border; c.lineWidth = 1; c.stroke();
      c.fillStyle = s.fg; c.textAlign = 'center'; c.font = (s.act === 'x' ? '14px ' : s.act === 'tp' || s.act === 'sl' ? '600 10px ' : '11px ') + FONT;
      c.fillText(s.t, x + s.w / 2, y + 0.5);
      this.hits.push({ x, y: top, w: s.w, h: H, act: s.act, L });
      x += s.w;
    }
    c.font = '11px ' + FONT;
    return left;
  }
  _renderFills(c, p) {
    const ch = this.chart, { from, to } = ch.visibleRange(), n = ch.n;
    for (const f of this.data.fills || []) {
      const i = Math.min(n - 1, Math.floor(ch.timeToIndex(f.ts) + 1e-6));
      if (i < from - 1 || i > to + 1 || i < 0) continue;
      const x = Math.round(ch.xOf(i)), y = ch.yOf(p, f.price), buy = f.side === 'BUY', col = buy ? C.buy : C.sell, s = buy ? 1 : -1;
      c.fillStyle = col; c.beginPath();
      c.moveTo(x, y + s * 1); c.lineTo(x - 5, y + s * 8); c.lineTo(x - 1.5, y + s * 8); c.lineTo(x - 1.5, y + s * 14); c.lineTo(x + 1.5, y + s * 14); c.lineTo(x + 1.5, y + s * 8); c.lineTo(x + 5, y + s * 8); c.closePath(); c.fill();
      c.textAlign = 'center'; c.font = '10px ' + FONT; c.fillText(`${buy ? 'Buy' : 'Sell'} ${fmtQty(f.qty)}`, x, y + s * 22);
    }
  }
  renderAxisLabels(c, p, x) {
    if (!this.on) return;
    const ch = this.chart;
    c.save(); c.font = '12px ' + FONT; c.textBaseline = 'middle'; c.textAlign = 'left';
    for (const L of this.lines) {
      const y = ch.yOf(p, L.price); if (y < p.top || y > p.top + p.height) continue;
      c.fillStyle = L.color; rr(c, x + 1, y - 8.5, 68, 17, 2); c.fill();
      c.fillStyle = '#fff'; c.fillText(ch.fmtAxis(p, L.price), x + 6, y);
    }
    c.restore();
  }

  // ---------------------------------------------------------------- pointer
  _hitAt(h) {
    for (let k = this.hits.length - 1; k >= 0; k--) { const b = this.hits[k]; if (h.x >= b.x && h.x <= b.x + b.w && h.y >= b.y && h.y <= b.y + b.h) return b; }
    for (const L of this.lines) if (L.drag && L.y != null && Math.abs(h.y - L.y) <= 3) return { act: 'line', L };
    return null;
  }
  cursor(h) {
    if (!this.on) return null;
    if (this.drag) return 'ns-resize';
    const b = this._hitAt(h); if (!b) return null;
    return b.act === 'x' || b.act === 'info' ? 'pointer' : (b.act === 'tp' || b.act === 'sl' || b.L.drag) ? 'ns-resize' : 'default';
  }
  pointerDown(h) {
    if (!this.on || h.pane?.id !== 'main') return false;
    const b = this._hitAt(h); if (!b) return false;
    const L = b.L;
    if (b.act === 'tp' || b.act === 'sl') this.drag = { kind: 'handle', field: b.act, line: L, price: L.price, y0: h.y, moved: false, b };
    else if (L.drag && (b.act === 'body' || b.act === 'line')) this.drag = { kind: 'move', line: L, price: L.price, y0: h.y, moved: false, b };
    else this.drag = { kind: 'click', line: L, b, y0: h.y, moved: false };
    return true;
  }
  pointerMove(h) {
    const d = this.drag; if (!d) return;
    if (Math.abs(h.y - d.y0) > 2) d.moved = true;
    if ((d.kind === 'move' || d.kind === 'handle') && d.moved && h.pane?.id === 'main' && h.price != null) { d.price = roundTick(h.price, this.tick); this.chart.invalidate(); }
  }
  pointerUp() {
    const d = this.drag; this.drag = null; if (!d) return;
    const L = d.line, A = this.actions;
    if (!d.moved) {
      if (d.b.act === 'x') {
        if (L.kind === 'pos') A.closePosition(this.cell);
        else if (L.kind === 'ptp' || L.kind === 'psl') A.modifyOrder(this.cell, L.o, { [L.field]: null });
        else A.cancelOrder(this.cell, L.o);
      } else if (d.b.act === 'info' || d.b.act === 'body') A.openAccount?.(L);
      this.chart.invalidate(); return;
    }
    if (d.kind === 'move') {
      if (L.kind === 'ptp' || L.kind === 'psl') A.modifyOrder(this.cell, L.o, { [L.field]: d.price });
      else A.modifyOrder(this.cell, L.o, { [L.o.otype === 'LIMIT' ? 'price' : 'trigger']: d.price });
    } else if (d.kind === 'handle') {
      if (L.kind === 'pos') A.setBrackets(this.cell, { [d.field]: d.price });
      else A.modifyOrder(this.cell, L.o, { [d.field]: d.price });
    }
    // keep the dragged price on screen until the server answers (refresh replaces it)
    if (d.kind === 'move' && L.o) { if (L.kind === 'ptp' || L.kind === 'psl') L.o[L.field] = d.price; else L.o[L.o.otype === 'LIMIT' ? 'price' : 'trigger'] = d.price; }
    this.chart.invalidate();
  }
}
