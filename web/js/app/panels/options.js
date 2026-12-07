// Option chain (Angel One instrument master + FULL quotes + Option Greeks API) and a strategy builder with
// payoff at expiry and a "today" curve (Black-76 per leg IV). Data loads on show / refresh only; no polling.
import { panelHead, tvTabs, menu, iconBtn, textBtn, popover, TI } from '../../quant/ui.js';
import { analyze, payoffAtExpiry, payoffToday, netPremium, presetLegs, PRESETS, yearsToExpiry, ivToDecimal } from '../../quant/options-math.js';

const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 15h14"/><path d="M2 13l5-5 3 3 6-7"/><path d="M12 4h4v4"/></svg>';
const COLS = [
  ['ltp', 'LTP'], ['chgp', 'Chg%'], ['bid', 'Bid'], ['ask', 'Ask'], ['vol', 'Vol'], ['oi', 'OI'], ['oi_chg', 'OI chg'],
  ['iv', 'IV'], ['delta', 'Delta'], ['gamma', 'Gamma'], ['theta', 'Theta'], ['vega', 'Vega'],
];
const DEFAULT_COLS = ['ltp', 'chgp', 'vol', 'oi', 'oi_chg', 'iv', 'delta'];
const COLS_KEY = 'mws.options.cols';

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
function cssVar(el, name, fb) { const v = getComputedStyle(el).getPropertyValue(name).trim(); return v || fb; }

