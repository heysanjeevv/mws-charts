// Portfolio tracker: user-entered transactions (docs kind 'portfolio'), valued with real LTP quotes.
// FIFO realised P&L, average cost of remaining lots, dividends, allocation, NIFTY comparison on daily closes.

import { panelHead, tvTabs, iconBtn, textBtn, metric, symCell, TI } from '../../quant/ui.js';

const NIFTY = 'NSE:99926000';
const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2" y="5" width="14" height="10" rx="1.5"/><path d="M6.5 5V3.5h5V5"/><path d="M2 9.5h14"/></svg>';
const CSV_COLS = ['date', 'key', 'symbol', 'side', 'qty', 'price', 'charges', 'note'];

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
function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
const todayIST = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const dayTs = (iso) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 1000) - 19800; // 00:00 IST
const isoOfTs = (t) => new Date((t + 19800) * 1000).toISOString().slice(0, 10);

/** FIFO holdings from transactions. Returns { byKey: {key: {key, symbol, qty, cost, avg, realised, buys, sells, charges}}, } */
export function computeHoldings(txs) {
  const by = {};
  const sorted = txs.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const t of sorted) {
    const p = by[t.key] ||= { key: t.key, symbol: t.symbol, lots: [], realised: 0, charges: 0, invested: 0, proceeds: 0 };
    const qty = Number(t.qty) || 0, px = Number(t.price) || 0, ch = Number(t.charges) || 0;
    p.charges += ch;
    if (t.side === 'BUY') { p.lots.push({ qty, cost: px + (qty ? ch / qty : 0) }); p.invested += qty * px + ch; }
    else {
      let left = qty; const net = px - (qty ? ch / qty : 0);
      p.proceeds += qty * px - ch;
      while (left > 0 && p.lots.length) {
        const l = p.lots[0], m = Math.min(left, l.qty);
        p.realised += m * (net - l.cost);
        l.qty -= m; left -= m;
        if (l.qty <= 1e-9) p.lots.shift();
      }
      if (left > 0) p.unmatched = (p.unmatched || 0) + left; // sold more than recorded buys
    }
  }
  for (const p of Object.values(by)) {
    p.qty = p.lots.reduce((s, l) => s + l.qty, 0);
    p.cost = p.lots.reduce((s, l) => s + l.qty * l.cost, 0);
    p.avg = p.qty ? p.cost / p.qty : 0;
  }
  return by;
}

