// Object tree: indicators and drawings of the active chart, with show/hide, lock, select and delete.
import { ICON } from '../ui.js';
import { esc } from '../../core/util.js';
import { TOOLS } from '../../drawings/tools.js';

export default {
  id: 'objects', title: 'Object tree', area: 'right', icon: ICON.objects,
  mount(el, app) {
    let tab = 'tree', hoverI = null, offX = null;
    function dataWindow(c) {
      const ch = c.chart, d = ch.disp, n = ch.n; if (!n) return '<div class="empty">No data</div>';
      const i = hoverI != null ? Math.max(0, Math.min(n - 1, hoverI)) : n - 1, dec = ch.priceDec;
      const f = v => app.util.fmtPrice(v, dec), pc = i > 0 ? d.close[i - 1] : d.open[i];
      const rows = [['Date', app.util.fmtDateTime(d.time[i], ch.meta.intraday)], ['Open', f(d.open[i])], ['High', f(d.high[i])], ['Low', f(d.low[i])], ['Close', f(d.close[i])],
        ['Change', `${(d.close[i] - pc >= 0 ? '+' : '') + f(d.close[i] - pc)} (${((d.close[i] / pc - 1) * 100).toFixed(2)}%)`], ['Volume', app.util.fmtVol(d.volume[i])]];
      let html = `<div class="section-t">${esc(c.ins?.display || '')} · ${esc(c.tf)}</div><div class="kv">${rows.map(([k, v]) => `<span class="k">${k}</span><span>${v}</span>`).join('')}</div>`;
      for (const inst of ch.indicators.values()) {
        if (!inst.result) continue;
        html += `<div class="section-t">${esc(inst.def.short || inst.def.name)}</div><div class="kv">` + (inst.def.plots || []).map(p => { const a = inst.result.plots?.[p.key]; const v = a ? a[i - (p.offset || 0)] : NaN; return `<span class="k" style="color:${esc(inst.style[p.key]?.color || p.color)}">${esc(p.title || p.key)}</span><span>${isFinite(v) ? (+v).toFixed(2) : '∅'}</span>`; }).join('') + '</div>';
      }
      return html;
    }
    function draw() {
      const c = app.active(); if (!c || !el.offsetParent) return;
      if (offX?.cell !== c) { offX?.off(); offX = { cell: c, off: c.chart.on('crosshair', h => { hoverI = h ? h.i : null; if (tab === 'data') draw(); }) }; }
      const tabs = `<div class="row" style="padding:6px 8px"><div class="tabs"><button class="tab${tab === 'tree' ? ' on' : ''}" data-tab="tree">Object tree</button><button class="tab${tab === 'data' ? ' on' : ''}" data-tab="data">Data window</button></div></div>`;
      if (tab === 'data') { el.innerHTML = tabs + dataWindow(c); return; }
      const inds = [...c.chart.indicators.values()].filter(x => !x.def.id?.startsWith('replay'));
      const dr = c.drawings.items;
      el.innerHTML = tabs + `<div class="section-t">${esc(c.ins?.display || '')} · ${esc(c.tf)} · ${esc(c.chart.settings.type)}</div>
        <div class="section-t">Indicators (${inds.length})</div>${inds.map(x => `<div class="ot-row" data-ind="${x.id}"><span class="nm" data-a="settings">${esc(x.def.name)} <span class="muted">${x.pane === 'main' ? 'overlay' : 'pane'}</span></span>
          <button class="icon-btn" data-a="toggle" title="Show/hide">${x.visible ? ICON.eye : ICON.eyeoff}</button><button class="icon-btn" data-a="remove" title="Remove">${ICON.trash}</button></div>`).join('') || '<div class="empty" style="padding:10px">None</div>'}
        <div class="section-t">Drawings (${dr.length})</div>${dr.map(d => `<div class="ot-row${c.drawings.sel === d.id ? ' sel' : ''}" data-d="${d.id}"><span style="width:10px;height:10px;border-radius:2px;background:${esc(d.style.color)}"></span><span class="nm" data-a="select">${esc(TOOLS[d.tool]?.name || d.tool)}${d.style.text ? ' · ' + esc(d.style.text.slice(0, 20)) : ''}</span>
          <button class="icon-btn" data-a="hide">${d.hidden ? ICON.eyeoff : ICON.eye}</button><button class="icon-btn" data-a="lock">${d.locked ? ICON.lock : ICON.unlock}</button><button class="icon-btn" data-a="del">${ICON.trash}</button></div>`).join('') || '<div class="empty" style="padding:10px">None</div>'}`;
    }
    el.onclick = e => {
      const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; return draw(); }
      const c = app.active(); const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      const ir = e.target.closest('[data-ind]'), dr = e.target.closest('[data-d]');
      if (ir) app.onLegend(c, a, ir.dataset.ind);
      if (dr) {
        const d = c.drawings.items.find(x => x.id === dr.dataset.d); if (!d) return;
        if (a === 'select') { c.drawings.sel = d.id; const t = d.pts.find(p => p.t != null)?.t; if (t) c.chart.goToTime(t); c.chart.invalidate(); }
        if (a === 'hide') c.drawings.toggleHide(d); if (a === 'lock') c.drawings.toggleLock(d);
        if (a === 'del') { app.history(c); c.drawings.store.remove(d.id); }
      }
      setTimeout(draw, 30);
    };
    const offs = [app.on('active', draw), app.on('symbol', draw), app.on('drawingselect', draw)];
    const offStore = app.drawingStore.on('change', () => setTimeout(draw, 0));
    const t = setInterval(() => { if (el.offsetParent) draw(); }, 2000);
    return { show: draw, destroy() { offs.forEach(f => f()); offStore(); clearInterval(t); } };
  },
};
