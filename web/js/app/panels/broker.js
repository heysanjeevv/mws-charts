// Broker account panel: the user's OWN Angel One account (orders, trades, positions, holdings, funds, GTT) and the
// live-order gate (preview -> typed confirmation phrase -> place). Nothing is ever placed automatically.

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 7l7-4 7 4"/><path d="M3.5 7v7M7 7v7M11 7v7M14.5 7v7"/><path d="M2 15.5h14"/></svg>';
import { panelHead, tvTabs, iconBtn, TI } from '../../quant/ui.js';

// readable column titles for Angel One response keys (unknown keys are shown as-is)
const LABELS = {
  updatetime: 'Time', tradingsymbol: 'Symbol', exchange: 'Exchange', transactiontype: 'Side', ordertype: 'Type', producttype: 'Product', quantity: 'Qty',
  price: 'Price', triggerprice: 'Trigger', averageprice: 'Avg price', filledshares: 'Filled', status: 'Status', text: 'Message', orderid: 'Order ID',
  filltime: 'Fill time', fillsize: 'Fill qty', fillprice: 'Fill price', tradevalue: 'Value', fillid: 'Fill ID', netqty: 'Net qty', buyavgprice: 'Buy avg',
  sellavgprice: 'Sell avg', netprice: 'Net price', ltp: 'LTP', realised: 'Realised P&L', unrealised: 'Unrealised P&L', pnl: 'P&L', t1quantity: 'T1 qty',
  close: 'Prev close', profitandloss: 'P&L', pnlpercentage: 'P&L %', product: 'Product', id: 'ID', qty: 'Qty', createddate: 'Created', created: 'Time',
  client_id: 'Client ID', broker: 'Broker', broker_order_id: 'Broker order ID', request: 'Request', response: 'Response',
};
const TABS = [['orders', 'Orders'], ['trades', 'Trades'], ['positions', 'Positions'], ['holdings', 'Holdings'], ['funds', 'Funds'], ['gtt', 'GTT'], ['ticket', 'Live order'], ['live', 'Sent live orders'], ['connection', 'Connection']];
// preferred columns per Angel One response (fallback: every scalar key)
const PREF = {
  orders: ['updatetime', 'tradingsymbol', 'exchange', 'transactiontype', 'ordertype', 'producttype', 'quantity', 'price', 'triggerprice', 'averageprice', 'filledshares', 'status', 'text', 'orderid'],
  trades: ['filltime', 'tradingsymbol', 'exchange', 'transactiontype', 'producttype', 'fillsize', 'fillprice', 'tradevalue', 'orderid', 'fillid'],
  positions: ['tradingsymbol', 'exchange', 'producttype', 'netqty', 'buyavgprice', 'sellavgprice', 'netprice', 'ltp', 'realised', 'unrealised', 'pnl'],
  holdings: ['tradingsymbol', 'exchange', 'quantity', 't1quantity', 'averageprice', 'ltp', 'close', 'profitandloss', 'pnlpercentage', 'product'],
  gtt: ['id', 'tradingsymbol', 'exchange', 'transactiontype', 'producttype', 'qty', 'triggerprice', 'price', 'status', 'createddate'],
  live: ['created', 'client_id', 'broker', 'status', 'broker_order_id', 'request', 'response'],
};

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (typeof v !== 'string' && k in e) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const isScalar = (v) => v == null || ['string', 'number', 'boolean'].includes(typeof v);

