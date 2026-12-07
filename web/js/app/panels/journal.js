// Trading journal: paper round-trips (automatic, /api/paper/trades) + manual entries (docs kind 'journal', one doc
// per entry). Analytics are plain arithmetic on those trades; "observations" are fixed rules, not AI.

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4z"/><path d="M4 2.5v13"/><path d="M7 6h4M7 9h4"/></svg>';
import { panelHead, tvTabs, iconBtn, metric, TI } from '../../quant/ui.js';

const SESSIONS = ['', 'Pre-open', 'Opening (09:15-10:00)', 'Morning (10:00-12:00)', 'Midday (12:00-13:30)', 'Afternoon (13:30-15:00)', 'Closing (15:00-15:30)', 'Positional / swing'];
const MISTAKES = ['FOMO entry', 'No stop', 'Moved stop', 'Oversized', 'Early exit', 'Late exit', 'Revenge trade', 'Against trend', 'Ignored plan', 'Chased price'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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
const istParts = (t) => { const d = new Date((t + 19800) * 1000); return { iso: d.toISOString().slice(0, 10), wd: d.getUTCDay(), hr: d.getUTCHours(), hm: d.toISOString().slice(11, 16) }; };
// datetime-local value (IST wall clock) <-> unix seconds
const tsFromLocal = (v) => { if (!v) return null; const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 1000 - 19800 : null; };
const localFromTs = (t) => (t ? new Date((t + 19800) * 1000).toISOString().slice(0, 16) : '');

/** Pure analytics over [{net, entry_ts, exit_ts, instrument, strategy}] sorted by exit time. */
export function journalStats(trades) {
  const n = trades.length;
  const wins = trades.filter(t => t.net > 0), losses = trades.filter(t => t.net < 0);
  const gw = wins.reduce((s, t) => s + t.net, 0), gl = -losses.reduce((s, t) => s + t.net, 0);
  let cum = 0, peak = 0, mdd = 0;
  const equity = [];
  for (const t of trades) { cum += t.net; peak = Math.max(peak, cum); mdd = Math.max(mdd, peak - cum); equity.push(cum); }
  const best = (keyFn) => {
    const m = new Map();
    for (const t of trades) { const k = keyFn(t); if (k == null || k === '') continue; const x = m.get(k) || { k, net: 0, n: 0, w: 0 }; x.net += t.net; x.n++; if (t.net > 0) x.w++; m.set(k, x); }
    const arr = [...m.values()].sort((a, b) => b.net - a.net);
    return { best: arr[0] || null, worst: arr.length > 1 ? arr[arr.length - 1] : null, all: arr };
  };
  let streak = 0, maxLossStreak = 0;
  for (const t of trades) { if (t.net < 0) { streak++; maxLossStreak = Math.max(maxLossStreak, streak); } else streak = 0; }
  return {
    n, wins: wins.length, losses: losses.length, winRate: n ? wins.length / n : null,
    avgWin: wins.length ? gw / wins.length : null, avgLoss: losses.length ? -gl / losses.length : null,
    profitFactor: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null), net: cum, expectancy: n ? cum / n : null, maxDD: mdd, equity, maxLossStreak,
    byInstrument: best(t => t.instrument), byStrategy: best(t => t.strategy || null),
    byWeekday: best(t => WD[istParts(t.entry_ts || t.exit_ts).wd]), byHour: best(t => (t.entry_ts ? `${String(istParts(t.entry_ts).hr).padStart(2, '0')}:00` : null)),
  };
}