export default {
  id: 'portfolio',
  title: 'Portfolio',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    const st = { list: [], id: null, doc: null, quotes: {}, industry: null, visible: false, bench: null, tab: 'holdings', pick: null };
    el.classList.add('portfolio', 'tvp');
    const pfSel = h('select', { class: 'select', onchange: () => openDoc(Number(pfSel.value)) });
    const body = h('div', { class: 'portfolio-body tvp-body' });
    const sum = h('div', { class: 'tvp-metrics tvp-strip portfolio-sum' });
    const sumNote = h('div', { class: 'tvp-line portfolio-sumnote' });
    const fileIn = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: () => importCsv() });
    const TABS = [['holdings', 'Holdings'], ['transactions', 'Transactions'], ['allocation', 'Allocation'], ['benchmark', 'vs NIFTY'], ['add', 'Add transaction']];
    const tabsEl = tvTabs(TABS, st.tab, (k) => { st.tab = k; render(); });
    const head = panelHead({
      title: 'Portfolio',
      menu: () => [
        { section: 'Portfolios' },
        ...(st.list.length ? st.list.map(d => ({ label: d.name, checked: d.id === st.id, onclick: () => { pfSel.value = String(d.id); openDoc(d.id); } })) : [{ label: 'No portfolios yet', disabled: true }]),
        'sep',
        { label: 'New portfolio...', onclick: () => createPf() },
        { label: 'Rename...', disabled: st.id == null, onclick: () => renamePf() },
        { label: 'Delete...', disabled: st.id == null, onclick: () => deletePf() },
        'sep',
        { label: 'Import CSV...', onclick: () => fileIn.click() },
        { label: 'Export CSV', onclick: () => exportCsv() },
        { label: 'Import from broker', onclick: () => importBroker() },
      ],
      right: [textBtn('Import from broker', () => importBroker(), { icon: TI.upload }), iconBtn(TI.download, 'Export CSV', () => exportCsv()), iconBtn(TI.refresh, 'Refresh prices', () => refreshQuotes()), fileIn],
    });
    el.append(head, sum, sumNote, tabsEl, body);
    function renderTabs() { tabsEl.set(st.tab); head.setTitle(st.doc?.name || 'Portfolio'); }

    // ---------- documents
    async function loadList() {
      try { st.list = await app.api.get('/api/docs/portfolio'); } catch (e) { st.list = []; body.replaceChildren(h('div', { class: 'empty', text: `Portfolios unavailable: ${e.message}` })); return; }
      pfSel.replaceChildren(...(st.list.length ? st.list.map(d => h('option', { value: String(d.id), text: d.name })) : [h('option', { value: '', text: 'No portfolios' })]));
      if (!st.list.some(d => d.id === st.id)) st.id = st.list[0]?.id ?? null;
      if (st.id != null) { pfSel.value = String(st.id); await openDoc(st.id); }
      else { st.doc = null; render(); }
    }
    async function openDoc(id) {
      if (!id) return;
      try {
        const d = await app.api.get(`/api/docs/portfolio/${id}`);
        st.id = id;
        st.doc = { name: d.name, transactions: d.data?.transactions || [], dividends: d.data?.dividends || [] };
        st.bench = null;
        await refreshQuotes();
      } catch (e) { app.toast(`Open failed: ${e.message}`, 'error'); }
    }
    async function persist() {
      if (st.id == null) return;
      try { await app.api.put(`/api/docs/portfolio/${st.id}`, { name: st.doc.name, data: { name: st.doc.name, transactions: st.doc.transactions, dividends: st.doc.dividends } }); }
      catch (e) { app.toast(`Save failed: ${e.message}`, 'error'); }
    }
    async function askName(title, value = '') {
      const inp = h('input', { class: 'input', value });
      const ok = await app.modal({ title, body: h('div', { class: 'col' }, h('label', { class: 'muted', text: 'Name' }), inp), buttons: [{ label: 'Cancel', value: null }, { label: 'OK', primary: true, value: true }] });
      return ok ? inp.value.trim() : '';
    }
    async function createPf() {
      const name = await askName('New portfolio');
      if (!name) return;
      try { const r = await app.api.post('/api/docs/portfolio', { name, data: { name, transactions: [], dividends: [] } }); st.id = r.id; await loadList(); }
      catch (e) { app.toast(e.message, 'error'); }
    }
    async function renamePf() {
      if (!st.doc) return;
      const name = await askName('Rename portfolio', st.doc.name);
      if (!name) return;
      st.doc.name = name; await persist(); await loadList();
    }
    async function deletePf() {
      if (!st.doc) return;
      const ok = await app.modal({ title: 'Delete portfolio', body: `Delete "${st.doc.name}" and all its transactions? This cannot be undone. Export a CSV first if you want a copy.`, buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', danger: true, value: true }] });
      if (!ok) return;
      try { await app.api.del(`/api/docs/portfolio/${st.id}`); st.id = null; await loadList(); } catch (e) { app.toast(e.message, 'error'); }
    }

    // ---------- prices + industry
    async function refreshQuotes() {
      const keys = [...new Set((st.doc?.transactions || []).map(t => t.key).filter(Boolean))];
      st.quoteErr = null;
      if (keys.length) {
        try {
          const out = {};
          for (let i = 0; i < keys.length; i += 250) Object.assign(out, await app.api.get(`/api/quote?keys=${encodeURIComponent(keys.slice(i, i + 250).join(','))}&mode=LTP`));
          st.quotes = out; st.quotedAt = Date.now() / 1000;
        } catch (e) { st.quoteErr = e.message; }
      }
      render();
    }
    async function loadIndustry() {
      if (st.industry) return st.industry;
      try {
        const mem = await app.api.get('/api/universe/NIFTY500');
        st.industry = { byKey: new Map(mem.map(m => [m.key, m.industry || 'Other'])), bySym: new Map(mem.map(m => [m.symbol, m.industry || 'Other'])) };
      } catch (_) { st.industry = { byKey: new Map(), bySym: new Map(), failed: true }; }
      return st.industry;
    }
    const industryOf = (p) => st.industry?.byKey.get(p.key) || st.industry?.bySym.get(p.symbol) || 'Other';

    // ---------- computations
    function rows() {
      const by = computeHoldings(st.doc?.transactions || []);
      const divs = {};
      for (const d of st.doc?.dividends || []) divs[d.symbol] = (divs[d.symbol] || 0) + (Number(d.amount) || 0);
      return Object.values(by).map(p => {
        const ltp = st.quotes[p.key]?.ltp ?? null;
        const value = ltp != null ? ltp * p.qty : null;
        return { ...p, ltp, value, unreal: value != null ? value - p.cost : null, div: divs[p.symbol] || 0, chgp: st.quotes[p.key]?.chgp ?? null };
      });
    }
    function totals(rs) {
      const open = rs.filter(r => r.qty > 0);
      const priced = open.every(r => r.value != null);
      const t = {
        cost: open.reduce((s, r) => s + r.cost, 0), value: priced ? open.reduce((s, r) => s + r.value, 0) : null,
        realised: rs.reduce((s, r) => s + r.realised, 0), div: (st.doc?.dividends || []).reduce((s, d) => s + (Number(d.amount) || 0), 0),
        charges: rs.reduce((s, r) => s + r.charges, 0), missing: open.filter(r => r.value == null).length,
      };
      t.unreal = t.value != null ? t.value - t.cost : open.filter(r => r.unreal != null).reduce((s, r) => s + r.unreal, 0);
      return t;
    }
    const rs = (v, d = 2) => v == null ? '—' : '₹' + U.fmtPrice(v, d);
    const pnlCls = (v) => v > 0 ? 'up' : v < 0 ? 'down' : '';

    // ---------- views
    function render() {
      renderTabs();
      if (!st.doc) {
        sum.replaceChildren(); sum.hidden = true; sumNote.textContent = '';
        body.replaceChildren(h('div', { class: 'empty' }, 'No portfolio yet. ', h('button', { class: 'btn primary', text: 'Create one', onclick: () => createPf() })));
        return;
      }
      const R = rows(), T = totals(R);
      const upct = T.unreal != null && T.cost ? T.unreal / T.cost * 100 : null;
      sum.hidden = false;
      sum.replaceChildren(metric('Invested (open)', rs(T.cost, 0)), metric('Current value', rs(T.value, 0)),
        metric('Unrealised P&L', rs(T.unreal, 0), pnlCls(T.unreal), upct == null ? null : (upct > 0 ? '+' : '') + upct.toFixed(2) + '%'),
        metric('Realised P&L (FIFO)', rs(T.realised, 0), pnlCls(T.realised)), metric('Dividends', rs(T.div, 0)), metric('Charges', rs(T.charges, 0)));
      sumNote.replaceChildren(
        st.quoteErr ? h('span', { class: 'tvp-warnline', text: `Prices unavailable: ${st.quoteErr}. ` }) : T.missing ? h('span', { class: 'tvp-warnline', text: `${T.missing} holding(s) without a live price. ` }) : '',
        st.quotedAt ? `Last prices ${U.fmtDateTime(st.quotedAt)}` : '');
      if (st.tab === 'holdings') return renderHoldings(R, T);
      if (st.tab === 'add') return renderAdd();
      if (st.tab === 'transactions') return renderTx();
      if (st.tab === 'allocation') return renderAlloc(R);
      if (st.tab === 'benchmark') return renderBench();
    }

    function renderHoldings(R, T) {
      const open = R.filter(r => r.qty > 0).sort((a, b) => (b.value ?? b.cost) - (a.value ?? a.cost));
      const closed = R.filter(r => r.qty <= 0);
      const tv = T.value || open.reduce((s, r) => s + (r.value ?? r.cost), 0);
      if (!R.length) { body.replaceChildren(h('div', { class: 'empty', text: 'No transactions. Use "Add transaction", "Import CSV" or "Import from broker".' })); return; }
      const head = ['Symbol', 'Qty', 'Avg cost', 'LTP', 'Day %', 'Invested', 'Value', 'Unrealised', 'Unreal %', 'Realised', 'Dividends', 'Weight'];
      const tr = (r) => h('tr', { class: 'portfolio-row', onclick: () => r.key && app.openSymbol(r.key), title: 'Open chart' },
        h('td', null, symCell(r.symbol + (r.unmatched ? ' *' : ''), null)), h('td', { class: 'num', text: U.fmtPrice(r.qty, 0) }), h('td', { class: 'num', text: r.qty ? U.fmtPrice(r.avg) : '—' }),
        h('td', { class: 'num', text: U.fmtPrice(r.ltp) }), h('td', { class: 'num ' + pnlCls(r.chgp), text: r.chgp == null ? '—' : r.chgp.toFixed(2) }),
        h('td', { class: 'num', text: U.fmtPrice(r.cost, 0) }), h('td', { class: 'num', text: U.fmtPrice(r.value, 0) }),
        h('td', { class: 'num ' + pnlCls(r.unreal), text: r.qty ? U.fmtPrice(r.unreal, 0) : '—' }),
        h('td', { class: 'num ' + pnlCls(r.unreal), text: r.qty && r.unreal != null && r.cost ? (r.unreal / r.cost * 100).toFixed(2) : '—' }),
        h('td', { class: 'num ' + pnlCls(r.realised), text: U.fmtPrice(r.realised, 0) }), h('td', { class: 'num', text: r.div ? U.fmtPrice(r.div, 0) : '—' }),
        h('td', { class: 'num', text: r.qty && tv ? ((r.value ?? r.cost) / tv * 100).toFixed(1) + '%' : '—' }));
      body.replaceChildren(h('table', { class: 'tbl portfolio-tbl' }, h('thead', null, h('tr', null, head.map(x => h('th', { text: x })))),
        h('tbody', null, open.map(tr), closed.length ? h('tr', { class: 'portfolio-grp' }, h('td', { colspan: String(head.length), class: 'muted', text: 'Closed positions' })) : null, closed.map(tr))),
        R.some(r => r.unmatched) ? h('div', { class: 'warn', text: '* More shares sold than bought in the records; the excess has no cost basis and is excluded from realised P&L.' }) : '',
        h('div', { class: 'muted', text: 'Average cost = FIFO cost of the remaining lots including buy charges. Realised P&L is FIFO, net of charges. Values use the last traded price.' }));
    }

    function renderAdd() {
      const f = { date: todayIST(), side: 'BUY', qty: '', price: '', charges: '', note: '' };
      const symBtn = h('button', { class: 'btn', text: st.pick ? `${st.pick.display} (${st.pick.exch})` : 'Pick symbol', onclick: async () => { const i = await app.symbolPicker(); if (i) { st.pick = i; renderAdd(); } } });
      const inp = (k, type = 'text', extra = {}) => h('input', { class: 'input', type, value: f[k], oninput: (e) => { f[k] = e.target.value; }, ...extra });
      const side = h('select', { class: 'select', onchange: () => { f.side = side.value; } }, h('option', { value: 'BUY', text: 'Buy' }), h('option', { value: 'SELL', text: 'Sell' }));
      const chargesHint = h('span', { class: 'muted' });
      const est = h('button', { class: 'btn', text: 'Estimate charges', title: 'Delivery charges from the built-in statutory rate table', onclick: () => {
        const q = Number(f.qty), p = Number(f.price);
        if (!(q > 0 && p > 0)) { app.toast('Enter quantity and price first', 'warn'); return; }
        try { const c = app.charges(f.side, q, p, 'EQ_DELIVERY'); chargesInp.value = f.charges = String(c.total); chargesHint.textContent = 'Estimated (delivery). Replace with your contract note value.'; } catch (e) { app.toast(e.message, 'error'); }
      } });
      const chargesInp = inp('charges', 'number', { step: '0.01', placeholder: '0' });
      const add = h('button', { class: 'btn primary', text: 'Add transaction', onclick: async () => {
        if (!st.pick) { app.toast('Pick a symbol', 'warn'); return; }
        const qty = Number(f.qty), price = Number(f.price);
        if (!(qty > 0) || !(price > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(f.date)) { app.toast('Date, quantity and price are required', 'warn'); return; }
        st.doc.transactions.push({ date: f.date, key: st.pick.key, symbol: st.pick.display, side: f.side, qty, price, charges: Number(f.charges) || 0, note: f.note });
        await persist(); app.toast('Transaction added', 'ok'); st.bench = null; await refreshQuotes();
      } });
      const dv = { date: todayIST(), symbol: '', amount: '' };
      const dsym = h('select', { class: 'select', onchange: () => { dv.symbol = dsym.value; } }, h('option', { value: '', text: 'Symbol' }), [...new Set(st.doc.transactions.map(t => t.symbol))].map(s => h('option', { value: s, text: s })));
      const addDiv = h('button', { class: 'btn', text: 'Add dividend', onclick: async () => {
        if (!dv.symbol || !(Number(dv.amount) > 0)) { app.toast('Pick a symbol and an amount', 'warn'); return; }
        st.doc.dividends.push({ date: dv.date, symbol: dv.symbol, amount: Number(dv.amount) });
        await persist(); app.toast('Dividend recorded', 'ok'); render();
      } });
      body.replaceChildren(
        h('div', { class: 'card col portfolio-form' }, h('b', { text: 'Transaction' }),
          h('div', { class: 'row portfolio-fields' }, symBtn, inp('date', 'date'), side, h('label', { class: 'row muted' }, 'Qty', inp('qty', 'number', { step: '1', min: '0' })),
            h('label', { class: 'row muted' }, 'Price', inp('price', 'number', { step: '0.05', min: '0' })), h('label', { class: 'row muted' }, 'Charges', chargesInp), est),
          h('div', { class: 'row' }, inp('note', 'text', { placeholder: 'Note (optional)' }), add), chargesHint),
        h('div', { class: 'card col portfolio-form' }, h('b', { text: 'Dividend received' }),
          h('div', { class: 'row portfolio-fields' }, h('input', { class: 'input', type: 'date', value: dv.date, oninput: (e) => { dv.date = e.target.value; } }), dsym,
            h('input', { class: 'input', type: 'number', step: '0.01', placeholder: 'Amount ₹', oninput: (e) => { dv.amount = e.target.value; } }), addDiv)));
    }

    function renderTx() {
      const tx = st.doc.transactions.map((t, i) => ({ ...t, i })).sort((a, b) => (a.date < b.date ? 1 : -1));
      const del = async (arr, i) => {
        const ok = await app.modal({ title: 'Delete entry', body: 'Remove this entry from the portfolio?', buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', danger: true, value: true }] });
        if (!ok) return;
        arr.splice(i, 1); await persist(); st.bench = null; render();
      };
      body.replaceChildren(
        tx.length ? h('table', { class: 'tbl portfolio-tbl' }, h('thead', null, h('tr', null, ['Date', 'Symbol', 'Side', 'Qty', 'Price', 'Charges', 'Note', ''].map(x => h('th', { text: x })))),
          h('tbody', null, tx.map(t => h('tr', null, h('td', { text: t.date }), h('td', { text: t.symbol }), h('td', { class: t.side === 'BUY' ? 'up' : 'down', text: t.side }),
            h('td', { class: 'num', text: String(t.qty) }), h('td', { class: 'num', text: U.fmtPrice(Number(t.price)) }), h('td', { class: 'num', text: U.fmtPrice(Number(t.charges) || 0) }),
            h('td', { class: 'muted', text: t.note || '' }), h('td', null, h('button', { class: 'btn sm', text: 'Delete', onclick: () => del(st.doc.transactions, t.i) }))))))
          : h('div', { class: 'empty', text: 'No transactions.' }),
        st.doc.dividends.length ? h('div', { class: 'portfolio-sub' }, h('b', { text: 'Dividends' }), h('table', { class: 'tbl' }, h('tbody', null, st.doc.dividends.map((d, i) => h('tr', null,
          h('td', { text: d.date }), h('td', { text: d.symbol }), h('td', { class: 'num', text: rs(Number(d.amount)) }), h('td', null, h('button', { class: 'btn sm', text: 'Delete', onclick: () => del(st.doc.dividends, i) }))))))) : '');
    }

    async function renderAlloc(R) {
      const open = R.filter(r => r.qty > 0);
      if (!open.length) { body.replaceChildren(h('div', { class: 'empty', text: 'No open holdings.' })); return; }
      body.replaceChildren(h('div', { class: 'muted', text: 'Loading industry map...' }));
      await loadIndustry();
      if (st.tab !== 'allocation') return;
      const w = (r) => r.value ?? r.cost;
      const tot = open.reduce((s, r) => s + w(r), 0) || 1;
      const ind = new Map();
      for (const r of open) { const k = industryOf(r); ind.set(k, (ind.get(k) || 0) + w(r)); }
      const bars = (items) => h('div', { class: 'col portfolio-bars' }, items.sort((a, b) => b[1] - a[1]).map(([k, v]) => h('div', { class: 'row portfolio-barrow' },
        h('span', { class: 'portfolio-barlabel', text: k }), h('span', { class: 'portfolio-bar grow' }, h('span', { style: `width:${(v / tot * 100).toFixed(2)}%` })),
        h('span', { class: 'num portfolio-barval', text: `${(v / tot * 100).toFixed(1)}%` }))));
      body.replaceChildren(h('div', { class: 'row portfolio-alloc' },
        h('div', { class: 'col grow' }, h('b', { text: 'By holding' }), bars(open.map(r => [r.symbol, w(r)]))),
        h('div', { class: 'col grow' }, h('b', { text: 'By industry' }), bars([...ind.entries()]))),
        h('div', { class: 'muted', text: `Weights by current value (cost where no price). Industry from the NIFTY 500 constituent list${st.industry.failed ? ' (unavailable right now)' : ''}; anything outside it is "Other".` }));
    }

    // ---------- benchmark (simple value index vs NIFTY daily closes)
    async function renderBench() {
      const tx = st.doc.transactions;
      if (!tx.length) { body.replaceChildren(h('div', { class: 'empty', text: 'No transactions to compare.' })); return; }
      const keys = [...new Set(tx.map(t => t.key))];
      const run = h('button', { class: 'btn primary', text: st.bench ? 'Recompute' : 'Compare with NIFTY 50', onclick: () => compute() });
      const prog = h('span', { class: 'muted' });
      const cv = h('canvas', { class: 'portfolio-bench' });
      const note = h('div', { class: 'muted', text: `Uses daily closes from /api/history for NIFTY 50 and ${keys.length} symbol(s) (one request each; the historical API is rate-limited). Portfolio index = holdings value / net amount invested so far x 100 (a simple value index, not time-weighted). NIFTY index = close / first close x 100.` });
      body.replaceChildren(h('div', { class: 'row' }, run, prog), cv, note);
      if (st.bench) drawBench(cv, st.bench);
      async function compute() {
        run.disabled = true;
        const first = tx.reduce((m, t) => (t.date < m ? t.date : m), tx[0].date);
        const start = dayTs(first) - 86400, end = Math.floor(Date.now() / 1000);
        const series = {};
        try {
          for (const [i, k] of [NIFTY, ...keys].entries()) {
            prog.textContent = `Fetching ${i + 1}/${keys.length + 1}...`;
            const r = await app.api.get(`/api/history?key=${encodeURIComponent(k)}&tf=1D&start=${start}&end=${end}`);
            series[k] = new Map((r.bars || []).map(b => [isoOfTs(b[0]), b[4]]));
          }
        } catch (e) { prog.textContent = `History unavailable: ${e.message}`; run.disabled = false; return; }
        const days = [...series[NIFTY].keys()].sort().filter(d => d >= first);
        const sorted = tx.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
        const held = {}, last = {};
        let netInv = 0, j = 0, n0 = null;
        const out = [];
        for (const d of days) {
          while (j < sorted.length && sorted[j].date <= d) {
            const t = sorted[j++], q = Number(t.qty) || 0, amt = q * (Number(t.price) || 0);
            held[t.key] = (held[t.key] || 0) + (t.side === 'BUY' ? q : -q);
            netInv += t.side === 'BUY' ? amt + (Number(t.charges) || 0) : -(amt - (Number(t.charges) || 0));
          }
          let val = 0, ok = true;
          for (const k of Object.keys(held)) {
            if (!held[k]) continue;
            const c = series[k]?.get(d) ?? last[k];
            if (c == null) { ok = false; break; }
            last[k] = c; val += held[k] * c;
          }
          for (const k of keys) { const c = series[k]?.get(d); if (c != null) last[k] = c; }
          const nc = series[NIFTY].get(d);
          if (n0 == null) n0 = nc;
          out.push({ d, p: ok && netInv > 0 ? val / netInv * 100 : null, n: nc / n0 * 100 });
        }
        st.bench = out;
        prog.textContent = out.length ? `${out[0].d} to ${out[out.length - 1].d}` : 'No overlapping daily bars';
        run.disabled = false;
        drawBench(cv, out);
      }
    }
    function drawBench(cv, pts) {
      const W = cv.clientWidth || 600, H = cv.clientHeight || 240, dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr;
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const css = (n, f) => getComputedStyle(el).getPropertyValue(n).trim() || f;
      const C = { text: css('--text', '#ddd'), muted: css('--muted', '#888'), border: css('--border', '#333'), accent: css('--accent', '#2962ff'), warn: css('--warn', '#f0b429') };
      g.font = '11px system-ui, sans-serif';
      if (pts.length < 2) { g.fillStyle = C.muted; g.fillText('Not enough daily bars yet.', 10, 20); return; }
      const vals = pts.flatMap(p => [p.p, p.n]).filter(v => v != null);
      let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
      const ml = 46, mr = 10, mt = 10, mb = 22;
      const X = (i) => ml + i / (pts.length - 1) * (W - ml - mr), Y = (v) => mt + (hi - v) / (hi - lo) * (H - mt - mb);
      g.strokeStyle = C.border; g.fillStyle = C.muted; g.textAlign = 'right'; g.textBaseline = 'middle';
      for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; g.beginPath(); g.moveTo(ml, Y(v)); g.lineTo(W - mr, Y(v)); g.stroke(); g.fillText(v.toFixed(0), ml - 4, Y(v)); }
      g.textAlign = 'center'; g.textBaseline = 'top';
      for (const i of [0, Math.floor((pts.length - 1) / 2), pts.length - 1]) g.fillText(pts[i].d, X(i), H - mb + 6);
      const line = (k, color) => { g.strokeStyle = color; g.lineWidth = 1.8; g.beginPath(); let on = false; pts.forEach((p, i) => { if (p[k] == null) { on = false; return; } if (on) g.lineTo(X(i), Y(p[k])); else { g.moveTo(X(i), Y(p[k])); on = true; } }); g.stroke(); };
      line('n', C.muted); line('p', C.accent);
      const lp = pts[pts.length - 1];
      g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillStyle = C.accent; g.fillText(`Portfolio ${lp.p == null ? '—' : lp.p.toFixed(1)}`, ml + 6, mt);
      g.fillStyle = C.muted; g.fillText(`NIFTY 50 ${lp.n.toFixed(1)}`, ml + 6, mt + 14);
    }

    // ---------- CSV + broker import
    function exportCsv() {
      if (!st.doc) return;
      const lines = [CSV_COLS.join(','), ...st.doc.transactions.map(t => CSV_COLS.map(k => csvCell(t[k])).join(','))];
      download(`portfolio-${st.doc.name.replace(/[^\w-]+/g, '_')}.csv`, lines.join('\n'));
    }
    async function resolveKey(symbol) {
      try {
        const r = await app.api.get(`/api/instruments/search?q=${encodeURIComponent(symbol)}&exch=NSE&type=EQ&limit=10`);
        const hit = (r || []).find(i => String(i.display).toUpperCase() === symbol.toUpperCase());
        return hit ? hit.key : null;
      } catch (_) { return null; }
    }
    async function importCsv() {
      const file = fileIn.files?.[0]; fileIn.value = '';
      if (!file || !st.doc) { if (!st.doc) app.toast('Create a portfolio first', 'warn'); return; }
      const rows = parseCsv(await file.text());
      if (rows.length < 2) { app.toast('CSV has no data rows', 'warn'); return; }
      const head = rows[0].map(x => x.trim().toLowerCase());
      const ix = Object.fromEntries(CSV_COLS.map(c => [c, head.indexOf(c)]));
      if (ix.date < 0 || ix.side < 0 || ix.qty < 0 || ix.price < 0 || (ix.key < 0 && ix.symbol < 0)) { app.toast('CSV needs columns: date, symbol or key, side, qty, price (optional: charges, note)', 'warn'); return; }
      const add = [], bad = [];
      for (const [n, r] of rows.slice(1).entries()) {
        const g = (c) => (ix[c] >= 0 ? (r[ix[c]] || '').trim() : '');
        const side = g('side').toUpperCase(), qty = Number(g('qty')), price = Number(g('price'));
        let key = g('key'), symbol = g('symbol');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(g('date')) || !['BUY', 'SELL'].includes(side) || !(qty > 0) || !(price > 0)) { bad.push(n + 2); continue; }
        if (!key && symbol) key = await resolveKey(symbol);
        if (!key) { bad.push(n + 2); continue; }
        add.push({ date: g('date'), key, symbol: symbol || key, side, qty, price, charges: Number(g('charges')) || 0, note: g('note') });
      }
      const ok = await app.modal({ title: 'Import CSV', body: `${add.length} valid row(s) to add to "${st.doc.name}".${bad.length ? ` Skipped line(s): ${bad.slice(0, 20).join(', ')}${bad.length > 20 ? '...' : ''} (bad date YYYY-MM-DD, side, qty, price or unknown symbol).` : ''}`, buttons: [{ label: 'Cancel', value: null }, { label: 'Import', primary: true, value: true }] });
      if (!ok || !add.length) return;
      st.doc.transactions.push(...add); await persist(); st.bench = null; await refreshQuotes();
    }
    async function importBroker() {
      if (!st.doc) { app.toast('Create a portfolio first', 'warn'); return; }
      let d;
      try { d = await app.api.get('/api/broker/holdings'); }
      catch (e) { app.toast(e.status === 403 ? 'Connect your Angel One account in the Broker panel first' : `Broker holdings unavailable: ${e.message}`, 'warn'); return; }
      const hs = (Array.isArray(d) ? d : d?.holdings || []).filter(x => Number(x.quantity) > 0 && x.symboltoken && x.exchange);
      if (!hs.length) { app.toast('No holdings returned by the broker', 'info'); return; }
      const ok = await app.modal({ title: 'Import holdings from broker', body: `Add ${hs.length} BUY transaction(s) dated today at the broker's average price (your real purchase dates are not in the holdings API) to "${st.doc.name}"?`, buttons: [{ label: 'Cancel', value: null }, { label: 'Import', primary: true, value: true }] });
      if (!ok) return;
      const date = todayIST();
      for (const x of hs) st.doc.transactions.push({ date, key: `${x.exchange}:${x.symboltoken}`, symbol: String(x.tradingsymbol || '').replace(/-EQ$/, ''), side: 'BUY', qty: Number(x.quantity), price: Number(x.averageprice) || 0, charges: 0, note: 'imported from broker holdings (average price)' });
      await persist(); st.bench = null; await refreshQuotes();
    }

    renderTabs();
    return {
      show() { st.visible = true; if (!st.loaded) { st.loaded = true; loadList(); } else refreshQuotes(); },
      hide() { st.visible = false; },
      destroy() { st.visible = false; el.replaceChildren(); },
    };
  },
};
