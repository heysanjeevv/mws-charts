// Paper order panel (TradingView-style): Buy/Sell with live bid/ask, Market / Limit / Stop, quantity in units or
// risk-based (risk % of balance or ₹ amount -> qty from the stop distance), Take profit / Stop loss by price, ticks, %
// or ₹, product (MIS / CNC / NRML), order info (value, margin, charges, projected P&L and R) from /api/paper/preview.
import { ICON, toast } from '../ui.js';
import { esc, fmtPrice, uid, decimalsFor, debounce } from '../../core/util.js';
import { qtyStep, floorQty, roundTick, bracketPrice, riskQty, fmtMoney, fmtQty, isGlobal } from '../paper-math.js';

const TYPES = [['MARKET', 'Market'], ['LIMIT', 'Limit'], ['STOP', 'Stop']];
const MODES = [['price', 'Price'], ['ticks', 'Ticks'], ['pct', '%'], ['amount', '₹']];
const ls = { get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) { } } };

export default {
  id: 'trade', title: 'Order panel (paper)', area: 'right', icon: ICON.trade,
  mount(el, app) {
    const st = { side: 'BUY', type: 'MARKET', price: null, qtyMode: 'units', riskMode: 'pct', riskVal: 1, tp: { on: false, mode: 'pct', val: '' }, sl: { on: false, mode: 'pct', val: '' }, key: null, pv: null, pvSig: null, acct: null };
    let ins = null;
    // account balance for risk sizing and "Available funds" before the first preview (preview needs a quantity)
    const loadAcct = () => app.api.get('/api/paper/summary').then(s => { st.acct = { balance: s.balance, available: s.available }; if (st.qtyMode === 'risk' || !st.pv) update(); }).catch(() => { });
    const sigOf = b => JSON.stringify([b.key, b.side, b.qty, b.otype, b.product, b.price, b.trigger]);
    const q = s => el.querySelector(s);
    const dec = () => decimalsFor(ins?.tick || 0.05);
    const quote = () => {
      const c = app.active(), ch = c?.chart, t = app.live.ticks.get(ins?.key) || {}, l = ch?.live || {}, r = ch?.raw;
      const last = t.ltp ?? l.ltp ?? (r && r.close.length ? r.close[r.close.length - 1] : null);
      return { bid: l.bid || t.depth?.buy?.[0]?.price || last, ask: l.ask || t.depth?.sell?.[0]?.price || last, last };
    };
    const kOf = () => { const m = app.active()?.trading?.data?.meta, pv = st.pv; return pv?.ok !== undefined && pv.mult ? pv.mult * (pv.fx || 1) : m ? (m.mult || 1) * (m.fx || 1) : 1; };
    const entry = () => st.type === 'MARKET' ? (st.side === 'BUY' ? quote().ask : quote().bid) : +st.price || null;
    const products = () => !ins ? [] : isGlobal(ins) ? [] : ins.type === 'FUT' || ins.type === 'OPT' ? [['MIS', 'Intraday (MIS)'], ['NRML', 'Carry forward (NRML)']] : [['MIS', 'Intraday (MIS)'], ['CNC', 'Delivery (CNC)']];
    const prodKey = () => 'mws.trade.prod.' + ins.key, qtyKey = () => 'mws.trade.qty.' + ins.key;
    function product() { const ps = products(); if (!ps.length) return 'NRML'; const v = ls.get(prodKey()); return ps.some(p => p[0] === v) ? v : ps[0][0]; }
    function units() { const v = +ls.get(qtyKey()); return v > 0 ? v : qtyStep(ins); }

    function bracket(kind) {
      const b = st[kind], e = entry(); if (!b.on || b.val === '' || !e) return null;
      return bracketPrice({ side: st.side, kind, mode: b.mode, value: b.val, entry: e, qty: qtyNow(), tick: ins.tick || 0.05, k: kOf() });
    }
    function qtyNow() {
      if (st.qtyMode === 'units') return +q('#tk-qty')?.value || 0;
      const e = entry(), bal = st.pv?.balance ?? st.acct?.balance; if (!e) return 0;
      const risk = st.riskMode === 'pct' ? (bal || 0) * (+st.riskVal || 0) / 100 : +st.riskVal || 0;
      const b = st.sl; if (!b.on || b.val === '' || b.mode === 'amount') return 0;
      const sl = bracketPrice({ side: st.side, kind: 'sl', mode: b.mode, value: b.val, entry: e, tick: ins.tick || 0.05 });
      return sl ? riskQty({ risk, entry: e, stop: sl, ins, k: kOf() }) : 0;
    }
    function body() {
      const t = st.type === 'MARKET' ? 'MARKET' : st.type === 'LIMIT' ? 'LIMIT' : 'SL-M', qty = qtyNow();
      return { key: ins.key, side: st.side, qty, otype: t, product: product(), price: t === 'LIMIT' ? +st.price : null, trigger: t === 'SL-M' ? +st.price : null, sl: bracket('sl'), tp: bracket('tp') };
    }
    function draw() {
      const c = app.active(); ins = c?.ins; if (!ins) { el.innerHTML = '<div class="empty">Open a chart to trade.</div>'; return; }
      if (st.key !== ins.key) {                       // new symbol: nothing from the previous one may leak into this order
        st.key = ins.key; st.price = null; st.pv = null; st.pvSig = null;
        for (const kind of ['tp', 'sl']) if (st[kind].mode === 'price' || st[kind].mode === 'amount') st[kind].val = '';
      }
      const qv = quote(), ps = products(), step = qtyStep(ins);
      if (st.type !== 'MARKET' && !st.price) st.price = defaultPrice();
      const brk = kind => { const b = st[kind]; return `<div class="tk-br ${b.on ? '' : 'off'}" data-br="${kind}"><label><input type="checkbox" data-on="${kind}" ${b.on ? 'checked' : ''}> ${kind === 'tp' ? 'Take profit' : 'Stop loss'}</label>
        <div class="tk-in"><input class="input" type="number" step="any" data-val="${kind}" value="${esc(b.val)}" placeholder="${b.mode === 'price' ? 'price' : b.mode}"><span class="tk-seg">${MODES.map(([m, l]) => `<button data-mode="${kind}:${m}" class="${b.mode === m ? 'on' : ''}">${l}</button>`).join('')}</span></div><div class="tk-hint" id="tk-h-${kind}"></div></div>`; };
      el.innerHTML = `<div class="tk">
        <div class="tk-head"><b>${esc(ins.display)}</b><span class="muted">${esc(ins.exch)}</span><span class="tk-paper">PAPER TRADING</span></div>
        <div class="tk-sides"><button class="tk-side sell ${st.side === 'SELL' ? 'on' : ''}" data-side="SELL"><small>SELL</small><span id="tk-bid">${fmtPrice(qv.bid, dec())}</span></button><span class="tk-spread" id="tk-spr">${qv.bid && qv.ask && qv.ask !== qv.bid ? fmtPrice(qv.ask - qv.bid, dec()) : ''}</span><button class="tk-side buy ${st.side === 'BUY' ? 'on' : ''}" data-side="BUY"><small>BUY</small><span id="tk-ask">${fmtPrice(qv.ask, dec())}</span></button></div>
        <div class="tk-tabs">${TYPES.map(([k, l]) => `<button class="tk-tab ${st.type === k ? 'on' : ''}" data-type="${k}">${l}</button>`).join('')}</div>
        ${st.type !== 'MARKET' ? `<div class="tk-row"><label>${st.type === 'LIMIT' ? 'Limit price' : 'Stop price'}</label><div class="tk-in"><input class="input" id="tk-price" type="number" step="${ins.tick || 0.05}" value="${st.price}"></div><div class="tk-hint" id="tk-h-price"></div></div>` : ''}
        <div class="tk-row"><label>Quantity</label><div class="tk-in"><span class="tk-seg"><button data-qm="units" class="${st.qtyMode === 'units' ? 'on' : ''}">Units</button><button data-qm="risk" class="${st.qtyMode === 'risk' ? 'on' : ''}">Risk</button></span></div></div>
        ${st.qtyMode === 'units' ? `<div class="tk-row"><label>Units${step !== 1 ? ` (step ${fmtQty(step)})` : ''}</label><div class="tk-in"><input class="input" id="tk-qty" type="number" min="${step}" step="${step}" value="${units()}"></div>${ins.type === 'FUT' || ins.type === 'OPT' ? `<div class="tk-hint" id="tk-h-lots"></div>` : ''}</div>`
          : `<div class="tk-row"><label>Risk</label><div class="tk-in"><input class="input" id="tk-risk" type="number" step="any" min="0" value="${st.riskVal}"><span class="tk-seg"><button data-rm="pct" class="${st.riskMode === 'pct' ? 'on' : ''}">% balance</button><button data-rm="amount" class="${st.riskMode === 'amount' ? 'on' : ''}">₹</button></span></div><div class="tk-hint" id="tk-h-risk">Needs a stop loss (price, ticks or %)</div></div>`}
        ${ps.length ? `<div class="tk-row"><label>Product</label><div class="tk-in"><select class="select" id="tk-prod">${ps.map(([v, l]) => `<option value="${v}" ${v === product() ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>` : ''}
        ${brk('tp')}${brk('sl')}
        <div class="tk-info" id="tk-info"></div>
        <div class="tk-err" id="tk-err"></div>
        <button class="tk-go ${st.side === 'BUY' ? 'buy' : 'sell'}" id="tk-go"></button>
        <p class="tk-note">Paper trading with virtual money: market orders fill at the live price ± 0.02% slippage; limit and stop orders rest on the server and fill on live ticks (also when this panel is closed). Margins are estimates. Real orders are never sent from here.</p></div>`;
      update();
    }
    /** limit: at the market; stop: a little beyond it on the trigger side (a stop at the market is invalid) */
    function defaultPrice() {
      if (st.type === 'MARKET') return null;
      const m = quote().last, tick = ins?.tick || 0.05; if (!m) return '';
      if (st.type === 'LIMIT') return roundTick(m, tick);
      const off = Math.max(tick, m * 0.002) * (st.side === 'BUY' ? 1 : -1);
      return roundTick(m + off, tick);
    }
    function hint(kind, txt) { const h = q('#tk-h-' + kind); if (h) h.textContent = txt; }
    const preview = debounce(async () => {
      if (!ins) return;
      const b = body();
      if (!b.qty) { st.pv = null; st.pvSig = null; return info(); }
      const sig = sigOf(b);
      let pv; try { pv = await app.api.post('/api/paper/preview', b); } catch (e) { pv = { ok: false, reason: e.message }; }
      if (!ins || ins.key !== b.key || sigOf(body()) !== sig) return;      // a newer form state is already being previewed
      st.pv = pv; st.pvSig = sig; info();
    }, 200);
    function update() {
      if (!ins || !q('#tk-go')) return;
      const b = body(), e = entry(), k = kOf(), D = dec();
      if (st.qtyMode === 'risk') hint('risk', b.qty ? `= ${fmtQty(b.qty)} units` : st.sl.on && st.sl.mode !== 'amount' && st.sl.val !== '' ? 'Risk too small for one unit/lot' : 'Needs a stop loss (price, ticks or %)');
      if (q('#tk-h-lots')) hint('lots', `${(b.qty / (ins.lot || 1)).toFixed(2).replace(/\.00$/, '')} lot(s) of ${ins.lot}`);
      if (st.type !== 'MARKET' && e) { const m = quote().last; if (m) { const d = e - m; hint('price', `${d >= 0 ? '+' : ''}${fmtPrice(d, D)} (${Math.round(Math.abs(d) / (ins.tick || 0.05))} ticks) from market`); } }
      for (const kind of ['tp', 'sl']) {
        const p = bracket(kind);
        hint(kind, p && e ? `@ ${fmtPrice(p, D)} · ${fmtMoney((p - e) * (b.qty || 0) * k * (st.side === 'BUY' ? 1 : -1))} · ${((p - e) / e * 100 * (st.side === 'BUY' ? 1 : -1)).toFixed(2)}%` : '');
      }
      const tl = st.type === 'MARKET' ? 'MKT' : st.type === 'LIMIT' ? 'LMT' : 'STP';
      q('#tk-go').textContent = `${st.side === 'BUY' ? 'Buy' : 'Sell'} ${fmtQty(b.qty || 0)} ${ins.display} @ ${st.type === 'MARKET' ? 'MKT' : fmtPrice(+st.price, D) + ' ' + tl}`;
      preview(); info();
    }
    function info() {
      const box = q('#tk-info'), err = q('#tk-err'), go = q('#tk-go'); if (!box) return;
      const b = body(), pv = st.pv && st.pvSig === sigOf(b) ? st.pv : null; const row = (l, v, c = '') => `<div><span>${l}</span><span class="${c}">${v}</span></div>`;
      if (!pv || !pv.value) { box.innerHTML = row('Order value', '—') + (st.acct ? row('Available funds', '₹' + fmtPrice(st.acct.available)) : ''); }
      else {
        const ch = pv.entry_charges || {}, R = pv.tp && pv.sl && pv.sl.net ? pv.tp.net / -pv.sl.net : null;
        box.innerHTML = row('Order value', '₹' + fmtPrice(pv.value)) + row('Est. margin required', pv.margin ? '₹' + fmtPrice(pv.margin) : (pv.position_qty ? '₹0 (reduces position)' : '—'))
          + row('Available funds', '₹' + fmtPrice(pv.available)) + (pv.ccy !== 'INR' ? row('Conversion', `${pv.ccy}→INR ${fmtPrice(pv.fx, 4)}${pv.mult !== 1 ? ` · contract ${pv.mult}` : ''}`) : '')
          + `<details><summary>Charges this leg ₹${fmtPrice(ch.total, 2)} (${esc(pv.segment)})</summary>${['brokerage', 'stt', 'exchange', 'sebi', 'stamp', 'gst', 'dp'].filter(x => ch[x]).map(x => row(x === 'stt' ? (pv.segment.startsWith('COM') ? 'CTT' : 'STT') : x[0].toUpperCase() + x.slice(1), '₹' + fmtPrice(ch[x], x === 'sebi' ? 4 : 2))).join('') || row('No charges', '₹0')}</details>`
          + (pv.tp ? row('Potential profit (TP)', `${fmtMoney(pv.tp.net)} net · ${fmtMoney(pv.tp.gross)} gross`, pv.tp.net >= 0 ? 'up' : 'down') : '')
          + (pv.sl ? row('Potential loss (SL)', `${fmtMoney(pv.sl.net)} net · ${fmtMoney(pv.sl.gross)} gross`, pv.sl.net >= 0 ? 'up' : 'down') : '')
          + (pv.rr ? row('Reward : risk', `${pv.rr.toFixed(2)} R (price)${R ? ` · ${R.toFixed(2)} R after charges` : ''}`) : '');
      }
      const bad = problem(b) || (pv && pv.ok === false ? pv.reason : '');
      err.textContent = bad || ''; go.disabled = !!bad; go.title = bad || '';
    }
    /** client-side validation (the server checks again): quantity steps, price, stop side, TP/SL side */
    function problem(b) {
      const D = dec(), tick = ins.tick || 0.05, step = qtyStep(ins), last = quote().last, e = entry(), long = st.side === 'BUY';
      if (st.qtyMode === 'units') {
        const raw = +q('#tk-qty')?.value;
        if (!(raw > 0)) return 'Enter a quantity';
        if (Math.abs(raw / step - Math.round(raw / step)) > 1e-6) return step === 1 ? 'Quantity must be a whole number' : `Quantity must be a multiple of ${fmtQty(step)}${ins.type === 'FUT' || ins.type === 'OPT' ? ' (lot size)' : ''}`;
      } else if (!b.qty) return !(+st.riskVal > 0) ? 'Enter the risk' : !st.sl.on || st.sl.val === '' || st.sl.mode === 'amount' ? 'Risk sizing needs a stop loss in price, ticks or %' : 'Risk is too small for one unit / lot at this stop';
      if (st.type !== 'MARKET') {
        if (!(+st.price > 0)) return (st.type === 'LIMIT' ? 'Limit' : 'Stop') + ' price required';
        if (st.type === 'STOP' && last && (long ? +st.price <= last : +st.price >= last)) return `${long ? 'Buy' : 'Sell'} stop price must be ${long ? 'above' : 'below'} the market (${fmtPrice(last, D)}); use Limit to ${long ? 'buy below' : 'sell above'} it`;
      }
      if (!e) return 'No price yet for this symbol';
      for (const kind of ['tp', 'sl']) {
        const br = st[kind], name = kind === 'tp' ? 'Take profit' : 'Stop loss'; if (!br.on) continue;
        if (br.val === '' || !(+br.val > 0)) return `Enter a ${name.toLowerCase()} value or untick ${name}`;
        const p = kind === 'tp' ? b.tp : b.sl; if (!p) continue;
        const above = (kind === 'tp') === long;
        if (above ? p <= e : p >= e) return `${name} must be ${above ? 'above' : 'below'} the ${st.type === 'MARKET' ? 'market' : 'entry'} price for a ${long ? 'buy' : 'sell'} (${fmtPrice(p, D)} vs ${fmtPrice(e, D)})`;
        if (Math.abs(p - e) < tick / 2) return `${name} is at the entry price`;
      }
      return '';
    }
    el.addEventListener('click', ev => {
      const t = ev.target.closest('button,input[type=checkbox]'); if (!t || !el.contains(t)) return;
      if (t.dataset.side) { if (st.side !== t.dataset.side) { st.side = t.dataset.side; if (st.type === 'STOP') st.price = defaultPrice(); } draw(); }
      else if (t.dataset.type) { st.type = t.dataset.type; st.price = defaultPrice(); draw(); }
      else if (t.dataset.qm) { if (st.qtyMode !== t.dataset.qm) { st.qtyMode = t.dataset.qm; if (st.qtyMode === 'risk' && !st.sl.on) { st.sl.on = true; st.sl.mode = 'pct'; st.sl.val = st.sl.val || 1; } draw(); } }
      else if (t.dataset.rm) { st.riskMode = t.dataset.rm; st.riskVal = st.riskMode === 'pct' ? 1 : 1000; draw(); }
      else if (t.dataset.mode) { const [kind, m] = t.dataset.mode.split(':'); const b = st[kind], cur = bracket(kind); b.mode = m; b.val = cur != null && m === 'price' ? cur : ''; draw(); }
      else if (t.dataset.on) { const b = st[t.dataset.on]; b.on = t.checked; draw(); }
      else if (t.id === 'tk-go') submit();
    });
    el.addEventListener('input', ev => {
      const t = ev.target;
      if (t.id === 'tk-price') st.price = t.value;
      else if (t.id === 'tk-qty') { const v = +t.value; if (v > 0) ls.set(qtyKey(), String(floorQty(v, ins) || v)); }
      else if (t.id === 'tk-risk') st.riskVal = t.value;
      else if (t.id === 'tk-prod') ls.set(prodKey(), t.value);
      else if (t.dataset.val) st[t.dataset.val].val = t.value;
      update();
    });
    el.addEventListener('change', ev => {
      const t = ev.target;
      if (t.id === 'tk-prod') { ls.set(prodKey(), t.value); update(); }
      if (t.id === 'tk-price' && +t.value > 0) { const r = roundTick(+t.value, ins.tick || 0.05); if (r !== +t.value) { t.value = r; st.price = r; update(); } }   // snap to the tick size
      if (t.id === 'tk-qty' && +t.value > 0 && st.qtyMode === 'units') { const f = floorQty(+t.value, ins); if (f > 0 && f !== +t.value) { t.value = f; ls.set(qtyKey(), String(f)); update(); } }
    });
    async function submit() {
      const b = { ...body(), client_id: uid('ord') };
      const bad = problem(b); if (bad) return toast(bad, 'error');
      if (st.qtyMode === 'units') ls.set(qtyKey(), String(b.qty));
      const go = q('#tk-go'); go.disabled = true;
      try {
        const o = await app.api.post('/api/paper/orders', b);
        if (o.status === 'FILLED' || o.status === 'REJECTED') app._paperSeen?.add(o.id);   // already notified here
        if (o.status === 'REJECTED') toast('Order rejected: ' + o.reject_reason, 'error', 7000);
        else if (o.status === 'FILLED') app.fillNotice ? app.fillNotice(o) : toast('Filled at ' + fmtPrice(o.fill_price), 'ok');
        else toast(`${o.side === 'BUY' ? 'Buy' : 'Sell'} ${fmtQty(o.qty)} ${o.symbol} ${o.otype === 'LIMIT' ? 'limit' : 'stop'} @ ${fmtPrice(o.price ?? o.trigger, dec())} placed (paper)`, 'ok');
        app.emit('paper', { event: 'local' });
      } catch (e) { toast(e.message, 'error'); }
      finally { info(); preview(); }
    }
    // live bid/ask without re-rendering the form
    let lastQ = 0;
    const offTick = app.on('tick', (cell, t) => {
      if (!el.offsetParent || cell !== app.active() || Date.now() - lastQ < 250) return; lastQ = Date.now();
      const qv = quote(), D = dec(); const b = q('#tk-bid'), a = q('#tk-ask'), s = q('#tk-spr');
      if (b) b.textContent = fmtPrice(qv.bid, D); if (a) a.textContent = fmtPrice(qv.ask, D); if (s) s.textContent = qv.bid && qv.ask && qv.ask !== qv.bid ? fmtPrice(qv.ask - qv.bid, D) : '';
      if (st.type === 'MARKET' || st.qtyMode === 'risk') { const go = q('#tk-go'); if (go && document.activeElement?.closest?.('.tk') == null) update(); }
    });
    const off1 = app.on('symbol', () => { if (el.offsetParent) draw(); });
    const off4 = app.on('active', () => { if (el.offsetParent) draw(); });
    const off2 = app.on('tradeprefill', pre => {
      if (pre.side) st.side = pre.side;
      if (pre.otype) st.type = pre.otype === 'MARKET' ? 'MARKET' : pre.otype === 'LIMIT' ? 'LIMIT' : 'STOP';
      st.key = app.active()?.ins?.key; st.price = pre.price ?? null; draw();
      q('#tk-qty')?.focus();
    });
    const off3 = app.on('paper', () => { if (el.offsetParent) { loadAcct(); preview(); } });
    loadAcct();
    return { show: () => { loadAcct(); draw(); }, destroy() { off1(); off2(); off3(); off4(); offTick(); } };
  },
};
