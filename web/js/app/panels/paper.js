// Paper trading Account Manager (TradingView-style): Positions / Orders / History (fills) / Account Summary / Journal.
// All numbers come from the server's book (server/paper.py); unrealised P&L in the Positions tab ticks live.
import { ICON, toast, confirm, promptText, download, modal } from '../ui.js';
import { esc, fmtPrice, fmtDateTime } from '../../core/util.js';
import { panelHead, tvTabs, iconBtn, metric, TI } from '../../quant/ui.js';
import { pnl, fmtMoney, fmtQty, typeLabel } from '../paper-math.js';

const TABS = [['positions', 'Positions'], ['orders', 'Orders'], ['history', 'History'], ['summary', 'Account Summary'], ['journal', 'Journal']];
const OFILTERS = [['working', 'Working'], ['filled', 'Filled'], ['cancelled', 'Cancelled'], ['rejected', 'Rejected'], ['all', 'All']];
const rs = v => (v == null || !isFinite(v) ? '—' : (v < 0 ? '-₹' : '₹') + fmtPrice(Math.abs(v)));
const cls = v => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const px = v => (v == null ? '—' : fmtPrice(v, Math.abs(v) < 10 ? 4 : 2));

export default {
  id: 'paper', title: 'Paper trading', area: 'bottom', icon: ICON.paper,
  mount(el, app) {
    let tab = 'positions', ofilter = 'working', S = null, visible = false;
    el.classList.add('paper', 'tvp');
    const strip = document.createElement('div'); strip.className = 'tvp-metrics tvp-strip pa-strip';
    const tabs = tvTabs(TABS, tab, (k) => { tab = k; draw(); });
    const body = document.createElement('div'); body.className = 'tvp-body paper-body';
    const head = panelHead({
      title: 'Paper Trading',
      menu: () => [
        { label: 'Refresh', onclick: () => draw() },
        { label: (app.tradingHidden?.() ? 'Show' : 'Hide') + ' trading on chart', onclick: () => app.setTradingHidden(!app.tradingHidden()) },
        { label: 'Close all positions and orders…', onclick: () => closeAll() },
        { label: 'Export closed trades CSV', onclick: () => exportTrades() },
        { label: 'USD/INR rate for global symbols…', onclick: () => setFx() },
        'sep',
        { label: 'Reset paper account…', onclick: () => resetAccount() },
      ],
      left: [Object.assign(document.createElement('span'), { className: 'tvp-chip paper-chip', textContent: 'Virtual money' })],
      right: [iconBtn(TI.refresh, 'Refresh', () => draw())],
    });
    el.replaceChildren(head, strip, tabs, body);

    function renderStrip(s) {
      strip.replaceChildren(
        metric('Account balance', rs(s.balance), '', null, 'Starting capital + realised P&L − all charges'),
        metric('Equity', rs(s.equity), '', `${s.return_pct >= 0 ? '+' : ''}${s.return_pct.toFixed(2)}%`, 'Balance + unrealised P&L'),
        metric('Realized P&L', rs(s.realized), cls(s.realized), null, 'Gross realised P&L of closed quantity (before charges)'),
        metric('Unrealized P&L', rs(s.unrealized), cls(s.unrealized)),
        metric('Charges', rs(s.charges), '', null, 'Brokerage, STT/CTT, exchange, SEBI, stamp, GST, DP; crypto 0.1% fee'),
        metric('Margin used', rs(s.margin_used + s.reserved), '', s.reserved ? `${rs(s.reserved)} by orders` : null, s.notes?.margin),
        metric('Available funds', rs(s.available), s.available < 0 ? 'down' : '', null, 'Equity − margin used − margin reserved by working orders'));
    }
    const sym = (key, s) => `<a href="#" class="paper-sym" data-open="${esc(key)}"><span class="tvp-badge">${esc(String(s).replace(/^[^A-Za-z0-9]+/, '').charAt(0).toUpperCase())}</span><span class="tvp-tick">${esc(s)}</span></a>`;
    const tbl = (cols, rows, empty) => rows.length ? `<table class="tbl pa-tbl"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : `<div class="empty">${empty}</div>`;

    function positionsHtml() {
      const ps = S.positions.filter(p => p.qty);
      return tbl(['Symbol', 'Side', 'Qty', 'Avg fill price', 'Last price', 'Unrealized P&L', 'Realized P&L', 'Charges', 'Margin', 'Product', ''], ps.map(p => {
        const live = app.live.ticks.get(p.key)?.ltp ?? p.ltp, u = live ? pnl(p, live) : p.unrealized, cost = Math.abs(p.qty) * p.avg * (p.mult || 1) * (p.fx || 1);
        return `<tr data-key="${esc(p.key)}"><td>${sym(p.key, p.symbol)}</td><td class="${p.qty > 0 ? 'up' : 'down'}">${p.qty > 0 ? 'Long' : 'Short'}</td><td>${fmtQty(p.qty)}</td><td>${px(p.avg)}</td>
          <td data-l="ltp">${live ? px(live) : '<span class="muted">no tick</span>'}</td><td data-l="u" class="${cls(u)}">${fmtMoney(u)} <small>${cost ? `(${(u / cost * 100).toFixed(2)}%)` : ''}</small></td>
          <td class="${cls(p.realized)}">${fmtMoney(p.realized)}</td><td>${rs(p.charges)}</td><td>${rs(p.margin)}</td><td>${esc(p.product || '')}</td>
          <td><button class="btn sm" data-rev="${esc(p.key)}" title="Close and open the opposite position">Reverse</button> <button class="btn sm" data-close="${esc(p.key)}">Close</button></td></tr>`;
      }), 'There are no open positions in your paper account. Use the BUY / SELL buttons on the chart, the + menu at a price or the order panel.');
    }
    async function ordersHtml() {
      const all = await app.api.get('/api/paper/orders');
      const f = { working: o => ['OPEN', 'TRIGGERED'].includes(o.status), filled: o => o.status === 'FILLED', cancelled: o => o.status === 'CANCELLED', rejected: o => o.status === 'REJECTED', all: () => true }[ofilter];
      const os = all.filter(f), n = k => all.filter({ working: o => ['OPEN', 'TRIGGERED'].includes(o.status), filled: o => o.status === 'FILLED', cancelled: o => o.status === 'CANCELLED', rejected: o => o.status === 'REJECTED', all: () => true }[k]).length;
      const bar = `<div class="pa-tools">${OFILTERS.map(([k, l]) => `<button class="tvp-pill ${k === ofilter ? 'on' : ''}" data-of="${k}"><span>${l}</span><b>${n(k)}</b></button>`).join('')}${ofilter === 'working' && os.length ? '<span class="tvp-sp"></span><button class="btn sm danger" data-cancelall="1">Cancel all</button>' : ''}</div>`;
      return bar + tbl(['Symbol', 'Side', 'Type', 'Qty', 'Limit price', 'Stop price', 'TP / SL', 'Fill price', 'Status', 'Placed', 'Updated', ''], os.map(o => `<tr><td>${sym(o.key, o.symbol)}</td><td class="${o.side === 'BUY' ? 'up' : 'down'}">${o.side === 'BUY' ? 'Buy' : 'Sell'}</td>
        <td>${typeLabel(o)}${o.parent_id ? ' <small class="muted">bracket</small>' : ''}</td><td>${fmtQty(o.qty)}</td><td>${px(o.price)}</td><td>${px(o.trigger)}</td><td>${o.parent_id ? '' : `${px(o.tp)} / ${px(o.sl)}`}</td>
        <td>${o.fill_price ? px(o.fill_price) : '—'}</td><td>${esc(o.status === 'OPEN' ? 'Working' : o.status === 'TRIGGERED' ? 'Triggered' : o.status[0] + o.status.slice(1).toLowerCase())}${o.reject_reason ? ` <span class="down" title="${esc(o.reject_reason)}">${esc(o.reject_reason.slice(0, 60))}</span>` : ''}${o.note && !o.reject_reason ? ` <span class="muted">${esc(o.note)}</span>` : ''}</td>
        <td>${fmtDateTime(o.created)}</td><td>${fmtDateTime(o.updated)}</td><td>${['OPEN', 'TRIGGERED'].includes(o.status) ? `<button class="btn sm" data-mod="${o.id}">Modify</button> <button class="btn sm danger" data-cancel="${o.id}">Cancel</button>` : ''}</td></tr>`), 'No orders in this view.');
    }
    async function historyHtml() {
      const fs = await app.api.get('/api/paper/fills');
      return tbl(['Time', 'Symbol', 'Side', 'Qty', 'Fill price', 'Value', 'Charges', 'Product', 'Order'], fs.map(f => `<tr><td>${fmtDateTime(f.ts)}</td><td>${sym(f.key, f.symbol)}</td><td class="${f.side === 'BUY' ? 'up' : 'down'}">${f.side === 'BUY' ? 'Buy' : 'Sell'}</td><td>${fmtQty(f.qty)}</td><td>${px(f.price)}</td><td>${rs(f.qty * f.price * (f.mult || 1) * (f.fx || 1))}</td><td>${rs(f.charges)}</td><td>${esc(f.product || '')}</td><td class="muted">#${f.order_id}</td></tr>`), 'No executions yet.');
    }
    async function summaryHtml() {
      const tr = await app.api.get('/api/paper/trades'), st = S.stats;
      const m = (l, v, c = '', t = '') => `<div class="tvp-metric" title="${esc(t)}"><div class="tvp-metric-l">${l}</div><div class="tvp-metric-v ${c}">${v}</div></div>`;
      const kpis = `<div class="pa-sum">${m('Starting capital', rs(S.initial))}${m('Account balance', rs(S.balance))}${m('Equity', rs(S.equity))}${m('Net P&L (closed, after charges)', rs(st.net), cls(st.net))}
        ${m('Realized P&L (gross)', rs(S.realized), cls(S.realized))}${m('Unrealized P&L', rs(S.unrealized), cls(S.unrealized))}${m('Total charges', rs(S.charges))}${m('Return on capital', (S.return_pct >= 0 ? '+' : '') + S.return_pct.toFixed(2) + '%', cls(S.return_pct))}
        ${m('Margin used', rs(S.margin_used), '', S.notes?.margin)}${m('Reserved by orders', rs(S.reserved))}${m('Available funds', rs(S.available))}${m('USD/INR (global symbols)', fmtPrice(S.fx_usd), '', S.notes?.fx)}
        ${m('Closed trades', st.trades)}${m('Win rate', st.win_rate == null ? '—' : st.win_rate.toFixed(1) + '%')}${m('Profit factor', st.profit_factor_inf ? '∞' : st.profit_factor == null ? '—' : st.profit_factor.toFixed(2))}${m('Expectancy / trade', rs(st.expectancy), cls(st.expectancy))}
        ${m('Avg win', rs(st.avg_win), 'up')}${m('Avg loss', rs(st.avg_loss), 'down')}${m('Largest win', rs(st.largest_win), 'up')}${m('Largest loss', rs(st.largest_loss), 'down')}
        ${m('Max drawdown', rs(st.max_drawdown), 'down', 'Peak-to-trough of balance over closed trades')}${m('Max drawdown %', st.max_drawdown_pct.toFixed(2) + '%', 'down')}</div>`;
      const rows = tr.slice().reverse().map(t => `<tr><td>${sym(t.key, t.symbol)}</td><td class="${t.side === 'LONG' ? 'up' : 'down'}">${t.side === 'LONG' ? 'Long' : 'Short'}</td><td>${fmtQty(t.qty)}</td><td>${px(t.entry)}</td><td>${px(t.exit)}</td><td>${fmtDateTime(t.entry_ts)}</td><td>${fmtDateTime(t.exit_ts)}</td><td class="${cls(t.gross)}">${fmtMoney(t.gross)}</td><td>${rs(t.charges)}</td><td class="${cls(t.net)}">${fmtMoney(t.net)}</td></tr>`);
      return kpis + `<div class="pa-tools"><b>Closed trades</b><span class="muted">average-price method: entry = position average at the time of each closing fill; charges = entry legs pro-rata + exit leg</span></div>`
        + tbl(['Symbol', 'Side', 'Qty', 'Entry (avg)', 'Exit', 'Opened', 'Closed', 'Gross P&L', 'Charges', 'Net P&L'], rows, 'No closed trades yet.');
    }
    async function journalHtml() {
      const j = await app.api.get('/api/paper/journal');
      const label = { paper_order: 'Order placed', paper_fill: 'Filled', paper_cancel: 'Cancelled', paper_modify: 'Modified', paper_reject: 'Rejected', paper_reset: 'Account reset', paper_brackets: 'TP/SL set', paper_settings: 'Settings' };
      const desc = r => { const d = r.detail || {}; const bits = [];
        if (d.side) bits.push(d.side === 'BUY' ? 'Buy' : 'Sell'); if (d.qty) bits.push(fmtQty(d.qty)); if (d.symbol) bits.push(d.symbol);
        if (d.otype) bits.push(d.otype === 'SL-M' ? 'STOP' : d.otype); if (d.price) bits.push('@ ' + px(d.price)); if (d.trigger) bits.push('stop ' + px(d.trigger));
        if (d.sl != null) bits.push('SL ' + px(d.sl)); else if (r.action !== 'paper_order' && 'sl' in d) bits.push('SL removed');
        if (d.tp != null) bits.push('TP ' + px(d.tp)); else if (r.action !== 'paper_order' && 'tp' in d) bits.push('TP removed');
        if (d.charges) bits.push(`charges ${rs(d.charges)}`); if (d.capital) bits.push('capital ' + rs(d.capital)); if (d.fx_usd) bits.push('USD/INR ' + d.fx_usd);
        if (d.reason) bits.push('— ' + d.reason); if (d.note) bits.push('(' + d.note + ')'); if (d.id) bits.push('#' + d.id); return bits.join(' '); };
      return tbl(['Time', 'Event', 'Details'], j.map(r => `<tr><td>${fmtDateTime(r.ts)}</td><td>${esc(label[r.action] || r.action)}</td><td style="text-align:left">${esc(desc(r))}</td></tr>`), 'No account activity yet.');
    }
    async function draw() {
      try {
        S = await app.api.get('/api/paper/summary');
        renderStrip(S);
        const nPos = S.positions.filter(p => p.qty).length;
        tabs.items(TABS.map(([k, l]) => [k, l, k === 'positions' && nPos ? nPos : '']));
        tabs.set(tab);
        body.innerHTML = tab === 'positions' ? positionsHtml() : tab === 'orders' ? await ordersHtml() : tab === 'history' ? await historyHtml() : tab === 'summary' ? await summaryHtml() : await journalHtml();
      } catch (e) { body.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    }
    async function exportTrades() {
      try {
        const tr = await app.api.get('/api/paper/trades');
        download('paper-trades.csv', 'symbol,side,qty,entry,exit,opened,closed,gross,charges,net\n' + tr.map(t => [t.symbol, t.side, t.qty, t.entry, t.exit, new Date(t.entry_ts * 1000).toISOString(), new Date(t.exit_ts * 1000).toISOString(), t.gross, t.charges, t.net].join(',')).join('\n'), 'text/csv');
      } catch (err) { toast(err.message, 'error'); }
    }
    async function resetAccount() {
      try {
        const cap = await promptText('Reset paper account', 'Starting capital (₹)', String(S?.initial || 1000000));
        if (cap && await confirm('Reset paper account', `Delete all paper orders, executions and positions and start again with ₹${fmtPrice(+cap)}?`, true)) { await app.api.post('/api/paper/reset', { capital: +cap }); toast('Paper account reset', 'ok'); app.emit('paper', { event: 'local' }); }
        draw();
      } catch (err) { toast(err.message, 'error'); }
    }
    async function setFx() {
      try { const v = await promptText('USD/INR conversion', 'Rate used to value USD / USDT quoted symbols (Binance, Kraken, MT5) in ₹', String(S?.fx_usd || 88)); if (v) { await app.api.put('/api/paper/account', { fx_usd: +v }); app.emit('paper', { event: 'local' }); draw(); } }
      catch (err) { toast(err.message, 'error'); }
    }
    async function closeAll() {
      if (!await confirm('Close all', 'Close every open paper position at market and cancel all working orders?')) return;
      try { const r = await app.api.post('/api/paper/close-all', {}); const bad = r.filter(x => x.status === 'REJECTED'); toast(bad.length ? `${bad.length} close order(s) rejected: ${bad[0].reject_reason}` : 'All positions closed', bad.length ? 'error' : 'ok'); }
      catch (err) { toast(err.message, 'error'); }
      app.emit('paper', { event: 'local' });
    }
    async function modifyOrder(id) {
      const o = (await app.api.get('/api/paper/orders')).find(x => x.id === id); if (!o) return;
      const fld = o.otype === 'LIMIT' ? 'price' : 'trigger';
      const box = document.createElement('div'); box.className = 'col';
      box.innerHTML = `<label class="muted">${o.otype === 'LIMIT' ? 'Limit price' : 'Stop price'}</label><input class="input" id="pm-p" type="number" step="any" value="${o[fld] ?? ''}">
        <label class="muted">Quantity</label><input class="input" id="pm-q" type="number" step="any" value="${o.qty}">
        ${o.parent_id ? '' : `<label class="muted">Take profit (blank = none)</label><input class="input" id="pm-tp" type="number" step="any" value="${o.tp ?? ''}"><label class="muted">Stop loss (blank = none)</label><input class="input" id="pm-sl" type="number" step="any" value="${o.sl ?? ''}">`}`;
      const v = await modal({ title: `Modify ${typeLabel(o)} ${o.side === 'BUY' ? 'Buy' : 'Sell'} ${o.symbol}`, body: box, buttons: [{ label: 'Cancel', value: null }, { label: 'Modify', primary: true, value: m => ({ [fld]: +m.querySelector('#pm-p').value, qty: +m.querySelector('#pm-q').value, ...(o.parent_id ? {} : { tp: +m.querySelector('#pm-tp').value || null, sl: +m.querySelector('#pm-sl').value || null }) }) }] });
      if (!v) return;
      try { await app.api.put('/api/paper/orders/' + id, v); toast('Order modified', 'ok'); } catch (err) { toast(err.message, 'error'); }
      app.emit('paper', { event: 'local' });
    }
    body.onclick = async e => {
      const o = e.target.closest('[data-open]'); if (o) { e.preventDefault(); return app.openSymbol(o.dataset.open); }
      const of = e.target.closest('[data-of]'); if (of) { ofilter = of.dataset.of; return draw(); }
      try {
        const cl = e.target.closest('[data-close]');
        if (cl) { const r = await app.api.post('/api/paper/close', { key: cl.dataset.close }); if (r.status !== 'OPEN') app._paperSeen?.add(r.id); r.status === 'REJECTED' ? toast('Close rejected: ' + r.reject_reason, 'error') : app.fillNotice?.(r); return app.emit('paper', { event: 'local' }); }
        const rv = e.target.closest('[data-rev]');
        if (rv) { const p = S.positions.find(x => x.key === rv.dataset.rev); const r = await app.api.post('/api/paper/orders', { key: p.key, side: p.qty > 0 ? 'SELL' : 'BUY', qty: Math.abs(p.qty) * 2, otype: 'MARKET', product: p.product }); if (r.status !== 'OPEN') app._paperSeen?.add(r.id); r.status === 'REJECTED' ? toast('Reverse rejected: ' + r.reject_reason, 'error') : app.fillNotice?.(r); return app.emit('paper', { event: 'local' }); }
        const ca = e.target.closest('[data-cancel]'); if (ca) { await app.api.del('/api/paper/orders/' + ca.dataset.cancel); return app.emit('paper', { event: 'local' }); }
        const cx = e.target.closest('[data-cancelall]');
        if (cx) { for (const x of (await app.api.get('/api/paper/orders')).filter(x => ['OPEN', 'TRIGGERED'].includes(x.status))) await app.api.del('/api/paper/orders/' + x.id).catch(() => {}); return app.emit('paper', { event: 'local' }); }
        const md = e.target.closest('[data-mod]'); if (md) return modifyOrder(+md.dataset.mod);
      } catch (err) { toast(err.message, 'error'); app.emit('paper', { event: 'local' }); }
    };
    // live unrealised P&L in the Positions tab (only while visible)
    let lastT = 0;
    const offTick = app.on('tick', () => {
      if (!visible || tab !== 'positions' || !S || !el.offsetParent || Date.now() - lastT < 300) return; lastT = Date.now();
      let tot = 0, any = false;
      for (const p of S.positions.filter(x => x.qty)) {
        const ltp = app.live.ticks.get(p.key)?.ltp; const u = ltp ? pnl(p, ltp) : p.unrealized; tot += u;
        const tr = body.querySelector(`tr[data-key="${CSS.escape(p.key)}"]`); if (!tr || !ltp) continue; any = true;
        const cost = Math.abs(p.qty) * p.avg * (p.mult || 1) * (p.fx || 1);
        tr.querySelector('[data-l="ltp"]').textContent = px(ltp);
        const c = tr.querySelector('[data-l="u"]'); c.className = cls(u); c.innerHTML = `${fmtMoney(u)} <small>${cost ? `(${(u / cost * 100).toFixed(2)}%)` : ''}</small>`;
      }
      if (any) renderStrip({ ...S, unrealized: tot, equity: S.balance + tot, available: S.available + (tot - S.unrealized), return_pct: S.initial ? ((S.balance + tot) / S.initial - 1) * 100 : 0 });
    });
    const off = app.on('paper', () => { if (visible && el.offsetParent) draw(); });
    return { show: () => { visible = true; draw(); }, hide: () => { visible = false; }, destroy() { off(); offTick(); } };
  },
};
