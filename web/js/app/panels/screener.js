// Screener panel: live quote filters + optional technical rule (strategy-rule JSON, evaluated server-side on
// cached daily bars). Nothing polls unless the panel is visible AND a daily-history warm-up is running.

const UNIVERSES = ['NIFTY50', 'NIFTYNEXT50', 'NIFTY100', 'NIFTY500', 'NIFTYBANK', 'FNO'];
const QFIELDS = [
  ['ltp', 'LTP'], ['chgp', 'Change %'], ['vol', 'Volume'], ['from_h52', '% from 52W high'],
  ['turnover', 'Turnover (Cr)'], ['gap', 'Gap %'], ['range_pct', 'Day range %'],
];
const QOPS = ['>', '<', '>=', '<='];
const TOPS = [['>', '>'], ['<', '<'], ['>=', '>='], ['<=', '<='], ['crosses_above', 'crosses above'], ['crosses_below', 'crosses below']];
// indicator name -> params with defaults
const INDS = {
  close: {}, open: {}, high: {}, low: {}, volume: {}, hl2: {}, hlc3: {},
  sma: { length: 20 }, ema: { length: 20 }, rsi: { length: 14 },
  macd: { fast: 12, slow: 26, signal: 9 }, macd_signal: { fast: 12, slow: 26, signal: 9 }, macd_hist: { fast: 12, slow: 26, signal: 9 },
  atr: { length: 14 }, adx: { length: 14 }, plus_di: { length: 14 }, minus_di: { length: 14 },
  supertrend: { length: 10, factor: 3 }, supertrend_dir: { length: 10, factor: 3 },
  vwap: {}, volume_sma: { length: 20 },
};
const COLS = {
  ltp: ['Price', 'p'], chgp: ['Change %', 'pct'], vol: ['Volume', 'vol'], turnover: ['Turnover (Cr)', 'n'], industry: ['Industry', 's'],
  gap: ['Gap %', 'pct'], from_h52: ['From 52W high %', 'pct'], h52: ['52W high', 'p'], l52: ['52W low', 'p'], rsi14: ['RSI (14)', 'n1'],
};
// column sets shown as text tabs above the table (TradingView-style "Overview | Performance | Technicals")
const SETS = {
  overview: ['ltp', 'chgp', 'vol', 'turnover', 'industry'],
  performance: ['ltp', 'chgp', 'gap', 'from_h52', 'h52', 'l52'],
  technicals: ['ltp', 'chgp', 'rsi14'],
};
const VIEWS = [['overview', 'Overview'], ['performance', 'Performance'], ['technicals', 'Technicals'], ['heatmap', 'Heatmap']];
const UNI_LABEL = { NIFTY50: 'NIFTY 50', NIFTYNEXT50: 'NIFTY NEXT 50', NIFTY100: 'NIFTY 100', NIFTY500: 'NIFTY 500', NIFTYBANK: 'NIFTY BANK', FNO: 'F&O stocks' };

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3.5h13l-5 6v4.5l-3 1.5v-6z"/></svg>';

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (typeof v !== 'string' && k in e) e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
function sel(options, value, props = {}) {
  const s = h('select', { class: 'select', ...props }, options.map(o => Array.isArray(o) ? h('option', { value: o[0], text: o[1] }) : h('option', { value: o, text: o })));
  if (value != null) s.value = String(value);
  return s;
}
function download(name, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
import { panelHead, tvTabs, pill, popover, menu, iconBtn, textBtn, symCell, TI } from '../../quant/ui.js';
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

export default {
  id: 'screener',
  title: 'Screener',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    const st = {
      universe: 'NIFTY50', logic: 'all', qf: [{ field: 'chgp', op: '>', value: '' }],
      techOn: false, combine: 'all', tech: [], result: null, sort: { key: 'chgp', dir: -1 }, view: 'overview', savedId: '',
      visible: false, warm: null, pollT: null, running: false, saved: [],
    };
    el.classList.add('screener', 'tvp');

    // ---------- header: title dropdown (saved screens), warm-up, export, dock controls
    const runBtn = h('button', { class: 'btn primary sm', text: 'Run scan', onclick: () => run() });
    const warmBtn = textBtn('Warm daily history', () => warm(), { icon: TI.download, title: 'Fetch and cache about 400 daily bars per symbol (rate-limited, ~30 symbols a minute)' });
    const warmInfo = h('span', { class: 'tvp-note screener-warm' });
    const head = panelHead({
      title: 'Stock Screener',
      menu: () => [
        { section: 'Saved screens' },
        ...(st.saved.length ? st.saved.map(d => ({ label: d.name.slice(9), checked: String(d.id) === st.savedId, onclick: () => loadSaved(String(d.id)) })) : [{ label: 'No saved screens yet', disabled: true }]),
        'sep',
        { label: 'Save screen...', onclick: () => save() },
        { label: 'Delete current screen', disabled: !st.savedId, onclick: () => delSaved() },
        'sep',
        { label: 'Export results to CSV', onclick: () => exportCsv() },
      ],
      right: [warmInfo, warmBtn, iconBtn(TI.download, 'Export results to CSV', () => exportCsv())],
    });

    // ---------- filter pills (index, match mode, one pill per quote filter, "+", technical condition) + Run
    const pillsRow = h('div', { class: 'tvp-pills screener-pills' });
    const techToggle = h('input', { type: 'checkbox', onchange: () => { st.techOn = techToggle.checked; renderTech(); } });
    const combineSel = sel([['all', 'all conditions'], ['any', 'any condition']], st.combine, { onchange: () => { st.combine = combineSel.value; renderRuleJson(); } });
    const techBox = h('div', { class: 'col screener-rows' });
    const ruleJson = h('pre', { class: 'screener-json muted' });
    const techPanel = h('div', { class: 'tvp-form screener-techpop' },
      h('div', { class: 'row' }, h('label', { class: 'row' }, techToggle, h('span', { class: 'tvp-form-h', text: 'Technical condition' })), h('span', { class: 'grow' }),
        h('button', { class: 'btn sm', html: `${TI.plus}<span>Add condition</span>`, onclick: () => { st.techOn = true; techToggle.checked = true; st.tech.push(defaultCond()); renderTech(); } })),
      h('div', { class: 'row muted' }, "On daily bars (cached history + today's forming bar); match", combineSel),
      techBox, ruleJson);

    function qfLabel(f) { return QFIELDS.find(x => x[0] === f.field)?.[1] || f.field; }
    function renderPills() {
      const pills = [];
      pills.push(pill('Index', UNI_LABEL[st.universe] || st.universe, (b) => menu(b, UNIVERSES.map(u => ({ label: UNI_LABEL[u] || u, checked: u === st.universe, onclick: () => { st.universe = u; renderPills(); } }))), { on: true }));
      pills.push(pill('Match', st.logic === 'any' ? 'Any filter' : 'All filters', (b) => menu(b, [
        { label: 'Match ALL filters (AND)', checked: st.logic === 'all', onclick: () => { st.logic = 'all'; renderPills(); } },
        { label: 'Match ANY filter (OR)', checked: st.logic === 'any', onclick: () => { st.logic = 'any'; renderPills(); } }])));
      st.qf.forEach((f, i) => {
        const set = f.value !== '' && f.value != null;
        pills.push(pill(qfLabel(f), set ? `${f.op} ${f.value}` : '', (b) => editFilter(b, i), { on: set }));
      });
      const add = h('button', { class: 'tvp-pill add', title: 'Add filter', html: TI.plus, onclick: () => menu(add, QFIELDS.map(([k, l]) => ({ label: l, onclick: () => {
        st.qf.push({ field: k, op: '>', value: '' }); renderPills();
        const pe = pillsRow.querySelectorAll('.screener-qf')[st.qf.length - 1]; if (pe) editFilter(pe, st.qf.length - 1);
      } }))) });
      st.qf.forEach((_, i) => pills[2 + i].classList.add('screener-qf'));
      pills.push(add);
      pills.push(h('span', { class: 'tvp-vsep' }));
      pills.push(pill('Technical', st.techOn && st.tech.length ? `${st.tech.length} condition${st.tech.length === 1 ? '' : 's'}` : '', (b) => { renderTech(); popover(b, techPanel, { onClose: renderPills }); }, { on: st.techOn && st.tech.length > 0 }));
      pillsRow.replaceChildren(...pills, h('span', { class: 'tvp-sp' }), runBtn);
    }
    function editFilter(anchor, i) {
      const f = st.qf[i]; if (!f) return;
      const fs = sel(QFIELDS, f.field, { onchange: () => { f.field = fs.value; } });
      const os = sel(QOPS, f.op, { onchange: () => { f.op = os.value; } });
      const vi = h('input', { class: 'input screener-num', type: 'number', step: 'any', value: f.value, placeholder: 'value', oninput: () => { f.value = vi.value; } });
      let close = null;
      vi.addEventListener('keydown', (e) => { if (e.key === 'Enter') close?.(); });
      const form = h('div', { class: 'tvp-form' }, h('div', { class: 'tvp-form-h', text: 'Quote filter' }), h('div', { class: 'row' }, fs, os, vi),
        h('div', { class: 'row' }, h('button', { class: 'btn sm', text: 'Remove', onclick: () => { st.qf.splice(i, 1); close?.(); } }), h('span', { class: 'grow' }),
          h('button', { class: 'btn primary sm', text: 'Done', onclick: () => close?.() })),
        h('div', { class: 'muted', text: 'Live Angel One FULL quotes. An empty value is ignored.' }));
      close = popover(anchor, form, { onClose: renderPills });
      setTimeout(() => vi.focus(), 0);
    }

    // ---------- column-set tabs (+ result count), status line, results
    const countNote = h('span', { class: 'tvp-note screener-count' });
    const viewTabs = tvTabs(VIEWS, st.view, (k) => setView(k));
    viewTabs.extra(countNote);
    const status = h('div', { class: 'tvp-line screener-status' });
    const out = h('div', { class: 'screener-out tvp-body' });
    el.append(head, pillsRow, viewTabs, status, out);

    function renderQf() { renderPills(); }

    function defaultCond() { return { left: { ind: 'rsi', params: { length: 14 } }, op: '>', rtype: 'num', num: 60, right: { ind: 'ema', params: { length: 20 }, mult: 1 } }; }

    function operandEditor(o, onchange) {
      const wrap = h('span', { class: 'row screener-operand' });
      const draw = () => {
        const is = sel(Object.keys(INDS), o.ind, { onchange: () => { o.ind = is.value; o.params = { ...INDS[o.ind] }; draw(); onchange(); } });
        const ps = Object.keys(INDS[o.ind] || {}).map(p => {
          const inp = h('input', { class: 'input screener-param', type: 'number', step: p === 'factor' ? '0.1' : '1', value: o.params?.[p] ?? INDS[o.ind][p], title: p,
            oninput: () => { o.params[p] = Number(inp.value); onchange(); } });
          return h('label', { class: 'row muted' }, p, inp);
        });
        const mi = h('input', { class: 'input screener-param', type: 'number', step: 'any', value: o.mult ?? 1, title: 'multiplier',
          oninput: () => { o.mult = Number(mi.value) || 1; onchange(); } });
        wrap.replaceChildren(is, ...ps, h('label', { class: 'row muted' }, 'x', mi));
      };
      o.params ||= { ...INDS[o.ind] };
      draw();
      return wrap;
    }

    function renderTech() {
      if (!st.techOn) { techBox.replaceChildren(h('div', { class: 'muted', text: 'Off. Tick the box to add conditions such as RSI(14) > 60, close crosses above EMA(20), volume > volume SMA(20) x 1.5.' })); renderRuleJson(); return; }
      if (!st.tech.length) st.tech.push(defaultCond());
      techBox.replaceChildren(...st.tech.map((c, i) => {
        const os = sel(TOPS, c.op, { onchange: () => { c.op = os.value; renderRuleJson(); } });
        const rt = sel([['num', 'number'], ['ind', 'indicator']], c.rtype, { onchange: () => { c.rtype = rt.value; renderTech(); } });
        const right = c.rtype === 'num'
          ? h('input', { class: 'input screener-num', type: 'number', step: 'any', value: c.num, oninput: (e) => { c.num = Number(e.target.value); renderRuleJson(); } })
          : operandEditor(c.right, renderRuleJson);
        return h('div', { class: 'row screener-cond' }, operandEditor(c.left, renderRuleJson), os, rt, right,
          h('button', { class: 'btn', text: 'Remove', onclick: () => { st.tech.splice(i, 1); if (!st.tech.length) { st.techOn = false; techToggle.checked = false; } renderTech(); } }));
      }));
      renderRuleJson();
    }

    function operandJson(o) {
      const r = { ind: o.ind };
      const p = {};
      for (const k of Object.keys(INDS[o.ind] || {})) p[k] = Number(o.params?.[k] ?? INDS[o.ind][k]);
      if (Object.keys(p).length) r.params = p;
      if (o.mult != null && Number(o.mult) !== 1) r.mult = Number(o.mult);
      return r;
    }
    function buildRule() {
      if (!st.techOn || !st.tech.length) return null;
      const nodes = st.tech.map(c => ({ left: operandJson(c.left), op: c.op, right: c.rtype === 'num' ? Number(c.num) : operandJson(c.right) }));
      return { [st.combine]: nodes };
    }
    function renderRuleJson() {
      const r = buildRule();
      ruleJson.textContent = r ? 'rule: ' + JSON.stringify(r) : '';
    }

    // ---------- run
    async function run() {
      const quote_filters = [];
      for (const f of st.qf) {
        if (f.value === '' || f.value == null) continue;
        const v = Number(f.value);
        if (!isFinite(v)) { app.toast(`Filter value for ${f.field} is not a number`, 'warn'); return; }
        quote_filters.push({ field: f.field, op: f.op, value: v });
      }
      const rule = buildRule();
      if (rule) {
        for (const c of st.tech) if (c.rtype === 'num' && !isFinite(Number(c.num))) { app.toast('A technical condition has an empty number', 'warn'); return; }
      }
      st.running = true; runBtn.disabled = true;
      countNote.textContent = `Scanning ${UNI_LABEL[st.universe] || st.universe}...`;
      try {
        const r = await app.api.post('/api/screener/run', { universe: st.universe, quote_filters, rule, logic: st.logic });
        st.result = r;
        updateWarm(r.warm);
        renderStatus();
        renderOut();
      } catch (e) {
        countNote.textContent = '';
        out.replaceChildren(h('div', { class: 'empty', text: `Scan failed: ${e.message}` }));
      } finally { st.running = false; runBtn.disabled = false; }
    }

    function renderStatus() {
      const r = st.result;
      if (!r) { countNote.textContent = ''; status.textContent = 'Set filters with the pills above and press Run scan. Quotes are real Angel One FULL quotes.'; return; }
      countNote.textContent = `${r.count} of ${r.scanned} match · ${U.fmtDateTime(r.asof)}`;
      status.replaceChildren();
      if (r.missing_history) {
        status.append(h('div', { class: 'tvp-warnline screener-missing', text: `${r.missing_history} symbol(s) have no cached daily history yet, so the technical condition counted as NOT met for them. Use "Warm daily history" and run again.` }));
      }
      if (r.note && buildRule()) status.append(h('div', { text: r.note }));
    }

    // ---------- results
    function sorted() {
      const rows = (st.result?.rows || []).slice();
      const { key, dir } = st.sort;
      rows.sort((a, b) => {
        const x = a[key], y = b[key];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
      });
      return rows;
    }
    function fmt(v, kind) {
      if (v == null) return '—';
      if (kind === 's') return v;
      if (kind === 'p') return U.fmtPrice(v);
      if (kind === 'pct') return (v > 0 ? '+' : '') + v.toFixed(2);
      if (kind === 'vol') return U.fmtVol(v);
      if (kind === 'n1') return v.toFixed(1);
      return U.fmtPrice(v);
    }
    function renderOut() {
      const rows = sorted();
      if (!st.result) { out.replaceChildren(h('div', { class: 'empty', text: 'No scan yet.' })); return; }
      if (!rows.length) { out.replaceChildren(h('div', { class: 'empty', text: 'No symbols match these filters.' })); return; }
      if (st.view === 'heatmap') return renderHeat(rows);
      const keys = SETS[st.view] || SETS.overview;
      const noTech = st.view === 'technicals' && !rows.some(r => r.rsi14 != null);
      const th = (k, label, kind) => h('th', {
        class: 'sort' + (kind === 's' ? ' l' : '') + (st.sort.key === k ? ' sorted' : ''),
        onclick: () => { st.sort = { key: k, dir: st.sort.key === k ? -st.sort.dir : (k === 'symbol' || k === 'name' || k === 'industry' ? 1 : -1) }; renderOut(); },
      }, label, h('span', { class: 'tvp-arrow', text: st.sort.key === k ? (st.sort.dir > 0 ? '↑' : '↓') : '' }));
      const thead = h('thead', null, h('tr', null, th('symbol', 'Symbol', 's'), keys.map(k => th(k, COLS[k][0], COLS[k][1]))));
      const tbody = h('tbody', null, rows.map(r => h('tr', { class: 'screener-row', title: 'Open on chart', onclick: () => app.openSymbol(r.key) },
        h('td', { class: 'screener-symtd' }, symCell(r.symbol, r.name)),
        keys.map(k => { const kind = COLS[k][1]; return h('td', { class: (kind === 'pct' ? (r[k] > 0 ? 'up' : r[k] < 0 ? 'down' : '') : '') + (kind === 's' ? ' l muted' : ' num'), text: fmt(r[k], kind) + (kind === 'pct' && r[k] != null ? '%' : '') }); }))));
      out.replaceChildren(
        noTech ? h('div', { class: 'tvp-line', text: 'No technical values (RSI 14) were returned for this scan.' }) : '',
        h('table', { class: 'tbl screener-tbl' }, thead, tbody));
    }
    function renderHeat(rows) {
      const tiles = rows.map(r => {
        const c = Math.max(-3, Math.min(3, r.chgp || 0)), p = Math.round(Math.abs(c) / 3 * 85) + 10;
        const bg = `color-mix(in srgb, var(${c >= 0 ? '--up' : '--down'}) ${(r.chgp || 0) === 0 ? 0 : p}%, var(--bg3))`;
        return h('div', { class: 'screener-tile', style: `background:${bg}`, title: `${r.symbol} ${r.name || ''}\nLTP ${U.fmtPrice(r.ltp)}  ${fmt(r.chgp, 'pct')}%`, onclick: () => app.openSymbol(r.key) },
          h('b', { text: r.symbol }), h('span', { text: fmt(r.chgp, 'pct') + '%' }));
      });
      out.replaceChildren(h('div', { class: 'muted screener-legend', text: 'Colour = change % (clamped at ±3 %). Sorted by the active sort column.' }), h('div', { class: 'screener-tiles' }, tiles));
    }
    function setView(v) { st.view = v; viewTabs.set(v); renderOut(); }

    function exportCsv() {
      const rows = sorted();
      if (!rows.length) { app.toast('Nothing to export', 'warn'); return; }
      const keys = ['symbol', 'name', 'industry', 'key', 'ltp', 'chgp', 'vol', 'turnover', 'from_h52', 'gap', 'h52', 'l52', 'uc', 'lc', 'rsi14'];
      const text = [keys.join(','), ...rows.map(r => keys.map(k => csvCell(r[k])).join(','))].join('\n');
      download(`screener-${st.result.universe}-${new Date().toISOString().slice(0, 10)}.csv`, text);
    }

    // ---------- warm-up (polls only while visible and running)
    function updateWarm(w) {
      st.warm = w || null;
      if (!w || (!w.running && !w.total)) { warmInfo.textContent = ''; return; }
      const pctDone = w.total ? Math.round(w.done / w.total * 100) : 0;
      warmInfo.textContent = w.running
        ? `Warming ${w.universe}: ${w.done}/${w.total} (${pctDone}%)${w.errors ? `, ${w.errors} errors` : ''}`
        : `Last warm-up ${w.universe}: ${w.done}/${w.total} done${w.errors ? `, ${w.errors} errors` : ''}`;
      warmBtn.disabled = !!w.running;
      schedulePoll();
    }
    function schedulePoll() {
      clearTimeout(st.pollT); st.pollT = null;
      if (st.visible && st.warm?.running) st.pollT = setTimeout(pollWarm, 3000);
    }
    async function pollWarm() {
      st.pollT = null;
      if (!st.visible || !st.warm?.running) return;
      try {
        // POST /api/screener/warm would START a new warm-up once the current one finishes, so progress is read from the
        // `warm` field of a lightweight scan (no filters, no rule: cached quotes only).
        const r = await app.api.post('/api/screener/run', { universe: st.warm.universe || st.universe, quote_filters: [], rule: null, logic: 'all' });
        updateWarm(r.warm);
      } catch (e) { warmInfo.textContent = `Warm-up status unavailable: ${e.message}`; }
    }
    async function warm() {
      const ok = await app.modal({ title: 'Warm daily history', body: `Fetch about 400 daily candles for every ${st.universe} member from Angel One and cache them. The historical API allows roughly 30 calls a minute, so ${st.universe === 'NIFTY500' || st.universe === 'FNO' ? 'this takes several minutes' : 'this can take a few minutes'}. Progress updates here while this panel is open.`, buttons: [{ label: 'Cancel', value: null }, { label: 'Start', primary: true, value: true }] });
      if (!ok) return;
      try { updateWarm(await app.api.post('/api/screener/warm', { universe: st.universe })); app.toast('Warm-up started', 'ok'); }
      catch (e) { app.toast(`Warm-up failed: ${e.message}`, 'error'); }
    }

    // ---------- saved filters (docs kind 'settings', name 'screener:<name>')
    async function refreshSaved() {
      try {
        const list = await app.api.get('/api/docs/settings');
        st.saved = list.filter(d => String(d.name).startsWith('screener:'));
      } catch (_) { st.saved = []; }
      if (!st.saved.some(d => String(d.id) === st.savedId)) st.savedId = '';
      renderTitle();
    }
    function renderTitle() {
      const d = st.saved.find(x => String(x.id) === st.savedId);
      head.setTitle(d ? d.name.slice(9) : 'Stock Screener');
    }
    function snapshot() { return { universe: st.universe, logic: st.logic, quote_filters: st.qf, tech: { enabled: st.techOn, combine: st.combine, rows: st.tech }, rule: buildRule() }; }
    async function save() {
      const inp = h('input', { class: 'input', placeholder: 'e.g. Momentum breakouts', value: st.saved.find(d => String(d.id) === st.savedId)?.name.slice(9) || '' });
      const ok = await app.modal({ title: 'Save screener filter', body: h('div', { class: 'col' }, h('label', { class: 'muted', text: 'Name' }), inp), buttons: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, value: true }] });
      const name = inp.value.trim();
      if (!ok || !name) return;
      const existing = st.saved.find(d => d.name === 'screener:' + name);
      try {
        if (existing) await app.api.put(`/api/docs/settings/${existing.id}`, { name: 'screener:' + name, data: snapshot() });
        else await app.api.post('/api/docs/settings', { name: 'screener:' + name, data: snapshot() });
        app.toast('Filter saved', 'ok');
        await refreshSaved();
        const d = st.saved.find(x => x.name === 'screener:' + name);
        if (d) { st.savedId = String(d.id); renderTitle(); }
      } catch (e) { app.toast(`Save failed: ${e.message}`, 'error'); }
    }
    async function loadSaved(id) {
      if (!id) return;
      try {
        const d = await app.api.get(`/api/docs/settings/${id}`);
        const s = d.data || {};
        st.savedId = String(id);
        st.universe = UNIVERSES.includes(s.universe) ? s.universe : 'NIFTY50';
        st.logic = s.logic === 'any' ? 'any' : 'all';
        st.qf = Array.isArray(s.quote_filters) ? s.quote_filters.map(f => ({ field: f.field, op: f.op, value: f.value })) : [];
        st.techOn = !!s.tech?.enabled; techToggle.checked = st.techOn;
        st.combine = s.tech?.combine === 'any' ? 'any' : 'all'; combineSel.value = st.combine;
        st.tech = Array.isArray(s.tech?.rows) ? s.tech.rows : [];
        renderTech(); renderPills(); renderTitle();
        app.toast(`Loaded "${d.name.slice(9)}"`, 'ok');
      } catch (e) { app.toast(`Load failed: ${e.message}`, 'error'); }
    }
    async function delSaved() {
      const d = st.saved.find(x => String(x.id) === st.savedId);
      if (!d) { app.toast('Load a saved screen first', 'warn'); return; }
      const ok = await app.modal({ title: 'Delete saved filter', body: `Delete "${d.name.slice(9)}"? This cannot be undone.`, buttons: [{ label: 'Cancel', value: null }, { label: 'Delete', danger: true, value: true }] });
      if (!ok) return;
      try { await app.api.del(`/api/docs/settings/${d.id}`); st.savedId = ''; await refreshSaved(); } catch (e) { app.toast(`Delete failed: ${e.message}`, 'error'); }
    }

    renderQf(); renderTech(); renderStatus(); renderOut();

    return {
      show() { st.visible = true; refreshSaved(); schedulePoll(); },
      hide() { st.visible = false; clearTimeout(st.pollT); st.pollT = null; },
      destroy() { st.visible = false; clearTimeout(st.pollT); el.replaceChildren(); },
    };
  },
};