export default {
  id: 'broker',
  title: 'Broker',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    const st = { tab: 'orders', status: null, visible: false, ticket: { ins: null, side: 'BUY', qty: 1, otype: 'LIMIT', price: '', trigger: '', product: 'MIS' }, pending: null, timer: null };
    el.classList.add('broker', 'tvp');
    const tabs = tvTabs(TABS, st.tab, (k) => { st.tab = k; renderTab(); }, 'broker-tabs');
    const info = h('span', { class: 'tvp-note broker-info' });
    const refresh = iconBtn(TI.refresh, 'Refresh', () => renderTab());
    const body = h('div', { class: 'broker-body tvp-body' });
    const head = panelHead({ title: 'Angel One account', left: [h('span', { class: 'tvp-vsep' }), info], right: [refresh] });
    el.append(head, tabs, body);

    function renderTabs() { tabs.set(st.tab); }

    async function loadStatus() {
      try { st.status = await app.api.get('/api/broker/status'); } catch (e) { st.status = null; }
      const s = st.status;
      info.textContent = !s ? 'Broker status unavailable'
        : s.own ? `Angel One connected (${s.own.status}) · live trading ${s.live_trading_enabled ? 'ENABLED on this server' : 'disabled on this server'}`
          : `No personal broker connected${s.platform_access ? ' (platform data feed in use)' : ''} · live trading ${s.live_trading_enabled ? 'enabled' : 'disabled'}`;
    }

    // ---------- generic table of broker rows
    function table(rows, pref) {
      if (!rows.length) return h('div', { class: 'empty', text: 'Nothing here.' });
      const keys = new Set();
      rows.forEach(r => Object.keys(r || {}).forEach(k => { if (isScalar(r[k])) keys.add(k); }));
      let cols = (pref || []).filter(k => keys.has(k));
      if (!cols.length) cols = [...keys].slice(0, 14);
      const fmt = (k, v) => {
        if (v == null || v === '') return '—';
        if (k === 'created' && typeof v === 'number') return U.fmtDateTime(v);
        if (typeof v === 'string' && v.length > 80) return v.slice(0, 80) + '…';
        return String(v);
      };
      const num = (v) => v !== '' && v != null && isFinite(Number(v));
      return h('div', { class: 'broker-scroll' }, h('table', { class: 'tbl broker-tbl' },
        h('thead', null, h('tr', null, cols.map(k => h('th', { class: k === 'tradingsymbol' ? 'l' : null, title: k, text: LABELS[k] || k })))),
        h('tbody', null, rows.map(r => h('tr', null, cols.map(k => {
          const v = r[k];
          let cls = (/pnl|profitandloss|realised|unrealised/.test(k) && num(v)) ? (Number(v) > 0 ? 'up' : Number(v) < 0 ? 'down' : '') : '';
          if (k === 'transactiontype') cls = /BUY/i.test(String(v)) ? 'up' : /SELL/i.test(String(v)) ? 'down' : '';
          if (k === 'tradingsymbol') cls = 'l broker-sym';
          return h('td', { class: (num(v) ? 'num ' : '') + cls, title: typeof v === 'string' && v.length > 80 ? v : null, text: fmt(k, v) });
        }))))));
    }
    function kvTable(obj) {
      const entries = Object.entries(obj || {}).filter(([, v]) => isScalar(v));
      if (!entries.length) return h('div', { class: 'empty', text: 'Nothing here.' });
      return h('table', { class: 'tbl broker-kv' }, h('tbody', null, entries.map(([k, v]) => h('tr', null, h('td', { class: 'muted', text: k }), h('td', { class: 'num', text: v == null ? '—' : String(v) })))));
    }

    async function renderRead(what) {
      body.replaceChildren(h('div', { class: 'muted', text: 'Loading...' }));
      let d;
      try { d = await app.api.get(`/api/broker/${what}`); }
      catch (e) {
        if (e.status === 403) { body.replaceChildren(connectForm(e.message)); return; }
        body.replaceChildren(h('div', { class: 'empty', text: `Broker request failed: ${e.message}` }));
        return;
      }
      if (what === 'funds') { body.replaceChildren(h('div', { class: 'muted', text: 'Angel One RMS limits (as returned by the broker)' }), kvTable(d)); return; }
      if (what === 'holdings') {
        const rows = Array.isArray(d) ? d : (d?.holdings || []);
        const tot = !Array.isArray(d) ? d?.totalholding : null;
        body.replaceChildren(tot ? h('div', { class: 'broker-sum' }, kvTable(tot)) : '', table(rows, PREF.holdings));
        return;
      }
      const rows = Array.isArray(d) ? d : (d && typeof d === 'object' ? (Object.values(d).find(Array.isArray) || []) : []);
      body.replaceChildren(table(rows, PREF[what]), h('div', { class: 'muted broker-foot', text: `Fetched ${U.fmtDateTime(Date.now() / 1000)} from your Angel One account.` }));
    }

    // ---------- connect form
    function connectForm(reason) {
      const f = {};
      const field = (k, label, type = 'text') => { f[k] = h('input', { class: 'input', type, autocomplete: 'off', spellcheck: 'false', name: 'mws-' + k }); return h('label', { class: 'col' }, h('span', { class: 'muted', text: label }), f[k]); };
      const msg = h('div', { class: 'broker-msg' });
      const btn = h('button', { class: 'btn primary', text: 'Connect Angel One', onclick: async () => {
        const creds = {};
        for (const k of ['api_key', 'client_code', 'mpin', 'totp_secret']) { creds[k] = f[k].value.trim(); if (!creds[k]) { msg.textContent = `Missing: ${k}`; return; } }
        btn.disabled = true; msg.textContent = 'Logging in to Angel One to validate...';
        try {
          await app.api.post('/api/broker/connect', { broker: 'angelone', creds });
          for (const k in f) f[k].value = '';
          app.toast('Angel One account connected. Reloading...', 'ok');
          setTimeout(() => location.reload(), 800);
        } catch (e) { msg.textContent = e.message; }
        finally { btn.disabled = false; }
      } });
      return h('div', { class: 'card col broker-connect' },
        h('b', { text: 'Connect your Angel One account' }),
        reason ? h('div', { class: 'muted', text: `Server said: ${reason}` }) : '',
        h('div', { class: 'muted', text: 'Use your own Angel One SmartAPI app. The server validates the login, then stores these values encrypted with the server key. They are used only for your account, are never shown again and are never shared with other users. Live order placement additionally needs the operator to enable it and a typed confirmation for every order.' }),
        h('div', { class: 'row broker-fields' }, field('api_key', 'SmartAPI key'), field('client_code', 'Client code'), field('mpin', 'MPIN', 'password'), field('totp_secret', 'TOTP secret', 'password')),
        h('div', { class: 'row' }, btn, msg));
    }

    // ---------- price source: free (delayed) or Angel One API (live)
    async function sourceCard() {
      let src = null;
      try { src = await app.api.get('/api/data/source'); } catch (e) { return h('div'); }
      const cur = src.active;
      const opt = (value, title, lines) => {
        const r = h('input', { type: 'radio', name: 'mws-source', value });
        if (value === cur) r.checked = true;
        return h('label', { class: 'src-opt' + (value === cur ? ' on' : '') }, r,
          h('div', { class: 'col' }, h('b', { text: title }), ...lines.map(t => h('span', { class: 'muted', text: t }))));
      };
      const msg = h('div', { class: 'broker-msg' });
      const save = h('button', { class: 'btn primary', text: 'Use this source', onclick: async () => {
        const v = body.querySelector('input[name="mws-source"]:checked')?.value;
        if (!v) return;
        if (v === cur) { msg.textContent = 'Already in use.'; return; }
        save.disabled = true;
        try {
          await app.api.post('/api/data/source', { source: v });
          app.toast(v === 'free' ? 'Switched to free data. Reloading...' : 'Switched to Angel One API. Reloading...', 'ok');
          setTimeout(() => location.reload(), 700);
        } catch (e) { msg.textContent = e.message; save.disabled = false; }
      } });
      return h('div', { class: 'card col broker-connect src-card' },
        h('b', { text: 'Price data source' }),
        h('div', { class: 'row src-opts' },
          opt('free', 'Free data', ['No account or keys needed', 'NSE / BSE stocks and indices', 'Delayed prices (Yahoo Finance)', 'No F&O, option chain or MCX']),
          opt('api', 'Angel One API', ['Your own free SmartAPI keys (below)', 'Live prices, every NSE / BSE / F&O / MCX symbol', 'Option chain, open interest, market depth', src.api_available ? 'Status: connected' : 'Status: not connected yet'])),
        src.warning ? h('div', { class: 'broker-msg', text: src.warning }) : '',
        h('div', { class: 'row' }, save, msg));
    }

    async function renderConnection() {
      await loadStatus();
      const s = st.status;
      if (!s) { body.replaceChildren(h('div', { class: 'empty', text: 'Broker status unavailable.' })); return; }
      const parts = [h('div', { class: 'muted', text: `Supported: ${(s.supported || []).join(', ')}. Planned: ${(s.planned || []).join(', ')}.` })];
      parts.unshift(await sourceCard());
      if (s.own) {
        parts.splice(1, 0, h('div', { class: 'card col' }, h('b', { text: `Angel One: ${s.own.status}` }), h('div', { class: 'muted', text: `Connected ${U.fmtDateTime(s.own.created)}` }),
          h('div', { class: 'row' }, h('button', { class: 'btn', text: 'Replace keys', onclick: () => body.replaceChildren(connectForm()) }),
            h('button', { class: 'btn', text: 'Disconnect', onclick: async () => {
              const ok = await app.modal({ title: 'Disconnect Angel One', body: 'Remove your stored Angel One keys from this server? You can connect again later.', buttons: [{ label: 'Cancel', value: null }, { label: 'Disconnect', danger: true, value: true }] });
              if (!ok) return;
              try { await app.api.del('/api/broker/connect'); app.toast('Disconnected. Reloading...', 'ok'); setTimeout(() => location.reload(), 800); } catch (e) { app.toast(e.message, 'error'); }
            } }))));
      } else parts.splice(1, 0, connectForm());
      body.replaceChildren(...parts);
    }

    // ---------- live ticket
    function renderTicket() {
      const t = st.ticket;
      if (!t.ins) { const c = app.active?.(); if (c?.ins) t.ins = c.ins; }
      const symBtn = h('button', { class: 'btn', text: t.ins ? `${t.ins.display} (${t.ins.exch})` : 'Pick symbol', onclick: async () => { const i = await app.symbolPicker(); if (i) { t.ins = i; if (i.lot > 1) t.qty = i.lot; renderTicket(); } } });
      const side = h('select', { class: 'select', onchange: () => { t.side = side.value; } }, h('option', { value: 'BUY', text: 'BUY' }), h('option', { value: 'SELL', text: 'SELL' })); side.value = t.side;
      const qty = h('input', { class: 'input broker-small', type: 'number', min: '1', step: String(t.ins?.lot || 1), value: t.qty, oninput: () => { t.qty = qty.value; } });
      const otype = h('select', { class: 'select', onchange: () => { t.otype = otype.value; renderTicket(); } }, ['MARKET', 'LIMIT', 'SL', 'SL-M'].map(o => h('option', { value: o, text: o }))); otype.value = t.otype;
      const price = h('input', { class: 'input broker-small', type: 'number', step: String(t.ins?.tick || 0.05), value: t.price, placeholder: 'price', disabled: !(t.otype === 'LIMIT' || t.otype === 'SL'), oninput: () => { t.price = price.value; } });
      const trig = h('input', { class: 'input broker-small', type: 'number', step: String(t.ins?.tick || 0.05), value: t.trigger, placeholder: 'trigger', disabled: !(t.otype === 'SL' || t.otype === 'SL-M'), oninput: () => { t.trigger = trig.value; } });
      const prod = h('select', { class: 'select', onchange: () => { t.product = prod.value; } }, [['MIS', 'MIS (intraday)'], ['CNC', 'CNC (delivery)'], ['NRML', 'NRML (F&O carry)']].map(([v, l]) => h('option', { value: v, text: l }))); prod.value = t.product;
      const out = h('div', { class: 'broker-ticket-out' });
      const prev = h('button', { class: 'btn primary', text: 'Preview order', onclick: () => preview(out) });
      const live = st.status?.live_trading_enabled;
      body.replaceChildren(h('div', { class: 'card col broker-ticket' },
        h('div', { class: live ? 'warn' : 'muted', text: live ? 'Live trading is enabled on this server: a confirmed order goes to your real broker account.' : 'Live trading is disabled on this server by default. Preview shows the server\'s answer verbatim. Use paper trading to practise.' }),
        h('div', { class: 'row broker-fields' }, symBtn, side, h('label', { class: 'row muted' }, 'Qty', qty), otype, price, trig, prod, prev),
        t.ins?.lot > 1 ? h('div', { class: 'muted', text: `Lot size ${t.ins.lot}: quantity must be a multiple.` }) : '', out));
      if (st.pending) showPending(out);
    }

    async function preview(out) {
      const t = st.ticket;
      if (!t.ins) { app.toast('Pick a symbol', 'warn'); return; }
      clearPending();
      const order = { key: t.ins.key, side: t.side, qty: Number(t.qty), otype: t.otype, product: t.product,
        price: t.price === '' ? null : Number(t.price), trigger: t.trigger === '' ? null : Number(t.trigger) };
      out.replaceChildren(h('div', { class: 'muted', text: 'Asking the server for a preview...' }));
      try {
        const r = await app.api.post('/api/live/preview', order);
        st.pending = { ...r, at: Date.now() };
        showPending(out);
      } catch (e) {
        out.replaceChildren(h('div', { class: 'card broker-refused' }, h('b', { text: `Server refused (${e.status || 'error'})` }), h('div', { class: 'broker-verbatim', text: e.message })));
      }
    }
    function clearPending() { st.pending = null; clearInterval(st.timer); st.timer = null; }
    function showPending(out) {
      const p = st.pending;
      const left = () => Math.max(0, Math.round(p.expires_in - (Date.now() - p.at) / 1000));
      const cd = h('span', { class: 'warn' });
      const phrase = h('input', { class: 'input broker-phrase', autocomplete: 'off', spellcheck: 'false', placeholder: 'type the phrase exactly' });
      const place = h('button', { class: 'btn danger', text: 'Place REAL order', disabled: true });
      const res = h('div');
      phrase.addEventListener('input', () => { place.disabled = phrase.value.trim() !== p.phrase || left() <= 0; });
      place.addEventListener('click', async () => {
        if (phrase.value.trim() !== p.phrase) return;
        place.disabled = true;
        try {
          const r = await app.api.post('/api/live/place', { confirm_token: p.confirm_token, phrase: phrase.value.trim() });
          clearPending();
          res.replaceChildren(h('div', { class: 'card' }, h('b', { text: r.status }), h('pre', { class: 'broker-pre', text: JSON.stringify(r.broker_response, null, 2) })));
          app.toast(r.status, 'ok');
        } catch (e) {
          clearPending();
          res.replaceChildren(h('div', { class: 'card broker-refused' }, h('b', { text: `Not placed (${e.status || 'error'})` }), h('div', { class: 'broker-verbatim', text: e.message })));
        }
      });
      const tick = () => {
        const s = left();
        cd.textContent = s > 0 ? `Confirmation expires in ${s} s` : 'Confirmation expired: preview again';
        if (s <= 0) { place.disabled = true; clearInterval(st.timer); st.timer = null; }
      };
      tick();
      clearInterval(st.timer);
      st.timer = st.visible ? setInterval(tick, 1000) : null;
      out.replaceChildren(h('div', { class: 'card col broker-confirm' },
        h('b', { class: 'down', text: p.warning }),
        h('div', { class: 'muted', text: 'Exact payload the server will send to Angel One:' }),
        h('pre', { class: 'broker-pre', text: JSON.stringify(p.payload, null, 2) }),
        h('div', null, 'Type this phrase to confirm: ', h('code', { class: 'broker-code', text: p.phrase })),
        h('div', { class: 'row' }, phrase, place, h('button', { class: 'btn', text: 'Cancel', onclick: () => { clearPending(); out.replaceChildren(); } }), cd), res));
    }

    async function renderLive() {
      body.replaceChildren(h('div', { class: 'muted', text: 'Loading...' }));
      try {
        const rows = await app.api.get('/api/live/orders');
        body.replaceChildren(h('div', { class: 'muted', text: 'Live orders sent through this server (request and broker response stored verbatim). "Accepted by broker" is not "executed"; check Orders / Trades.' }), table(rows, PREF.live));
      } catch (e) { body.replaceChildren(h('div', { class: 'empty', text: `Unavailable: ${e.message}` })); }
    }

    function renderTab() {
      if (st.tab !== 'ticket') { clearInterval(st.timer); st.timer = null; }
      if (st.tab === 'ticket') return renderTicket();
      if (st.tab === 'live') return renderLive();
      if (st.tab === 'connection') return renderConnection();
      return renderRead(st.tab);
    }

    renderTabs();
    return {
      async show() { st.visible = true; await loadStatus(); renderTab(); },
      hide() { st.visible = false; clearInterval(st.timer); st.timer = null; },
      destroy() { st.visible = false; clearPending(); el.replaceChildren(); },
    };
  },
};
