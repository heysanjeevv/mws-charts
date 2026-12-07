// Replay Trading account (pure, client-side; unit-tested in tests/js/replay.test.mjs). A separate virtual account for
// Bar Replay, never the live paper account. Money is in the instrument's quote currency (INR for Indian markets, USDT
// for BTCUSDT ...), so no FX. The accounting mirrors server/paper.py:
//   adds        avg = (avg*|q| + price*|add|) / |q + add|
//   reduce      realised += (exit - avg) * closed_qty * direction * k        (k = contract multiplier, 1 except MT5)
//   reversal    a fill larger than the position closes it and opens the remainder at the fill price
//   charges     per fill via charges.js (same tariff as paper), attributed pro-rata to the closed quantity
//   balance     = starting capital + realised - all charges;  equity = balance + unrealised
// Fills come from the replay price path, second by second (onEntry):
//   MARKET      the current replay price (no slippage: the replay price is the only price there is)
//   LIMIT       marketable when placed -> current price; resting -> fills when the path touches the limit: at the limit
//               when the previous replay price was on the other side, at the first price after a session gap when the
//               market opened beyond it (price improvement)
//   STOP (SL-M) triggers when the path touches the trigger: fills at the trigger, or at the first price after a session
//               gap when it opened through it (slippage)
//   STOP-LIMIT  triggers at the trigger, then works as a LIMIT at `price`
//   TP / SL     an entry's tp/sl create OCO exits (LIMIT at tp, SL-M at sl) on fill; exits are reduce-only and follow
//               the position size; when one fills the sibling is cancelled. On the same 1-second entry, the stop is
//               checked first (conservative, same order as paper.py).
import { leg, segmentFor } from './charges.js';

const OPEN_ST = ['OPEN', 'TRIGGERED'];
const r2 = x => Math.round(x * 100) / 100;
const dec = s => { const t = String(s); if (t.includes('e-')) return +t.split('e-')[1]; const d = t.split('.')[1]; return d ? d.length : 0; };
const rt = (p, tick) => tick > 0 ? +(Math.round(p / tick) * tick).toFixed(Math.min(10, dec(tick))) : p;

export function newPos() { return { qty: 0, avg: 0, realized: 0, charges: 0, open_charges: 0, opened: null, fills: 0 }; }

/** Port of server/paper.py apply_fill: average-price method. Returns the closed trade segments. */
export function applyFill(p, side, qty, price, chg = 0, k = 1, ts = 0) {
  const q = side === 'BUY' ? qty : -qty, P = p.qty, out = [];
  p.charges += chg; p.fills += 1;
  if (P === 0 || (P > 0) === (q > 0)) {
    const nw = P + q;
    p.avg = P === 0 ? price : (p.avg * Math.abs(P) + price * Math.abs(q)) / Math.abs(nw);
    p.qty = nw; p.open_charges += chg;
    if (P === 0) p.opened = ts;
    return out;
  }
  const m = Math.min(Math.abs(q), Math.abs(P)), d = P > 0 ? 1 : -1;
  const gross = (price - p.avg) * m * d * k;
  const entryCh = p.open_charges * m / Math.abs(P), exitCh = chg * m / Math.abs(q);
  p.open_charges -= entryCh; p.realized += gross;
  out.push({ side: d > 0 ? 'LONG' : 'SHORT', qty: m, entry: p.avg, exit: price, entry_ts: p.opened, exit_ts: ts, gross, charges: entryCh + exitCh, net: gross - entryCh - exitCh });
  if (Math.abs(q) <= Math.abs(P)) {
    p.qty = +(P + q).toFixed(10);
    if (Math.abs(p.qty) < 1e-12) { p.qty = 0; p.avg = 0; p.open_charges = 0; p.opened = null; }
  } else {
    const rem = Math.abs(q) - m;
    p.qty = q > 0 ? rem : -rem; p.avg = price; p.open_charges = chg * rem / Math.abs(q); p.opened = ts;
  }
  return out;
}

