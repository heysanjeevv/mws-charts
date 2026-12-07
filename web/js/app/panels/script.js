// Script editor for MWS Script (an original MWS Charts language; see web/js/quant/script/). Validation and
// "Run" execute in a dedicated module Worker with a 2-second hard timeout; chart recalculation runs the same
// interpreter synchronously with the same operation budget. Never uses eval / new Function.
import { h, put, sel, download, pickFile, fmt, QI, panelHead, textBtn, iconBtn, tvTabs, TI } from '../../quant/ui.js';
import { BUILTINS, BUILTIN_VARS, KEYWORD_LIST, scriptToIndicatorDef, compileScript } from '../../quant/script/interp.js';
import { runInWorker } from '../../quant/script/client.js';
import { EXAMPLES } from '../../quant/script/examples.js';
import { bus, openPanel } from '../../quant/bus.js';

const LS_KEY = 'mws.scripts.onchart';  // def id -> source, so chart workspaces can restore script indicators
const DRAFT_KEY = 'mws.script.draft';
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } } };
const escHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const KW = new Set(KEYWORD_LIST.concat(['var']));
const NAMES = [...KEYWORD_LIST.map((k) => ({ name: k, kind: 'keyword', doc: '' })), ...Object.entries(BUILTINS).map(([k, v]) => ({ name: k, kind: v.kind, doc: `${k}(${v.params.join(', ')}) - ${v.doc}` })), ...Object.entries(BUILTIN_VARS).map(([k, v]) => ({ name: k, kind: 'variable', doc: v }))];

