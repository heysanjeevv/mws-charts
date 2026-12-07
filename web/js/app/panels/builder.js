// Strategy builder: a visual, no-code editor for the shared strategy-rule format (same format the server
// evaluates for strategy alerts). Separate trees for entry/exit long/short, risk settings, multi-timeframe
// conditions (a higher-tf value is only used once that higher-tf bar has closed), and hand-off to the tester.
import { h, put, sel, numIn, download, pickFile, QI, panelHead, tvTabs, textBtn, TI } from '../../quant/ui.js';
import { OPERANDS, OPS, RULE_SOURCES, countConditions, describeRule, cleanRule, evalRule, toF64Bars } from '../../quant/rules.js';
import { SIDES, emptyStrategy, exampleStrategy, normaliseStrategy, exportable, strategyTimeframes, direction, summary } from '../../quant/strategy.js';
import { higherTfs, loadHtf, realign } from '../../quant/mtf.js';
import { bus, openPanel } from '../../quant/bus.js';
import { hashStr } from '../../quant/script/interp.js';

const OP_LABEL = { '>': '>', '<': '<', '>=': '>=', '<=': '<=', crosses_above: 'crosses above', crosses_below: 'crosses below' };
const OPERAND_ORDER = ['close', 'open', 'high', 'low', 'volume', 'hl2', 'hlc3', 'sma', 'ema', 'rsi', 'macd', 'macd_signal', 'macd_hist', 'adx', 'plus_di', 'minus_di', 'supertrend', 'supertrend_dir', 'atr', 'vwap', 'volume_sma'];

function defaultOperand(name) {
  if (name === '__num') return 0;
  const d = OPERANDS[name];
  const params = {};
  for (const p of d.params) if (p.type !== 'source') params[p.key] = p.default;
  return Object.keys(params).length ? { ind: name, params } : { ind: name };
}

