// Market depth (best 5 bid/ask from Angel One SnapQuote) and a time & sales tape built from successive ticks.
import { ICON } from '../ui.js';
import { esc, fmtPrice, fmtVol, fmtTime } from '../../core/util.js';

export default {
  id: 'depth', title: 'Market depth', area: 'right', icon: ICON.depth,
  mount(el, app) {
    let key = null, off = null, d = null, tape = [], lastVol = null, source = '';
    function sub() {
      const c = app.active(); if (!c?.ins || c.ins.key === key) return;
      if (key) { off?.(); app.live.unsub([key], true); }
      key = c.ins.key; tape = []; lastVol = null; d = null;
      app.live.sub([key], true);
      off = app.live.on('tick:' + key, t => {
        if (t.depth) { d = t; source = 'live SnapQuote'; }
        if (t.vol != null && lastVol != null && t.vol > lastVol) { tape.unshift({ t: t.ltt || t.t, p: t.ltp, q: t.vol - lastVol, side: d?.depth ? (t.ltp >= (d.depth.sell?.[0]?.price ?? Infinity) ? 'buy' : t.ltp <= (d.depth.buy?.[0]?.price ?? -Infinity) ? 'sell' : 'mid') : 'mid' }); tape = tape.slice(0, 80); }
        if (t.vol != null) lastVol = t.vol;
        draw();
      });
      snapshot();
    }
    async function snapshot() {
      try { const q = (await app.api.get('/api/quote?mode=FULL&keys=' + encodeURIComponent(key)))[key]; if (q?.depth && !d) { d = q; source = 'REST snapshot ' + (q.exch_time || ''); } draw(); } catch (e) { el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
    }
    function draw() {
      if (!el.offsetParent) return;
      const c = app.active(); const dec = c?.ins?.tick < 0.01 ? 4 : 2;
      if (!d?.depth) { el.innerHTML = '<div class="empty">Waiting for depth… (needs market hours or a quote snapshot)</div>'; return; }
      const ok = x => x && x.price > 0 && x.qty > 0, buy = (d.depth.buy || []).filter(ok), sell = (d.depth.sell || []).filter(ok);
      if (!buy.length && !sell.length) { el.innerHTML = `<div class="empty">No resting orders in the book right now (market closed or illiquid).<br>LTP ${fmtPrice(d.ltp, dec)} · ${esc(source)}</div>`; return; }
      const mx = Math.max(1, ...buy.map(x => x.qty), ...sell.map(x => x.qty));
      const tb = d.tbq, ts = d.tsq;
      el.innerHTML = `<div class="depth-row muted" style="font-size:11px"><span>Orders</span><span style="text-align:center">Price</span><span style="text-align:right">Qty</span></div>
        ${sell.slice().reverse().map(x => `<div class="depth-row"><div class="bar" style="right:0;width:${x.qty / mx * 100}%;background:var(--down)"></div><span>${x.orders}</span><span class="down" style="text-align:center">${fmtPrice(x.price, dec)}</span><span style="text-align:right">${fmtVol(x.qty)}</span></div>`).join('')}
        <div class="depth-row" style="border-top:1px solid var(--border);border-bottom:1px solid var(--border);font-weight:600"><span>LTP</span><span style="text-align:center">${fmtPrice(d.ltp, dec)}</span><span style="text-align:right" class="muted">${sell[0] && buy[0] ? 'spread ' + fmtPrice(sell[0].price - buy[0].price, dec) : ''}</span></div>
        ${buy.map(x => `<div class="depth-row"><div class="bar" style="right:0;width:${x.qty / mx * 100}%;background:var(--up)"></div><span>${x.orders}</span><span class="up" style="text-align:center">${fmtPrice(x.price, dec)}</span><span style="text-align:right">${fmtVol(x.qty)}</span></div>`).join('')}
        ${tb != null ? `<div style="padding:8px 10px"><div style="display:flex;height:8px;border-radius:4px;overflow:hidden"><div style="width:${tb / (tb + ts || 1) * 100}%;background:var(--up)"></div><div style="flex:1;background:var(--down)"></div></div><div class="row muted" style="font-size:11px;justify-content:space-between"><span>Total buy ${fmtVol(tb)}</span><span>Total sell ${fmtVol(ts)}</span></div></div>` : ''}
        <div class="muted" style="font-size:11px;padding:0 10px">${esc(source)} · Angel One provides best 5 levels.</div>
        <div class="section-t">Time & sales (from ticks)</div>
        <table class="tbl"><tbody>${tape.map(x => `<tr><td>${fmtTime(x.t, true)}</td><td class="${x.side === 'buy' ? 'up' : x.side === 'sell' ? 'down' : ''}">${fmtPrice(x.p, dec)}</td><td>${fmtVol(x.q)}</td></tr>`).join('') || '<tr><td class="muted" style="white-space:normal">Appears while the market trades. Built from volume changes between WebSocket ticks, so several trades can be merged into one row; side is inferred from best bid/ask.</td></tr>'}</tbody></table>`;
    }
    const offS = app.on('symbol', () => { if (el.offsetParent) sub(); });
    return { show() { sub(); draw(); }, hide() { if (key) { off?.(); app.live.unsub([key], true); key = null; } }, destroy() { offS(); off?.(); } };
  },
};