function highlight(src, err) {
  const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(\b\d+\.?\d*(?:[eE][+-]?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)|(\n)|([^\w\s"'/\n]+|\/)|([ \t]+)|([\s\S])/g;
  let out = '', m, line = 1, col = 1;
  const errLine = err?.line || 0;
  while ((m = re.exec(src))) {
    const t = m[0];
    let html;
    if (m[1]) html = `<span class="script-tk-c">${escHtml(t)}</span>`;
    else if (m[2]) html = `<span class="script-tk-s">${escHtml(t)}</span>`;
    else if (m[3]) html = `<span class="script-tk-n">${t}</span>`;
    else if (m[4]) html = KW.has(t) ? `<span class="script-tk-k">${t}</span>` : BUILTINS[t] ? `<span class="script-tk-f">${t}</span>` : BUILTIN_VARS[t] ? `<span class="script-tk-v">${t}</span>` : escHtml(t);
    else if (m[5]) html = '\n';
    else if (m[6]) html = `<span class="script-tk-o">${escHtml(t)}</span>`;
    else html = escHtml(t);
    if (errLine && line === errLine && err.col >= col && err.col < col + t.length && !m[5]) html = `<span class="script-err-mark">${html}</span>`;
    out += html;
    if (m[5]) { line++; col = 1; } else col += t.length;
  }
  return out + '\n';
}

export default {
  id: 'script',
  title: 'Script editor',
  area: 'bottom',
  icon: QI.script,
  mount(el, app) {
    el.classList.add('script-root', 'tvp');
    const draft = ls.get(DRAFT_KEY, null);
    let doc = draft?.doc || null;       // {id, name, visibility}
    let lastErr = null, lastRun = null, chartIndId = null, crossOff = null, crossCell = null;

    // definitions of scripts added to charts, so the workspace can restore them
    const onChart = ls.get(LS_KEY, {});
    const defCache = new Map();
    const resolver = (id) => {
      if (defCache.has(id)) return defCache.get(id);
      const src = onChart[id];
      if (!src) return null;
      try { const d = scriptToIndicatorDef(src, { id }); defCache.set(id, d); return d; } catch { return null; }
    };
    if (Array.isArray(app.defResolvers) && !app.defResolvers.includes(resolver)) app.defResolvers.push(resolver);
    // "My scripts" for the indicators dialog: saved scripts as defs with ids 'script:<docId>'
    const prevScriptDefs = app.scriptDefs;
    app.scriptDefs = () => [...defCache.entries()].filter(([k]) => k.startsWith('script:')).map(([, d]) => d);
    function cacheSaved(id, src, name) {
      const key = `script:${id}`;
      try { const d = scriptToIndicatorDef(src, { id: key }); if (name && d.name === 'My script') d.name = name; defCache.set(key, d); onChart[key] = src; ls.set(LS_KEY, onChart); } catch { /* script has errors: not listed */ }
    }
    (async () => {
      try {
        const list = await app.api.get('/api/docs/script');
        for (const d of list.slice(0, 50)) { try { const full = await app.api.get(`/api/docs/script/${d.id}`); cacheSaved(d.id, full.data?.source || '', d.name); } catch { /* skip */ } }
      } catch { /* not logged in or offline: list stays empty */ }
    })();

    // ---------------------------------------------------------------- editor DOM
    const ta = h('textarea', { class: 'script-ta', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off' });
    const pre = h('pre', { class: 'script-hl', 'aria-hidden': 'true' });
    const gutter = h('div', { class: 'script-gutter' });
    const pop = h('div', { class: 'script-ac', style: { display: 'none' } });
    const measure = h('span', { class: 'script-measure', text: 'MMMMMMMMMM' });
    const editor = h('div', { class: 'script-editor' }, gutter, h('div', { class: 'script-scroll' }, pre, ta, pop, measure));
    const errBar = h('div', { class: 'script-errbar', style: { display: 'none' } });
    const nameIn = h('input', { class: 'input script-name', placeholder: 'Script name' });
    const visSel = sel([['private', 'Private'], ['public', 'Public (source visible)'], ['protected', 'Protected (source hidden)']], doc?.visibility || 'private', { class: 'select', title: 'Visibility in the script library', onchange: () => setVisibility() });
    const exSel = sel([['', 'Examples...'], ...EXAMPLES.map((e, i) => [String(i), e.name])], '', { class: 'select', onchange: () => { const e = EXAMPLES[Number(exSel.value)]; exSel.value = ''; if (e) { setSource(e.source); nameIn.value = e.name; doc = null; validate(); } } });
    const btBtn = textBtn('Backtest', () => backtest(), { icon: TI.chart, title: 'Send strategy.entry / strategy.close signals to the Strategy tester' });
    const consoleEl = h('div', { class: 'script-console' });
    const inspEl = h('div', { class: 'script-insp' }, h('div', { class: 'muted', text: 'Run the script, then move the crosshair over the chart to inspect values at that bar.' }));
    const status = h('span', { class: 'tvp-note script-status' });

    const loadExample = (i) => { const e = EXAMPLES[i]; if (e) { setSource(e.source); nameIn.value = e.name; doc = null; refresh(); validate(); } };
    const rename = async () => {
      const inp = h('input', { class: 'input', value: nameIn.value, style: { width: '100%' } });
      const v = await app.modal({ title: 'Rename script', body: inp, buttons: [{ label: 'Cancel', value: null }, { label: 'OK', primary: true, value: () => inp.value.trim() }] });
      if (v) { nameIn.value = v; refresh(); }
    };
    const head = panelHead({
      title: 'Untitled script',
      menu: () => [
        { label: 'Rename...', onclick: () => rename() },
        'sep',
        { label: 'Open script...', onclick: () => openSaved() },
        { label: 'Save', hint: 'Ctrl+S', onclick: () => save(false) },
        { label: 'Save as...', onclick: () => save(true) },
        { label: 'Version history...', onclick: () => versions() },
        'sep',
        { section: 'Visibility' },
        ...[['private', 'Private'], ['public', 'Public (source visible)'], ['protected', 'Protected (source hidden)']].map(([v, l]) => ({ label: l, checked: visSel.value === v, onclick: () => { visSel.value = v; setVisibility(); } })),
        'sep',
        { section: 'Examples' },
        ...EXAMPLES.map((e, i) => ({ label: e.name, onclick: () => loadExample(i) })),
        'sep',
        { label: 'Script library...', onclick: () => library() },
        { label: 'Import .mws...', onclick: () => importFile() },
        { label: 'Export .mws', onclick: () => download(`${(nameIn.value || 'script').replace(/[^\w-]+/g, '_')}.mws`, ta.value, 'text/plain') },
      ],
      right: [status, h('span', { class: 'tvp-vsep' }),
        textBtn('Save', () => save(false), { icon: TI.save }),
        textBtn('Add to chart', () => addToChart(), { icon: TI.plus }),
        btBtn,
        h('button', { class: 'btn primary sm', html: `${QI.play}<span>Run</span>`, title: 'Validate and run in a sandboxed worker (Ctrl+Enter)', onclick: () => validate(true) })],
    });
    // console pane at the bottom (Pine-editor style): Console | Bar inspector, collapsible
    let consoleTab = 'console';
    const consoleBody = h('div', { class: 'script-cbody' });
    const drawConsole = () => put(consoleBody, consoleTab === 'console' ? consoleEl : inspEl);
    const ctabs = tvTabs([['console', 'Console'], ['inspector', 'Bar inspector']], consoleTab, (k) => { consoleTab = k; pane.classList.remove('collapsed'); drawConsole(); }, 'script-ctabs');
    const pane = h('div', { class: 'script-pane' });
    ctabs.extra(iconBtn(TI.collapse, 'Show / hide console', () => pane.classList.toggle('collapsed')));
    pane.append(ctabs, consoleBody);
    drawConsole();
    el.append(head, h('div', { class: 'script-main' }, h('div', { class: 'script-left' }, editor, errBar, pane)));

    let charW = 7.8, lineH = 18;
    const metrics = () => { const r = measure.getBoundingClientRect(); if (r.width) charW = r.width / 10; const lh = parseFloat(getComputedStyle(ta).lineHeight); if (lh) lineH = lh; };

    function setSource(s) { ta.value = s; refresh(); }
    function refresh() {
      pre.innerHTML = highlight(ta.value, lastErr);
      const n = ta.value.split('\n').length;
      let g = '';
      for (let i = 1; i <= n; i++) g += `<div class="${lastErr && lastErr.line === i ? 'script-gl err' : 'script-gl'}"${lastErr && lastErr.line === i ? ` title="${escHtml(lastErr.message)}"` : ''}>${i}</div>`;
      gutter.innerHTML = g;
      syncScroll();
      ls.set(DRAFT_KEY, { source: ta.value, name: nameIn.value, doc });
      head.setTitle((nameIn.value || 'Untitled script') + (doc ? '' : ' (unsaved)'));
    }
    function syncScroll() { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; }
    function showError(e) {
      lastErr = e && e.line ? { line: e.line, col: e.col, message: e.message } : null;
      if (e) { errBar.style.display = ''; errBar.textContent = e.line ? `Line ${e.line}, column ${e.col}: ${e.message}` : e.message; } else errBar.style.display = 'none';
      refresh();
    }

    // ---------------------------------------------------------------- autocomplete
    let acItems = [], acIdx = 0, acStart = 0;
    function wordBefore() {
      const pos = ta.selectionStart, txt = ta.value.slice(0, pos);
      const m = /[A-Za-z_][A-Za-z0-9_.]*$/.exec(txt);
      return m ? { word: m[0], start: pos - m[0].length } : { word: '', start: pos };
    }
    function userNames() {
      const set = new Set();
      for (const m of ta.value.matchAll(/^\s*(?:fn\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|:=|\()/gm)) set.add(m[1]);
      return [...set].filter((x) => !BUILTINS[x] && !KW.has(x)).map((x) => ({ name: x, kind: 'yours', doc: 'defined in this script' }));
    }
    function openAc(force) {
      const { word, start } = wordBefore();
      if (!force && word.length < 2) return closeAc();
      const w = word.toLowerCase();
      acItems = [...userNames(), ...NAMES].filter((x) => x.name.toLowerCase().startsWith(w) && x.name !== word).slice(0, 12);
      if (!acItems.length) return closeAc();
      acIdx = 0; acStart = start;
      const before = ta.value.slice(0, start), line = before.split('\n').length - 1, col = start - before.lastIndexOf('\n') - 1;
      metrics();
      pop.style.left = `${8 + col * charW - ta.scrollLeft}px`;
      pop.style.top = `${6 + (line + 1) * lineH - ta.scrollTop}px`;
      pop.style.display = '';
      drawAc();
    }
    function drawAc() {
      put(pop, ...acItems.map((it, k) => h('div', { class: 'script-ac-item' + (k === acIdx ? ' on' : ''), onmousedown: (e) => { e.preventDefault(); acIdx = k; acceptAc(); } }, h('b', { text: it.name }), h('span', { class: 'muted', text: ` ${it.kind}` }), it.doc ? h('div', { class: 'muted script-ac-doc', text: it.doc }) : null)));
    }
    function closeAc() { pop.style.display = 'none'; acItems = []; }
    function acceptAc() {
      const it = acItems[acIdx]; if (!it) return;
      const pos = ta.selectionStart;
      const fn = BUILTINS[it.name] ? '(' : '';
      ta.setRangeText(it.name + fn, acStart, pos, 'end');
      closeAc(); refresh();
    }

    ta.addEventListener('input', () => { refresh(); openAc(false); scheduleValidate(); });
    ta.addEventListener('scroll', syncScroll);
    ta.addEventListener('blur', () => setTimeout(closeAc, 150));
    ta.addEventListener('keydown', (e) => {
      if (pop.style.display !== 'none' && acItems.length) {
        if (e.key === 'ArrowDown') { e.preventDefault(); acIdx = (acIdx + 1) % acItems.length; return drawAc(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); acIdx = (acIdx - 1 + acItems.length) % acItems.length; return drawAc(); }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return acceptAc(); }
        if (e.key === 'Escape') { e.preventDefault(); return closeAc(); }
      }
      if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); return openAc(true); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return validate(true); }
      if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return save(false); }
      if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); return refresh(); }
      if (e.key === 'Enter') {
        const pos = ta.selectionStart, lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1, line = ta.value.slice(lineStart, pos);
        let ind = /^[ \t]*/.exec(line)[0];
        if (/=>\s*$/.test(line) || /^\s*(if\b|else\b)/.test(line)) ind += '    ';
        e.preventDefault(); ta.setRangeText('\n' + ind, pos, ta.selectionEnd, 'end'); refresh();
      }
    });
    nameIn.addEventListener('input', () => refresh());

    // ---------------------------------------------------------------- run / validate
    let vTimer = null;
    function scheduleValidate() { clearTimeout(vTimer); vTimer = setTimeout(() => validate(false), 700); }
    function chartBars() { const c = app.active(); return c?.feed?.bars?.time?.length ? c.feed.bars : null; }
    async function validate(explicit) {
      clearTimeout(vTimer);
      const bars = chartBars();
      const empty = { time: [], open: [], high: [], low: [], close: [], volume: [] };
      status.textContent = 'Running...';
      try {
        const r = await runInWorker(ta.value, bars || empty, {});
        lastRun = { ...r, barTimes: bars ? Float64Array.from(bars.time) : new Float64Array(0) };
        showError(null);
        status.textContent = `OK · ${r.bars} bars · ${r.ops.toLocaleString('en-IN')} ops · ${r.ms} ms${bars ? '' : ' · no chart data'}`;
        renderConsole(r, bars);
        btBtn.disabled = !r.strategy;
        attachCrosshair();
      } catch (e) {
        showError(e);
        status.textContent = e.timeout ? 'Stopped (time limit)' : 'Error';
        if (explicit) renderConsoleError(e);
      }
    }
    function renderConsole(r, bars) {
      const rows = [];
      if (!bars) rows.push(h('div', { class: 'muted', text: 'No chart data loaded: the script was checked on zero bars.' }));
      for (const l of r.logs) rows.push(h('div', { class: 'script-log' }, h('span', { class: 'muted', text: `line ${l.line}${l.label ? ` · ${l.label}` : ''}: ` }), h('span', { text: fmtVal(l.value) })));
      for (const a of r.alerts) rows.push(h('div', { class: 'script-log' }, h('span', { class: 'muted', text: `alert "${a.message}": ` }), h('span', { class: a.lastBar ? 'up' : '', text: a.lastBar ? 'TRUE on the last bar' : `false on the last bar (${a.bars.length} bars true)` })));
      if (r.strategy) {
        const c = (a) => a.reduce((s, x) => s + x, 0);
        rows.push(h('div', { class: 'script-log' }, h('span', { class: 'muted', text: 'strategy: ' }), `${c(r.strategy.entryLong)} long entry signals, ${c(r.strategy.entryShort)} short entry signals`));
      }
      rows.push(h('div', { class: 'muted script-log', text: `${r.plots.length} plot(s), ${r.markers.length} marker(s). Alerts are evaluated here only; background alerts support builder rules, not scripts.` }));
      put(consoleEl, ...rows);
    }
    function renderConsoleError(e) { put(consoleEl, h('div', { class: 'down', text: e.line ? `${e.line}:${e.col} ${e.message}` : e.message })); consoleTab = 'console'; ctabs.set('console'); pane.classList.remove('collapsed'); drawConsole(); }
    const fmtVal = (v) => (v == null ? 'na' : typeof v === 'number' ? (Number.isNaN(v) ? 'na' : fmt.num(v, Math.abs(v) >= 1000 ? 2 : 4)) : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}=${fmtVal(x)}`).join(', ') : String(v));

    function attachCrosshair() {
      const c = app.active();
      if (!c?.chart?.on || crossCell === c) return;
      if (crossOff) crossOff();
      crossCell = c;
      crossOff = c.chart.on('crosshair', (x) => inspect(x));
    }
    function inspect(x) {
      if (!lastRun || !x) return;
      const times = lastRun.barTimes;
      let i = -1;
      if (x.t != null) { let lo = 0, hi = times.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (times[m] < x.t) lo = m + 1; else if (times[m] > x.t) hi = m - 1; else { i = m; break; } } }
      if (i < 0) return;
      const rows = [h('div', { class: 'muted', text: `Bar ${i} · ${fmt.dt(times[i])} IST` })];
      for (const [k, v] of Object.entries(lastRun.vars)) rows.push(h('div', { class: 'script-log' }, h('span', { class: 'muted', text: `${k}: ` }), fmtVal(typeof v === 'number' ? v : v[i])));
      for (const p of lastRun.plots) rows.push(h('div', { class: 'script-log' }, h('span', { class: 'muted', text: `plot "${p.title}": ` }), fmtVal(p.values[i])));
      put(inspEl, ...rows);
    }

    // ---------------------------------------------------------------- chart / tester
    function addToChart(src = ta.value, name = nameIn.value) {
      let def;
      const useDoc = doc && src === ta.value;
      try { def = scriptToIndicatorDef(src, useDoc ? { id: `script:${doc.id}` } : {}); } catch (e) { showError(e); return app.toast('Fix the error first', 'error'); }
      if (name && !/^My script$/.test(name)) def.name = def.name === 'My script' ? name : def.name;
      onChart[def.id] = src; ls.set(LS_KEY, onChart); defCache.set(def.id, def);
      try { chartIndId = app.addChartIndicator(def, {}); app.toast(`${def.name} added to the chart`, 'ok'); } catch (e) { app.toast('Could not add: ' + e.message, 'error'); }
      return chartIndId;
    }
    function backtest() {
      let c;
      try { c = compileScript(ta.value); } catch (e) { return showError(e); }
      if (!c.hasStrategy) return app.toast('Add strategy.entry(...) to the script to backtest it', 'warn');
      bus.send({ kind: 'script', name: c.meta.name || nameIn.value, source: ta.value, inputs: {} });
      if (!openPanel(app, 'tester')) app.toast('Sent. Open the Strategy tester tab.', 'info');
    }

    // ---------------------------------------------------------------- docs
    function description() { const m = /^\/\/@description\s+(.*)$/m.exec(ta.value); return m ? m[1].trim() : ''; }
    async function save(asNew) {
      let name = nameIn.value.trim() || 'My script';
      if (asNew) {
        const inp = h('input', { class: 'input', value: name + ' copy', style: { width: '100%' } });
        const v = await app.modal({ title: 'Save script as', body: inp, buttons: [{ label: 'Cancel', value: null }, { label: 'Save', primary: true, value: () => inp.value.trim() }] });
        if (!v) return;
        name = v; nameIn.value = v;
      }
      const data = { source: ta.value, description: description(), language: 'mws-script' };
      try {
        if (doc && !asNew) await app.api.put(`/api/docs/script/${doc.id}`, { name, data, visibility: visSel.value });
        else doc = { id: (await app.api.post('/api/docs/script', { name, data, visibility: visSel.value })).id, name, visibility: visSel.value };
        doc.name = name; refresh();
        cacheSaved(doc.id, ta.value, name);
        app.toast('Script saved', 'ok');
      } catch (e) { app.toast('Save failed: ' + e.message, 'error'); }
    }
    async function setVisibility() {
      if (!doc) return app.toast('Visibility applies when you save', 'info');
      try { await app.api.put(`/api/docs/script/${doc.id}`, { visibility: visSel.value }); doc.visibility = visSel.value; app.toast(`Visibility: ${visSel.value}`, 'ok'); refresh(); } catch (e) { app.toast('Failed: ' + e.message, 'error'); }
    }
    async function openSaved() {
      let list;
      try { list = await app.api.get('/api/docs/script'); } catch (e) { return app.toast('Could not list scripts: ' + e.message, 'error'); }
      if (!list.length) return app.toast('No saved scripts yet', 'info');
      const pick = sel(list.map((d) => [d.id, `${d.name} (${d.visibility}, v${d.version})`]), list[0].id, { class: 'select', style: { width: '100%' } });
      const id = await app.modal({ title: 'Open script', body: pick, buttons: [{ label: 'Cancel', value: null }, { label: 'Open', primary: true, value: () => pick.value }] });
      if (!id) return;
      try { const d = await app.api.get(`/api/docs/script/${id}`); doc = { id: d.id, name: d.name, visibility: d.visibility }; nameIn.value = d.name; visSel.value = d.visibility; setSource(d.data?.source || ''); validate(false); } catch (e) { app.toast('Open failed: ' + e.message, 'error'); }
    }
    async function versions() {
      if (!doc) return app.toast('Save the script first; versions are kept on every save', 'info');
      let list;
      try { list = await app.api.get(`/api/docs/script/${doc.id}/versions`); } catch (e) { return app.toast('Could not load versions: ' + e.message, 'error'); }
      if (!list.length) return app.toast('No earlier versions yet', 'info');
      const parsed = list.map((v) => { let d = v.data; try { d = typeof d === 'string' ? JSON.parse(d) : d; } catch { d = {}; } return { ...v, source: d?.source || '' }; });
      const preview = h('pre', { class: 'script-vprev' });
      const pick = sel(parsed.map((v, k) => [String(k), `v${v.version} · saved ${fmt.dt(v.saved)} IST`]), '0', { class: 'select', style: { width: '100%' }, onchange: () => { preview.textContent = parsed[Number(pick.value)].source; } });
      preview.textContent = parsed[0].source;
      const k = await app.modal({ title: 'Version history', wide: true, body: h('div', { class: 'col' }, pick, preview), buttons: [{ label: 'Close', value: null }, { label: 'Restore into editor', primary: true, value: () => pick.value }] });
      if (k == null) return;
      setSource(parsed[Number(k)].source); validate(false); app.toast('Version restored into the editor (save to keep it)', 'ok');
    }
    async function library() {
      let rows;
      try { rows = await app.api.get('/api/library/scripts'); } catch (e) { return app.toast('Library unavailable: ' + e.message, 'error'); }
      const list = h('div', { class: 'script-lib' });
      const body = h('div', { class: 'col' }, h('div', { class: 'muted', text: 'Public and protected scripts shared by MWS Charts users. Protected scripts can be added to a chart but their source stays hidden.' }), list);
      let close = null;
      if (!rows.length) list.append(h('div', { class: 'empty', text: 'No public scripts yet.' }));
      for (const r of rows) {
        list.append(h('div', { class: 'script-lib-row row' },
          h('div', { class: 'grow' }, h('b', { text: r.name }), ' ', h('span', { class: 'chip', text: r.visibility }), h('div', { class: 'muted', text: `${r.author || 'unknown'} · updated ${fmt.dt(r.updated)} IST${r.description ? ' · ' + r.description : ''}` })),
          h('button', { class: 'btn sm primary', text: 'Use', onclick: async () => {
            try {
              const u = await app.api.get(`/api/library/scripts/${r.id}/use`);
              if (u.protected) { addToChart(u.source, u.name); }
              else { doc = null; nameIn.value = u.name; visSel.value = 'private'; setSource(u.source); validate(false); app.toast('Loaded into the editor (save to keep your own copy)', 'ok'); }
              close?.(null);
            } catch (e) { app.toast('Could not use script: ' + e.message, 'error'); }
          } })));
      }
      await app.modal({ title: 'Script library', wide: true, body, buttons: [{ label: 'Close', value: null }], onOpen: (_m, done) => { close = done; } });
    }
    async function importFile() {
      const f = await pickFile('.mws,.txt,text/plain');
      if (!f) return;
      if (f.error) return app.toast(f.error, 'error');
      doc = null; nameIn.value = f.name.replace(/\.(mws|txt)$/i, ''); setSource(f.text); validate(false);
    }

    // initial content
    if (draft?.source) { nameIn.value = draft.name || ''; setSource(draft.source); } else { nameIn.value = EXAMPLES[0].name; setSource(EXAMPLES[0].source); }

    return {
      show() { metrics(); refresh(); validate(false); },
      hide() { clearTimeout(vTimer); closeAc(); },
      destroy() { if (crossOff) crossOff(); app.scriptDefs = prevScriptDefs; const i = app.defResolvers?.indexOf(resolver); if (i >= 0) app.defResolvers.splice(i, 1); },
    };
  },
};
