// Watchlists: multiple lists, folders (nested), colour flags, notes, sorting, columns, CSV import/export,
// bulk actions, server-side storage per user. Live values from Angel One ticks; REST quote snapshot on open.
import { ICON, menu, promptText, confirm, download, toast, modal } from '../ui.js';
import { esc, fmtPrice, fmtVol, uid, fmtDate } from '../../core/util.js';
import { createResearch } from './research.js';

const DEFAULT_ITEMS = [
  { type: 'folder', id: 'f1', name: 'Indices', items: ['NSE:99926000', 'NSE:99926009', 'NSE:99926037', 'BSE:99919000', 'NSE:99926017'].map(k => ({ key: k })) },
  { type: 'folder', id: 'f2', name: 'Stocks', items: ['NSE:2885', 'NSE:1333', 'NSE:4963', 'NSE:1594', 'NSE:11536', 'NSE:3045'].map(k => ({ key: k })) },
];
const COLORS = ['', '#f0485b', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'];
const COLS = { ltp: 'Last', chg: 'Chg', chgp: 'Chg%', vol: 'Vol', oi: 'OI', high: 'High', low: 'Low' };
const CW = { ltp: 70, chg: 60, chgp: 58, vol: 52, oi: 52, high: 70, low: 70 };            // fixed so every row's columns line up
const gridCols = cols => `22px minmax(0, 1fr) ${cols.map(c => (CW[c] || 64) + 'px').join(' ')}`;
// company logo (server-cached favicon), index / crypto / forex badge or letter circle, all from /api/logo
const logo = (key, cls = '') => `<img class="wl-logo${cls}" src="/api/logo/${encodeURIComponent(key)}" alt="" loading="lazy" decoding="async" draggable="false">`;

export default {
  id: 'watchlist', title: 'Watchlist', area: 'right', icon: ICON.watchlist,
  mount(el, app) {
    let lists = [], cur = null, doc = null, preset = null, catalog = null, sortBy = null, sortDir = -1, selected = new Set(), quotes = {}, subscribed = [];
    const meta = {};
    el.innerHTML = `<div class="wl-wrap"><div class="wl-top"><div class="wl-head"><button class="wl-title" id="wl-sel" title="Open a list"></button><span class="grow"></span><button class="icon-btn" id="wl-add" title="Add symbol">${ICON.plus}</button><button class="icon-btn" id="wl-menu" title="Advanced view / list menu">⋯</button></div>
      <div class="wl-info" id="wl-info"></div><div class="wl-row wl-hdr" id="wl-hdr"></div><div id="wl-body" class="wl-body"></div><div class="wl-foot" id="wl-foot"></div></div>
      <div class="wl-split" id="wl-split" title="Drag to resize"></div><div class="wl-det" id="wl-det"><div id="wl-det-q"></div><div id="wl-res"></div></div></div>`;
    const body = el.querySelector('#wl-body');
    const research = createResearch(el.querySelector('#wl-res'), app);

    async function load() {
      lists = await app.api.get('/api/docs/watchlist');
      if (!lists.length) { const r = await app.api.post('/api/docs/watchlist', { name: 'Main', data: { items: DEFAULT_ITEMS, columns: ['ltp', 'chgp'] } }); lists = await app.api.get('/api/docs/watchlist'); }
      if (String(app.prefs.watchlist || '').startsWith('preset:')) { try { return await openPreset(app.prefs.watchlist.slice(7)); } catch (_) { /* fall back to own list */ } }
      const want = app.prefs.watchlist && lists.find(l => l.id === app.prefs.watchlist) ? app.prefs.watchlist : lists[0].id;
      await open(want);
    }
    async function open(id) {
      doc = await app.api.get('/api/docs/watchlist/' + id); cur = id; preset = null; app.prefs.watchlist = id; app.savePrefs();
      doc.data.items ||= []; doc.data.columns ||= ['ltp', 'chgp'];
      setTitle(lists.find(l => l.id === id)?.name || 'Watchlist'); el.querySelector('#wl-info').innerHTML = '';
      await resolve(); resub(); render(); snapshot();
    }
    // Ready-made lists (NSE index constituents): read-only, live prices, can be copied into an own list.
    async function openPreset(name) {
      const info = el.querySelector('#wl-info');
      info.innerHTML = '<span class="muted">Loading list from NSE…</span>';
      let p;
      try { p = await app.api.get('/api/watchlists/presets/' + encodeURIComponent(name)); }
      catch (e) { info.innerHTML = `<span class="down">${esc(e.message)}</span>`; throw e; }
      for (const m of p.members) if (m.ins) meta[m.key] = m.ins;
      doc = { preset: p, data: { items: p.members.map(m => ({ key: m.key })), columns: app.prefs.wlPresetCols || ['ltp', 'chgp'] } };
      preset = p.name; cur = null; selected.clear(); app.prefs.watchlist = 'preset:' + p.name; app.savePrefs();
      setTitle(p.label);
      const src = /niftyindices/.test(p.source || '') ? 'NSE Indices' : /angel/i.test(p.source || '') ? 'Angel One' : 'NSE';
      info.innerHTML = `<span>Ready-made · ${p.count} stocks · ${esc(src)} list of ${esc(fmtDate(p.asof))}</span>`
        + (p.stale ? `<span class="warn" title="${esc(p.error || '')}"> · could not refresh today, showing the saved copy</span>` : '')
        + (p.missing?.length ? `<span class="muted" title="${esc(p.missing.join(', '))}"> · ${p.missing.length} not found at Angel One</span>` : '')
        + ` · <a href="#" id="wl-copy">Copy to my lists</a>`;
      info.querySelector('#wl-copy').onclick = e => { e.preventDefault(); copyPreset(); };
      await resolve(); resub(); render(); snapshot();
    }
    async function copyPreset() {
      const n = await promptText('Copy to my lists', 'Name of your new list (you can edit it freely)', doc.preset.label); if (!n) return;
      const r = await app.api.post('/api/docs/watchlist', { name: n, data: { items: doc.data.items.map(i => ({ key: i.key })), columns: [...doc.data.columns] } });
      lists = await app.api.get('/api/docs/watchlist'); await open(r.id); toast(`Saved "${n}" to your lists`, 'ok');
    }
    function setTitle(t) { el.querySelector('#wl-sel').innerHTML = `${esc(t)} <span class="wl-tcaret">⌄</span>`; }
    async function listMenu(anchor) {
      if (!catalog) catalog = await app.api.get('/api/watchlists/presets').catch(() => []);
      const grp = g => catalog.filter(c => c.group === g).map(c => ({ label: c.label, on: preset === c.name, action: () => openPreset(c.name).catch(e => toast(e.message, 'error')) }));
      menu(anchor, [{ head: 'My lists' }, ...lists.map(l => ({ label: l.name, on: !preset && l.id === cur, action: () => open(l.id) })),
        { label: 'New list…', action: newList }, { sep: 1 },
        { head: 'Indices' }, ...grp('Indices'), { sep: 1 }, { head: 'Sectors' }, ...grp('Sectors')]);
    }
    async function newList() { const n = await promptText('New watchlist', 'Name'); if (!n) return; const r = await app.api.post('/api/docs/watchlist', { name: n, data: { items: [], columns: ['ltp', 'chgp'] } }); lists = await app.api.get('/api/docs/watchlist'); open(r.id); }
    const allKeys = (items = doc.data.items) => items.flatMap(i => i.type === 'folder' ? allKeys(i.items) : [i.key]);
    app.watchlistKeys = () => doc ? allKeys() : [];
    async function resolve() {
      const need = allKeys().filter(k => !meta[k]);
      await Promise.all(need.map(k => app.api.get('/api/instruments/get?key=' + encodeURIComponent(k)).then(i => meta[k] = i).catch(() => meta[k] = { key: k, display: k + ' (expired?)', exch: k.split(':')[0] })));
    }
    function resub() { app.live.unsub(subscribed); subscribed = allKeys(); app.live.sub(subscribed); }
    async function snapshot() {
      const ks = allKeys(); if (!ks.length) return;
      try { for (let i = 0; i < ks.length; i += 250) { const q = await app.api.get('/api/quote?mode=FULL&keys=' + encodeURIComponent(ks.slice(i, i + 250).join(','))); Object.assign(quotes, q); } render(); }
      catch (e) { el.querySelector('#wl-foot').textContent = 'Quotes unavailable: ' + e.message; }
    }
    const save = async () => { if (preset) { app.prefs.wlPresetCols = doc.data.columns; app.savePrefs(); return; } await app.api.put('/api/docs/watchlist/' + cur, { data: doc.data }); };
    function val(k, c) {
      const t = { ...(quotes[k] || {}), ...(app.live.ticks.get(k) || {}) };
      const prev = t.close, ltp = t.ltp;
      if (c === 'chg') return ltp != null && prev ? ltp - prev : null;
      if (c === 'chgp') return ltp != null && prev ? (ltp / prev - 1) * 100 : null;
      if (c === 'vol') return t.vol; return t[c];
    }
    function cellHtml(k, c) {
      const v = val(k, c), dec = meta[k]?.tick < 0.01 ? 4 : 2;
      if (v == null) return '—';
      if (c === 'chgp') return `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${v.toFixed(2)}%</span>`;
      if (c === 'chg') return `<span class="${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '+' : ''}${fmtPrice(v, dec)}</span>`;
      if (c === 'vol' || c === 'oi') return fmtVol(v);
      return fmtPrice(v, dec);
    }
    function row(it, depth) {
      const m = meta[it.key] || { display: it.key }, cols = doc.data.columns;
      return `<div class="wl-row${app.active()?.ins?.key === it.key ? ' sel' : ''}${selected.has(it.key) ? ' multi' : ''}" data-k="${esc(it.key)}" style="grid-template-columns:${gridCols(cols)};border-left-color:${it.color || 'transparent'};padding-left:${8 + depth * 12}px" title="${esc((m.name || '') + (it.note ? ' — ' + it.note : ''))}">
        ${logo(it.key)}<div style="min-width:0" class="wl-symcell"><span class="s">${esc(m.display)}</span>${it.color ? `<span class="wl-flag" style="background:${it.color}"></span>` : ''}${it.note ? ' <span class="muted" title="' + esc(it.note) + '">•</span>' : ''}</div>
        ${cols.map(c => `<div class="v" data-c="${c}">${cellHtml(it.key, c)}</div>`).join('')}</div>`;
    }
    function sortItems(items) {
      if (!sortBy) return items;
      return [...items].sort((a, b) => a.type === 'folder' || b.type === 'folder' ? 0 : ((val(a.key, sortBy) ?? -1e18) - (val(b.key, sortBy) ?? -1e18)) * sortDir);
    }
    function renderItems(items, depth) {
      return sortItems(items).map(it => it.type === 'folder'
        ? `<div class="wl-folder" data-f="${it.id}" style="padding-left:${8 + depth * 12}px"><span class="wl-caret">${it.collapsed ? '›' : '⌄'}</span>${esc(it.name)}</div>${it.collapsed ? '' : renderItems(it.items, depth + 1)}`
        : row(it, depth)).join('');
    }
    function render() {
      const cols = doc.data.columns;
      el.querySelector('#wl-hdr').style.gridTemplateColumns = gridCols(cols);
      el.querySelector('#wl-hdr').innerHTML = `<span></span><span data-sort="sym" style="cursor:pointer">Symbol</span>${cols.map(c => `<span data-sort="${c}" style="text-align:right;cursor:pointer">${COLS[c]}${sortBy === c ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</span>`).join('')}`;
      body.innerHTML = renderItems(doc.data.items, 0) || '<div class="empty">Empty watchlist. Add symbols with +.</div>';
      el.querySelector('#wl-foot').innerHTML = selected.size && !preset ? `${selected.size} selected (Ctrl/⌘-click) · <a href="#" id="wl-bulkdel">remove</a> · <a href="#" id="wl-bulkmove">move to section</a> · <a href="#" id="wl-bulkclr">clear</a>` : '';
      details();
    }
    function details() {
      const det = el.querySelector('#wl-det-q'); const c = app.active(); if (!det || !c?.ins) return;
      research.show(c.ins);
      const k = c.ins.key, m = c.ins, t = { ...(quotes[k] || {}), ...(app.live.ticks.get(k) || {}) };
      const dec = m.tick < 0.01 ? 4 : 2, ch = t.ltp != null && t.close ? t.ltp - t.close : null, chp = ch != null ? ch / t.close * 100 : null;
      const mk = app.cellMarket ? app.cellMarket(c) === 'open' : true;
      const rng = (lo, hi, v) => lo && hi && v != null ? `<div class="wl-rng"><span>${fmtPrice(lo, dec)}</span><div class="wl-rbar"><i style="left:${Math.max(0, Math.min(100, (v - lo) / (hi - lo || 1) * 100))}%"></i></div><span>${fmtPrice(hi, dec)}</span></div>` : '<div class="muted">—</div>';
      if (!quotes[k] && !det._req) { det._req = 1; app.api.get('/api/quote?mode=FULL&keys=' + encodeURIComponent(k)).then(q => { Object.assign(quotes, q); det._req = 0; details(); }).catch(() => { det._req = 0; }); }
      det.innerHTML = `<div class="wl-d-h">${logo(k)}<b title="${esc(m.display)}">${esc(m.display)}</b></div>
        <div class="wl-d-n">${esc(m.name || '')} · ${esc(m.exch)}${m.type !== 'EQ' ? ' · ' + esc(m.type) : ''}</div>
        <div class="wl-d-p">${fmtPrice(t.ltp, dec)}<small> ${esc(['BINANCE', 'KRAKEN', 'MT5', 'FX'].includes(m.exch) ? (m.name.match(/\/\s*([A-Z]{3,5})/)?.[1] || m.display.slice(-3)) : 'INR')}</small> <span class="${ch >= 0 ? 'up' : 'down'}">${ch == null ? '' : `${ch >= 0 ? '+' : ''}${fmtPrice(ch, dec)} ${chp >= 0 ? '+' : ''}${chp.toFixed(2)}%`}</span></div>
        <div class="wl-d-s"><span class="dot ${mk ? 'ok' : 'bad'}"></span>${mk ? 'Market open' : 'Market closed'}</div>
        <div class="wl-d-k">Volume</div><div class="wl-d-v">${fmtVol(t.vol)}</div>
        <div class="wl-d-k">Day's range</div>${rng(t.low, t.high, t.ltp)}
        <div class="wl-d-k">52 week range</div>${rng(t.l52, t.h52, t.ltp)}
        <div class="wl-d-grid"><span>Open</span><b>${fmtPrice(t.open, dec)}</b><span>Prev close</span><b>${fmtPrice(t.close, dec)}</b><span>Avg price</span><b>${fmtPrice(t.atp, dec)}</b>${t.oi ? `<span>Open interest</span><b>${fmtVol(t.oi)}</b>` : ''}<span>Upper circuit</span><b>${fmtPrice(t.uc, dec)}</b><span>Lower circuit</span><b>${fmtPrice(t.lc, dec)}</b></div>
        <div class="wl-d-src">${['BINANCE', 'KRAKEN'].includes(m.exch) ? esc(m.exch[0] + m.exch.slice(1).toLowerCase()) + ' public data · 24 h statistics' : m.exch === 'MT5' ? 'MetaTrader 5 broker feed (bid prices)' : m.exch === 'FX' ? ({ mt5: 'MetaTrader 5 broker feed (spot bid, real time)', oanda: 'OANDA (spot bid, real time)', yahoo: 'Yahoo Finance (delayed' + (/^XA[UG]/.test(m.display) ? ', COMEX futures, not spot)' : ')') }[t.src] || 'Forex & metals') : t.src === 'free' || t.delayed ? 'Free data (Yahoo Finance) · delayed' : 'Angel One live quote'}</div>`;
    }
    function findParent(items, key, parent = null) { for (const it of items) { if (it.key === key) return [parent || doc.data, it]; if (it.type === 'folder') { const r = findParent(it.items, key, it); if (r) return r; } } return null; }
    function findFolder(items, id) { for (const it of items) { if (it.type === 'folder') { if (it.id === id) return it; const r = findFolder(it.items, id); if (r) return r; } } return null; }
    const folders = (items = doc.data.items, out = []) => { for (const i of items) if (i.type === 'folder') { out.push(i); folders(i.items, out); } return out; };
    function removeKey(k) { const r = findParent(doc.data.items, k); if (r) r[0].items = r[0].items.filter(x => x !== r[1]); }

    const offTicks = app.live.on('ticks', data => {
      if (!doc || el.offsetParent === null) return;
      for (const [k, t] of Object.entries(data)) {
        const r = body.querySelector(`.wl-row[data-k="${CSS.escape(k)}"]`); if (!r) continue;
        for (const c of doc.data.columns) { const cell = r.querySelector(`[data-c="${c}"]`); if (cell) cell.innerHTML = cellHtml(k, c); }
        const prev = r._ltp; if (prev != null && t.ltp !== prev) { r.classList.remove('flash-up', 'flash-dn'); void r.offsetWidth; r.classList.add(t.ltp > prev ? 'flash-up' : 'flash-dn'); }
        r._ltp = t.ltp;
      }
      if (data[app.active()?.ins?.key]) details();
    });
    const offSym = app.on('symbol', () => { if (doc) { body.querySelectorAll('.wl-row').forEach(r => r.classList.toggle('sel', r.dataset.k === app.active()?.ins?.key)); details(); } });
    const split = () => { const sp = el.querySelector('#wl-split'); if (!sp) return; sp.onpointerdown = e => { const top = el.querySelector('.wl-top'), r0 = el.getBoundingClientRect(); const mv = ev => { top.style.flexBasis = Math.max(120, Math.min(r0.height - 120, ev.clientY - r0.top)) + 'px'; }; const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); }; };
    setTimeout(split);

    el.querySelector('#wl-sel').onclick = e => listMenu(e.currentTarget);
    el.querySelector('#wl-add').onclick = async () => {
      if (preset) return toast('Ready-made lists cannot be changed. Use "Copy to my lists" to make your own copy.', 'warn');
      const i = await app.symbolPicker(); if (!i) return;
      if (allKeys().includes(i.key)) return toast('Already in this watchlist');
      meta[i.key] = i; doc.data.items.push({ key: i.key }); await save(); resub(); render(); snapshot();
    };
    el.querySelector('#wl-hdr').onclick = e => { const s = e.target.closest('[data-sort]')?.dataset.sort; if (!s) return; if (s === 'sym') { sortBy = null; } else if (sortBy === s) sortDir *= -1; else { sortBy = s; sortDir = -1; } render(); };
    const columnsDlg = async () => { const v = await modal({ title: 'Columns', body: Object.entries(COLS).map(([k, l]) => `<label class="row"><input type="checkbox" value="${k}" ${doc.data.columns.includes(k) ? 'checked' : ''}> ${l}</label>`).join(''), buttons: [{ label: 'Cancel', value: null }, { label: 'Apply', primary: true, value: m => [...m.querySelectorAll('input:checked')].map(x => x.value) }] }); if (v) { doc.data.columns = v.slice(0, 4); await save(); render(); } };
    el.querySelector('#wl-menu').onclick = e => preset ? menu(e.currentTarget, [
      { label: 'Copy to my lists…', action: copyPreset },
      { label: 'Columns…', action: columnsDlg },
      { label: 'Refresh quotes', action: snapshot },
      { label: 'Export CSV', action: () => download(`${doc.preset.label}.csv`, 'key,symbol,exchange,company,industry\n' + doc.preset.members.map(m => `${m.key},${m.symbol},NSE,"${(m.name || '').replace(/"/g, '""')}","${(m.industry || '').replace(/"/g, '""')}"`).join('\n'), 'text/csv') },
      { sep: 1 }, { label: 'Back to my lists', action: () => open(lists[0].id) },
    ]) : menu(e.currentTarget, [
      { label: 'New watchlist…', action: newList },
      { label: 'Rename…', action: async () => { const n = await promptText('Rename watchlist', 'Name', lists.find(l => l.id === cur)?.name); if (!n) return; await app.api.put('/api/docs/watchlist/' + cur, { name: n }); lists = await app.api.get('/api/docs/watchlist'); open(cur); } },
      { label: 'Add folder…', action: async () => { const n = await promptText('Folder', 'Name'); if (!n) return; doc.data.items.push({ type: 'folder', id: uid('f'), name: n, items: [] }); await save(); render(); } },
      { label: 'Columns…', action: async () => { const v = await modal({ title: 'Columns', body: Object.entries(COLS).map(([k, l]) => `<label class="row"><input type="checkbox" value="${k}" ${doc.data.columns.includes(k) ? 'checked' : ''}> ${l}</label>`).join(''), buttons: [{ label: 'Cancel', value: null }, { label: 'Apply', primary: true, value: m => [...m.querySelectorAll('input:checked')].map(x => x.value) }] }); if (v) { doc.data.columns = v.slice(0, 4); await save(); render(); } } },
      { label: 'Refresh quotes', action: snapshot },
      { label: 'Export CSV', action: () => download(`${lists.find(l => l.id === cur)?.name}.csv`, 'key,symbol,exchange,note\n' + allKeys().map(k => { const r = findParent(doc.data.items, k); return `${k},${meta[k]?.display || ''},${meta[k]?.exch || ''},"${(r?.[1].note || '').replace(/"/g, '""')}"`; }).join('\n'), 'text/csv') },
      { label: 'Import CSV / symbols…', action: () => importCsv() },
      { sep: 1 }, { label: 'Delete this watchlist', disabled: lists.length < 2, action: async () => { if (await confirm('Delete watchlist', 'Delete this watchlist?', true)) { await app.api.del('/api/docs/watchlist/' + cur); lists = await app.api.get('/api/docs/watchlist'); open(lists[0].id); } } },
    ]);
    async function importCsv() {
      const t = await promptText('Import', 'Paste CSV (first column = key like NSE:2885, or a symbol name like RELIANCE), one per line', '', true); if (!t) return;
      let added = 0;
      for (const line of t.split(/\n/)) {
        const x = line.split(',')[0].trim(); if (!x || x === 'key') continue;
        let key = x.includes(':') ? x : null;
        if (!key) { const r = await app.api.get('/api/instruments/search?q=' + encodeURIComponent(x) + '&limit=1').catch(() => []); key = r[0]?.key; }
        if (key && !allKeys().includes(key)) { doc.data.items.push({ key }); added++; }
      }
      await resolve(); await save(); resub(); render(); snapshot(); toast(`Imported ${added} symbols`, 'ok');
    }
    body.onclick = async e => {
      const rr = e.target.closest('.wl-row[data-k]'); if (rr && !preset && (e.metaKey || e.ctrlKey || e.shiftKey)) { const k = rr.dataset.k; selected.has(k) ? selected.delete(k) : selected.add(k); return render(); }
      const f = e.target.closest('[data-f]'); if (f) { const fo = findFolder(doc.data.items, f.dataset.f); fo.collapsed = !fo.collapsed; await save(); return render(); }
      const r = e.target.closest('.wl-row'); if (r) app.openSymbol(r.dataset.k);
    };
    body.oncontextmenu = e => {
      const r = e.target.closest('.wl-row'), f = e.target.closest('[data-f]');
      if (f) { e.preventDefault(); const fo = findFolder(doc.data.items, f.dataset.f); return menu(e, [{ label: 'Rename folder…', action: async () => { const n = await promptText('Folder', 'Name', fo.name); if (n) { fo.name = n; await save(); render(); } } }, { label: 'Add sub-folder…', action: async () => { const n = await promptText('Sub-folder', 'Name'); if (n) { fo.items.push({ type: 'folder', id: uid('f'), name: n, items: [] }); await save(); render(); } } }, { label: 'Delete folder (keeps nothing)', action: async () => { if (await confirm('Delete folder', `Delete "${fo.name}" and its symbols?`, true)) { const rm = (items) => items.filter(i => i !== fo).map(i => i.type === 'folder' ? { ...i, items: rm(i.items) } : i); doc.data.items = rm(doc.data.items); await save(); resub(); render(); } } }]); }
      if (!r) return; e.preventDefault();
      if (preset) {
        const k = r.dataset.k, add = async l => { const d = await app.api.get('/api/docs/watchlist/' + l.id); d.data.items ||= []; const has = i => i.some(x => x.key === k || (x.type === 'folder' && has(x.items))); if (has(d.data.items)) return toast(`Already in ${l.name}`); d.data.items.push({ key: k }); await app.api.put('/api/docs/watchlist/' + l.id, { data: d.data }); toast(`Added to ${l.name}`, 'ok'); };
        return menu(e, [{ label: 'Open chart', action: () => app.openSymbol(k) }, { label: 'Create alert…', action: () => app.dialogs.alert(app.active(), { ins: meta[k] }) },
          { head: 'Add to my list' }, ...lists.map(l => ({ label: l.name, action: () => add(l).catch(er => toast(er.message, 'error')) }))]);
      }
      const k = r.dataset.k, [, it] = findParent(doc.data.items, k);
      menu(e, [{ label: 'Open chart', action: () => app.openSymbol(k) }, { label: 'Create alert…', action: () => app.dialogs.alert(app.active(), { ins: meta[k] }) },
        { label: 'Add note…', action: async () => { const n = await promptText('Note', meta[k]?.display, it.note || '', true); if (n != null) { it.note = n; await save(); render(); } } },
        { head: 'Flag' }, ...COLORS.map(c => ({ html: c ? `<span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${c}"></span>` : 'No flag', action: async () => { it.color = c; await save(); render(); } })),
        { head: 'Move to' }, { label: 'Top level', action: async () => { removeKey(k); doc.data.items.push(it); await save(); render(); } }, ...folders().map(fo => ({ label: fo.name, action: async () => { removeKey(k); fo.items.push(it); await save(); render(); } })),
        { sep: 1 }, { label: 'Remove', action: async () => { removeKey(k); await save(); resub(); render(); } }]);
    };
    el.querySelector('#wl-foot').onclick = async e => {
      e.preventDefault();
      if (e.target.id === 'wl-bulkdel') { for (const k of selected) removeKey(k); selected.clear(); await save(); resub(); render(); }
      if (e.target.id === 'wl-bulkclr') { selected.clear(); render(); }
      if (e.target.id === 'wl-bulkmove') { const fl = folders(); if (!fl.length) return toast('Create a folder first', 'warn'); menu(e.target, fl.map(fo => ({ label: fo.name, action: async () => { for (const k of selected) { const r = findParent(doc.data.items, k); removeKey(k); fo.items.push(r[1]); } selected.clear(); await save(); render(); } }))); }
    };
    load().catch(e => el.innerHTML = `<div class="empty">${esc(e.message)}</div>`);
    return { show() { if (doc) snapshot(); research.refresh(); }, destroy() { offTicks(); offSym(); app.live.unsub(subscribed); research.destroy(); } };
  },
};
