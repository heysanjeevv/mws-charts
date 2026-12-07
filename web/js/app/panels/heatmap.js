// Market heatmap: squarified treemap of an index universe from /api/market/heatmap (real Angel One FULL quotes).
// Size = turnover (or volume), colour = % change (clamped +-3 %). Refreshes on show and on demand only.

import { panelHead, menu, iconBtn, textBtn, TI } from '../../quant/ui.js';

const UNIVERSES = ['NIFTY50', 'NIFTYNEXT50', 'NIFTY100', 'NIFTY500', 'NIFTYBANK', 'FNO'];
const UNI_LABEL = { NIFTY50: 'NIFTY 50', NIFTYNEXT50: 'NIFTY NEXT 50', NIFTY100: 'NIFTY 100', NIFTY500: 'NIFTY 500', NIFTYBANK: 'NIFTY BANK', FNO: 'F&O stocks' };
const MODES = [['stocks', 'Stocks', 'Size by turnover'], ['volume', 'Stocks', 'Size by volume'], ['sectors', 'Sectors', 'Turnover-weighted change']];
const ICON = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="2" y="2" width="8" height="8"/><rect x="10" y="2" width="6" height="5"/><rect x="10" y="7" width="6" height="9"/><rect x="2" y="10" width="8" height="6"/></svg>';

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

