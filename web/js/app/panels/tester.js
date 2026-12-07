// Strategy tester: runs the event-driven backtester (quant/backtest.js) on the active chart's real bars.
// Signals on bar close, fills at the next bar open; stop-first when stop and target share a bar; Indian
// charges per leg. Optional PAPER trading of the strategy while this panel is open (virtual money only).
import { h, put, sel, numIn, download, fmt, MONTHS, drawEquity, QI, panelHead, tvTabs, textBtn, iconBtn, metric, TI } from '../../quant/ui.js';
import { runBacktest, strategySignals, tradesToCsv } from '../../quant/backtest.js';
import { segmentFor } from '../../quant/charges.js';
import { countConditions, toF64Bars, atr as atrSeries } from '../../quant/rules.js';
import { normaliseStrategy, strategyTimeframes, direction, summary } from '../../quant/strategy.js';
import { loadHtf } from '../../quant/mtf.js';
import { bus } from '../../quant/bus.js';
import { runSync } from '../../quant/script/client.js';
import { hashStr } from '../../quant/script/interp.js';

const IST = 19800;
const dateToTs = (s, end = false) => { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 1000 - IST + (end ? 86399 : 0); };

export default {
  id: 'tester',
  title: 'Strategy tester',
  area: 'bottom',
  icon: QI.tester,
  mount(el, app) {
    el.classList.add('tester-root', 'tvp');
    let src = bus.strategy;     // {kind:'rules', name, strategy} | {kind:'script', name, source, inputs}
    let last = null;            // last backtest result
    let lastCtx = null;         // {cell, bars}
    let tradesInd = null;
    let visible = false;
    let paper = null;           // paper-trading state while enabled
    let lastCfg = null;
    let view = 'overview';      // overview | summary | trades | monthly | props

    // ---------------------------------------------------------------- controls
    const srcName = h('div', { class: 'tester-src-name' });
    const srcDesc = h('div', { class: 'tester-src-desc muted' });
    const capital = numIn(100000, { class: 'input tester-in' });
    const sizeMode = sel([['fixed_qty', 'Fixed qty'], ['pct_equity', '% of equity'], ['risk', '₹ risk / trade']], 'fixed_qty', { class: 'select tester-in' });
    const sizeVal = numIn(1, { class: 'input tester-in' });
    const dirSel = sel([['auto', 'Auto'], ['long', 'Long only'], ['short', 'Short only'], ['both', 'Long + short']], 'auto', { class: 'select tester-in' });
    const costs = h('input', { type: 'checkbox', checked: true });
    const slip = numIn(5, { class: 'input tester-in', title: 'Adverse slippage per fill in basis points (1 bp = 0.01%)' });
    const product = sel([['intraday', 'Intraday (MIS)'], ['delivery', 'Delivery / carry (CNC / NRML)']], 'intraday', { class: 'select tester-in' });
    const sqOff = h('input', { class: 'input tester-in', type: 'time', value: '15:15' });
    const sqOn = h('input', { type: 'checkbox', checked: true });
    const from = h('input', { class: 'input tester-in', type: 'date' });
    const to = h('input', { class: 'input tester-in', type: 'date' });
    const dropLast = h('input', { type: 'checkbox', checked: true });
    const stopT = sel([['none', 'None'], ['pct', '%'], ['atr', 'ATR x']], 'none', { class: 'select tester-in' });
    const stopV = numIn(2, { class: 'input tester-in' });
    const tgtT = sel([['none', 'None'], ['pct', '%'], ['r', 'R x']], 'none', { class: 'select tester-in' });
    const tgtV = numIn(2, { class: 'input tester-in' });
    const trT = sel([['none', 'None'], ['pct', '%'], ['atr', 'ATR x']], 'none', { class: 'select tester-in' });
    const trV = numIn(2, { class: 'input tester-in' });
    const timeEx = numIn(0, { class: 'input tester-in', title: 'Exit after N bars (0 = off)' });
    const status = h('div', { class: 'tvp-line tester-status' });
    const runBtn = h('button', { class: 'btn primary sm', html: `${QI.play}<span>Run backtest</span>`, onclick: () => run() });

    const field = (label, ...ctl) => h('label', { class: 'tester-field' }, h('span', { class: 'muted', text: label }), h('span', { class: 'row' }, ...ctl));
    const settings = h('div', { class: 'tester-settings' },
      field('Capital ₹', capital), field('Sizing', sizeMode, sizeVal), field('Direction', dirSel),
      field('Stop', stopT, stopV), field('Target', tgtT, tgtV), field('Trailing', trT, trV), field('Time exit', timeEx),
      field('Product', product), field('Square-off (IST)', sqOn, sqOff), field('Costs', h('span', { class: 'row' }, costs, h('span', { text: 'Indian charges' }))),
      field('Slippage bps', slip), field('From', from), field('To', to),
      field('Last bar', h('span', { class: 'row' }, dropLast, h('span', { text: 'exclude (may be unfinished)' }))),
    );
    const paperChk = h('input', { type: 'checkbox', onchange: () => togglePaper(paperChk.checked) });
    const paperStatus = h('div', { class: 'tester-paper-status muted' });
    const paperBox = h('div', { class: 'tester-paper' },
      h('label', { class: 'row' }, paperChk, h('span', { class: 'chip tester-paper-chip', text: 'PAPER' }), h('b', { text: 'Paper trade this strategy' })),
      h('div', { class: 'muted', text: 'Virtual money only (paper account, never a broker). Runs only while this panel is open: on each closed bar of the active chart it evaluates the strategy and places paper MARKET orders with a duplicate-protected client id.' }),
      paperStatus);

    const viewBody = h('div', { class: 'tvp-body tester-view' });
    const tabs = tvTabs([['overview', 'Overview'], ['summary', 'Performance Summary'], ['trades', 'List of Trades'], ['monthly', 'Monthly returns'], ['props', 'Properties']], view, (k) => { view = k; drawView(); });
    const plotBtn = textBtn('Plot trades on chart', () => plotTrades(), { icon: TI.chart });
    const csvBtn = iconBtn(TI.download, 'Export trades CSV', () => exportCsv());
    const head = panelHead({
      title: 'Strategy Tester',
      menu: () => [
        { label: 'Load saved strategy...', onclick: () => loadSaved() },
        { label: 'Run backtest', disabled: !src, onclick: () => run() },
        'sep',
        { label: 'Plot trades on chart', disabled: !last, onclick: () => plotTrades() },
        { label: 'Export trades CSV', disabled: !last, onclick: () => exportCsv() },
        'sep',
        { label: 'Properties', onclick: () => { view = 'props'; drawView(); } },
      ],
      left: [h('span', { class: 'tvp-vsep' }), srcName],
      right: [plotBtn, csvBtn, runBtn],
    });
    el.append(head, tabs, status, viewBody);
    const exportCsv = () => { if (last) download(`backtest_${(src?.name || 'strategy').replace(/[^\w-]+/g, '_')}.csv`, tradesToCsv(last.trades)); };
    const syncBtns = () => { plotBtn.disabled = !last; csvBtn.disabled = !last; };
    syncBtns();

    // ---------------------------------------------------------------- source
    function setSource(s, autoRun = false) {
      src = s;
      if (!s) { put(srcName, h('span', { class: 'tvp-note', text: 'No strategy selected' })); srcDesc.textContent = ''; if (view === 'props') drawView(); return; }
      put(srcName, h('span', { class: 'tvp-chip', text: s.kind === 'script' ? 'Script' : 'Rules' }), h('span', { class: 'tester-src-title', text: s.name || 'Untitled' }));
      if (s.kind === 'rules') {
        const st = s.strategy;
        put(srcDesc, ...summary(st).map((l) => h('div', { text: l })));
        stopT.value = st.stop?.type || 'none'; stopV.value = st.stop?.value ?? 2;
        tgtT.value = st.target?.type || 'none'; tgtV.value = st.target?.value ?? 2;
        trT.value = st.trail?.type || 'none'; trV.value = st.trail?.value ?? 2;
        timeEx.value = st.timeExit || 0;
        if (st.sizing) { sizeMode.value = st.sizing.mode; sizeVal.value = st.sizing.mode === 'fixed_qty' ? st.sizing.qty : st.sizing.mode === 'pct_equity' ? st.sizing.pct : st.sizing.risk; }
      } else srcDesc.textContent = 'Signals come from strategy.entry / strategy.close in the script. Stop, target and sizing are set here.';
      if (view === 'props') drawView();
      if (autoRun && visible) run();
    }

    async function loadSaved() {
      let list;
      try { list = await app.api.get('/api/docs/strategy'); } catch (e) { return app.toast('Could not list strategies: ' + e.message, 'error'); }
      if (!list.length) return app.toast('No saved strategies yet (save one in the Strategy builder)', 'info');
      const pick = sel(list.map((d) => [d.id, d.name]), list[0].id, { class: 'select', style: { width: '100%' } });
      const id = await app.modal({ title: 'Load saved strategy', body: pick, buttons: [{ label: 'Cancel', value: null }, { label: 'Load', primary: true, value: () => pick.value }] });
      if (!id) return;
      try { const d = await app.api.get(`/api/docs/strategy/${id}`); setSource({ kind: 'rules', name: d.name, strategy: normaliseStrategy({ ...d.data, name: d.name }) }, true); } catch (e) { app.toast('Load failed: ' + e.message, 'error'); }
    }

    // ---------------------------------------------------------------- config + signals
    function config(cell) {
      const ins = cell.ins || {};
      const fno = ins.type === 'FUT' || ins.type === 'OPT';
      const intraday = product.value === 'intraday';
      const mode = sizeMode.value, v = Number(sizeVal.value) || 0;
      let dir = dirSel.value;
      if (dir === 'auto') dir = src?.kind === 'rules' ? direction(src.strategy) : 'both';
      return {
        direction: dir, capital: Number(capital.value) || 0,
        sizing: { mode, qty: v, pct: v, risk: v },
        lot: fno ? Math.max(1, ins.lot || 1) : 1,
        stop: { type: stopT.value, value: Number(stopV.value) || 0, atrLength: src?.strategy?.stop?.atrLength || 14 },
        target: { type: tgtT.value, value: Number(tgtV.value) || 0 },
        trail: { type: trT.value, value: Number(trV.value) || 0, atrLength: src?.strategy?.trail?.atrLength || 14 },
        timeExit: Math.max(0, Math.round(Number(timeEx.value) || 0)),
        slippageBps: Math.max(0, Number(slip.value) || 0), costs: costs.checked,
        segment: segmentFor(ins.type || 'EQ', intraday ? 'MIS' : 'CNC'),
        intraday: intraday && sqOn.checked && !/[DWM]$/.test(cell.tf), squareOff: sqOff.value || '15:15',
        from: dateToTs(from.value), to: dateToTs(to.value, true),
      };
    }

    async function signalsFor(cell, bars) {
      if (src.kind === 'rules') {
        const st = src.strategy;
        const tfs = strategyTimeframes(st);
        const htf = tfs.length ? await loadHtf(app, cell.ins.key, cell.tf, bars, tfs) : null;
        return strategySignals(st, bars, htf ? { htf } : {});
      }
      const r = runSync(src.source, bars, src.inputs || {});
      if (!r.strategy) throw new Error('this script has no strategy.entry() calls');
      return r.strategy;
    }

    function currentBars(cell) {
      const b = toF64Bars(cell.feed.bars);
      if (!dropLast.checked || b.time.length < 2) return b;
      const out = {};
      for (const k of Object.keys(b)) out[k] = b[k].subarray(0, b[k].length - 1);
      return out;
    }

    // ---------------------------------------------------------------- run
    async function run() {
      const cell = app.active();
      if (!src) return (status.textContent = 'No strategy selected. Send one from the Strategy builder or Script editor, or load a saved strategy.');
      if (!cell || !cell.feed?.bars?.time?.length) return (status.textContent = 'No chart data: open a symbol on the chart first.');
      if (/s$/.test(cell.tf)) return (status.textContent = 'Second-based bars are live-only and too short for a backtest; switch the chart to 1m or higher.');
      runBtn.disabled = true; status.textContent = 'Running...';
      try {
        const bars = currentBars(cell);
        const t0 = performance.now();
        const sig = await signalsFor(cell, bars);
        const cfg = config(cell);
        const res = runBacktest(bars, sig, cfg);
        last = res; lastCtx = { cell, bars };
        const n = res.time.length;
        status.textContent = n ? `${cell.ins.display || cell.ins.symbol} · ${cell.tf} · ${n} bars ${fmt.dt(res.time[0])} to ${fmt.dt(res.time[n - 1])} IST · source: ${cell.feed.info?.source || 'chart data'} · ${(performance.now() - t0).toFixed(0)} ms` : 'No bars in the selected date range.';
        renderResults(res, cfg);
      } catch (e) {
        status.textContent = 'Backtest failed: ' + (e.message || e);
      } finally { runBtn.disabled = false; }
    }

    const pn = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
    function overviewMetrics(m) {
      return h('div', { class: 'tvp-metrics tester-metrics' },
        metric('Net Profit', fmt.inr(m.netPnl, 2), pn(m.netPnl), fmt.pct(m.returnPct)),
        metric('Total Closed Trades', String(m.trades)),
        metric('Percent Profitable', m.winRatePct == null ? '-' : `${fmt.num(m.winRatePct, 2)}%`, '', m.trades ? `${Math.round((m.winRatePct || 0) * m.trades / 100)} / ${m.trades}` : null),
        metric('Profit Factor', m.profitFactor == null ? '-' : m.profitFactor === Infinity ? '∞' : fmt.num(m.profitFactor, 3)),
        metric('Max Drawdown', fmt.inr(m.maxDrawdown, 2), m.maxDrawdown < 0 ? 'down' : '', `${fmt.num(m.maxDrawdownPct, 2)}%`),
        metric('Avg Trade', m.expectancy == null ? '-' : fmt.inr(m.expectancy, 2), pn(m.expectancy || 0)),
        metric('Avg # Bars in Trades', m.avgBarsHeld == null ? '-' : String(Math.round(m.avgBarsHeld))),
      );
    }

    // per-direction statistics for the Performance Summary (All / Long / Short), from the closed trades
    function sideStats(trs) {
      const sum = (a) => a.reduce((x, y) => x + y, 0);
      const wins = trs.filter((t) => t.net > 0), losses = trs.filter((t) => t.net <= 0);
      const gp = sum(wins.map((t) => t.net)), gl = sum(losses.map((t) => t.net));
      const avgW = wins.length ? gp / wins.length : null, avgL = losses.length ? gl / losses.length : null;
      const bars = (a) => (a.length ? sum(a.map((t) => t.bars)) / a.length : null);
      return {
        net: sum(trs.map((t) => t.net)), gp, gl, pf: gl < 0 ? gp / -gl : (gp > 0 ? Infinity : null), charges: sum(trs.map((t) => t.charges)), gross: sum(trs.map((t) => t.gross)),
        n: trs.length, nw: wins.length, nl: losses.length, pct: trs.length ? (wins.length / trs.length) * 100 : null,
        avg: trs.length ? sum(trs.map((t) => t.net)) / trs.length : null, avgW, avgL, ratio: avgW != null && avgL != null && avgL < 0 ? avgW / -avgL : null,
        bigW: wins.length ? Math.max(...wins.map((t) => t.net)) : null, bigL: losses.length ? Math.min(...losses.map((t) => t.net)) : null,
        bars: bars(trs), barsW: bars(wins), barsL: bars(losses),
      };
    }
    function summaryTable(res, cfg) {
      const all = sideStats(res.trades), lo = sideStats(res.trades.filter((t) => t.side === 'long')), sh = sideStats(res.trades.filter((t) => t.side === 'short'));
      const m = res.metrics;
      const money = (v) => (v == null ? '-' : fmt.inr(v, 2));
      const num = (v, d = 2) => (v == null ? '-' : v === Infinity ? '∞' : fmt.num(v, d));
      const bars = (v) => (v == null ? '-' : String(Math.round(v)));
      const row = (label, get, fmtr, colour = false) => h('tr', {}, h('td', { text: label }), [all, lo, sh].map((x) => { const v = get(x); return h('td', { class: colour ? pn(v || 0) : '', text: fmtr(v) }); }));
      const sec = (t) => h('tr', { class: 'tester-sec' }, h('td', { colspan: '4', text: t }));
      const acct = (label, value, cls = '') => h('tr', {}, h('td', { text: label }), h('td', { class: cls, text: value }), h('td', { text: '' }), h('td', { text: '' }));
      return h('table', { class: 'tbl tester-summary' },
        h('thead', {}, h('tr', {}, h('th', { text: '' }), h('th', { text: 'All' }), h('th', { text: 'Long' }), h('th', { text: 'Short' }))),
        h('tbody', {},
          row('Net Profit', (x) => x.net, money, true),
          row('Gross Profit (winning trades)', (x) => x.gp, money, true),
          row('Gross Loss (losing trades)', (x) => x.gl, money, true),
          row('Profit Factor', (x) => x.pf, (v) => num(v, 3)),
          row('Charges Paid', (x) => x.charges, (v) => (cfg.costs ? money(v) : 'off')),
          row('P&L before charges', (x) => x.gross, money, true),
          sec('Trades'),
          row('Total Closed Trades', (x) => x.n, (v) => String(v)),
          row('Number Winning Trades', (x) => x.nw, (v) => String(v)),
          row('Number Losing Trades', (x) => x.nl, (v) => String(v)),
          row('Percent Profitable', (x) => x.pct, (v) => (v == null ? '-' : `${fmt.num(v, 2)}%`)),
          row('Avg Trade', (x) => x.avg, money, true),
          row('Avg Winning Trade', (x) => x.avgW, money),
          row('Avg Losing Trade', (x) => x.avgL, money),
          row('Ratio Avg Win / Avg Loss', (x) => x.ratio, (v) => num(v, 3)),
          row('Largest Winning Trade', (x) => x.bigW, money),
          row('Largest Losing Trade', (x) => x.bigL, money),
          row('Avg # Bars in Trades', (x) => x.bars, bars),
          row('Avg # Bars in Winning Trades', (x) => x.barsW, bars),
          row('Avg # Bars in Losing Trades', (x) => x.barsL, bars),
          sec('Account (all trades, marked to market)'),
          acct('Initial Capital', fmt.inr(cfg.capital, 2)),
          acct('Final Equity', fmt.inr(m.finalEquity, 2)),
          acct('Return', fmt.pct(m.returnPct), pn(m.returnPct)),
          acct('CAGR', m.cagrPct == null ? 'n/a (< 1 year)' : fmt.pct(m.cagrPct), pn(m.cagrPct || 0)),
          acct('Max Drawdown', `${fmt.inr(m.maxDrawdown, 2)} (${fmt.num(m.maxDrawdownPct, 2)}%)`, m.maxDrawdown < 0 ? 'down' : ''),
          acct('Sharpe Ratio (daily, rf 0)', m.sharpe == null ? '-' : fmt.num(m.sharpe, 3)),
          acct('Exposure (bars in a position)', `${fmt.num(m.exposurePct, 1)}%`),
        ));
    }

    // run-up / drawdown per trade from the bars between entry and exit (exit bar counted at the exit price only)
    function excursion(t) {
      const b = lastCtx?.bars; if (!b) return null;
      const tm = b.time, find = (x) => { let lo = 0, hi = tm.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (tm[m] < x) lo = m + 1; else if (tm[m] > x) hi = m - 1; else return m; } return -1; };
      const a = find(t.entryTime), z = find(t.exitTime);
      if (a < 0 || z < 0 || z < a) return null;
      let hi = Math.max(t.entry, t.exit), lo = Math.min(t.entry, t.exit);
      for (let k = a; k < z; k++) { if (b.high[k] > hi) hi = b.high[k]; if (b.low[k] < lo) lo = b.low[k]; }
      const up = t.side === 'long' ? (hi - t.entry) * t.qty : (t.entry - lo) * t.qty;
      const dn = t.side === 'long' ? (lo - t.entry) * t.qty : (t.entry - hi) * t.qty;
      return { up: Math.max(0, up), dn: Math.min(0, dn) };
    }

    function tradesTable(res) {
      const groups = [];
      let cum = 0;
      const cums = res.trades.map((t) => (cum += t.net));
      for (let i = res.trades.length - 1; i >= 0; i--) {
        const t = res.trades[i], ex = excursion(t), dir = t.side === 'long' ? 'Long' : 'Short', np = t.entry * t.qty;
        const pctOf = (v) => (np ? `${fmt.num((v / np) * 100, 2)}%` : '');
        const two = (v, cls) => h('td', { rowspan: '2', class: 'tester-two ' + cls }, h('div', { text: fmt.num(v, 2) }), h('div', { class: 'tvp-metric-s ' + cls, text: pctOf(v) }));
        const go = () => { const ch = app.active()?.chart; if (ch?.goToTime) ch.goToTime(t.entryTime); };
        groups.push(h('tbody', { class: 'tester-tgroup' },
          h('tr', { class: 'tester-trow tester-exit', title: 'Click to show on chart', onclick: go },
            h('td', { rowspan: '2', class: 'tester-tno', text: String(i + 1) }),
            h('td', { class: 'l', text: `Exit ${dir}` }), h('td', { class: 'l muted', text: t.reason }), h('td', { class: 'l', text: fmt.dt(t.exitTime) }),
            h('td', { text: fmt.px(t.exit) }), h('td', { rowspan: '2', text: String(t.qty) }),
            two(t.net, pn(t.net)),
            h('td', { rowspan: '2', class: 'tester-two ' + pn(cums[i]) }, h('div', { text: fmt.num(cums[i], 2) }), h('div', { class: 'tvp-metric-s', text: res.config?.capital ? `${fmt.num((cums[i] / res.config.capital) * 100, 2)}%` : '' })),
            ex ? two(ex.up, '') : h('td', { rowspan: '2', class: 'muted', text: '-' }),
            ex ? two(ex.dn, '') : h('td', { rowspan: '2', class: 'muted', text: '-' })),
          h('tr', { class: 'tester-trow tester-entry', title: 'Click to show on chart', onclick: go },
            h('td', { class: 'l ' + (t.side === 'long' ? 'up' : 'down'), text: `Entry ${dir}` }), h('td', { class: 'l muted', text: dir }), h('td', { class: 'l', text: fmt.dt(t.entryTime) }),
            h('td', { text: fmt.px(t.entry) }))));
      }
      return h('div', { class: 'tester-tablewrap' }, h('table', { class: 'tbl tester-trades' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Trade #' }), h('th', { class: 'l', text: 'Type' }), h('th', { class: 'l', text: 'Signal' }), h('th', { class: 'l', text: 'Date/Time (IST)' }),
          h('th', { text: 'Price ₹' }), h('th', { text: 'Contracts' }), h('th', { text: 'Profit ₹' }), h('th', { text: 'Cum. Profit ₹' }),
          h('th', { text: 'Run-up ₹', title: 'Best open profit: bar highs/lows from the entry bar up to the bar before the exit, plus the exit price itself (the order of prices inside the exit bar is unknown).' }),
          h('th', { text: 'Drawdown ₹', title: 'Worst open loss, measured the same way as run-up.' }))), groups),
        res.trades.length ? null : h('div', { class: 'empty', text: 'No trades: the entry conditions never triggered in this range (or sizing produced zero quantity).' }));
    }

    function monthlyTable(res) {
      const years = [...new Set(res.monthly.map((m) => m.year))].sort();
      if (!years.length) return h('div', { class: 'empty', text: 'No data' });
      const byKey = new Map(res.monthly.map((m) => [`${m.year}-${m.month}`, m]));
      const maxAbs = Math.max(0.01, ...res.monthly.map((m) => Math.abs(m.returnPct)));
      const cellOf = (m) => {
        if (!m) return h('td', { class: 'tester-mcell empty-m', text: '' });
        const a = Math.min(1, Math.abs(m.returnPct) / maxAbs) * 0.55 + 0.05;
        const bg = m.returnPct >= 0 ? `color-mix(in srgb, var(--up) ${Math.round(a * 100)}%, transparent)` : `color-mix(in srgb, var(--down) ${Math.round(a * 100)}%, transparent)`;
        return h('td', { class: 'tester-mcell', style: { background: bg }, title: `${fmt.inr(m.pnl, 0)} · ${m.trades} trade(s) closed`, text: fmt.num(m.returnPct, 2) });
      };
      const tb = h('tbody');
      for (const y of years) {
        let yr = 1;
        for (let mo = 1; mo <= 12; mo++) { const m = byKey.get(`${y}-${mo}`); if (m) yr *= 1 + m.returnPct / 100; }
        tb.append(h('tr', {}, h('td', { text: String(y) }), Array.from({ length: 12 }, (_, i) => cellOf(byKey.get(`${y}-${i + 1}`))), h('td', { class: (yr - 1) >= 0 ? 'up' : 'down', text: fmt.num((yr - 1) * 100, 2) })));
      }
      return h('div', { class: 'tester-tablewrap' }, h('table', { class: 'tbl tester-monthly' }, h('thead', {}, h('tr', {}, h('th', { text: 'Year' }), MONTHS.map((m) => h('th', { text: m })), h('th', { text: 'Year %' }))), tb),
        h('div', { class: 'muted tester-note', text: 'Monthly return % from month-end equity (IST months), marked to market.' }));
    }

    function renderResults(res, cfg) {
      lastCfg = cfg;
      syncBtns();
      drawView();
    }

    const ASSUME = 'Assumptions: signals on bar close, fills at the next bar open with slippage; stops/targets checked intrabar and, when both fall inside one bar, the stop is assumed to hit first; gaps fill at the open; a position open on the last bar is closed at its close (reason "end of data"). Past results do not predict future results.';
    function drawView() {
      tabs.set(view);
      if (view === 'props') {
        put(viewBody, h('div', { class: 'tester-props' },
          h('div', { class: 'tester-ptitle', text: 'Strategy' }), h('div', { class: 'tester-srcbox' }, src ? h('b', { text: src.name || 'Untitled' }) : h('span', { class: 'muted', text: 'No strategy selected.' }), srcDesc),
          h('div', { class: 'tester-ptitle', text: 'Inputs and costs' }), settings,
          h('div', { class: 'tester-ptitle', text: 'Paper trading' }), paperBox));
        return;
      }
      const res = last;
      if (!res) {
        put(viewBody, h('div', { class: 'empty', text: src ? "Press Run backtest to test this strategy on the active chart's real bars. Inputs, costs and the date range are in Properties." : "Send a strategy from the Strategy builder (Backtest), load a saved strategy, or run a script strategy from the Script editor. Results use the active chart's real bars." }));
        return;
      }
      const cfg = lastCfg || {};
      const warn = [...res.warnings];
      if (res.skipped) warn.push(`${res.skipped} signal(s) skipped because the position size rounded to zero.`);
      if (cfg.intraday === false && product.value === 'intraday' && /[DWM]$/.test(app.active()?.tf || '')) warn.push('Intraday square-off is not applied on daily or longer bars.');
      const warnEl = warn.length ? h('div', { class: 'tester-warn' }, warn.map((w) => h('div', { html: `${QI.warn} ` }, w))) : null;
      if (view === 'overview') {
        const canvas = h('canvas', { class: 'tester-canvas' });
        put(viewBody, h('div', { class: 'tester-overview' }, warnEl, overviewMetrics(res.metrics), h('div', { class: 'tester-chartwrap' }, canvas), h('div', { class: 'muted tester-note', text: ASSUME })));
        requestAnimationFrame(() => drawEquity(canvas, res));
      } else if (view === 'summary') put(viewBody, warnEl, summaryTable(res, cfg), h('div', { class: 'muted tester-note', text: 'All / Long / Short from closed trades, net of modelled Indian charges. Account rows use the marked-to-market equity curve.' }));
      else if (view === 'trades') put(viewBody, tradesTable(res));
      else put(viewBody, monthlyTable(res));
    }

    function plotTrades() {
      if (!last || !lastCtx) return;
      const trades = last.trades.slice();
      const def = {
        id: 'backtest_trades_' + hashStr(JSON.stringify(trades.map((t) => [t.entryTime, t.exitTime]))), name: `Backtest trades: ${src?.name || ''}`, short: 'Trades', overlay: true, inputs: [], plots: [],
        notes: 'Trades from the Strategy tester (entry at the fill bar, exit at the exit bar).',
        calc(bars) {
          const t = bars.time, n = t.length, idx = new Map();
          for (let i = 0; i < n; i++) idx.set(t[i], i);
          const markers = [];
          for (const tr of trades) {
            const a = idx.get(tr.entryTime), b = idx.get(tr.exitTime);
            if (a != null) markers.push({ i: a, price: tr.side === 'long' ? bars.low[a] : bars.high[a], kind: tr.side === 'long' ? 'buy' : 'sell', text: tr.side === 'long' ? 'B' : 'S' });
            if (b != null) markers.push({ i: b, price: tr.side === 'long' ? bars.high[b] : bars.low[b], kind: tr.side === 'long' ? 'sell' : 'buy', text: `${tr.net >= 0 ? '+' : ''}${Math.round(tr.net)}`, color: tr.net >= 0 ? '#1fbf8f' : '#f0485b' });
          }
          return { plots: {}, markers };
        },
      };
      if (tradesInd) { try { app.removeChartIndicator(tradesInd); } catch { /* ignore */ } }
      tradesInd = app.addChartIndicator(def, {});
      app.toast('Trades plotted on the chart', 'ok');
    }

    // ---------------------------------------------------------------- paper trading (only while visible)
    function togglePaper(on) {
      if (!on) { stopPaper('Paper trading off.'); return; }
      const cell = app.active();
      if (!src) { paperChk.checked = false; return app.toast('Select a strategy first', 'warn'); }
      if (!cell?.feed?.bars?.time?.length) { paperChk.checked = false; return app.toast('No chart data', 'warn'); }
      const strat = src;
      const tag = hashStr(`${strat.name}|${JSON.stringify(strat.strategy || strat.source)}|${cell.ins.key}|${cell.tf}`);
      paper = { cell, key: cell.ins.key, tf: cell.tf, src: strat, tag, lastSeen: lastTime(cell), log: [], busy: false };
      paper.off = app.on('bar', (c) => { if (c === paper?.cell) onBar(); });
      paperStatus.textContent = `Watching ${cell.ins.display || cell.ins.symbol} ${cell.tf} closes (PAPER). Waiting for the next bar close...`;
    }
    const lastTime = (cell) => { const t = cell.feed.bars.time; return t[t.length - 1]; };
    function stopPaper(msg) {
      if (paper?.off) paper.off();
      paper = null; paperChk.checked = false;
      if (msg) paperStatus.textContent = msg;
    }

    async function onBar() {
      const p = paper;
      if (!p || p.busy) return;
      const cell = p.cell;
      if (cell.ins?.key !== p.key || cell.tf !== p.tf) return stopPaper('Paper trading stopped: the chart symbol or timeframe changed.');
      const t = lastTime(cell);
      if (t === p.lastSeen) return;  // same forming bar
      p.lastSeen = t;                 // a new bar opened -> the previous bar just closed
      p.busy = true;
      try {
        const full = toF64Bars(cell.feed.bars), n = full.time.length - 1; // exclude the forming bar
        if (n < 2) return;
        const bars = {}; for (const k of Object.keys(full)) bars[k] = full[k].subarray(0, n);
        const prevSrc = src; src = p.src;
        let sig;
        try { sig = await signalsFor(cell, bars); } finally { src = prevSrc; }
        const i = n - 1, barTime = bars.time[i];
        const cfg = config(cell);
        let pos = 0;
        try { const s = await app.api.get('/api/paper/summary'); pos = (s.positions || []).find((x) => x.key === p.key)?.qty || 0; } catch { pos = 0; }
        const allowL = cfg.direction !== 'short', allowS = cfg.direction !== 'long';
        const actions = [];
        if (pos > 0 && (sig.exitLong?.[i] || (allowS && sig.entryShort?.[i]))) actions.push({ side: 'SELL', qty: pos, why: 'exit long' });
        if (pos < 0 && (sig.exitShort?.[i] || (allowL && sig.entryLong?.[i]))) actions.push({ side: 'BUY', qty: -pos, why: 'exit short' });
        const flatAfter = actions.length > 0 || pos === 0;
        const entrySide = allowL && sig.entryLong?.[i] && !sig.exitLong?.[i] ? 1 : allowS && sig.entryShort?.[i] && !sig.exitShort?.[i] ? -1 : 0;
        if (flatAfter && entrySide && !(pos > 0 && entrySide === 1) && !(pos < 0 && entrySide === -1)) {
          const px = bars.close[i];
          const bracket = paperBracket(cfg, bars, i, entrySide, cell.ins);
          const qty = paperQty(cfg, px, bracket.dist);
          if (qty > 0) actions.push({ side: entrySide === 1 ? 'BUY' : 'SELL', qty, why: entrySide === 1 ? 'entry long' : 'entry short', sl: bracket.sl, tp: bracket.tp });
          else log(`${fmt.dt(barTime)} entry signal skipped: size rounded to 0`);
        }
        for (const a of actions) {
          const fno = cell.ins.type === 'FUT' || cell.ins.type === 'OPT';
          const body = { key: p.key, side: a.side, qty: a.qty, otype: 'MARKET', product: product.value === 'intraday' ? 'MIS' : fno ? 'NRML' : 'CNC', client_id: `stg-${p.tag}-${barTime}-${a.why.replace(' ', '')}`.slice(0, 64), note: `Strategy ${p.src.name} (${a.why}) on ${cell.tf} bar close ${fmt.dt(barTime)} IST` };
          if (a.sl) body.sl = a.sl;
          if (a.tp) body.tp = a.tp;
          try {
            const o = await app.api.post('/api/paper/orders', body);
            log(`${fmt.dt(barTime)} PAPER ${a.side} ${a.qty} (${a.why}) -> ${o?.status || 'sent'}`);
          } catch (e) { log(`${fmt.dt(barTime)} PAPER ${a.side} ${a.qty} (${a.why}) not placed: ${e.message}`); }
        }
        if (!actions.length) paperStatus.textContent = `Last checked bar ${fmt.dt(barTime)} IST: no signal. (PAPER)`;
      } catch (e) {
        log('Paper evaluation failed: ' + (e.message || e));
      } finally { if (paper) paper.busy = false; }
    }
    function paperBracket(cfg, bars, i, side, ins) {
      const px = bars.close[i], tick = ins.tick || 0.05;
      const rt = (v) => Math.round(v / tick) * tick;
      let sl = null, dist = NaN;
      if (cfg.stop.type === 'pct' && cfg.stop.value > 0) sl = px * (1 - side * cfg.stop.value / 100);
      else if (cfg.stop.type === 'atr' && cfg.stop.value > 0) { const a = atrSeries(bars, cfg.stop.atrLength || 14)[i]; if (a === a) sl = px - side * cfg.stop.value * a; }
      if (sl != null) { sl = +rt(sl).toFixed(4); dist = Math.abs(px - sl); }
      let tp = null;
      if (cfg.target.type === 'pct' && cfg.target.value > 0) tp = px * (1 + side * cfg.target.value / 100);
      else if (cfg.target.type === 'r' && cfg.target.value > 0 && dist > 0) tp = px + side * cfg.target.value * dist;
      if (tp != null) tp = +rt(tp).toFixed(4);
      return { sl: sl > 0 ? sl : null, tp: tp > 0 ? tp : null, dist };
    }
    function paperQty(cfg, px, dist) {
      let q = 0;
      if (cfg.sizing.mode === 'fixed_qty') q = Math.floor(cfg.sizing.qty);
      else if (cfg.sizing.mode === 'pct_equity') q = Math.floor((cfg.capital * cfg.sizing.pct) / 100 / px);
      else q = dist > 0 ? Math.floor(cfg.sizing.risk / dist) : 0;
      return Math.floor(q / cfg.lot) * cfg.lot;
    }
    function log(line) {
      if (!paper) return;
      paper.log.unshift(line); paper.log.length = Math.min(paper.log.length, 20);
      put(paperStatus, ...paper.log.map((l) => h('div', { text: l })));
    }

    const offBus = bus.on((s) => setSource(s, true));
    setSource(src);
    drawView();
    void countConditions;
    return {
      show() { visible = true; if (bus.strategy && bus.strategy !== src) setSource(bus.strategy, true); else if (src && !last) run(); if (last && lastCtx) { const cv = viewBody.querySelector('canvas'); if (cv) drawEquity(cv, last); } },
      hide() { visible = false; if (paper) stopPaper('Paper trading stopped because the panel was closed.'); },
      destroy() { offBus(); stopPaper(); },
    };
  },
};