export class ReplayBook {
  constructor({ ins = {}, capital = 1_000_000, ccy = 'INR', product = 'MIS' } = {}) {
    this.ins = { key: ins.key, display: ins.display, type: ins.type || 'EQ', exch: ins.exch || 'NSE', tick: ins.tick || 0.05, contract: ins.contract };
    this.product = product; this.ccy = ccy;
    this.k = this.ins.exch === 'MT5' ? (+ins.contract || 1) : 1;
    this.seg = segmentFor(this.ins.type, product, this.ins.exch);
    this.reset(capital);
  }
  reset(capital = this.initial || 1_000_000) {
    this.initial = capital; this.pos = newPos(); this.orders = []; this.fills = []; this.trades = []; this.nextId = 1; this.events = [];
  }
  charge(side, qty, px) { return leg(side, qty, px, this.seg, this.k).total; }

  // ------------------------------------------------------------ orders
  /** o: {side, qty, otype: MARKET|LIMIT|SL-M|SL (STOP = SL-M), price?, trigger?, tp?, sl?}. px = current replay price. */
  place(o, px, t) {
    if (px != null) { this.last = px; this.lastT = t; }
    const tick = this.ins.tick;
    const x = { id: this.nextId++, side: o.side, qty: +o.qty, otype: o.otype === 'STOP' ? 'SL-M' : o.otype, price: o.price != null && o.price !== '' ? rt(+o.price, tick) : null,
      trigger: o.trigger != null && o.trigger !== '' ? rt(+o.trigger, tick) : null, tp: o.tp ? rt(+o.tp, tick) : null, sl: o.sl ? rt(+o.sl, tick) : null,
      parent_id: o.parent_id || null, status: 'OPEN', created: t, updated: t, note: o.note || null };
    const err = this._validate(x, px);
    if (err) { x.status = 'REJECTED'; x.reject_reason = err; this.orders.push(x); return x; }
    if (x.otype === 'MARKET') { x.price = x.trigger = null; }
    if (x.otype === 'LIMIT') x.trigger = null;
    if (x.otype === 'SL-M') x.price = null;
    this.orders.push(x);
    if (x.otype === 'MARKET') this._fill(x, px, t);
    else if (x.otype === 'LIMIT' && ((x.side === 'BUY' && px <= x.price) || (x.side === 'SELL' && px >= x.price))) this._fill(x, px, t);   // marketable limit: fills now, at the market
    return x;
  }
  _validate(x, px) {
    if (x.side !== 'BUY' && x.side !== 'SELL') return 'Side must be BUY or SELL';
    if (!['MARKET', 'LIMIT', 'SL', 'SL-M'].includes(x.otype)) return 'Order type must be MARKET, LIMIT, STOP or STOP LIMIT';
    if (!(x.qty > 0)) return 'Quantity must be positive';
    if (!['BINANCE', 'KRAKEN', 'MT5'].includes(this.ins.exch) && Math.abs(x.qty - Math.round(x.qty)) > 1e-9) return 'Quantity must be a whole number';
    if ((x.otype === 'LIMIT' || x.otype === 'SL') && !(x.price > 0)) return 'Limit price required';
    if ((x.otype === 'SL' || x.otype === 'SL-M') && !(x.trigger > 0)) return 'Stop price required';
    const buy = x.side === 'BUY';
    if (!x.parent_id && (x.otype === 'SL' || x.otype === 'SL-M') && px) {
      if (buy && x.trigger <= px) return `Buy stop must be above the current price (${px}); use a limit order to buy below the market`;
      if (!buy && x.trigger >= px) return `Sell stop must be below the current price (${px}); use a limit order to sell above the market`;
    }
    if (!x.parent_id) {
      const ref = x.otype === 'MARKET' ? px : x.otype === 'SL-M' ? x.trigger : x.price;
      if (x.sl && ref && ((buy && x.sl >= ref) || (!buy && x.sl <= ref))) return `Stop loss must be ${buy ? 'below' : 'above'} the entry price (${ref})`;
      if (x.tp && ref && ((buy && x.tp <= ref) || (!buy && x.tp >= ref))) return `Take profit must be ${buy ? 'above' : 'below'} the entry price (${ref})`;
    }
    return null;
  }
  working() { return this.orders.filter(o => OPEN_ST.includes(o.status)); }
  cancel(id, note) { const o = this.orders.find(x => x.id === id); if (!o || !OPEN_ST.includes(o.status)) return null; o.status = 'CANCELLED'; o.note = note || o.note; return o; }
  modify(id, ch, px, t) {
    const o = this.orders.find(x => x.id === id); if (!o || !OPEN_ST.includes(o.status)) return { error: 'Only working orders can be modified' };
    const m = { ...o }; for (const f of ['qty', 'price', 'trigger', 'sl', 'tp']) if (f in ch) m[f] = ch[f] == null || ch[f] === '' ? null : (f === 'qty' ? +ch[f] : rt(+ch[f], this.ins.tick));
    const err = this._validate({ ...m, parent_id: o.parent_id }, o.status === 'OPEN' ? px : null);
    if (err) return { error: err };
    Object.assign(o, m, { updated: t });
    this._check({ t, o: px, h: px, l: px, c: px });                // a limit dragged through the market fills now
    return { order: o };
  }
  /** Position-level TP / SL (drag out of the position line). body: {tp?: price|null, sl?: price|null}. */
  setBrackets(body, px, t) {
    const P = this.pos.qty; if (!P) return { error: 'No open position' };
    const long = P > 0, exitSide = long ? 'SELL' : 'BUY';
    const kids = this.working().filter(o => o.parent_id);
    const group = kids[0]?.parent_id || this._lastEntryId || 'pos';
    for (const [f, otype] of [['sl', 'SL-M'], ['tp', 'LIMIT']]) {
      if (!(f in body)) continue;
      const mine = kids.filter(o => o.otype === otype), v = body[f];
      if (v == null || v === '' || v === 0) { for (const k of mine) this.cancel(k.id, f.toUpperCase() + ' removed'); continue; }
      const p = rt(+v, this.ins.tick);
      if (f === 'sl' && ((long && p >= px) || (!long && p <= px))) return { error: `Stop loss must be ${long ? 'below' : 'above'} the current price (${px})` };
      if (f === 'tp' && ((long && p <= px) || (!long && p >= px))) return { error: `Take profit must be ${long ? 'above' : 'below'} the current price (${px})` };
      if (mine.length) { const k = mine[0]; k.qty = Math.abs(P); if (otype === 'LIMIT') k.price = p; else k.trigger = p; k.updated = t; for (const e of mine.slice(1)) this.cancel(e.id, 'replaced by position bracket'); }
      else this.orders.push({ id: this.nextId++, side: exitSide, qty: Math.abs(P), otype, price: otype === 'LIMIT' ? p : null, trigger: otype === 'SL-M' ? p : null, tp: null, sl: null, parent_id: group, status: 'OPEN', created: t, updated: t, note: 'bracket exit' });
    }
    return { ok: true };
  }
  closePosition(px, t) {
    const P = this.pos.qty; if (!P) return null;
    return this.place({ side: P > 0 ? 'SELL' : 'BUY', qty: Math.abs(P), otype: 'MARKET', note: 'close position' }, px, t);
  }