export default {
  id: 'options',
  title: 'Options',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    let cols = DEFAULT_COLS;
    try { const s = JSON.parse(localStorage.getItem(COLS_KEY) || 'null'); if (Array.isArray(s) && s.length) cols = s.filter(c => COLS.some(x => x[0] === c)); } catch (_) { /* */ }
    const st = { name: 'NIFTY', expiry: null, expiries: [], around: 10, chain: null, tab: 'chain', legs: [], rate: 0, visible: false, loaded: false, loading: false, hover: null };
    el.classList.add('options', 'tvp');

    // ---------- toolbar
    const undSel = h('select', { class: 'select', onchange: async () => { st.name = undSel.value; await loadExpiries(); await loadChain(); } });
    const expSel = h('select', { class: 'select', onchange: () => { st.expiry = expSel.value; loadChain(); } });
    const aroundSel = h('select', { class: 'select', onchange: () => { st.around = Number(aroundSel.value); loadChain(); } },
      h('option', { value: '10', text: '10 strikes around ATM' }), h('option', { value: '20', text: '20 strikes around ATM' }), h('option', { value: '0', text: 'All strikes' }));
    const refreshBtn = iconBtn(TI.refresh, 'Refresh chain (new snapshot)', () => loadChain());
    const colBtn = textBtn('Columns', () => { renderColMenu(); popover(colBtn, colMenu, { align: 'right' }); }, { caret: true, icon: TI.table });
    const colMenu = h('div', { class: 'tvp-form options-colmenu' });
    const tabs = tvTabs([['chain', 'Option chain'], ['builder', 'Strategy builder']], st.tab, (k) => setTab(k));
    const header = h('div', { class: 'tvp-metrics tvp-strip options-header', hidden: true });
    const notes = h('div', { class: 'tvp-line options-notes' });
    const chainBox = h('div', { class: 'options-chain tvp-body' });
    const builderBox = h('div', { class: 'options-builder tvp-body', hidden: true });
    const head = panelHead({
      title: 'Options',
      menu: () => [
        { label: 'Option chain', checked: st.tab === 'chain', onclick: () => setTab('chain') },
        { label: 'Strategy builder', checked: st.tab === 'builder', onclick: () => setTab('builder') },
      ],
      left: [h('span', { class: 'tvp-vsep' }), undSel, expSel, aroundSel, refreshBtn],
      right: [colBtn],
    });
    el.append(head, tabs, header, notes, chainBox, builderBox);
    undSel.title = 'Underlying'; expSel.title = 'Expiry'; aroundSel.title = 'Strikes shown';

    function renderColMenu() {
      colMenu.replaceChildren(h('div', { class: 'tvp-form-h', text: 'Columns (both sides)' }), ...COLS.map(([k, label]) => {
        const cb = h('input', { type: 'checkbox', checked: cols.includes(k), onchange: () => {
          cols = COLS.map(c => c[0]).filter(c => c === k ? cb.checked : cols.includes(c));
          try { localStorage.setItem(COLS_KEY, JSON.stringify(cols)); } catch (_) { /* */ }
          renderChain();
        } });
        return h('label', { class: 'row' }, cb, label);
      }));
    }
    function setTab(t) {
      st.tab = t;
      tabs.set(t);
      chainBox.hidden = t !== 'chain'; builderBox.hidden = t !== 'builder';
      aroundSel.hidden = t !== 'chain'; colBtn.hidden = t !== 'chain';
      if (t === 'builder') renderBuilder();
    }

    // ---------- data
    async function loadUnderlyings() {
      try {
        const u = await app.api.get('/api/options/underlyings');
        undSel.replaceChildren(
          h('optgroup', { label: 'Indices' }, (u.indices || []).map(n => h('option', { value: n, text: n }))),
          h('optgroup', { label: 'Stocks' }, (u.stocks || []).map(n => h('option', { value: n, text: n }))));
        const all = [...(u.indices || []), ...(u.stocks || [])];
        if (!all.includes(st.name)) st.name = all[0] || 'NIFTY';
        undSel.value = st.name;
        return true;
      } catch (e) {
        chainBox.replaceChildren(h('div', { class: 'empty', text: `Option underlyings unavailable: ${e.message}` }));
        return false;
      }
    }
    async function loadExpiries() {
      try {
        const r = await app.api.get(`/api/options/expiries?name=${encodeURIComponent(st.name)}`);
        st.expiries = r.options || [];
        const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
        expSel.replaceChildren(...st.expiries.map(d => h('option', { value: d, text: d + (d === today ? ' (today)' : '') })));
        if (!st.expiries.includes(st.expiry)) st.expiry = st.expiries[0] || null;
        if (st.expiry) expSel.value = st.expiry;
      } catch (e) {
        st.expiries = []; st.expiry = null;
        chainBox.replaceChildren(h('div', { class: 'empty', text: `Expiries unavailable: ${e.message}` }));
      }
    }
    async function loadChain() {
      if (!st.expiry) { st.chain = null; renderHeader(); chainBox.replaceChildren(h('div', { class: 'empty', text: `No live option expiries for ${st.name}.` })); return; }
      if (st.loading) return;
      st.loading = true; refreshBtn.disabled = true;
      header.hidden = false; header.replaceChildren(h('div', { class: 'tvp-metric' }, h('div', { class: 'tvp-metric-l', text: `Loading ${st.name} ${st.expiry}...` })));
      try {
        // always fetch every strike so the builder can price any leg; the table trims to "around"
        st.chain = await app.api.get(`/api/options/chain?name=${encodeURIComponent(st.name)}&expiry=${encodeURIComponent(st.expiry)}`);
        for (const l of st.legs) if (l._name !== st.name || l._expiry !== st.expiry) l.stale = true;
      } catch (e) {
        st.chain = null;
        chainBox.replaceChildren(h('div', { class: 'empty', text: `Option chain unavailable: ${e.message}` }));
      } finally { st.loading = false; refreshBtn.disabled = false; }
      renderHeader(); renderChain();
      if (st.tab === 'builder') renderBuilder();
    }

    // ---------- header
    function stat(label, value, cls = '') { return h('div', { class: 'tvp-metric options-stat' }, h('div', { class: 'tvp-metric-l', text: label }), h('div', { class: 'tvp-metric-v ' + cls, text: value })); }
    function renderHeader() {
      const c = st.chain;
      if (!c) { header.replaceChildren(); header.hidden = true; notes.textContent = ''; return; }
      header.hidden = false;
      const ivFmt = (v) => v == null ? '—' : v.toFixed(2) + '%';
      const acc = `accumulating: ${c.iv_days} day${c.iv_days === 1 ? '' : 's'}`;
      header.replaceChildren(
        stat('Spot', U.fmtPrice(c.spot)), stat('Future', U.fmtPrice(c.future)), stat('PCR (OI)', c.pcr == null ? '—' : c.pcr.toFixed(2)),
        stat('Max pain', c.max_pain == null ? '—' : U.fmtPrice(c.max_pain, 0)), stat('ATM', U.fmtPrice(c.atm, 0)), stat('ATM IV', ivFmt(c.atm_iv)),
        stat('IV rank', c.iv_rank == null ? acc : c.iv_rank.toFixed(0)), stat('IV pctile', c.iv_percentile == null ? acc : c.iv_percentile.toFixed(0)),
        stat('DTE', String(c.dte)), stat('Lot', String(c.lot)), stat('Fetched', U.fmtDateTime(c.fetched)));
      notes.replaceChildren(c.oi_chg_note || '', c.greeks_note ? ` Greeks: ${c.greeks_note}.` : '', ' Snapshot; press Refresh for new prices.');
    }

    // ---------- chain table
    function fmtCell(k, v) {
      if (v == null) return '—';
      switch (k) {
        case 'ltp': case 'bid': case 'ask': return U.fmtPrice(v);
        case 'chgp': return (v > 0 ? '+' : '') + v.toFixed(2);
        case 'vol': case 'oi': return U.fmtNum(v, 0);
        case 'oi_chg': return (v > 0 ? '+' : '') + U.fmtNum(v, 0);
        case 'iv': return v.toFixed(2);
        case 'delta': return v.toFixed(3);
        case 'gamma': return v.toFixed(5);
        case 'theta': case 'vega': return v.toFixed(2);
        default: return String(v);
      }
    }
    function visibleRows() {
      const c = st.chain;
      if (!c) return [];
      if (!st.around) return c.rows;
      const i = c.rows.findIndex(r => r.strike === c.atm);
      if (i < 0) return c.rows;
      return c.rows.slice(Math.max(0, i - st.around), i + st.around + 1);
    }
    function renderChain() {
      const c = st.chain;
      if (!c) return;
      const rows = visibleRows();
      const ref = c.spot ?? c.future;
      const maxOI = Math.max(1, ...rows.flatMap(r => [r.CE?.oi || 0, r.PE?.oi || 0]));
      const ceCols = cols.slice().reverse(), peCols = cols;
      const cell = (side, k, opt, strike) => {
        const v = side?.[k];
        const td = h('td', { class: 'num options-c-' + k + (k === 'chgp' || k === 'oi_chg' ? (v > 0 ? ' up' : v < 0 ? ' down' : '') : '') });
        if (k === 'oi' && v) {
          td.append(h('span', { class: `options-oibar options-oibar-${opt}`, style: `width:${Math.round(v / maxOI * 100)}%` }));
        }
        td.append(h('span', { class: 'options-cv', text: fmtCell(k, v) }));
        if (k === 'ltp' && side?.key) {
          td.classList.add('options-link');
          td.title = `Open ${side.symbol} on chart`;
          td.addEventListener('click', () => app.openSymbol(side.key));
        }
        if (side?.error && k === 'ltp') td.title = side.error;
        return td;
      };
      const thead = h('thead', null,
        h('tr', null, h('th', { colspan: String(ceCols.length), class: 'options-side', text: 'CALLS (CE)' }), h('th', { text: '' }), h('th', { colspan: String(peCols.length), class: 'options-side', text: 'PUTS (PE)' })),
        h('tr', null, ceCols.map(k => h('th', { text: COLS.find(x => x[0] === k)[1] })), h('th', { class: 'options-strike', text: 'Strike' }), peCols.map(k => h('th', { text: COLS.find(x => x[0] === k)[1] }))));
      const tbody = h('tbody', null, rows.map(r => {
        const ceITM = ref != null && r.strike < ref, peITM = ref != null && r.strike > ref;
        const tr = h('tr', { class: r.strike === c.atm ? 'options-atm' : '' },
          ceCols.map(k => { const td = cell(r.CE, k, 'ce', r.strike); if (ceITM) td.classList.add('options-itm'); return td; }),
          h('td', { class: 'options-strike num', text: U.fmtPrice(r.strike, r.strike % 1 ? 2 : 0) }),
          peCols.map(k => { const td = cell(r.PE, k, 'pe', r.strike); if (peITM) td.classList.add('options-itm'); return td; }));
        return tr;
      }));
      chainBox.replaceChildren(h('table', { class: 'tbl options-tbl' }, thead, tbody),
        h('div', { class: 'muted options-foot', text: 'Shaded cells are in the money vs spot. Highlighted row = ATM. Click an LTP to open that option on the chart. IV in %, theta per day, vega per 1 vol point (as reported by the Angel One Greeks API).' }));
      const atmRow = chainBox.querySelector('.options-atm');
      if (atmRow && st.visible) atmRow.scrollIntoView({ block: 'center' });
    }

    // ---------- strategy builder
    function chainSide(strike, type) { return st.chain?.rows.find(r => r.strike === strike)?.[type] || null; }
    function strikes() { return (st.chain?.rows || []).map(r => r.strike); }
    function fillFromChain(l) {
      const s = chainSide(l.strike, l.type);
      l.premium = s?.ltp ?? null;
      l.iv = s?.iv ?? null;
      l.key = s?.key || null;
      l._name = st.name; l._expiry = st.expiry; l.stale = false;
    }
    function addLeg(l) { fillFromChain(l); st.legs.push(l); }
    function applyPreset(name, width) {
      if (!st.chain) { app.toast('Load a chain first', 'warn'); return; }
      st.legs = [];
      for (const l of presetLegs(name, strikes(), st.chain.atm, width)) addLeg(l);
      renderBuilder();
    }

    const canvas = h('canvas', { class: 'options-payoff' });
    const tip = h('div', { class: 'options-tip', hidden: true });
    canvas.addEventListener('mousemove', (e) => { const r = canvas.getBoundingClientRect(); st.hover = e.clientX - r.left; drawPayoff(); });
    canvas.addEventListener('mouseleave', () => { st.hover = null; tip.hidden = true; drawPayoff(); });

    function renderBuilder() {
      const c = st.chain;
      const ks = strikes();
      const presetSel = h('select', { class: 'select' }, Object.entries(PRESETS).map(([k, v]) => h('option', { value: k, text: v })));
      const widthInp = h('input', { class: 'input options-small', type: 'number', min: '1', step: '1', value: 1, title: 'Wing width in strike steps' });
      const rateInp = h('input', { class: 'input options-small', type: 'number', step: '0.1', value: st.rate, title: 'Annual risk-free rate used only for the "today" curve discounting',
        onchange: () => { st.rate = Number(rateInp.value) || 0; drawPayoff(); renderStats(); } });
      const legRows = st.legs.map((l, i) => {
        const side = h('select', { class: 'select', onchange: () => { l.side = side.value; renderBuilder(); } }, h('option', { value: 'BUY', text: 'Buy' }), h('option', { value: 'SELL', text: 'Sell' }));
        side.value = l.side;
        const type = h('select', { class: 'select', onchange: () => { l.type = type.value; fillFromChain(l); renderBuilder(); } }, h('option', { value: 'CE', text: 'CE' }), h('option', { value: 'PE', text: 'PE' }));
        type.value = l.type;
        const strike = h('select', { class: 'select', onchange: () => { l.strike = Number(strike.value); fillFromChain(l); renderBuilder(); } },
          (ks.includes(l.strike) ? ks : [l.strike, ...ks]).map(k => h('option', { value: String(k), text: U.fmtPrice(k, k % 1 ? 2 : 0) })));
        strike.value = String(l.strike);
        const lots = h('input', { class: 'input options-small', type: 'number', min: '1', step: '1', value: l.lots, onchange: () => { l.lots = Math.max(0, Math.round(Number(lots.value) || 0)); renderStats(); drawPayoff(); } });
        const prem = h('input', { class: 'input options-small', type: 'number', step: '0.05', value: l.premium ?? '', placeholder: 'premium', onchange: () => { l.premium = prem.value === '' ? null : Number(prem.value); renderStats(); drawPayoff(); } });
        const iv = h('input', { class: 'input options-small', type: 'number', step: '0.1', value: l.iv ?? '', placeholder: 'IV %', onchange: () => { l.iv = iv.value === '' ? null : Number(iv.value); renderStats(); drawPayoff(); } });
        return h('tr', { class: l.stale ? 'options-stale' : '' }, h('td', null, side), h('td', null, type), h('td', null, strike), h('td', null, lots), h('td', null, prem), h('td', null, iv),
          h('td', { class: 'muted', text: l.stale ? `from ${l._name} ${l._expiry}` : (l.premium == null ? 'no LTP' : '') }),
          h('td', null, h('button', { class: 'btn', text: 'Remove', onclick: () => { st.legs.splice(i, 1); renderBuilder(); } })));
      });
      const addBtn = h('button', { class: 'btn', text: 'Add leg', onclick: () => { if (!c) { app.toast('Load a chain first', 'warn'); return; } addLeg({ side: 'BUY', type: 'CE', strike: c.atm, lots: 1 }); renderBuilder(); } });
      const reprice = h('button', { class: 'btn', text: 'Reprice from chain', title: 'Reset every leg premium and IV to the current chain LTP / IV', onclick: () => { st.legs.forEach(fillFromChain); renderBuilder(); } });
      builderBox.replaceChildren(
        h('div', { class: 'row options-btools' }, h('span', { class: 'muted', text: 'Preset' }), presetSel, h('span', { class: 'muted', text: 'width' }), widthInp,
          h('button', { class: 'btn', text: 'Apply', onclick: () => applyPreset(presetSel.value, Number(widthInp.value) || 1) }), addBtn, reprice,
          h('button', { class: 'btn', text: 'Clear', onclick: () => { st.legs = []; renderBuilder(); } }), h('span', { class: 'grow' }),
          h('span', { class: 'muted', text: 'Rate %' }), rateInp),
        h('div', { class: 'row options-bmain' },
          h('div', { class: 'col options-legs' },
            st.legs.length ? h('table', { class: 'tbl' }, h('thead', null, h('tr', null, ['Side', 'Type', 'Strike', 'Lots', 'Premium', 'IV %', '', ''].map(t => h('th', { text: t })))), h('tbody', null, legRows))
              : h('div', { class: 'empty', text: c ? 'Add legs or apply a preset. Premiums are prefilled from the chain LTP and can be edited.' : 'Load an option chain first.' }),
            statsBox),
          h('div', { class: 'col grow options-chartwrap' }, canvas, tip)));
      renderStats();
      requestAnimationFrame(drawPayoff);
    }
    const statsBox = h('div', { class: 'options-bstats' });

    function lot() { return st.chain?.lot || 1; }
    function legsReady() { return st.legs.filter(l => (l.lots || 0) > 0 && l.premium != null && isFinite(l.premium)); }
    function T() { return st.expiry ? yearsToExpiry(st.expiry) : 0; }
    function basis() { const c = st.chain; return c?.future && c?.spot ? c.future / c.spot : 1; }
    function ivOK() { const ls = legsReady(); return ls.length > 0 && ls.every(l => ivToDecimal(l.iv) != null); }

    function renderStats() {
      const ls = legsReady();
      const missing = st.legs.filter(l => (l.lots || 0) > 0 && (l.premium == null || !isFinite(l.premium))).length;
      if (!ls.length) { statsBox.replaceChildren(missing ? h('div', { class: 'warn', text: `${missing} leg(s) have no premium; enter one to analyse.` }) : ''); return; }
      const a = analyze(ls, lot());
      const rs = (v) => v == null ? '—' : '₹' + U.fmtPrice(v, 0);
      const net = netPremium(ls, lot());
      statsBox.replaceChildren(h('table', { class: 'tbl options-kv' }, h('tbody', null,
        kv('Net premium', `${rs(Math.abs(net))} ${net >= 0 ? 'credit' : 'debit'}`, net >= 0 ? 'up' : 'down'),
        kv('Max profit', a.unlimitedProfit ? 'Unlimited' : rs(a.maxProfit), 'up'),
        kv('Max loss', a.unlimitedLoss ? 'Unlimited' : rs(a.maxLoss), 'down'),
        kv('Breakeven(s)', a.breakevens.length ? a.breakevens.map(b => U.fmtPrice(b)).join(', ') : 'none'),
        kv('Reward : risk', a.riskReward == null ? (a.unlimitedProfit || a.unlimitedLoss ? 'n/a (unlimited side)' : '—') : a.riskReward.toFixed(2) + ' : 1'),
        kv('Lot size', String(lot())), kv('Time to expiry', `${(T() * 365).toFixed(2)} days`))),
        missing ? h('div', { class: 'warn', text: `${missing} leg(s) without a premium are excluded.` }) : '',
        ivOK() ? h('div', { class: 'muted', text: `"Today" curve: Black-76 on spot x futures/spot basis (${basis().toFixed(4)}), each leg's own IV, rate ${st.rate}%. Model estimate, not a quote.` })
          : h('div', { class: 'warn', text: 'IV missing for at least one leg, so only the expiry payoff is drawn.' }),
        h('div', { class: 'muted', text: 'Excludes brokerage, STT and other charges.' }));
    }
    function kv(k, v, cls = '') { return h('tr', null, h('td', { class: 'muted', text: k }), h('td', { class: 'num ' + cls, text: v })); }

    function drawPayoff() {
      if (st.tab !== 'builder' || builderBox.hidden) return;
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth, H = canvas.clientHeight;
      if (W < 50 || H < 50) return;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const col = { text: cssVar(el, '--text', '#ddd'), muted: cssVar(el, '--muted', '#888'), border: cssVar(el, '--border', '#333'), up: cssVar(el, '--up', '#26a69a'), down: cssVar(el, '--down', '#ef5350'), accent: cssVar(el, '--accent', '#2962ff'), warn: cssVar(el, '--warn', '#f0b429') };
      g.font = '11px system-ui, sans-serif';
      const ls = legsReady();
      const c = st.chain;
      const center = c?.spot ?? c?.future;
      if (!ls.length || !center) {
        g.fillStyle = col.muted; g.textAlign = 'center';
        g.fillText(center ? 'Add legs with a premium to draw the payoff' : 'No underlying price available', W / 2, H / 2);
        return;
      }
      const lo = center * 0.9, hi = center * 1.1, n = 240, L = lot();
      const xs = [], ye = [], yt = [];
      const today = ivOK();
      const opts = { T: T(), r: st.rate / 100, basis: basis() };
      for (let i = 0; i <= n; i++) {
        const s = lo + (hi - lo) * i / n;
        xs.push(s); ye.push(payoffAtExpiry(ls, s, L));
        if (today) yt.push(payoffToday(ls, s, L, opts));
      }
      const all = ye.concat(today ? yt.filter(v => v != null) : []);
      let ymin = Math.min(0, ...all), ymax = Math.max(0, ...all);
      if (ymax - ymin < 1) { ymax += 1; ymin -= 1; }
      const pad = (ymax - ymin) * 0.08; ymin -= pad; ymax += pad;
      const ml = 64, mr = 12, mt = 12, mb = 24;
      const X = (s) => ml + (s - lo) / (hi - lo) * (W - ml - mr);
      const Y = (v) => mt + (ymax - v) / (ymax - ymin) * (H - mt - mb);
      // grid + axes
      g.strokeStyle = col.border; g.lineWidth = 1; g.fillStyle = col.muted; g.textAlign = 'right'; g.textBaseline = 'middle';
      for (let k = 0; k <= 4; k++) {
        const v = ymin + (ymax - ymin) * k / 4, y = Y(v);
        g.beginPath(); g.moveTo(ml, y); g.lineTo(W - mr, y); g.stroke();
        g.fillText(U.fmtNum(v, 0), ml - 4, y);
      }
      g.textAlign = 'center'; g.textBaseline = 'top';
      for (let k = 0; k <= 4; k++) { const s = lo + (hi - lo) * k / 4; g.fillText(U.fmtPrice(s, 0), X(s), H - mb + 6); }
      // zero line
      g.strokeStyle = col.muted; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(ml, Y(0)); g.lineTo(W - mr, Y(0)); g.stroke(); g.setLineDash([]);
      // profit / loss fill under expiry curve
      for (const [sign, color] of [[1, col.up], [-1, col.down]]) {
        g.beginPath(); g.moveTo(X(xs[0]), Y(0));
        xs.forEach((s, i) => g.lineTo(X(s), Y(sign > 0 ? Math.max(0, ye[i]) : Math.min(0, ye[i]))));
        g.lineTo(X(xs[n]), Y(0)); g.closePath();
        g.globalAlpha = 0.14; g.fillStyle = color; g.fill(); g.globalAlpha = 1;
      }
      const line = (ys, color, w, dash) => { g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); xs.forEach((s, i) => (i ? g.lineTo(X(s), Y(ys[i])) : g.moveTo(X(s), Y(ys[i])))); g.stroke(); g.setLineDash([]); };
      line(ye, col.text, 2);
      if (today) line(yt, col.accent, 1.5, [6, 3]);
      // spot marker + breakevens
      g.strokeStyle = col.warn; g.lineWidth = 1; g.beginPath(); g.moveTo(X(center), mt); g.lineTo(X(center), H - mb); g.stroke();
      g.fillStyle = col.warn; g.textAlign = 'left'; g.fillText(`spot ${U.fmtPrice(center)}`, X(center) + 3, mt);
      const a = analyze(ls, L);
      g.fillStyle = col.muted;
      for (const b of a.breakevens) if (b >= lo && b <= hi) { g.beginPath(); g.arc(X(b), Y(0), 3.5, 0, Math.PI * 2); g.fill(); }
      // legend
      g.textAlign = 'right'; g.textBaseline = 'top'; g.fillStyle = col.text; g.fillText('At expiry', W - mr, mt);
      if (today) { g.fillStyle = col.accent; g.fillText('Today (model)', W - mr, mt + 14); }
      // hover
      if (st.hover != null && st.hover >= ml && st.hover <= W - mr) {
        const s = lo + (st.hover - ml) / (W - ml - mr) * (hi - lo);
        g.strokeStyle = col.muted; g.beginPath(); g.moveTo(st.hover, mt); g.lineTo(st.hover, H - mb); g.stroke();
        const pe = payoffAtExpiry(ls, s, L), pt = today ? payoffToday(ls, s, L, opts) : null;
        tip.hidden = false;
        tip.style.left = Math.min(st.hover + 10, W - 170) + 'px';
        tip.textContent = `Underlying ${U.fmtPrice(s)} (${((s / center - 1) * 100).toFixed(2)}%)\nExpiry P&L ₹${U.fmtPrice(pe, 0)}${pt != null ? `\nToday P&L ₹${U.fmtPrice(pt, 0)}` : ''}`;
      }
    }

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (st.visible) drawPayoff(); }) : null;
    ro?.observe(canvas);
    renderColMenu(); setTab('chain');

    return {
      async show() {
        st.visible = true;
        if (!st.loaded) {
          st.loaded = true;
          if (await loadUnderlyings()) { await loadExpiries(); await loadChain(); }
          else st.loaded = false;
        } else await loadChain();
      },
      hide() { st.visible = false; },
      destroy() { st.visible = false; ro?.disconnect(); el.replaceChildren(); },
    };
  },
};