/** Squarified treemap (Bruls et al.). items: [{w, ...}] with w > 0. Returns [{item, x, y, w, h}]. */
export function squarify(items, x, y, W, H) {
  const out = [];
  const total = items.reduce((s, i) => s + i.w, 0);
  if (!(total > 0) || W <= 0 || H <= 0) return out;
  const scale = (W * H) / total;
  const rest = items.map(i => ({ item: i, a: i.w * scale })).sort((a, b) => b.a - a.a);
  let rx = x, ry = y, rw = W, rh = H;
  const worst = (row, side) => {
    const s = row.reduce((t, r) => t + r.a, 0);
    let mx = 0, mn = Infinity;
    for (const r of row) { mx = Math.max(mx, r.a); mn = Math.min(mn, r.a); }
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  const layoutRow = (row) => {
    const s = row.reduce((t, r) => t + r.a, 0);
    if (rw >= rh) { // vertical strip on the left
      const cw = s / rh; let cy = ry;
      for (const r of row) { const ch = r.a / cw; out.push({ item: r.item, x: rx, y: cy, w: cw, h: ch }); cy += ch; }
      rx += cw; rw -= cw;
    } else {
      const ch = s / rw; let cx = rx;
      for (const r of row) { const cw = r.a / ch; out.push({ item: r.item, x: cx, y: ry, w: cw, h: ch }); cx += cw; }
      ry += ch; rh -= ch;
    }
  };
  let row = [];
  while (rest.length) {
    const side = Math.min(rw, rh);
    const next = rest[0];
    if (!row.length || worst([...row, next], side) <= worst(row, side)) { row.push(next); rest.shift(); }
    else { layoutRow(row); row = []; }
  }
  if (row.length) layoutRow(row);
  return out;
}

export default {
  id: 'heatmap',
  title: 'Heatmap',
  area: 'bottom',
  icon: ICON,
  mount(el, app) {
    const U = app.util;
    const st = { universe: 'NIFTY50', mode: 'stocks', data: null, loading: false, visible: false };
    el.classList.add('heatmap', 'tvp');
    const modeLabel = () => { const m = MODES.find(x => x[0] === st.mode); return st.mode === 'sectors' ? 'Sectors' : m[2]; };
    const uniBtn = textBtn(UNI_LABEL[st.universe], () => menu(uniBtn, UNIVERSES.map(u => ({ label: UNI_LABEL[u] || u, checked: u === st.universe, onclick: () => { st.universe = u; uniBtn.setLabel(UNI_LABEL[u] || u); load(); } }))), { caret: true, title: 'Index universe' });
    const modeBtn = textBtn(modeLabel(), () => menu(modeBtn, [
      { section: 'Stocks grouped by industry' },
      { label: 'Size by turnover', checked: st.mode === 'stocks', onclick: () => setMode('stocks') },
      { label: 'Size by volume', checked: st.mode === 'volume', onclick: () => setMode('volume') },
      { section: 'Sectors' },
      { label: 'Sectors (turnover-weighted change)', checked: st.mode === 'sectors', onclick: () => setMode('sectors') },
    ]), { caret: true, title: 'Size and grouping' });
    function setMode(m) { st.mode = m; modeBtn.setLabel(modeLabel()); head.setTitle(m === 'sectors' ? 'Sector heatmap' : 'Stock heatmap'); render(); }
    const refresh = iconBtn(TI.refresh, 'Refresh quotes', () => load());
    const stats = h('div', { class: 'row heatmap-stats' });
    const legend = h('div', { class: 'heatmap-legend muted' });
    const scale = h('div', { class: 'tvp-legend heatmap-scale' });
    const canvas = h('div', { class: 'heatmap-map grow' });
    const head = panelHead({
      title: 'Stock heatmap',
      menu: () => [
        { label: 'Stock heatmap (size by turnover)', checked: st.mode === 'stocks', onclick: () => setMode('stocks') },
        { label: 'Stock heatmap (size by volume)', checked: st.mode === 'volume', onclick: () => setMode('volume') },
        { label: 'Sector heatmap', checked: st.mode === 'sectors', onclick: () => setMode('sectors') },
      ],
      left: [h('span', { class: 'tvp-vsep' }), uniBtn, modeBtn, refresh],
      right: [stats],
    });
    // Below the heatmap (scroll down): Smart Money and Sector Map from Market Lab, served by this same server at /lab,
    // embedded live. They load only when scrolled into view.
    const LAB = '/lab';
    const labPart = (title, path, height) => h('section', { class: 'heatmap-lab' },
      h('div', { class: 'heatmap-lab-head' }, h('b', { text: title }), h('span', { class: 'muted', text: ' · Market Lab' }), h('span', { class: 'grow' }),
        h('a', { href: LAB + path, target: '_blank', rel: 'noopener', text: 'Open full page ↗' })),
      h('iframe', { src: LAB + path + '?v=' + Date.now(), loading: 'lazy', title, style: `height:${height}px`, referrerpolicy: 'no-referrer' }),
      h('div', { class: 'muted heatmap-lab-note', text: 'Market Lab runs inside this server (/lab) and starts its feeds when this section is open.' }));
    const scroller = h('div', { class: 'heatmap-scroll' }, canvas, h('div', { class: 'heatmap-foot' }, scale, legend),
      labPart('Smart Money', '/smart.html', 900), labPart('Sector Map', '/sector.html', 860));
    el.append(head, scroller);
    scale.append(...[-3, -2, -1, 0, 1, 2, 3].map(v => h('span', { style: `background:${color(v)}`, text: (v > 0 ? '+' : '') + v + '%' })));

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (st.visible) render(); }) : null;
    ro?.observe(canvas);

    function color(chg) {
      if (chg == null || !isFinite(chg)) return 'var(--bg3)';
      const c = Math.max(-3, Math.min(3, chg));
      if (Math.abs(c) < 0.005) return 'var(--bg3)';
      const p = Math.round(15 + Math.abs(c) / 3 * 80);
      return `color-mix(in srgb, var(${c > 0 ? '--up' : '--down'}) ${p}%, var(--bg3))`;
    }
    const pctTxt = (v) => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';

    async function load() {
      if (st.loading) return;
      st.loading = true; refresh.disabled = true;
      stats.replaceChildren(h('span', { class: 'muted', text: `Loading ${st.universe}...` }));
      try {
        st.data = await app.api.get(`/api/market/heatmap?universe_name=${encodeURIComponent(st.universe)}`);
      } catch (e) {
        st.data = null;
        canvas.replaceChildren(h('div', { class: 'empty', text: `Heatmap unavailable: ${e.message}` }));
        stats.replaceChildren();
        return;
      } finally { st.loading = false; refresh.disabled = false; }
      resub();
      render();
    }

    // ---- live: Angel One ticks update price, % and colour in place (4x a second); layout refreshes every 15 s ----
    let subKeys = [], offTicks = null, dirty = false, lastLayout = 0;
    function resub() {
      const keys = (st.data?.rows || []).map(r => r.key);
      app.live.unsub(subKeys); subKeys = keys; app.live.sub(keys);
      if (!offTicks) offTicks = app.live.on('ticks', onTicks);
    }
    function onTicks(batch) {
      if (!st.data || !st.visible) return;
      for (const r of st.data.rows) {
        const t = batch[r.key]; if (!t || t.ltp == null) continue;
        r.ltp = t.ltp;
        if (t.close) r.chgp = (t.ltp / t.close - 1) * 100;
        if (t.vol) { r.vol = t.vol; r.turnover = t.vol * (t.atp || t.ltp) / 1e7; }
        dirty = true;
      }
    }
    const liveTimer = setInterval(() => {
      if (!dirty || !st.visible || !st.data) return;
      dirty = false;
      const d = st.data;
      d.advances = d.rows.filter(r => (r.chgp || 0) > 0).length; d.declines = d.rows.filter(r => (r.chgp || 0) < 0).length;
      d.unchanged = d.rows.length - d.advances - d.declines; d.ad_ratio = d.declines ? +(d.advances / d.declines).toFixed(2) : null; d.asof = Date.now() / 1000;
      if (Date.now() - lastLayout > 15000 || st.mode === 'sectors') { render(); return; }
      for (const r of d.rows) {                                    // patch tiles without moving them
        const el2 = canvas.querySelector(`[data-k="${CSS.escape(r.key)}"]`); if (!el2) continue;
        el2.style.background = color(r.chgp);
        const sp = el2.querySelector('span'); if (sp) sp.textContent = sub(r);
        el2.title = `${r.symbol} (${r.industry})\nLTP ${U.fmtPrice(r.ltp)}  ${pctTxt(r.chgp)}\nVolume ${U.fmtVol(r.vol)}  Turnover ${U.fmtPrice(r.turnover)} Cr`;
      }
      const sc = stats.children;
      if (sc.length >= 5) { sc[0].textContent = `Advances ${d.advances}`; sc[1].textContent = `Declines ${d.declines}`; sc[2].textContent = `Unchanged ${d.unchanged}`; sc[3].textContent = `A/D ${d.ad_ratio ?? '—'}`; sc[4].textContent = 'Live · ' + U.fmtDateTime(d.asof); }
    }, 250);
    const sub = r => pctTxt(r.chgp);              // tiles show % change only (price is in the tooltip)

    function groups(rows, sizeKey) {
      const g = new Map();
      for (const r of rows) {
        const k = r.industry || 'Other';
        if (!g.has(k)) g.set(k, { name: k, rows: [], w: 0, tw: 0, tsum: 0 });
        const x = g.get(k);
        const w = Math.max(0, Number(r[sizeKey]) || 0);
        x.rows.push({ ...r, w });
        x.w += w;
        if (r.chgp != null) { x.tsum += (r.turnover || 0) * r.chgp; x.tw += r.turnover || 0; }
      }
      for (const x of g.values()) x.chg = x.tw > 0 ? x.tsum / x.tw : null;
      return [...g.values()];
    }

    function render() {
      const d = st.data;
      if (!d) return;
      stats.replaceChildren(
        h('span', { class: 'up', text: `Advances ${d.advances}` }), h('span', { class: 'down', text: `Declines ${d.declines}` }),
        h('span', { class: 'muted', text: `Unchanged ${d.unchanged}` }), h('span', { class: 'muted', text: `A/D ${d.ad_ratio ?? '—'}` }),
        h('span', { class: 'muted', text: U.fmtDateTime(d.asof) }));
      const W = canvas.clientWidth, H = canvas.clientHeight;
      if (!d.rows.length) { canvas.replaceChildren(h('div', { class: 'empty', text: 'No quotes returned for this universe.' })); return; }
      if (W < 20 || H < 20) return;
      const sizeKey = st.mode === 'volume' ? 'vol' : 'turnover';
      const gs = groups(d.rows, sizeKey).filter(g => g.w > 0);
      const zero = d.rows.filter(r => !(Number(r[sizeKey]) > 0)).length;
      const nodes = [];
      if (st.mode === 'sectors') {
        for (const t of squarify(gs, 0, 0, W, H)) {
          const g = t.item;
          nodes.push(tile(t, g.chg, `${g.name}`, pctTxt(g.chg), `${g.name}\n${g.rows.length} stocks, turnover ${U.fmtPrice(g.w)} Cr\nTurnover-weighted change ${pctTxt(g.chg)}`, null, 'heatmap-sector'));
        }
      } else {
        for (const gt of squarify(gs, 0, 0, W, H)) {
          const g = gt.item, head = gt.h > 40 && gt.w > 60 ? 14 : 0;
          nodes.push(h('div', { class: 'heatmap-group', style: `left:${gt.x}px;top:${gt.y}px;width:${gt.w}px;height:${gt.h}px` }, head ? h('div', { class: 'heatmap-ghead', text: `${g.name} ${pctTxt(g.chg)}` }) : null));
          for (const t of squarify(g.rows.filter(r => r.w > 0), gt.x + 1, gt.y + head + 1, gt.w - 2, gt.h - head - 2)) {
            const r = t.item;
            nodes.push(tile(t, r.chgp, r.symbol, sub(r),
              `${r.symbol} (${r.industry})\nLTP ${U.fmtPrice(r.ltp)}  ${pctTxt(r.chgp)}\nVolume ${U.fmtVol(r.vol)}  Turnover ${U.fmtPrice(r.turnover)} Cr`, r.key));
          }
        }
      }
      canvas.replaceChildren(...nodes);
      lastLayout = Date.now();
      legend.textContent = `Size: ${st.mode === 'volume' ? 'traded volume (shares)' : 'turnover (volume x average price)'}${st.mode === 'sectors' ? '; sector colour = turnover-weighted average change (market-cap weighting is not available from this data source)' : ''}. Colour: change vs previous close, clamped at ±3 %.${zero ? ` ${zero} symbol(s) with zero ${sizeKey} are not drawn.` : ''} Click a stock to open its chart.`;
      legend.title = legend.textContent;
    }

    function tile(t, chg, label, sub, title, key, extra = '') {
      const small = t.w < 46 || t.h < 26;
      return h('div', {
        class: `heatmap-tile ${extra}${key ? ' heatmap-click' : ''}`, title, 'data-k': key || null,
        style: `left:${t.x}px;top:${t.y}px;width:${Math.max(0, t.w)}px;height:${Math.max(0, t.h)}px;background:${color(chg)}`,
        onclick: key ? () => app.openSymbol(key) : null,
      }, small ? null : h('b', { text: label }), small || t.h < 40 ? null : h('span', { text: sub }));
    }

    return {
      show() { st.visible = true; load(); },
      hide() { st.visible = false; app.live.unsub(subKeys); subKeys = []; },
      destroy() { st.visible = false; clearInterval(liveTimer); offTicks?.(); app.live.unsub(subKeys); ro?.disconnect(); el.replaceChildren(); },
    };
  },
};
