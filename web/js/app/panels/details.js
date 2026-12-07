// Symbol details: instrument master data + Angel One FULL quote (OHLC, 52-week, circuits, OI, depth totals).
import { ICON } from '../ui.js';
import { esc, fmtPrice, fmtVol, fmtDateTime } from '../../core/util.js';

export default {
  id: 'details', title: 'Symbol details', area: 'right', icon: ICON.details,
  mount(el, app) {
    let key = null, q = {}, off = null;
    async function refresh() {
      const c = app.active(); if (!c?.ins) return;
      if (key !== c.ins.key) { off?.(); key = c.ins.key; off = app.live.on('tick:' + key, t => { Object.assign(q, t); draw(); }); }
      try { q = (await app.api.get('/api/quote?mode=FULL&keys=' + encodeURIComponent(key)))[key] || {}; } catch (e) { q = { error: e.message }; }
      Object.assign(q, app.live.ticks.get(key) || {});
      draw();
    }
    function draw() {
      const i = app.active()?.ins; if (!i) return;
      const dec = i.tick < 0.01 ? 4 : 2, ch = q.ltp != null && q.close ? q.ltp - q.close : null;
      const row = (k, v) => `<span class="k">${esc(k)}</span><span>${v ?? '—'}</span>`;
      el.innerHTML = `<div style="padding:12px 10px 4px"><div style="font-size:18px;font-weight:700">${esc(i.display)}</div><div class="muted">${esc(i.name)} · ${esc(i.exch)} · ${esc(i.type)}</div>
        <div style="font-size:26px;font-weight:600;margin-top:8px">${fmtPrice(q.ltp, dec)} <span style="font-size:14px" class="${ch >= 0 ? 'up' : 'down'}">${ch == null ? '' : `${ch >= 0 ? '+' : ''}${fmtPrice(ch, dec)} (${(ch / q.close * 100).toFixed(2)}%)`}</span></div>
        <div class="muted" style="font-size:11px">${q.exch_time ? 'Exchange time ' + esc(q.exch_time) : q.t ? 'Tick ' + fmtDateTime(q.t) + ' IST' : ''}${q.error ? ' · ' + esc(q.error) : ''}</div></div>
        <div class="section-t">Session</div><div class="kv">${row('Open', fmtPrice(q.open, dec))}${row('High', fmtPrice(q.high, dec))}${row('Low', fmtPrice(q.low, dec))}${row('Previous close', fmtPrice(q.close, dec))}
        ${row('Avg. traded price', fmtPrice(q.atp, dec))}${row('Volume', fmtVol(q.vol))}${row('Last trade qty', q.ltq ?? '—')}${i.type === 'FUT' || i.type === 'OPT' ? row('Open interest', fmtVol(q.oi)) : ''}
        ${row('Total buy qty', fmtVol(q.tbq))}${row('Total sell qty', fmtVol(q.tsq))}</div>
        <div class="section-t">Range & limits</div><div class="kv">${row('52-week high', fmtPrice(q.h52, dec))}${row('52-week low', fmtPrice(q.l52, dec))}${row('Upper circuit', fmtPrice(q.uc, dec))}${row('Lower circuit', fmtPrice(q.lc, dec))}
        ${q.h52 && q.ltp ? row('From 52-wk high', ((q.ltp / q.h52 - 1) * 100).toFixed(2) + '%') : ''}</div>
        <div class="section-t">Contract</div><div class="kv">${row('Trading symbol', esc(i.symbol))}${row('Token', esc(i.token))}${row('Lot size', i.lot)}${row('Tick size', i.tick)}${i.expiry ? row('Expiry', esc(i.expiry)) : ''}${i.strike ? row('Strike', fmtPrice(i.strike)) : ''}${i.option ? row('Option', i.option) : ''}</div>
        <p class="muted" style="font-size:11px;padding:0 10px 12px">Source: Angel One SmartAPI quote + WebSocket. Fundamentals (financials, ratios, holdings) need a licensed fundamentals provider and are not shown.</p>`;
    }
    const offS = app.on('symbol', () => { if (el.offsetParent) refresh(); });
    return { show: refresh, destroy() { off?.(); offS(); } };
  },
};