export default {
  id: 'journal',
  title: 'Journal',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    const st = { paper: [], manual: [], loading: false, tab: 'trades', filter: { from: '', to: '', strategy: '', source: '' }, edit: null, visible: false, loaded: false };
    el.classList.add('journal', 'tvp');
    const filt = h('div', { class: 'tvp-pills journal-filters' });
    const body = h('div', { class: 'journal-body tvp-body' });
    const tabsEl = tvTabs([['trades', 'Trades'], ['stats', 'Analytics'], ['entry', 'Entry form']], st.tab, (k) => { st.tab = k; if (k === 'entry' && !st.edit) st.edit = blank(); render(); });
    const head = panelHead({
      title: 'Trading Journal',
      right: [h('button', { class: 'btn primary sm', text: 'New entry', onclick: () => { st.edit = blank(); st.tab = 'entry'; render(); } }), iconBtn(TI.refresh, 'Reload', () => load())],
    });
    el.append(head, tabsEl, filt, body);

    const TABS = [['trades', 'Trades'], ['stats', 'Analytics'], ['entry', 'Entry form']];
    function blank() {
      const c = app.active?.();
      return { instrument: c?.ins?.display || '', key: c?.ins?.key || '', side: 'LONG', entry: '', exit: '', qty: '', stop: '', target: '', charges: '', strategy: '', session: '', notes: '', mistakes: [], screenshot: null, entry_ts: Math.floor(Date.now() / 1000), exit_ts: Math.floor(Date.now() / 1000) };
    }

    // ---------- data
    async function load() {
      if (st.loading) return;
      st.loading = true;
      body.replaceChildren(h('div', { class: 'muted', text: 'Loading journal...' }));
      const errs = [];
      try { st.paper = await app.api.get('/api/paper/trades'); } catch (e) { st.paper = []; errs.push(`paper trades: ${e.message}`); }
      try {
        const list = await app.api.get('/api/docs/journal');
        const out = [];
        for (let i = 0; i < list.length; i += 8) {
          const part = await Promise.all(list.slice(i, i + 8).map(d => app.api.get(`/api/docs/journal/${d.id}`).then(x => ({ id: x.id, ...x.data })).catch(() => null)));
          out.push(...part.filter(Boolean));
        }
        st.manual = out;
      } catch (e) { st.manual = []; errs.push(`manual entries: ${e.message}`); }
      st.errors = errs;
      st.loading = false;
      render();
    }

    function normalized() {
      const P = st.paper.map(t => ({ src: 'paper', id: `p${t.entry_ts}-${t.exit_ts}-${t.key}`, instrument: t.symbol, key: t.key, side: t.side, qty: t.qty, entry: t.entry, exit: t.exit,
        charges: t.charges, gross: t.gross, net: t.net, entry_ts: t.entry_ts, exit_ts: t.exit_ts, strategy: '', session: '', notes: '', mistakes: [] }));
      const M = st.manual.map(t => {
        const dir = t.side === 'SHORT' ? -1 : 1, q = Number(t.qty) || 0;
        const gross = (Number(t.exit) - Number(t.entry)) * q * dir;
        const ch = Number(t.charges) || 0;
        const risk = t.stop !== '' && t.stop != null && isFinite(Number(t.stop)) ? Math.abs(Number(t.entry) - Number(t.stop)) * q : null;
        return { src: 'manual', ...t, qty: q, gross, charges: ch, net: gross - ch, r: risk ? (gross - ch) / risk : null };
      });
      return [...P, ...M].filter(t => isFinite(t.net)).sort((a, b) => (a.exit_ts || 0) - (b.exit_ts || 0));
    }
    function filtered() {
      const f = st.filter;
      return normalized().filter(t => {
        const d = istParts(t.exit_ts || t.entry_ts || 0).iso;
        if (f.from && d < f.from) return false;
        if (f.to && d > f.to) return false;
        if (f.strategy && (t.strategy || '') !== f.strategy) return false;
        if (f.source && t.src !== f.source) return false;
        return true;
      });
    }

    function renderFilters() {
      const strategies = [...new Set(st.manual.map(t => t.strategy).filter(Boolean))].sort();
      const inp = (k, type) => h('input', { class: 'input', type, value: st.filter[k], onchange: (e) => { st.filter[k] = e.target.value; render(); } });
      const sSel = h('select', { class: 'select', onchange: () => { st.filter.strategy = sSel.value; render(); } }, h('option', { value: '', text: 'All strategies' }), strategies.map(s => h('option', { value: s, text: s })));
      sSel.value = st.filter.strategy;
      const srcSel = h('select', { class: 'select', onchange: () => { st.filter.source = srcSel.value; render(); } }, h('option', { value: '', text: 'Paper + manual' }), h('option', { value: 'paper', text: 'Paper only' }), h('option', { value: 'manual', text: 'Manual only' }));
      srcSel.value = st.filter.source;
      filt.replaceChildren(h('span', { class: 'muted', text: 'From' }), inp('from', 'date'), h('span', { class: 'muted', text: 'to' }), inp('to', 'date'), sSel, srcSel,
        h('button', { class: 'btn sm', text: 'Clear', onclick: () => { st.filter = { from: '', to: '', strategy: '', source: '' }; render(); } }),
        st.errors?.length ? h('span', { class: 'warn', text: `Unavailable: ${st.errors.join('; ')}` }) : '');
    }

    function render() {
      tabsEl.set(st.tab);
      filt.hidden = st.tab === 'entry';
      renderFilters();
      if (st.tab === 'trades') return renderTrades();
      if (st.tab === 'stats') return renderStats();
      return renderEntry();
    }

    const money = (v) => v == null || !isFinite(v) ? '—' : '₹' + U.fmtPrice(v);
    const cls = (v) => v > 0 ? 'up' : v < 0 ? 'down' : '';

    function renderTrades() {
      const T = filtered().slice().reverse();
      if (!T.length) { body.replaceChildren(h('div', { class: 'empty', text: 'No trades in this filter. Paper trades appear automatically once a position is closed; add manual ones with "New entry".' })); return; }
      body.replaceChildren(h('table', { class: 'tbl journal-tbl' },
        h('thead', null, h('tr', null, ['Exit (IST)', 'Source', 'Instrument', 'Side', 'Qty', 'Entry', 'Exit', 'Net P&L', 'R', 'Strategy', 'Mistakes', 'Chart', ''].map(x => h('th', { text: x })))),
        h('tbody', null, T.map(t => h('tr', null,
          h('td', { text: t.exit_ts ? U.fmtDateTime(t.exit_ts) : '—' }), h('td', { class: 'muted', text: t.src }),
          h('td', { class: t.key ? 'journal-link' : '', text: t.instrument, onclick: t.key ? () => app.openSymbol(t.key) : null }),
          h('td', { text: t.side }), h('td', { class: 'num', text: String(t.qty) }), h('td', { class: 'num', text: U.fmtPrice(Number(t.entry)) }), h('td', { class: 'num', text: U.fmtPrice(Number(t.exit)) }),
          h('td', { class: 'num ' + cls(t.net), text: money(t.net) }), h('td', { class: 'num', text: t.r == null ? '—' : t.r.toFixed(2) }),
          h('td', { text: t.strategy || '' }), h('td', { class: 'muted', text: (t.mistakes || []).join(', ') }),
          h('td', null, t.screenshot ? h('img', { class: 'journal-thumb', src: t.screenshot, alt: 'chart', onclick: () => app.modal({ title: `${t.instrument} chart`, body: h('img', { class: 'journal-full', src: t.screenshot, alt: 'chart' }), buttons: [{ label: 'Close', value: null }] }) }) : ''),
          h('td', null, t.src === 'manual' ? h('span', { class: 'row' },
            h('button', { class: 'btn sm', text: 'Edit', onclick: () => { st.edit = { ...t }; st.tab = 'entry'; render(); } }),
            h('button', { class: 'btn sm', text: 'Delete', onclick: () => del(t) })) : ''))))),
      h('div', { class: 'muted', text: 'Paper trades: FIFO round trips from your paper fills, net of modelled charges. Manual: (exit - entry) x qty x direction - charges; R uses the recorded stop.' }));
    }

    async function del(t) {
      const ok = await app.modal({ title: 'Delete journal entry', body: `Delete the ${t.instrument} entry? This cannot be undone.`, buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', danger: true, value: true }] });
      if (!ok) return;
      try { await app.api.del(`/api/docs/journal/${t.id}`); st.manual = st.manual.filter(x => x.id !== t.id); render(); } catch (e) { app.toast(e.message, 'error'); }
    }

    // ---------- analytics
    function renderStats() {
      const T = filtered();
      if (!T.length) { body.replaceChildren(h('div', { class: 'empty', text: 'No trades in this filter.' })); return; }
      const s = journalStats(T);
      const pf = s.profitFactor == null ? '—' : s.profitFactor === Infinity ? 'no losses' : s.profitFactor.toFixed(2);
      const card = (label, value, c = '') => metric(label, value, c);
      const bestRow = (label, g, fmtK = (k) => k) => h('tr', null, h('td', { class: 'muted', text: label }),
        h('td', { text: g.best ? `${fmtK(g.best.k)} (${money(g.best.net)}, ${g.best.n} trades)` : '—' }),
        h('td', { text: g.worst ? `${fmtK(g.worst.k)} (${money(g.worst.net)}, ${g.worst.n} trades)` : '—' }));
      const cv = h('canvas', { class: 'journal-equity' });
      body.replaceChildren(
        h('div', { class: 'tvp-metrics journal-kpis' }, card('Trades', String(s.n)), card('Win rate', s.winRate == null ? '—' : (s.winRate * 100).toFixed(1) + '%'),
          card('Avg win', money(s.avgWin), 'up'), card('Avg loss', money(s.avgLoss), 'down'), card('Profit factor', pf), card('Expectancy / trade', money(s.expectancy), cls(s.expectancy)),
          card('Net P&L', money(s.net), cls(s.net)), card('Max drawdown', money(-s.maxDD), s.maxDD ? 'down' : '')),
        h('div', { class: 'row journal-split' },
          h('div', { class: 'col grow' }, h('b', { text: 'Equity curve (cumulative net P&L)' }), cv),
          h('div', { class: 'col' }, h('table', { class: 'tbl journal-best' }, h('thead', null, h('tr', null, h('th', { text: '' }), h('th', { text: 'Best' }), h('th', { text: 'Worst' }))),
            h('tbody', null, bestRow('Instrument', s.byInstrument), bestRow('Strategy', s.byStrategy), bestRow('Weekday (IST)', s.byWeekday), bestRow('Entry hour (IST)', s.byHour))))),
        observations(s, T));
      requestAnimationFrame(() => drawEquity(cv, s.equity));
    }

    function observations(s, T) {
      const out = [];
      if (s.n < 20) out.push(`Only ${s.n} trades in this view; statistics below 20-30 trades are unreliable.`);
      if (s.winRate != null && s.avgWin != null && s.avgLoss != null) {
        const be = Math.abs(s.avgLoss) / (s.avgWin + Math.abs(s.avgLoss));
        out.push(`With an average win of ${money(s.avgWin)} and average loss of ${money(s.avgLoss)}, the break-even win rate is ${(be * 100).toFixed(1)}%; actual win rate is ${(s.winRate * 100).toFixed(1)}%.`);
        if (Math.abs(s.avgLoss) > s.avgWin) out.push('Average loss is larger than average win.');
      }
      if (s.profitFactor != null && s.profitFactor !== Infinity) out.push(s.profitFactor >= 1 ? `Profit factor ${s.profitFactor.toFixed(2)} (gross wins exceed gross losses).` : `Profit factor ${s.profitFactor.toFixed(2)} (gross losses exceed gross wins).`);
      if (s.maxLossStreak >= 3) out.push(`Longest losing streak: ${s.maxLossStreak} trades in a row.`);
      const ch = T.reduce((a, t) => a + (Number(t.charges) || 0), 0), gross = T.reduce((a, t) => a + (Number(t.gross) || 0), 0);
      if (ch > 0 && gross > 0) out.push(`Charges were ${(ch / gross * 100).toFixed(1)}% of gross profit.`);
      else if (ch > 0) out.push(`Charges totalled ${money(ch)} while gross P&L was ${money(gross)}.`);
      const mm = new Map();
      for (const t of T) for (const m of t.mistakes || []) { const x = mm.get(m) || { n: 0, net: 0 }; x.n++; x.net += t.net; mm.set(m, x); }
      const top = [...mm.entries()].sort((a, b) => a[1].net - b[1].net)[0];
      if (top) out.push(`Most costly tagged mistake: "${top[0]}" on ${top[1].n} trade(s), net ${money(top[1].net)}.`);
      const noStop = T.filter(t => t.src === 'manual' && (t.stop === '' || t.stop == null)).length;
      if (noStop) out.push(`${noStop} manual trade(s) have no recorded stop.`);
      if (s.byHour.all.length > 1 && s.byHour.worst?.net < 0) out.push(`Weakest entry hour: ${s.byHour.worst.k} IST (${money(s.byHour.worst.net)} over ${s.byHour.worst.n} trades).`);
      return h('div', { class: 'card journal-obs' }, h('b', { text: 'Rule-based observations' }), h('div', { class: 'muted', text: 'Fixed arithmetic rules over the trades shown; not advice and not AI-generated.' }),
        h('ul', null, out.map(o => h('li', { text: o }))));
    }

    function drawEquity(cv, eq) {
      const W = cv.clientWidth || 500, H = cv.clientHeight || 200, dpr = window.devicePixelRatio || 1;
      cv.width = W * dpr; cv.height = H * dpr;
      const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const css = (n, f) => getComputedStyle(el).getPropertyValue(n).trim() || f;
      const C = { muted: css('--muted', '#888'), border: css('--border', '#333'), up: css('--up', '#26a69a'), down: css('--down', '#ef5350') };
      const pts = [0, ...eq];
      let lo = Math.min(...pts), hi = Math.max(...pts); if (hi - lo < 1) { hi += 1; lo -= 1; } const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
      const ml = 60, mr = 8, mt = 8, mb = 16;
      const X = (i) => ml + i / Math.max(1, pts.length - 1) * (W - ml - mr), Y = (v) => mt + (hi - v) / (hi - lo) * (H - mt - mb);
      g.font = '11px system-ui, sans-serif'; g.fillStyle = C.muted; g.textAlign = 'right'; g.textBaseline = 'middle'; g.strokeStyle = C.border;
      for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; g.beginPath(); g.moveTo(ml, Y(v)); g.lineTo(W - mr, Y(v)); g.stroke(); g.fillText(U.fmtNum(v, 0), ml - 4, Y(v)); }
      g.strokeStyle = C.muted; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(ml, Y(0)); g.lineTo(W - mr, Y(0)); g.stroke(); g.setLineDash([]);
      g.strokeStyle = pts[pts.length - 1] >= 0 ? C.up : C.down; g.lineWidth = 1.8; g.beginPath();
      pts.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = C.muted; g.fillText('trade #', W / 2, H - mb + 2);
    }

    // ---------- entry form
    function renderEntry() {
      const e = st.edit || (st.edit = blank());
      const inp = (k, type = 'text', extra = {}) => h('input', { class: 'input', type, value: e[k] ?? '', oninput: (ev) => { e[k] = ev.target.value; }, ...extra });
      const lbl = (text, node) => h('label', { class: 'col journal-field' }, h('span', { class: 'muted', text }), node);
      const side = h('select', { class: 'select', onchange: () => { e.side = side.value; } }, h('option', { value: 'LONG', text: 'Long' }), h('option', { value: 'SHORT', text: 'Short' })); side.value = e.side;
      const sess = h('select', { class: 'select', onchange: () => { e.session = sess.value; } }, SESSIONS.map(s => h('option', { value: s, text: s || '(none)' }))); sess.value = e.session || '';
      const ets = h('input', { class: 'input', type: 'datetime-local', value: localFromTs(e.entry_ts), onchange: (ev) => { e.entry_ts = tsFromLocal(ev.target.value); } });
      const xts = h('input', { class: 'input', type: 'datetime-local', value: localFromTs(e.exit_ts), onchange: (ev) => { e.exit_ts = tsFromLocal(ev.target.value); } });
      const pick = h('button', { class: 'btn', text: 'Pick', onclick: async () => { const i = await app.symbolPicker(); if (i) { e.instrument = i.display; e.key = i.key; renderEntry(); } } });
      const tags = h('div', { class: 'row journal-tags' }, MISTAKES.map(m => h('button', { class: 'chip' + ((e.mistakes || []).includes(m) ? ' active' : ''), text: m, onclick: () => {
        e.mistakes = (e.mistakes || []).includes(m) ? e.mistakes.filter(x => x !== m) : [...(e.mistakes || []), m]; renderEntry();
      } })));
      const custom = h('input', { class: 'input', placeholder: 'other tags, comma separated', value: (e.mistakes || []).filter(m => !MISTAKES.includes(m)).join(', '),
        onchange: (ev) => { e.mistakes = [...(e.mistakes || []).filter(m => MISTAKES.includes(m)), ...ev.target.value.split(',').map(x => x.trim()).filter(Boolean)]; } });
      const shot = h('div', { class: 'row' },
        h('button', { class: 'btn', text: 'Capture active chart', onclick: () => {
          try { const png = app.active()?.chart?.snapshotPNG(); if (!png) throw new Error('No active chart'); e.screenshot = png; renderEntry(); } catch (err) { app.toast(`Capture failed: ${err.message}`, 'error'); }
        } }),
        e.screenshot ? h('img', { class: 'journal-thumb', src: e.screenshot, alt: 'chart' }) : h('span', { class: 'muted', text: 'No screenshot' }),
        e.screenshot ? h('button', { class: 'btn', text: 'Remove', onclick: () => { e.screenshot = null; renderEntry(); } }) : '');
      const notes = h('textarea', { class: 'input journal-notes', rows: 3, oninput: (ev) => { e.notes = ev.target.value; } }); notes.value = e.notes || '';
      const save = h('button', { class: 'btn primary', text: e.id ? 'Save changes' : 'Save entry', onclick: async () => {
        if (!e.instrument || !(Number(e.qty) > 0) || !(Number(e.entry) > 0) || !(Number(e.exit) > 0)) { app.toast('Instrument, quantity, entry and exit are required', 'warn'); return; }
        const data = { instrument: e.instrument, key: e.key || '', side: e.side, entry: Number(e.entry), exit: Number(e.exit), qty: Number(e.qty),
          stop: e.stop === '' || e.stop == null ? '' : Number(e.stop), target: e.target === '' || e.target == null ? '' : Number(e.target), charges: Number(e.charges) || 0,
          strategy: (e.strategy || '').trim(), session: e.session || '', notes: e.notes || '', mistakes: e.mistakes || [], screenshot: e.screenshot || null,
          entry_ts: e.entry_ts, exit_ts: e.exit_ts };
        const name = `${data.instrument} ${istParts(data.exit_ts || data.entry_ts || 0).iso}`;
        save.disabled = true;
        try {
          if (e.id) { await app.api.put(`/api/docs/journal/${e.id}`, { name, data }); st.manual = st.manual.map(x => (x.id === e.id ? { id: e.id, ...data } : x)); }
          else { const r = await app.api.post('/api/docs/journal', { name, data }); st.manual.push({ id: r.id, ...data }); }
          app.toast('Journal entry saved', 'ok'); st.edit = null; st.tab = 'trades'; render();
        } catch (err) { app.toast(`Save failed: ${err.message}`, 'error'); save.disabled = false; }
      } });
      const chargeEst = h('button', { class: 'btn', text: 'Estimate', title: 'Intraday equity charges from the built-in rate table', onclick: () => {
        const q = Number(e.qty), a = Number(e.entry), b = Number(e.exit);
        if (!(q > 0 && a > 0 && b > 0)) { app.toast('Enter qty, entry and exit first', 'warn'); return; }
        try {
          const buy = e.side === 'SHORT' ? b : a, sell = e.side === 'SHORT' ? a : b;
          e.charges = (app.charges('BUY', q, buy, 'EQ_INTRADAY').total + app.charges('SELL', q, sell, 'EQ_INTRADAY').total).toFixed(2); renderEntry();
        } catch (err) { app.toast(err.message, 'error'); }
      } });
      body.replaceChildren(h('div', { class: 'card col journal-form' },
        h('b', { text: e.id ? 'Edit manual entry' : 'New manual entry' }),
        h('div', { class: 'row journal-fields' }, lbl('Instrument', h('span', { class: 'row' }, inp('instrument'), pick)), lbl('Side', side), lbl('Qty', inp('qty', 'number', { step: '1' })),
          lbl('Entry', inp('entry', 'number', { step: '0.05' })), lbl('Exit', inp('exit', 'number', { step: '0.05' })), lbl('Stop', inp('stop', 'number', { step: '0.05' })),
          lbl('Target', inp('target', 'number', { step: '0.05' })), lbl('Charges', h('span', { class: 'row' }, inp('charges', 'number', { step: '0.01' }), chargeEst))),
        h('div', { class: 'row journal-fields' }, lbl('Entry time (IST)', ets), lbl('Exit time (IST)', xts), lbl('Strategy', inp('strategy', 'text', { placeholder: 'e.g. ORB' })), lbl('Session', sess)),
        lbl('Mistakes', h('div', { class: 'col' }, tags, custom)), lbl('Notes', notes), lbl('Screenshot', shot),
        h('div', { class: 'row' }, save, h('button', { class: 'btn', text: 'Cancel', onclick: () => { st.edit = null; st.tab = 'trades'; render(); } }))));
    }

    render();
    return {
      show() { st.visible = true; load(); },
      hide() { st.visible = false; },
      destroy() { st.visible = false; el.replaceChildren(); },
    };
  },
};