export default {
  id: 'builder',
  title: 'Strategy builder',
  area: 'bottom',
  icon: QI.builder,
  mount(el, app) {
    let S = emptyStrategy();
    let docId = null;
    let tab = 'entryLong';
    let signalsInd = null;
    el.classList.add('builder-root', 'tvp');

    const nameIn = h('input', { class: 'input builder-name', value: S.name, placeholder: 'Strategy name', title: 'Strategy name', oninput: () => { S.name = nameIn.value; } });
    const tfInfo = h('span', { class: 'tvp-chip builder-tf' });
    const alertBtn = textBtn('Create alert', () => createAlert(), { title: 'Background strategy alert evaluated by the server on each closed bar' });
    const alertNote = h('div', { class: 'tvp-line builder-note' });
    const tabs = tvTabs([], tab, (k) => { tab = k; render(); }, 'builder-tabs');
    const body = h('div', { class: 'builder-body' });
    const sum = h('div', { class: 'builder-summary' });
    const loadExample = () => { S = exampleStrategy(); docId = null; nameIn.value = S.name; tab = 'entryLong'; render(); app.toast('Example loaded', 'ok'); };

    const bar = panelHead({
      title: 'Strategy builder',
      menu: () => [
        { label: 'New strategy', onclick: () => { S = emptyStrategy(); docId = null; nameIn.value = S.name; render(); } },
        { label: 'Open saved strategy...', onclick: () => load() },
        { label: 'Save', onclick: () => save() },
        'sep',
        { label: 'Load example', title: 'RSI crosses above 50 AND EMA 9 > EMA 21 AND volume > 20-period average volume -> buy', onclick: () => loadExample() },
        'sep',
        { label: 'Import JSON...', onclick: () => importJson() },
        { label: 'Export JSON', onclick: () => download(`${(S.name || 'strategy').replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(exportable(S, cell()?.tf), null, 2), 'application/json') },
      ],
      left: [h('span', { class: 'tvp-vsep' }), nameIn, tfInfo],
      right: [
        textBtn('Save', () => save(), { icon: TI.save }),
        textBtn('Show signals on chart', () => showSignals(), { icon: TI.chart }),
        alertBtn,
        h('button', { class: 'btn primary sm', html: `${QI.play}<span>Backtest</span>`, title: 'Send to the Strategy tester', onclick: () => backtest() }),
      ],
    });
    bar.classList.add('builder-bar');
    el.append(bar, alertNote, tabs, h('div', { class: 'builder-main' }, body, sum));

    const cell = () => app.active();

    function render() {
      const c = cell();
      tfInfo.textContent = c ? `${c.ins?.display || c.ins?.symbol || ''} · ${c.tf}` : 'No chart';
      tabs.set(tab);
      tabs.items([...SIDES.map(([k, label]) => [k, label, countConditions(S[k]) || '']), ['risk', 'Risk & sizing']]);
      put(body, tab === 'risk' ? riskForm() : groupEl(S[tab], null, 0));
      renderSummary();
    }

    function renderSummary() {
      const tfs = strategyTimeframes(S);
      const lines = summary(S);
      put(sum, 
        h('div', { class: 'builder-sumtitle', text: 'Summary' }),
        lines.length ? h('div', {}, lines.map((l) => h('div', { class: 'builder-sumline', text: l }))) : h('div', { class: 'muted', text: 'No conditions yet. Add conditions or click Load example.' }),
        h('div', { class: 'muted builder-sumline', text: `Direction: ${direction(S)} · Stop: ${riskText(S.stop, 'stop')} · Target: ${riskText(S.target, 'target')} · Trailing: ${riskText(S.trail, 'trail')}${S.timeExit ? ` · Time exit: ${S.timeExit} bars` : ''}` }),
        h('div', { class: 'muted builder-sumline', text: 'Signals are evaluated on bar close; orders fill at the next bar open in the tester.' }),
        tfs.length ? h('div', { class: 'muted builder-sumline', text: `Higher timeframes used: ${tfs.join(', ')} (a value is used only after that bar has closed).` }) : null,
      );
      const c = cell();
      let why = '';
      if (tfs.length) why = 'Alerts: the server evaluates single-timeframe rules only, so a strategy with higher-timeframe conditions cannot become a background alert. Remove the timeframe tags to enable it.';
      else if (!countConditions(S.entryLong) && !countConditions(S.entryShort)) why = 'Alerts: add an entry condition first.';
      else if (c && /s$/.test(c.tf)) why = 'Alerts: second-based timeframes are built from live ticks only and are not supported for background alerts.';
      alertBtn.disabled = !!why;
      alertNote.textContent = why;
      alertNote.style.display = why ? '' : 'none';
    }

    function riskText(r, kind) {
      if (!r || r.type === 'none') return 'none';
      if (r.type === 'pct') return `${r.value}%`;
      if (r.type === 'atr') return `${r.value} x ATR(${r.atrLength || 14})`;
      if (r.type === 'r') return `${r.value} R`;
      return kind;
    }

    // ---------------------------------------------------------------- tree editor
    function groupEl(node, parent, depth) {
      const isAll = Array.isArray(node.all);
      const items = isAll ? node.all : node.any;
      const mode = sel([['all', 'ALL of (AND)'], ['any', 'ANY of (OR)']], isAll ? 'all' : 'any', {
        onchange: () => { const arr = node.all || node.any; delete node.all; delete node.any; node[mode.value] = arr; render(); },
      });
      const head = h('div', { class: 'row builder-ghead' }, mode,
        h('button', { class: 'btn sm', html: `${QI.plus}<span>Condition</span>`, onclick: () => { items.push({ left: defaultOperand('close'), op: '>', right: defaultOperand('ema') }); render(); } }),
        depth < 4 ? h('button', { class: 'btn sm', html: `${QI.plus}<span>Group</span>`, onclick: () => { items.push({ any: [] }); render(); } }) : null,
        h('span', { class: 'grow' }),
        parent ? moveBtns(parent, node) : null,
        parent ? h('button', { class: 'btn sm builder-x', title: 'Remove group', html: QI.x, onclick: () => { parent.splice(parent.indexOf(node), 1); render(); } }) : null,
      );
      const kids = items.map((k) => (Array.isArray(k.all) || Array.isArray(k.any) ? groupEl(k, items, depth + 1) : k.not ? notEl(k, items) : condEl(k, items)));
      return h('div', { class: 'builder-group' + (depth ? ' nested' : '') }, head, kids.length ? h('div', { class: 'builder-kids' }, kids) : h('div', { class: 'muted builder-empty', text: depth ? 'Empty group (ignored as true for ALL, false for ANY).' : 'No conditions. This side produces no signals.' }));
    }

    function notEl(node, parent) {
      return h('div', { class: 'builder-cond' }, h('span', { class: 'chip', text: 'NOT' }), h('span', { text: describeRule(node.not) }), h('span', { class: 'grow' }), moveBtns(parent, node), h('button', { class: 'btn sm builder-x', html: QI.x, onclick: () => { parent.splice(parent.indexOf(node), 1); render(); } }));
    }

    function moveBtns(arr, node) {
      const mv = (d) => { const i = arr.indexOf(node), j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; render(); };
      return [h('button', { class: 'btn sm builder-mv', title: 'Move up', html: QI.up, onclick: () => mv(-1) }), h('button', { class: 'btn sm builder-mv', title: 'Move down', html: QI.down, onclick: () => mv(1) })];
    }

    function condEl(node, parent) {
      const c = cell();
      const tfs = c ? higherTfs(c.tf) : [];
      const tfSel = sel([['', 'Chart TF'], ...tfs.map((t) => [t, t])], node.tf || '', { class: 'select builder-tfsel', title: 'Timeframe of this condition (higher timeframes use only closed bars)', onchange: () => { if (tfSel.value) node.tf = tfSel.value; else delete node.tf; renderSummary(); } });
      if (node.tf && !tfs.includes(node.tf)) tfSel.append(h('option', { value: node.tf, text: node.tf })), tfSel.value = node.tf;
      const opSel = sel(OPS.map((o) => [o, OP_LABEL[o]]), node.op, { class: 'select builder-op', onchange: () => { node.op = opSel.value; renderSummary(); } });
      const row = h('div', { class: 'builder-cond row' }, tfSel, operandEl(node, 'left'), opSel, operandEl(node, 'right'), h('span', { class: 'grow' }), moveBtns(parent, node),
        h('button', { class: 'btn sm builder-x', title: 'Remove condition', html: QI.x, onclick: () => { parent.splice(parent.indexOf(node), 1); render(); } }));
      row.draggable = true;
      row.addEventListener('dragstart', (e) => { dragging = { arr: parent, node }; e.dataTransfer.effectAllowed = 'move'; row.classList.add('dragging'); });
      row.addEventListener('dragend', () => { row.classList.remove('dragging'); dragging = null; });
      row.addEventListener('dragover', (e) => { if (dragging && dragging.arr === parent) e.preventDefault(); });
      row.addEventListener('drop', (e) => { e.preventDefault(); if (!dragging || dragging.arr !== parent || dragging.node === node) return; const i = parent.indexOf(dragging.node); parent.splice(i, 1); parent.splice(parent.indexOf(node), 0, dragging.node); render(); });
      return row;
    }
    let dragging = null;

    function operandEl(node, side) {
      const v = node[side];
      const isNum = typeof v === 'number';
      const name = isNum ? '__num' : v.ind || v.name;
      const pick = sel([['__num', 'Number'], ...OPERAND_ORDER.map((k) => [k, OPERANDS[k].label])], name, { class: 'select builder-ind', onchange: () => { node[side] = defaultOperand(pick.value); render(); } });
      const wrap = h('span', { class: 'builder-operand row' }, pick);
      if (isNum) {
        const inp = numIn(v, { class: 'input builder-num', oninput: () => { const x = Number(inp.value); if (Number.isFinite(x)) { node[side] = x; renderSummary(); } } });
        wrap.append(inp);
        return wrap;
      }
      const def = OPERANDS[name];
      if (!def) { wrap.append(h('span', { class: 'down', text: `unknown "${name}"` })); return wrap; }
      v.params = v.params || {};
      for (const p of def.params) {
        if (p.type === 'source') {
          const s = sel(RULE_SOURCES, v.params.source || 'close', { class: 'select builder-src', title: 'Source', onchange: () => { if (s.value === 'close') delete v.params.source; else v.params.source = s.value; renderSummary(); } });
          wrap.append(s);
        } else {
          const inp = numIn(v.params[p.key] ?? p.default, { class: 'input builder-param', title: p.label, placeholder: p.label, oninput: () => { const x = Number(inp.value); if (Number.isFinite(x) && x > 0) { v.params[p.key] = x; renderSummary(); } } });
          wrap.append(h('label', { class: 'builder-plabel', text: p.label }), inp);
        }
      }
      if (!Object.keys(v.params).length) delete v.params;
      const m = numIn(v.mult ?? '', { class: 'input builder-mult', placeholder: 'x1', title: 'Multiplier (e.g. 1.5 x volume SMA)', oninput: () => { const x = Number(m.value); if (m.value === '' || x === 1) delete v.mult; else if (Number.isFinite(x) && x !== 0) v.mult = x; renderSummary(); } });
      wrap.append(h('label', { class: 'builder-plabel', text: 'x' }), m);
      return wrap;
    }

    // ---------------------------------------------------------------- risk form
    function riskForm() {
      const rRow = (label, obj, types, withAtr) => {
        const t = sel(types, obj.type, { onchange: () => { obj.type = t.value; render(); } });
        const v = numIn(obj.value, { class: 'input builder-param', oninput: () => { const x = Number(v.value); if (Number.isFinite(x) && x >= 0) { obj.value = x; renderSummary(); } } });
        const a = numIn(obj.atrLength ?? 14, { class: 'input builder-param', title: 'ATR length', oninput: () => { const x = Math.round(Number(a.value)); if (x >= 1) { obj.atrLength = x; renderSummary(); } } });
        return h('div', { class: 'row builder-rrow' }, h('label', { class: 'builder-rlabel', text: label }), t, obj.type !== 'none' ? v : null, withAtr && obj.type === 'atr' ? [h('span', { class: 'muted', text: 'ATR len' }), a] : null);
      };
      const sz = S.sizing;
      const mode = sel([['fixed_qty', 'Fixed quantity'], ['pct_equity', '% of equity'], ['risk', 'Fixed ₹ risk per trade (uses stop)']], sz.mode, { onchange: () => { sz.mode = mode.value; render(); } });
      const key = sz.mode === 'fixed_qty' ? 'qty' : sz.mode === 'pct_equity' ? 'pct' : 'risk';
      const val = numIn(sz[key], { class: 'input builder-param', oninput: () => { const x = Number(val.value); if (Number.isFinite(x) && x > 0) { sz[key] = x; renderSummary(); } } });
      const te = numIn(S.timeExit || 0, { class: 'input builder-param', oninput: () => { const x = Math.max(0, Math.round(Number(te.value) || 0)); S.timeExit = x; renderSummary(); } });
      return h('div', { class: 'builder-risk' },
        rRow('Stop loss', S.stop, [['none', 'None'], ['pct', '% from entry'], ['atr', 'ATR multiple']], true),
        rRow('Target', S.target, [['none', 'None'], ['pct', '% from entry'], ['r', 'R multiple (needs stop)']], false),
        rRow('Trailing stop', S.trail, [['none', 'None'], ['pct', '% from close'], ['atr', 'ATR multiple']], true),
        h('div', { class: 'row builder-rrow' }, h('label', { class: 'builder-rlabel', text: 'Time exit (bars, 0 = off)' }), te),
        h('div', { class: 'row builder-rrow' }, h('label', { class: 'builder-rlabel', text: 'Position sizing' }), mode, val, h('span', { class: 'muted', text: sz.mode === 'fixed_qty' ? 'units (rounded down to the lot size for F&O)' : sz.mode === 'pct_equity' ? '% of current equity' : '₹ lost if the stop is hit (before costs)' })),
        h('div', { class: 'muted builder-note', text: 'Capital, costs, slippage, product (intraday/delivery) and date range are set in the Strategy tester.' }),
      );
    }

    // ---------------------------------------------------------------- actions
    function hasEntries() { return countConditions(S.entryLong) > 0 || countConditions(S.entryShort) > 0; }

    function backtest() {
      if (!hasEntries()) return app.toast('Add at least one entry condition first', 'warn');
      bus.send({ kind: 'rules', name: S.name, strategy: JSON.parse(JSON.stringify(S)) });
      if (!openPanel(app, 'tester')) app.toast('Strategy sent. Open the Strategy tester tab to run it.', 'info');
    }

    async function showSignals() {
      const c = cell();
      if (!c || !c.feed?.bars?.time?.length) return app.toast('No chart data loaded', 'warn');
      if (!hasEntries() && !countConditions(S.exitLong) && !countConditions(S.exitShort)) return app.toast('No conditions to show', 'warn');
      const snap = JSON.parse(JSON.stringify(S));
      const tfs = strategyTimeframes(snap);
      let htf = {};
      if (tfs.length) {
        try { htf = await loadHtf(app, c.ins.key, c.tf, c.feed.bars, tfs); } catch (e) { return app.toast(e.message, 'error'); }
      }
      const baseTf = c.tf;
      const def = {
        id: 'strategy_signals_' + hashStr(JSON.stringify(exportable(snap)) + baseTf), name: `Signals: ${snap.name}`, short: 'Signals', overlay: true,
        inputs: [], plots: [],
        notes: 'Raw rule signals evaluated on each bar close (L = entry long, S = entry short, xL / xS = exit). Not trades: see the Strategy tester for fills.',
        calc(bars) {
          const b = toF64Bars(bars), n = b.close.length;
          const opts = tfs.length ? { htf: realign(htf, b.time, baseTf), cache: new Map() } : { cache: new Map() };
          const ev = (node) => (countConditions(node) ? evalRule(node, b, opts) : new Uint8Array(n));
          const eL = ev(snap.entryLong), xL = ev(snap.exitLong), eS = ev(snap.entryShort), xS = ev(snap.exitShort);
          const markers = [];
          for (let i = 0; i < n; i++) {
            if (eL[i]) markers.push({ i, price: b.low[i], kind: 'buy', text: 'L' });
            if (eS[i]) markers.push({ i, price: b.high[i], kind: 'sell', text: 'S' });
            if (xL[i]) markers.push({ i, price: b.high[i], kind: 'sell', text: 'xL', color: '#8a8f98' });
            if (xS[i]) markers.push({ i, price: b.low[i], kind: 'buy', text: 'xS', color: '#8a8f98' });
          }
          return { plots: {}, markers };
        },
      };
      if (signalsInd) { try { app.removeChartIndicator(signalsInd); } catch { /* chart may have changed */ } }
      try { signalsInd = app.addChartIndicator(def, {}); app.toast('Signals added to the chart', 'ok'); } catch (e) { app.toast('Could not add signals: ' + e.message, 'error'); }
    }

    async function createAlert() {
      const c = cell();
      if (!c) return app.toast('No active chart', 'warn');
      const useShort = !countConditions(S.entryLong) && countConditions(S.entryShort);
      const rule = cleanRule(useShort ? S.entryShort : S.entryLong, c.tf);
      const ok = await app.modal({
        title: 'Create strategy alert',
        body: h('div', { class: 'col' },
          h('div', { text: `${c.ins.display || c.ins.symbol} · ${c.tf}` }),
          h('div', { class: 'muted', text: `${useShort ? 'Entry short' : 'Entry long'}: ${describeRule(rule)}` }),
          h('div', { class: 'muted', text: 'The server evaluates this rule on each closed bar, even when the browser is closed, and notifies you in the app and browser.' })),
        buttons: [{ label: 'Cancel', value: null }, { label: 'Create alert', primary: true, value: true }],
      });
      if (!ok) return;
      try {
        await app.api.post('/api/alerts', { kind: 'strategy', key: c.ins.key, params: { tf: c.tf, entry: rule }, channels: ['app', 'browser'], repeat: 'every', message: `${S.name}: ${useShort ? 'entry short' : 'entry long'}` });
        app.toast('Strategy alert created', 'ok');
      } catch (e) { app.toast('Alert failed: ' + e.message, 'error'); }
    }

    async function save() {
      const data = exportable(S, null);
      try {
        if (docId) await app.api.put(`/api/docs/strategy/${docId}`, { name: S.name, data });
        else docId = (await app.api.post('/api/docs/strategy', { name: S.name, data })).id;
        app.toast('Strategy saved', 'ok');
      } catch (e) { app.toast('Save failed: ' + e.message, 'error'); }
    }

    async function load() {
      let list;
      try { list = await app.api.get('/api/docs/strategy'); } catch (e) { return app.toast('Could not list strategies: ' + e.message, 'error'); }
      if (!list.length) return app.toast('No saved strategies yet', 'info');
      const pickEl = sel(list.map((d) => [d.id, `${d.name} (v${d.version})`]), list[0].id, { class: 'select', style: { width: '100%' } });
      const id = await app.modal({ title: 'Load strategy', body: pickEl, buttons: [{ label: 'Cancel', value: null }, { label: 'Load', primary: true, value: () => pickEl.value }] });
      if (!id) return;
      try {
        const d = await app.api.get(`/api/docs/strategy/${id}`);
        S = normaliseStrategy({ ...d.data, name: d.name });
        docId = d.id; nameIn.value = S.name; tab = 'entryLong'; render();
      } catch (e) { app.toast('Load failed: ' + e.message, 'error'); }
    }

    async function importJson() {
      const f = await pickFile('.json,application/json');
      if (!f) return;
      if (f.error) return app.toast(f.error, 'error');
      try { S = normaliseStrategy(JSON.parse(f.text)); docId = null; nameIn.value = S.name; tab = 'entryLong'; render(); app.toast('Strategy imported', 'ok'); } catch (e) { app.toast('Import failed: ' + e.message, 'error'); }
    }

    const offs = [app.on?.('symbol', () => render()), app.on?.('active', () => render())].filter(Boolean);
    render();
    return {
      show() { render(); },
      hide() {},
      destroy() { offs.forEach((f) => f()); },
    };
  },
};