  // ------------------------------------------------------------ fills
  _fill(o, px, t, reason) {
    if (!OPEN_ST.includes(o.status)) return;
    px = rt(px, this.ins.tick);
    let qty = o.qty;
    if (o.parent_id) {                                            // bracket exit: reduce-only
      const P = this.pos.qty, reduces = (P > 0 && o.side === 'SELL') || (P < 0 && o.side === 'BUY');
      if (!reduces) { o.status = 'CANCELLED'; o.note = 'position already closed'; return; }
      qty = Math.min(qty, Math.abs(P));
    }
    const chg = this.charge(o.side, qty, px);
    o.status = 'FILLED'; o.fill_price = px; o.qty = qty; o.updated = t; if (reason) o.note = reason;
    const segs = applyFill(this.pos, o.side, qty, px, chg, this.k, t);
    const realized = segs.reduce((s, x) => s + x.gross, 0);
    this.trades.push(...segs);
    const f = { id: o.id, order_id: o.id, side: o.side, qty, price: px, charges: chg, ts: t, realized: segs.length ? realized : null, bracket: !!o.parent_id, otype: o.otype };
    this.fills.push(f); this.events.push({ event: 'fill', ...f });
    if ((o.sl || o.tp) && !o.parent_id) {                          // bracket exits for an entry with sl / tp
      const exitSide = o.side === 'BUY' ? 'SELL' : 'BUY';
      for (const [otype, p] of [['SL-M', o.sl], ['LIMIT', o.tp]]) if (p)
        this.orders.push({ id: this.nextId++, side: exitSide, qty, otype, price: otype === 'LIMIT' ? p : null, trigger: otype === 'SL-M' ? p : null, tp: null, sl: null, parent_id: o.id, status: 'OPEN', created: t, updated: t, note: 'bracket exit' });
    }
    if (!o.parent_id) this._lastEntryId = o.id;
    if (o.parent_id) for (const s of this.orders) if (s.parent_id === o.parent_id && s.id !== o.id && OPEN_ST.includes(s.status)) { s.status = 'CANCELLED'; s.note = 'OCO sibling filled'; }
    this._sync();
  }
  _sync() {                                                       // exits follow the position (cancel when flat, shrink when larger)
    const P = this.pos.qty;
    for (const k of this.working()) {
      if (!k.parent_id) continue;
      const reduces = (P > 0 && k.side === 'SELL') || (P < 0 && k.side === 'BUY');
      if (!P || !reduces) { k.status = 'CANCELLED'; k.note = 'position closed'; }
      else if (k.qty > Math.abs(P)) k.qty = Math.abs(P);
    }
  }
  /** One replay update entry {t, o, h, l, c}: check every working order against it. Returns the fills it made. */
  onEntry(e) { const n = this.fills.length; this._check(e); return this.fills.slice(n); }
  _check(e) {
    // previous replay price: tells "came through" from "gapped". A jump across a session gap (> 60 s without updates,
    // e.g. overnight) is a gap: the order fills at the first price after it, like an exchange opening auction.
    const prev = this.lastT != null && e.t - this.lastT > 60 ? null : this.last;
    this.last = e.c; this.lastT = e.t;
    const rows = this.working().slice().sort((a, b) => a.id - b.id);
    for (const o of rows) {
      if (!OPEN_ST.includes(o.status)) continue;                 // cancelled by an OCO fill earlier in this loop
      const buy = o.side === 'BUY';
      if (o.otype === 'LIMIT' || (o.otype === 'SL' && o.status === 'TRIGGERED')) {
        const lim = o.price;
        if (buy && e.l <= lim) this._fill(o, prev != null && prev > lim ? lim : Math.min(lim, e.o), e.t);
        else if (!buy && e.h >= lim) this._fill(o, prev != null && prev < lim ? lim : Math.max(lim, e.o), e.t);
      } else if ((o.otype === 'SL' || o.otype === 'SL-M') && o.status === 'OPEN') {
        const tr = o.trigger;
        const hit = buy ? e.h >= tr : e.l <= tr;
        if (!hit) continue;
        const crossed = prev != null && (buy ? prev < tr : prev > tr);
        const at = crossed ? tr : buy ? Math.max(tr, e.o) : Math.min(tr, e.o);   // the trigger, or the open when it gapped through
        if (o.otype === 'SL-M') this._fill(o, at, e.t, o.parent_id ? null : 'stop triggered');
        else {
          o.status = 'TRIGGERED';
          if ((buy && e.l <= o.price) || (!buy && e.h >= o.price)) this._fill(o, buy ? Math.min(o.price, at) : Math.max(o.price, at), e.t);
        }
      }
    }
  }

  // ------------------------------------------------------------ figures
  unrealized(px) { const p = this.pos; return p.qty && px != null ? (px - p.avg) * p.qty * this.k : 0; }
  summary(px) {
    const realized = this.pos.realized, charges = this.pos.charges, unrealized = this.unrealized(px);
    const balance = this.initial + realized - charges;
    return { initial: this.initial, balance: r2(balance), equity: r2(balance + unrealized), realized: r2(realized), unrealized: r2(unrealized), charges: r2(charges), net: r2(realized - charges) };
  }
  toJSON() { return { initial: this.initial, product: this.product, ccy: this.ccy, pos: this.pos, orders: this.orders, fills: this.fills, trades: this.trades, nextId: this.nextId, lastEntry: this._lastEntryId || null }; }
  load(j) { if (!j) return this; this.initial = j.initial; this.pos = { ...newPos(), ...j.pos }; this.orders = j.orders || []; this.fills = j.fills || []; this.trades = j.trades || []; this.nextId = j.nextId || 1; this._lastEntryId = j.lastEntry; return this; }
}
