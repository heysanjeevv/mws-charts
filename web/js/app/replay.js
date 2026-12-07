// Bar Replay (TradingView-style). One controller per replay session, created by main.js toggleReplay():
//   - picking: a dashed vertical line follows the mouse on the replayed chart; a click picks the start bar
//   - replay engine: the next bars are rebuilt update by update from real 1-second klines (Binance) or from seconds
//     simulated inside 1-minute candles (replay-engine.js), so the current bar forms tick by tick; Nx = N updates per
//     real second, so 1x with 1-second updates is real time
//   - bottom replay toolbar (Select bar / play / step / speed / update interval / jump to real time / exit)
//   - Replay Trading: a separate client-side account (replay-account.js) with its own panel, chart fills and position
//     line (trading-overlay.js in replay mode); legend BUY/SELL and the "+" menu route here while replay runs.
import { get, post, put } from './api.js';
import { toast, menu, modal, closePop } from './ui.js';
import * as util from '../core/util.js';
import { esc, fmtPrice } from '../core/util.js';
import { tfSeconds, tfLabel } from './feed.js';
import { qtyStep, fmtQty, roundTick, orderTypeAt, isGlobal } from './paper-math.js';
import * as E from './replay-engine.js';
import { ReplayBook } from './replay-account.js';

const SV = (d, w = 18) => `<svg viewBox="0 0 18 18" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  select: SV('<path d="M3.5 3v12"/><path d="M15 9H6.5M9.5 6l-3 3 3 3"/>'),
  play: SV('<path d="M5.5 3.6v10.8L14.2 9z" fill="currentColor" stroke-width="1"/>'),
  pause: SV('<path d="M6 4v10M12 4v10" stroke-width="2.2"/>'),
  step: SV('<path d="M4 3.8v10.4L11.6 9z" fill="currentColor" stroke-width="1"/><path d="M14 4v10" stroke-width="1.8"/>'),
  jump: SV('<path d="M1.8 4.4v9.2L7 9zM7.6 4.4v9.2L12.8 9z" fill="currentColor" stroke-width="1"/><path d="M15.4 4v10" stroke-width="1.8"/>'),
  close: SV('<path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/>'),
  chev: SV('<path d="M5.5 7.5l3.5 3.5 3.5-3.5"/>', 14),
  bar: SV('<path d="M9 2.5v13" stroke-dasharray="2 2"/><rect x="6.5" y="6" width="5" height="6" rx=".8"/>'),
  date: SV('<rect x="2.5" y="3.5" width="13" height="12" rx="1.5"/><path d="M2.5 7h13M6 2v3M12 2v3"/>'),
  first: SV('<path d="M3.5 3v12"/><path d="M6.5 13l3-5 2.5 2.5 3-5"/>'),
  random: SV('<rect x="2.5" y="2.5" width="13" height="13" rx="2.5"/><circle cx="6" cy="6" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="9" cy="9" r=".9" fill="currentColor"/>'),
  saved: SV('<path d="M4 2.5h10v13l-5-3.5-5 3.5z"/>'),
  pmin: SV('<path d="M4.5 12.5h9"/>', 16),
  pup: SV('<path d="M5 11l4-4 4 4"/>', 16),
  pmax: SV('<rect x="4" y="4" width="10" height="10" rx="1"/>', 16),
  prestore: SV('<rect x="3.5" y="6" width="8.5" height="8.5" rx="1"/><path d="M6.5 6V4h8v8h-2.5"/>', 16),
  pclose: SV('<path d="M5 5l8 8M13 5l-8 8"/>', 16),
  panel: SV('<rect x="2.5" y="3.5" width="13" height="11" rx="1.5"/><path d="M2.5 10.5h13"/>'),
};
const PANEL_STATES = ['open', 'min', 'max', 'hidden'];
const tfShort = tf => { const n = parseInt(tf), u = tf.slice(-1); return u === 'm' ? n + 'm' : u === 'H' ? n + 'h' : u === 's' ? n + 's' : n === 1 ? u : n + u; };
const KIND_SRC = { real1s: E.SRC_REAL, min: E.SRC_MIN, bars: E.SRC_BAR };
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } };

function quoteCcy(ins) {
  const ex = ins?.exch;
  if (ex === 'BINANCE') { const nm = ins.name || ''; if (nm.includes('/')) return nm.split('/').pop().trim().toUpperCase(); for (const q of ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH']) if ((ins.symbol || ins.display || '').toUpperCase().endsWith(q)) return q; return 'USDT'; }
  if (ex === 'KRAKEN') { const s = ins.symbol || ''; return s.includes('/') ? s.split('/').pop().toUpperCase() : (ins.display || '').slice(-3).toUpperCase() || 'USD'; }
  if (ex === 'MT5') { const m = (ins.display || '').toUpperCase().match(/^([A-Z]{3})([A-Z]{3})/); return m ? m[2] : 'USD'; }
  return 'INR';
}

export class Replay {
  constructor(app, cell) {
    this.app = app; this.cell = cell; this.ins = cell.ins; this.tf = cell.tf; this.tfSec = tfSeconds(cell.tf);
    this.picking = true; this.started = false; this.playing = false; this.realtime = false; this.gen = 0;
    this.speed = +lsGet('mws.replay.speed', 1) || 1;
    this.auto = lsGet('mws.replay.auto', '1') === '1'; this.interval = lsGet('mws.replay.interval', 'bar');
    this.S = E.emptyStream(); this.pos = -1;
    this.ccy = quoteCcy(this.ins);
    this.book = new ReplayBook({ ins: this.ins, ccy: this.ccy, product: app.tradeProduct(this.ins) });
    this.qty = +lsGet('mws.replay.qty.' + this.ins.key, 0) || app.tradeQty(this.ins) || (this.ins.exch === 'BINANCE' ? 0.01 : isGlobal(this.ins) ? 1 : qtyStep(this.ins));
    // Replay Trading panel: open | min (header strip only) | max | hidden; remembered per user (server-side prefs)
    const ps = app.prefs?.replayPanel;
    this.panelState = PANEL_STATES.includes(ps) ? ps : lsGet('mws.replay.panel', '1') === '1' ? 'open' : 'min'; this.tab = 'positions';
    this._offs = [];
    this._vis = () => {
      if (document.hidden && this.playing) { this.pause(); this._resume = true; }
      else if (!document.hidden && this._resume) { this._resume = false; this.play(); }
    };
    document.addEventListener('visibilitychange', this._vis);
    this._offs.push(app.on('symbol', c => this.onSymbol(c)));
    this._offs.push(app.on('bars', c => { if (this.started && (c === this.cell || this.app.cells.includes(c))) this.apply(); }));
    this.buildUI(); this.bindPick();
  }

  // ---------------------------------------------------------------- data source
  get kind() {
    const ex = this.ins.exch, s = this.tfSec;
    if (ex === 'BINANCE' && s <= 900) return 'real1s';
    if (s >= 60 && s < 7 * 86400 && !(s < 60 && !isGlobal(this.ins))) return 'min';
    return 'bars';
  }
  chunkBars() {
    const s = this.tfSec, k = this.kind;
    if (k === 'real1s') return Math.max(1, Math.floor(5400 / s));
    if (k === 'min') { const day = isGlobal(this.ins) ? 1440 : this.ins.exch === 'MCX' ? 870 : 375; return Math.max(1, Math.floor(1500 / Math.min(s / 60, day))); }
    return 300;
  }
  srcLabel() {
    if (!this.started) return this.realtime ? 'Real time' : '';
    const src = this.pos >= 0 ? this.S.src[this.pos] : KIND_SRC[this.kind];
    return E.SRC_LABEL[src] + (src === E.SRC_REAL ? ' (Binance)' : '');
  }
  async fetchRows(from, to) {
    const kind = this.kind, raw = this.cell.chart.raw;
    if (kind === 'bars') return [];
    if ((kind === 'min' && this.tfSec === 60) || (kind === 'real1s' && this.tfSec === 1)) {   // chart bars are already the fine data
      const a = util.lowerBound(raw.time, from), b = util.lowerBound(raw.time, to), out = [];
      for (let i = a; i < b; i++) out.push([raw.time[i], raw.open[i], raw.high[i], raw.low[i], raw.close[i], raw.volume[i]]);
      return out;
    }
    const tf = kind === 'real1s' ? '1s' : '1m', end = Math.min(to, Math.floor(Date.now() / 1000) + 60) - 1;
    for (let attempt = 0; ; attempt++) {
      try { return (await get(`/api/history?key=${encodeURIComponent(this.ins.key)}&tf=${tf}&start=${from}&end=${end}`)).bars || []; }
      catch (e) {
        if (e.status === 429 && attempt < 4) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue; }
        if (!this._warned) { this._warned = true; toast(`Finer ${tf} history not available (${e.message}); simulating inside ${tfShort(this.tf)} bars`, 'warn', 6000); }
        return [];
      }
    }
  }
  /** Load the next chunk of chart bars (aligned to bar boundaries) into the stream. */
  loadChunk() {
    if (this._loading) return this._loading;
    if (this.noMore || !this.started) return Promise.resolve();
    const gen = this.gen, raw = this.cell.chart.raw;
    const k0 = util.lowerBound(raw.time, this.loadedTo);
    if (k0 >= raw.time.length) { this.noMore = true; return Promise.resolve(); }
    const k1 = Math.min(raw.time.length, k0 + this.chunkBars());
    const from = raw.time[k0], to = k1 < raw.time.length ? raw.time[k1] : raw.time[k1 - 1] + this.tfSec;
    this.renderBar();
    this._loading = (async () => {
      try {
        const rows = await this.fetchRows(from, to);
        if (gen !== this.gen) return;
        const R = this.cell.chart.raw, a = util.lowerBound(R.time, from), b = util.lowerBound(R.time, to);
        const X = E.buildEntries(R, a, b, this.tfSec, rows, this.kind === 'real1s' ? 'real1s' : 'min', { key: this.ins.key, tick: this.ins.tick || 0 });
        E.appendStream(this.S, X);
        this.loadedTo = to;
        if (b >= R.time.length) this.noMore = true;
      } finally { if (gen === this.gen) { this._loading = null; this.renderBar(); } }
    })();
    return this._loading;
  }

  // ---------------------------------------------------------------- start / stepping
  curInterval() {
    const src = KIND_SRC[this.kind], ids = E.intervalsFor(this.tfSec, src).map(x => x.id);
    if (this.auto) return E.autoInterval(this.tfSec, src);
    return ids.includes(this.interval) ? this.interval : ids[ids.length - 1];
  }
  async startAt(i, resumeT = null) {
    const ch = this.cell.chart, raw = ch.raw;
    if (!raw.time.length) return;
    i = util.clamp(Math.round(i), 0, raw.time.length - 1);
    if (i >= raw.time.length - 1) return toast('Pick an earlier bar: the replay needs bars after its starting point', 'warn');
    this.pause();
    if (this.started && (this.book.pos.qty || this.book.working().length)) {            // time jumps: flatten first
      const px = this.price;
      for (const o of this.book.working()) this.book.cancel(o.id, 'replay restarted');
      if (this.book.pos.qty) { this.book.closePosition(px, this.T); toast(`Replay position closed at ${fmtPrice(px, this.dec)} before moving the starting point`, 'info', 5000); }
      this.drainEvents(true);
    }
    this.gen++; this._loading = null; this._warned = false;
    this.picking = false; this.realtime = false; this.started = true; this.atEnd = false;
    this.hidePick();
    this.T0 = Math.min(raw.time[i] + this.tfSec, raw.time[i + 1]) - 1;
    this.streamStart = raw.time[i + 1]; this.loadedTo = this.streamStart;
    this.S = E.emptyStream(); this.pos = -1; this.noMore = false;
    ch.replayTrading = true;
    const span = ch.plotW / ch.view.spacing;
    ch.setReplay(i, null, this.T0);
    ch.view.end = i + Math.max(8, Math.round(span * 0.3)); ch.follow = true; ch._rtShow?.();
    this.apply(); this.renderAll();
    await this.loadChunk();
    if (resumeT != null) {
      for (let guard = 0; guard < 200; guard++) {
        const j = E.lastLE(this.S.t, resumeT);
        if (j >= 0 && (j < this.S.t.length - 1 || this.noMore)) { this.pos = j; break; }
        if (this.noMore) break;
        await this.loadChunk();
      }
      this.book.last = null; this.apply();
    }
    this.renderAll();
  }
  /** One update: 'ok' | 'wait' (data loading) | 'end' (no more data: real time reached). */
  stepOnce() {
    if (!this.started) return 'end';
    const raw = this.cell.chart.raw;
    const a = E.advance(this.S, this.pos, this.curInterval(), raw, this.loadedTo);
    if (a.needMore && !this.noMore) { this.loadChunk(); return 'wait'; }
    if (a.pos < 0) return this._loading ? 'wait' : 'end';
    const S = this.S;
    for (let j = this.pos + 1; j <= a.pos; j++) this.book.onEntry({ t: S.t[j], o: S.o[j], h: S.h[j], l: S.l[j], c: S.c[j] });
    this.pos = a.pos;
    this.apply();
    if (this.book.events.length) this.drainEvents();
    // prefetch ~20 s of playing ahead; trim old entries (keep the bar being formed)
    const per = a.pos - (this._lastPos ?? a.pos - 1); this._lastPos = a.pos;
    const low = Math.max(900, per * (1000 / E.speedMs(this.speed)) * 20);
    if (!this.noMore && S.t.length - this.pos < low) this.loadChunk();
    if (this.pos > 150000) {
      const k = E.lastLE(raw.time, S.t[this.pos]), cut = Math.max(0, util.lowerBound(S.t, raw.time[Math.max(0, k)]) - 1);
      if (cut > 0) { E.trimStream(S, cut); this.pos -= cut; this._lastPos -= cut; }
    }
    return 'ok';
  }
  async stepForward() {
    if (!this.started) return toast('Select a starting bar first', 'info');
    this.pause();
    for (let k = 0; k < 40; k++) {
      const r = this.stepOnce();
      if (r === 'ok') return;
      if (r === 'end') return this.reachedEnd();
      await (this._loading || new Promise(res => setTimeout(res, 100)));
    }
  }
  play() {
    if (!this.started) return toast('Select a starting bar first', 'info');
    if (this.atEnd) return this.reachedEnd();
    this.playing = true; this._t0 = performance.now(); this._n = 0; this._loop(); this.renderBar();
  }
  pause() { if (!this.playing) return; this.playing = false; clearTimeout(this._timer); this.renderBar(); }
  togglePlay() { this.playing ? this.pause() : this.play(); }
  _loop() {
    if (!this.playing) return;
    const ms = E.speedMs(this.speed), due = this._t0 + (this._n + 1) * ms;
    this._timer = setTimeout(() => {
      if (!this.playing) return;
      const r = this.stepOnce();
      if (r === 'end') { this.pause(); return this.reachedEnd(); }
      const now = performance.now();
      if (r === 'ok') this._n++;
      if (r === 'wait' || now - (this._t0 + this._n * ms) > 3 * ms) this._t0 = now - this._n * ms;   // loading / lag: re-anchor, no burst
      this._loop();
    }, Math.max(0, due - performance.now()));
  }
  reachedEnd() { this.atEnd = true; this.pause(); toast('Replay reached the latest available data. Use Jump to real time, or select another bar.', 'info', 5000); }
  setSpeed(x) { this.speed = x; lsSet('mws.replay.speed', x); if (this.playing) { this._t0 = performance.now(); this._n = 0; clearTimeout(this._timer); this._loop(); } this.renderBar(); }
  setInterval(id) { if (id === 'auto') { this.auto = !this.auto; lsSet('mws.replay.auto', this.auto ? '1' : '0'); } else { this.auto = false; this.interval = id; lsSet('mws.replay.auto', '0'); lsSet('mws.replay.interval', id); } this._lastPos = null; this.renderBar(); }

  // ---------------------------------------------------------------- chart view (no look-ahead: only entries <= T)
  apply() {
    const ch = this.cell.chart, raw = ch.raw;
    if (!this.started || !raw.time.length) return;
    const startCut = E.lastLE(raw.time, this.T0);
    const v = this.pos < 0 ? { cut: startCut, partial: null, T: this.T0 } : E.replayView(raw, this.S, this.pos, this.streamStart, startCut);
    this.T = v.T ?? this.T0;
    this._setCut(ch, v.cut, v.partial);
    const b = ch.bars; this.price = b.close.length ? b.close[b.close.length - 1] : null;
    const sync = this.app.ws?.sync || {};
    for (const c of this.app.cells) {
      if (c === this.cell || !c.chart.raw.time.length) continue;
      if (!(sync.time || sync.crosshair)) { if (c.chart.replayCut != null) c.chart.setReplay(null); continue; }
      const r = c.chart.raw, sec = tfSeconds(c.tf), T = this.T, k = E.lastLE(r.time, T);
      if (k < 0) { this._setCut(c.chart, -1, null); continue; }
      const end = Math.min(r.time[k] + sec, k + 1 < r.time.length ? r.time[k + 1] : Infinity);
      if (end <= T + 1) { this._setCut(c.chart, k, null); continue; }
      let part = null;
      if (c.ins?.key === this.ins.key) {
        if (sec >= this.tfSec) part = E.aggregateBars(b, r.time[k], T, r.time[k]);
        else if (r.time[k] >= this.streamStart && this.pos >= 0) { const i0 = util.lowerBound(this.S.t, r.time[k]); if (i0 <= this.pos) part = E.aggregate(this.S, i0, this.pos, r.time[k]); }
      }
      this._setCut(c.chart, k - 1, part);   // a different symbol: its current bar stays hidden until it closes
    }
    this.renderClock(); this.renderPanelSoon();
  }
  _setCut(ch, cut, partial) {
    // TradingView rule: new replay bars scroll the view only while the latest bar is visible at the right edge; once the
    // user drags / scrolls back in history the view stays put until they return to the edge or press scroll-to-latest
    const n0 = ch.replayCut != null ? ch.n : null;
    ch.setReplay(cut, partial, this.T);
    if (n0 != null) ch.followNewBars(n0);
  }

  // ---------------------------------------------------------------- trading
  get dec() { return this.cell.chart.priceDec ?? util.decimalsFor(this.ins.tick || 0.05); }
  owns(cell) { return cell === this.cell; }
  money(v, signed = false) {
    if (v == null || !isFinite(v)) return '—';
    const s = Math.abs(v).toLocaleString(this.ccy === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v < 0 ? '-' : signed && v > 0 ? '+' : '') + s + ' ' + this.ccy;
  }
  canTrade() {
    if (this.realtime) { toast('Replay is showing real time: select a bar to continue replay trading', 'info'); return false; }
    if (!this.started) { toast('Select a starting bar first', 'info'); return false; }
    if (this.price == null) return false;
    return true;
  }
  order(o) {
    if (!this.canTrade()) return null;
    const x = this.book.place({ qty: this.qty, ...o }, this.price, this.T);
    if (x.status === 'REJECTED') toast('Replay order rejected: ' + x.reject_reason, 'error', 6000);
    else if (x.status === 'OPEN') toast(`Replay ${x.side === 'BUY' ? 'buy' : 'sell'} ${fmtQty(x.qty)} ${x.otype === 'LIMIT' ? 'limit' : 'stop'} @ ${fmtPrice(x.price ?? x.trigger, this.dec)} placed`, 'ok');
    this.drainEvents(); return x;
  }
  market(side) { return this.order({ side, otype: 'MARKET' }); }
  closePosition() { if (!this.canTrade()) return; this.book.closePosition(this.price, this.T); this.drainEvents(); }
  drainEvents(quiet = false) {
    const ev = this.book.events.splice(0);
    if (!quiet) for (const f of ev) this.app.fillNotice({ side: f.side, qty: f.qty, symbol: this.ins.display + ' (replay)', fill_price: f.price, bracket: f.bracket, otype: f.otype });
    this.syncOverlay(); this.renderPanel(true);
  }
  syncOverlay() {
    const b = this.book, tr = this.cell.trading; if (!tr) return;
    if (!this.started) { tr.setReplayData(null); return; }
    tr.setReplayData({ key: this.ins.key, pos: b.pos.qty ? { qty: b.pos.qty, avg: b.pos.avg, mult: b.k, fx: 1 } : null, orders: b.working().map(o => ({ ...o })),
      fills: b.fills.map(f => ({ ...f })), meta: { mult: b.k, fx: 1 }, fmtMoney: v => this.money(v, true) }, this.actions());
  }
  actions() {
    const res = r => { if (r?.error) toast(r.error, 'error', 5000); this.drainEvents(); };
    return {
      closePosition: () => this.closePosition(),
      cancelOrder: (c, o) => { this.book.cancel(o.id, 'cancelled'); this.drainEvents(); },
      modifyOrder: (c, o, ch) => res(this.book.modify(o.id, ch, this.price, this.T)),
      setBrackets: (c, ch) => res(this.book.setBrackets(ch, this.price, this.T)),
      openAccount: () => this.setPanel('open'),
    };
  }
  /** "+" menu / chart menu items at a price (main.js tradeMenuItems routes here while replay owns the chart). */
  menuItems(price) {
    if (!this.started || this.price == null) return [{ label: 'Replay trading: select a starting bar first', icon: 'trade', disabled: true }];
    const tick = this.ins.tick || 0.05, px = roundTick(price, tick), P = fmtPrice(px, this.dec), q = this.qty;
    const mk = side => { const t = orderTypeAt(side, px, this.price); return { label: `${side === 'BUY' ? 'Buy' : 'Sell'} ${fmtQty(q)} ${this.ins.display} @ ${P} ${t.toLowerCase()} (replay)`, icon: 'trade', action: () => this.order({ side, otype: t === 'STOP' ? 'SL-M' : 'LIMIT', price: t === 'LIMIT' ? px : null, trigger: t === 'STOP' ? px : null }) }; };
    return [mk('SELL'), mk('BUY'), { label: 'Create new replay order…', icon: 'trade', action: () => this.ticket({ side: 'BUY', price: px }) }];
  }
  async ticket(pre = {}) {
    if (!this.canTrade()) return;
    const dec = this.dec, px = pre.price ?? this.price;
    const el = document.createElement('div'); el.className = 'rt-ticket';
    el.innerHTML = `<div class="rt-sides"><button type="button" class="rt-side sell" data-s="SELL">Sell</button><button type="button" class="rt-side buy" data-s="BUY">Buy</button></div>
      <label class="field"><span>Order type</span><select class="select" name="otype"><option value="MARKET">Market</option><option value="LIMIT">Limit</option><option value="SL-M">Stop</option><option value="SL">Stop limit</option></select></label>
      <label class="field"><span>Quantity</span><input class="input" name="qty" type="number" step="any" min="0" value="${this.qty}"></label>
      <label class="field rt-f-stop"><span>Stop price</span><input class="input" name="trigger" type="number" step="any" value="${px.toFixed(dec)}"></label>
      <label class="field rt-f-lim"><span>Limit price</span><input class="input" name="price" type="number" step="any" value="${px.toFixed(dec)}"></label>
      <label class="field"><span><input type="checkbox" name="tpOn"> Take profit</span><input class="input" name="tp" type="number" step="any" placeholder="price"></label>
      <label class="field"><span><input type="checkbox" name="slOn"> Stop loss</span><input class="input" name="sl" type="number" step="any" placeholder="price"></label>
      <p class="muted" style="font-size:12px;margin:4px 0 0">Replay price ${fmtPrice(this.price, dec)} · fills come from the replayed price path, not the live market.</p>`;
    let side = pre.side || 'BUY';
    const f = n => el.querySelector(`[name="${n}"]`);
    const sync = () => {
      el.querySelectorAll('.rt-side').forEach(b => b.classList.toggle('on', b.dataset.s === side));
      const t = f('otype').value; el.querySelector('.rt-f-stop').style.display = t === 'SL' || t === 'SL-M' ? '' : 'none'; el.querySelector('.rt-f-lim').style.display = t === 'LIMIT' || t === 'SL' ? '' : 'none';
    };
    if (pre.price != null) f('otype').value = orderTypeAt(side, px, this.price) === 'STOP' ? 'SL-M' : 'LIMIT';
    el.onclick = e => { const b = e.target.closest('.rt-side'); if (b) { side = b.dataset.s; sync(); } };
    el.onchange = sync; el.oninput = e => { if (e.target.name === 'tp') f('tpOn').checked = !!e.target.value; if (e.target.name === 'sl') f('slOn').checked = !!e.target.value; };
    sync();
    const v = await modal({ title: `Replay order · ${this.ins.display}`, body: el, buttons: [{ label: 'Cancel', value: null }, { label: 'Place order', primary: true, value: 1 }] });
    if (!v) return;
    const otype = f('otype').value, qty = +f('qty').value;
    if (qty > 0) { this.qty = qty; lsSet('mws.replay.qty.' + this.ins.key, qty); }
    this.order({ side, otype, qty, price: otype === 'LIMIT' || otype === 'SL' ? +f('price').value : null, trigger: otype === 'SL' || otype === 'SL-M' ? +f('trigger').value : null,
      tp: f('tpOn').checked && +f('tp').value ? +f('tp').value : null, sl: f('slOn').checked && +f('sl').value ? +f('sl').value : null });
    this.renderPanel(true);
  }

  // ---------------------------------------------------------------- start points
  async pickBar() { this.pause(); this.picking = true; this.bindPick(); toast('Click a bar on the chart to start the replay from there', 'info'); this.renderBar(); }
  async ensureHistory(t) {
    const c = this.cell;
    for (let k = 0; k < 25 && c.chart.raw.time[0] > t && !c.feed.noMore; k++) { if (!(await c.feed.loadMore())) { if (c.feed.noMore) break; await new Promise(r => setTimeout(r, 1500)); } }
    return c.chart.raw.time[0] <= t;
  }
  async pickDate() {
    const el = document.createElement('div');
    const d0 = new Date((Date.now() / 1000 - 30 * 86400 + 19800) * 1000).toISOString().slice(0, 10);
    el.innerHTML = `<label class="field"><span>Date</span><input class="input" type="date" name="d" value="${d0}"></label><label class="field"><span>Time (${esc(util.getTimezone())})</span><input class="input" type="time" name="t" value="${isGlobal(this.ins) ? '00:00' : '09:15'}"></label>
      <p class="muted" style="font-size:12px">The replay starts after the bar at this date and time.</p>`;
    const v = await modal({ title: 'Select date', body: el, buttons: [{ label: 'Cancel', value: null }, { label: 'Go to date', primary: true, value: 1 }] });
    if (!v) return;
    const dd = el.querySelector('[name=d]').value, tt = el.querySelector('[name=t]').value || '00:00';
    const tz = util.getTimezone(), off = tz === 'UTC' || tz === 'Etc/UTC' ? '+00:00' : '+05:30';
    const t = Date.parse(`${dd}T${tt}:00${off}`) / 1000;
    if (!isFinite(t)) return toast('Date not understood', 'warn');
    if (!(await this.ensureHistory(t))) return toast('That date is before the first available bar', 'warn');
    const raw = this.cell.chart.raw, i = E.lastLE(raw.time, t);
    if (i < 0 || i >= raw.time.length - 1) return toast('That date is outside the available history', 'warn');
    return this.startAt(i);
  }
  async pickFirst() {
    const c = this.cell; toast('Loading the earliest history…', 'info', 2500);
    for (let k = 0; k < 40 && !c.feed.noMore; k++) { const n = await c.feed.loadMore(); if (!n && !c.feed.noMore) await new Promise(r => setTimeout(r, 1500)); }
    return this.startAt(0);
  }
  pickRandom() { const n = this.cell.chart.raw.time.length; if (n < 3) return; return this.startAt(Math.floor(n * 0.15 + Math.random() * n * 0.75)); }

  // ---------------------------------------------------------------- saved replays
  saveData() { return { v: 2, key: this.ins.key, tf: this.tf, t: this.T, interval: this.interval, auto: this.auto, speed: this.speed, qty: this.qty, book: this.book.toJSON() }; }
  async save() {
    const name = `${this.ins.display} ${tfShort(this.tf)} replay · ${util.fmtDate(this.T)} ${util.fmtTime(this.T, true)}`;
    try {
      if (this.savedId) await put('/api/docs/replay/' + this.savedId, { name, data: this.saveData() });
      else this.savedId = (await post('/api/docs/replay', { name, data: this.saveData() })).id;
      toast('Replay saved: continue it from Select bar → Saved replays', 'ok');
    } catch (e) { toast('Saving the replay failed: ' + e.message, 'error'); }
  }
  async resume(id) {
    let d; try { d = await get('/api/docs/replay/' + id); } catch (e) { return toast(e.message, 'error'); }
    const x = d.data || {};
    if (x.t == null) return toast('This saved replay has no position in time', 'warn');
    if (x.key && (x.key !== this.ins.key || x.tf !== this.tf)) {
      this._switching = true;
      try { await this.app._applySymbol(this.cell, x.key, x.tf || this.tf); } finally { this._switching = false; }
      this.ins = this.cell.ins; this.tf = this.cell.tf; this.tfSec = tfSeconds(this.tf); this.ccy = quoteCcy(this.ins);
      this.book = new ReplayBook({ ins: this.ins, ccy: this.ccy, product: this.app.tradeProduct(this.ins) });
    }
    if (!(await this.ensureHistory(x.t))) return toast('The saved replay point is outside the available history', 'warn');
    this.started = false;                                         // no flatten: the saved account comes back as it was
    if (x.book) this.book.load(x.book); else this.book.reset();
    if (x.speed) this.speed = x.speed; if (x.interval) this.interval = x.interval; if (x.auto != null) this.auto = x.auto; if (x.qty) this.qty = x.qty;
    this.savedId = id;
    const raw = this.cell.chart.raw, k = E.lastLE(raw.time, x.t);
    await this.startAt(Math.max(0, k - 1), x.t);
    toast('Saved replay restored', 'ok');
  }

  // ---------------------------------------------------------------- symbol / interval changes
  onSymbol(c) {
    if (c !== this.cell || this._switching) { if (this.started) this.apply(); return; }
    if (c.ins?.key === this.ins.key && this.started) {                // interval changed: continue from the same moment
      const T = this.T; this.tf = c.tf; this.tfSec = tfSeconds(c.tf); this._lastPos = null;
      this.started = false;
      this.ensureHistory(T).then(() => { const raw = c.chart.raw, k = E.lastLE(raw.time, T); if (k < 1) return toast('Replay: that moment is not in this interval\'s history', 'warn'); this.startAt(k - 1, T); });
      return;
    }
    toast('Bar replay ended: the symbol changed', 'info'); this.destroy();
  }

  // ---------------------------------------------------------------- exit / real time
  jumpToRealtime() {
    this.pause(); this.gen++; this.started = false; this.realtime = true; this.picking = false; this.hidePick();
    for (const c of this.app.cells) { c.chart.setReplay(null); c.chart.scrollToEnd(); }
    this.cell.chart.replayTrading = false; this.cell.trading?.setReplayData(null); this.app.refreshTrading();
    this.renderAll();
  }
  async exit() {
    this.pause();
    const body = document.createElement('div');
    body.innerHTML = `<p style="margin:0 0 12px">Save the replay to continue it later. Otherwise, your progress will be lost.</p><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="save"${this.started ? '' : ' disabled'}> Save this replay</label>`;
    const v = await modal({ title: 'Log out of this replay?', body, buttons: [{ label: 'Cancel', value: null }, { label: 'Log out', primary: true, value: 1 }] });
    if (!v) return;
    if (body.querySelector('[name=save]').checked && this.started) await this.save();
    this.destroy();
  }
  destroy() {
    this.pause(); this.gen++; clearTimeout(this._panelT);
    document.removeEventListener('visibilitychange', this._vis);
    for (const off of this._offs) off(); this._offs = [];
    this.hidePick(); this._pickOff?.();
    this.bar?.remove(); this.panel?.remove();
    for (const c of this.app.cells) { if (c.chart.replayCut != null) { c.chart.setReplay(null); c.chart.scrollToEnd(); } }
    this.cell.chart.replayTrading = false; this.cell.chart.invalidate();
    this.cell.trading?.setReplayData(null);
    if (this.app.replay === this) this.app.replay = null;
    this.app.renderTop(); this.app.refreshTrading();
  }

  // ---------------------------------------------------------------- picking line
  bindPick() {
    this._pickOff?.();
    const ch = this.cell.chart, el = this.cell.el;
    let pk = el.querySelector('.rp-pick');
    if (!pk) { pk = document.createElement('div'); pk.className = 'rp-pick hidden'; pk.innerHTML = '<div class="rp-line"></div><div class="rp-tip">Click to start replay here</div>'; el.append(pk); }
    this._pickEl = pk;
    this._pickOff = ch.on('crosshair', h => {
      if (!this.picking || !h || h.i == null) { pk.classList.add('hidden'); return; }
      const i = util.clamp(Math.round(h.i), 0, ch.n - 1), x = ch.xOf(i) + ch.view.spacing / 2, right = ch.plotX0 + ch.plotW;
      if (x > right) { pk.classList.add('hidden'); return; }
      pk.classList.remove('hidden'); pk.style.left = x + 'px'; pk.style.width = Math.max(0, right - x) + 'px';
    });
  }
  hidePick() { this._pickEl?.classList.add('hidden'); }
  pick(h) { if (!this.picking || h?.i == null || h.area !== 'plot') return false; this.startAt(util.clamp(Math.round(h.i), 0, this.cell.chart.n - 1)); return true; }

  // ---------------------------------------------------------------- UI
  buildUI() {
    const main = document.getElementById('main'), rb = document.getElementById('rangebar');
    this.bar = document.createElement('div'); this.bar.id = 'replaybar';
    this.panel = document.createElement('div'); this.panel.id = 'rtpanel';
    main.insertBefore(this.bar, rb); main.append(this.panel);
    this.bar.onclick = e => {
      const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
      const a = b.dataset.a;
      if (a === 'select') return this.selectMenu(b);
      if (a === 'play') return this.togglePlay();
      if (a === 'step') return this.stepForward();
      if (a === 'speed') return this.speedMenu(b);
      if (a === 'interval') return this.intervalMenu(b);
      if (a === 'jump') return this.jumpToRealtime();
      if (a === 'panel') return this.setPanel(this.panelState === 'hidden' ? 'open' : 'hidden');
      if (a === 'exit') return this.exit();
    };
    this.panel.onclick = e => this.onPanelClick(e);
    this.panel.onchange = e => { if (e.target.dataset.a === 'qty') { const q = +e.target.value; if (q > 0) { this.qty = q; lsSet('mws.replay.qty.' + this.ins.key, q); } } };
    this.renderAll();
  }
  renderAll() { this.renderBar(); this.renderPanel(true); this.syncOverlay(); this.app.renderTop(); for (const c of this.app.cells) c.chart.resize(); }
  _up(el, anchor) {   // open a menu above its toolbar button (the toolbar sits at the bottom)
    const r = anchor.getBoundingClientRect();
    el.style.top = Math.max(4, r.top - el.offsetHeight - 6) + 'px';
    el.style.left = Math.max(4, Math.min(r.left, innerWidth - el.offsetWidth - 4)) + 'px';
    el.classList.add('rp-menu');
  }
  async selectMenu(anchor) {
    const items = [{ head: 'Select starting point' },
      { label: 'Bar', icon: IC.bar, action: () => this.pickBar() },
      { label: 'Date…', icon: IC.date, action: () => this.pickDate() },
      { label: 'First available date', icon: IC.first, action: () => this.pickFirst() },
      { label: 'Random bar', icon: IC.random, action: () => this.pickRandom() }];
    const el = menu(anchor, items); this._up(el, anchor);
    try {
      const saved = (await get('/api/docs/replay')).slice(0, 8);
      if (saved.length && document.body.contains(el)) {
        const more = [{ sep: 1 }, { head: 'Saved replays' }, ...saved.map(s => ({ label: s.name, icon: IC.saved, action: () => this.resume(s.id) }))];
        const el2 = menu(anchor, [...items, ...more]); this._up(el2, anchor);
      }
    } catch (_) { /* offline */ }
  }
  speedMenu(anchor) {
    const el = menu(anchor, [{ head: 'Replay speed' }, ...E.SPEEDS.map(s => ({ label: s.x + 'x', key: s.label, on: s.x === this.speed, action: () => this.setSpeed(s.x) }))]);
    this._up(el, anchor);
  }
  intervalMenu(anchor) {
    const src = KIND_SRC[this.kind], cur = this.curInterval();
    const opts = E.intervalsFor(this.tfSec, src).map(o => ({ label: o.label || tfLabel(this.tf), on: !this.auto && o.id === cur, key: this.auto && o.id === cur ? 'auto' : '', action: () => this.setInterval(o.id) }));
    const el = menu(anchor, [{ head: 'Update interval' }, ...opts, { sep: 1 },
      { html: `<span class="rp-auto">Auto select interval<i class="rp-sw${this.auto ? ' on' : ''}"></i></span>`, action: () => this.setInterval('auto') }]);
    this._up(el, anchor);
  }
  ivShort(id) { return id === 'tick' ? '1T' : id === '1s' ? '1s' : id === '1m' ? '1m' : tfShort(this.tf); }
  renderBar() {
    if (!this.bar) return;
    const live = this.started, iv = this.curInterval();
    const ivName = { tick: '1 tick', '1s': '1 second', '1m': '1 minute', bar: tfLabel(this.tf) }[iv];
    this.bar.innerHTML = `<div class="rb-l"><span class="rb-clock" title="Replay time">${esc(this.clockText())}</span><span class="rb-src" title="Where the in-bar updates come from">${esc(this._loading && live ? 'Loading replay data…' : this.srcLabel())}</span></div>
      <div class="rb-m">
        <button class="rb-btn rb-sel${this.picking ? ' on' : ''}" data-a="select" title="Select starting point">${IC.select}<span>Select bar</span>${IC.chev}</button>
        <span class="rb-sep"></span>
        <button class="rb-btn" data-a="play" title="${this.playing ? 'Pause' : 'Play'} (Shift+↓)" ${live ? '' : 'disabled'}>${this.playing ? IC.pause : IC.play}</button>
        <button class="rb-btn" data-a="step" title="Forward (Shift+→)" ${live ? '' : 'disabled'}>${IC.step}</button>
        <span class="rb-sep"></span>
        <button class="rb-btn rb-txt" data-a="speed" title="Replay speed: ${esc(E.SPEEDS.find(s => s.x === this.speed)?.label || '')}">${this.speed}x</button>
        <button class="rb-btn rb-txt" data-a="interval" title="Update interval: ${esc(ivName)}${this.auto ? ' (auto)' : ''}">${this.ivShort(iv)}</button>
        <span class="rb-sep"></span>
        <button class="rb-btn" data-a="jump" title="Jump to real time" ${live ? '' : 'disabled'}>${IC.jump}</button>
      </div>
      <div class="rb-r"><button class="rb-btn${this.panelState !== 'hidden' ? ' on' : ''}" data-a="panel" title="${this.panelState === 'hidden' ? 'Show' : 'Hide'} the Replay Trading panel">${IC.panel}</button><button class="rb-btn" data-a="exit" title="Exit Bar Replay">${IC.close}</button></div>`;
  }
  clockText() {
    if (this.picking && !this.started) return 'Click a bar to start';
    if (this.realtime) return 'Real time';
    if (!this.started || this.T == null) return '';
    return `${util.fmtDate(this.T)}  ${util.fmtTime(this.T, true)}`;
  }
  renderClock() { const el = this.bar?.querySelector('.rb-clock'); if (el) el.textContent = this.clockText(); const s = this.bar?.querySelector('.rb-src'); if (s && !this._loading) s.textContent = this.srcLabel(); }
  get panelOpen() { return this.panelState === 'open' || this.panelState === 'max'; }
  setPanel(state) {
    if (!PANEL_STATES.includes(state) || state === this.panelState) return;
    this.panelState = state; lsSet('mws.replay.panel', this.panelOpen ? '1' : '0');
    if (this.app.prefs) { this.app.prefs.replayPanel = state; this.app.savePrefs?.(); }
    this.renderPanel(true); this.renderBar();
    for (const c of this.app.cells) c.chart.resize();
  }
  renderPanelSoon() { if (this._panelT) return; this._panelT = setTimeout(() => { this._panelT = 0; this.renderPanel(); }, 200); }
  renderPanel(full = false) {
    const el = this.panel; if (!el) return;
    const s = this.book.summary(this.price), col = v => v > 0 ? 'up' : v < 0 ? 'down' : '';
    const head = `<div class="rt-head">
        <button class="rt-title" data-a="toggle" title="${this.panelOpen ? 'Minimise' : 'Expand'}">Replay Trading <span class="rt-chev${this.panelOpen ? ' open' : ''}">${IC.chev}</span></button>
        <span class="rt-bal" data-v="bal" title="Balance (starting capital + realized P&L - charges)">${esc(this.money(s.balance))}</span>
        <span class="rt-kv"><small>Unrealized PnL</small><b class="${col(s.unrealized)}" data-v="unr">${esc(this.money(s.unrealized, true))}</b></span>
        <span class="rt-kv"><small>Realized PnL</small><b class="${col(s.realized)}" data-v="real">${esc(this.money(s.realized, true))}</b></span>
        <span class="rt-kv"><small>Charges</small><b data-v="chg">${esc(this.money(s.charges))}</b></span>
        <span class="rt-kv"><small>Equity</small><b data-v="eq">${esc(this.money(s.equity))}</b></span>
        <span style="flex:1"></span>
        <label class="rt-qty" title="Quantity for one-click BUY / SELL">Qty <input class="input" data-a="qty" type="number" step="any" min="0" value="${this.qty}"></label>
        <button class="rt-btn sell" data-a="sell" title="Market sell at the replay price">Sell</button><button class="rt-btn buy" data-a="buy" title="Market buy at the replay price">Buy</button>
        <button class="btn sm" data-a="ticket" title="Limit / stop order with take profit and stop loss">Order…</button>
        <button class="btn sm" data-a="reset" title="Reset the replay account">Reset</button>
        <span class="rt-win">${this.panelState === 'min' ? `<button data-a="pmin" title="Restore panel">${IC.pup}</button>` : `<button data-a="pmin" title="Minimise panel">${IC.pmin}</button>`}${this.panelState === 'max' ? `<button data-a="pmax" title="Restore panel size">${IC.prestore}</button>` : `<button data-a="pmax" title="Maximise panel">${IC.pmax}</button>`}<button data-a="phide" title="Hide panel (bring it back with the panel button on the replay toolbar)">${IC.pclose}</button></span>
      </div>`;
    if (!full && el.firstElementChild && this.panelState === this._lastOpen && this.book.fills.length === this._lastFills) {   // cheap path: numbers only
      const set = (k, v, c) => { const x = el.querySelector(`[data-v="${k}"]`); if (x) { x.textContent = v; if (c != null) x.className = c; } };
      set('bal', this.money(s.balance)); set('unr', this.money(s.unrealized, true), col(s.unrealized)); set('real', this.money(s.realized, true), col(s.realized));
      set('chg', this.money(s.charges)); set('eq', this.money(s.equity));
      const body = el.querySelector('.rt-body'); if (body && this.tab === 'positions') body.innerHTML = this.bodyHTML();
      return;
    }
    this._lastOpen = this.panelState; this._lastFills = this.book.fills.length;
    el.innerHTML = head + (this.panelOpen ? `<div class="rt-tabs">${['positions', 'orders', 'history'].map(t => `<button class="rt-tab${this.tab === t ? ' on' : ''}" data-tab="${t}">${t[0].toUpperCase() + t.slice(1)}${t === 'orders' && this.book.working().length ? ` <small>${this.book.working().length}</small>` : ''}</button>`).join('')}</div><div class="rt-body">${this.bodyHTML()}</div>` : '');
    el.classList.toggle('collapsed', this.panelState === 'min'); el.classList.toggle('max', this.panelState === 'max'); el.classList.toggle('hidden', this.panelState === 'hidden');
  }
  bodyHTML() {
    const b = this.book, dec = this.dec, P = v => v == null ? '' : fmtPrice(v, dec), sym = esc(this.ins.display);
    if (!b.fills.length && !b.orders.length) return `<div class="rt-empty"><div>Make a trade to get started</div><div class="rt-empty-btns"><button class="rt-btn sell big" data-a="sell">Sell</button><button class="rt-btn buy big" data-a="buy">Buy</button></div></div>`;
    const tm = t => t == null ? '' : `${util.fmtDate(t)} ${util.fmtTime(t, true)}`;
    if (this.tab === 'positions') {
      const p = b.pos;
      if (!p.qty) return `<div class="rt-none">No open position</div>`;
      const kids = b.working().filter(o => o.parent_id), tp = kids.find(o => o.otype === 'LIMIT'), sl = kids.find(o => o.otype !== 'LIMIT');
      const u = b.unrealized(this.price), cost = Math.abs(p.qty) * p.avg * b.k;
      return `<table class="rt-t"><thead><tr><th>Symbol</th><th>Side</th><th>Qty</th><th>Avg fill price</th><th>Last price</th><th>Unrealized PnL</th><th>Take profit</th><th>Stop loss</th><th></th></tr></thead><tbody>
        <tr><td>${sym}</td><td class="${p.qty > 0 ? 'buy' : 'sell'}">${p.qty > 0 ? 'Long' : 'Short'}</td><td>${fmtQty(Math.abs(p.qty))}</td><td>${P(p.avg)}</td><td>${P(this.price)}</td>
        <td class="${u > 0 ? 'up' : u < 0 ? 'down' : ''}">${esc(this.money(u, true))} (${cost ? (u / cost * 100).toFixed(2) : '0.00'}%)</td><td>${tp ? P(tp.price) : '—'}</td><td>${sl ? P(sl.trigger) : '—'}</td>
        <td><button class="btn sm" data-a="close" title="Close position at the replay price">Close</button></td></tr></tbody></table>`;
    }
    if (this.tab === 'orders') {
      const rows = b.orders.slice().reverse();
      return `<table class="rt-t"><thead><tr><th>Symbol</th><th>Side</th><th>Type</th><th>Qty</th><th>Limit price</th><th>Stop price</th><th>Fill price</th><th>Take profit</th><th>Stop loss</th><th>Status</th><th>Placed (replay time)</th><th></th></tr></thead><tbody>
        ${rows.map(o => `<tr><td>${sym}</td><td class="${o.side === 'BUY' ? 'buy' : 'sell'}">${o.side === 'BUY' ? 'Buy' : 'Sell'}</td><td>${o.parent_id ? (o.otype === 'LIMIT' ? 'Take profit' : 'Stop loss') : { MARKET: 'Market', LIMIT: 'Limit', 'SL-M': 'Stop', SL: 'Stop limit' }[o.otype]}</td>
          <td>${fmtQty(o.qty)}</td><td>${P(o.price)}</td><td>${P(o.trigger)}</td><td>${P(o.fill_price)}</td><td>${P(o.tp)}</td><td>${P(o.sl)}</td>
          <td class="rt-st ${o.status.toLowerCase()}" title="${esc(o.reject_reason || o.note || '')}">${o.status === 'OPEN' ? 'Working' : o.status[0] + o.status.slice(1).toLowerCase()}</td><td>${tm(o.created)}</td>
          <td>${o.status === 'OPEN' || o.status === 'TRIGGERED' ? `<button class="btn sm" data-a="cancel" data-id="${o.id}">Cancel</button>` : ''}</td></tr>`).join('')}</tbody></table>`;
    }
    const rows = b.fills.slice().reverse();
    return `<table class="rt-t"><thead><tr><th>Time (replay)</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Fill price</th><th>Charges</th><th>Realized PnL</th></tr></thead><tbody>
      ${rows.map(f => `<tr><td>${tm(f.ts)}</td><td>${sym}</td><td class="${f.side === 'BUY' ? 'buy' : 'sell'}">${f.side === 'BUY' ? 'Buy' : 'Sell'}${f.bracket ? (f.otype === 'LIMIT' ? ' (TP)' : ' (SL)') : ''}</td><td>${fmtQty(f.qty)}</td><td>${P(f.price)}</td><td>${esc(this.money(f.charges))}</td>
        <td class="${f.realized > 0 ? 'up' : f.realized < 0 ? 'down' : ''}">${f.realized == null ? '—' : esc(this.money(f.realized, true))}</td></tr>`).join('')}</tbody></table>`;
  }
  async onPanelClick(e) {
    const t = e.target.closest('[data-tab]'); if (t) { this.tab = t.dataset.tab; return this.renderPanel(true); }
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'toggle') return this.setPanel(this.panelOpen ? 'min' : 'open');
    if (a === 'pmin') return this.setPanel(this.panelState === 'min' ? 'open' : 'min');
    if (a === 'pmax') return this.setPanel(this.panelState === 'max' ? 'open' : 'max');
    if (a === 'phide') return this.setPanel('hidden');
    if (a === 'buy' || a === 'sell') return this.market(a.toUpperCase());
    if (a === 'ticket') return this.ticket();
    if (a === 'close') return this.closePosition();
    if (a === 'cancel') { this.book.cancel(+b.dataset.id, 'cancelled'); return this.drainEvents(); }
    if (a === 'reset') {
      const ok = await modal({ title: 'Reset replay account', body: `<p>Close everything and start again with ${esc(this.money(1_000_000))}?</p>`, buttons: [{ label: 'Cancel', value: null }, { label: 'Reset', primary: true, value: 1 }] });
      if (ok) { this.book.reset(1_000_000); this.drainEvents(true); }
    }
  }
}
