// Company research report shown under the watchlist (and in a wide "Full report" window).
// Data: GET /api/research?key=… — built live on the server from NSE, Yahoo Finance and Angel One daily candles
// (server keeps a copy for at most 10 minutes). Nothing is invented: a value the sources did not give shows "—".
import { esc, fmtPrice, fmtDateTime } from '../../core/util.js';
import { modal } from '../ui.js';

const TABS = [['score', 'Score'], ['business', 'Business'], ['fin', 'Financials'], ['tech', 'Technicals'], ['peers', 'Peers']];
const D = '—';
const crore = v => v == null ? D : (v < 0 ? '−' : '') + '₹' + Math.abs(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(v / 1e7) < 100 ? 1 : 0 }) + ' cr';
const pct = (v, sign = false, d = 1) => v == null ? D : `${sign && v > 0 ? '+' : ''}${v.toFixed(d)}%`;
const updn = v => v == null ? '' : v >= 0 ? 'up' : 'down';
const num = (v, d = 1) => v == null ? D : Number(v).toFixed(d);
const tone = s => s == null ? 'na' : s >= 75 ? 'good' : s >= 60 ? 'ok' : s >= 45 ? 'mid' : 'bad';
const shortDate = iso => { if (!iso) return D; const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }); };

export function eligible(ins) { return !!ins && ins.exch === 'NSE' && ins.type === 'EQ'; }

export function createResearch(host, app) {
  let key = null, ins = null, data = null, err = null, loading = false, req = 0;
  let tab = app.prefs.researchTab || 'score', open = app.prefs.researchOpen !== false, pivotP = 'daily';

  async function load() {
    if (!key) return;
    const my = ++req, k = key;
    loading = true; err = null; render();
    try {
      const d = await app.api.get('/api/research?key=' + encodeURIComponent(k));
      if (my !== req || k !== key) return;
      data = d;
    } catch (e) { if (my === req) err = e.message || String(e); }
    if (my === req) { loading = false; render(); }
  }

  function render() {
    if (!key) { host.innerHTML = ''; return; }
    host.innerHTML = `<div class="rs">
      <div class="rs-h"><button class="rs-tog" data-act="toggle" aria-expanded="${open}"><span class="rs-caret">${open ? '⌄' : '›'}</span>Research</button>
        <span class="grow"></span>${open && data ? `<button class="btn sm" data-act="refresh" title="Load again (the server keeps a copy for up to 10 minutes)">Reload</button>` : ''}
        <button class="btn sm" data-act="full" ${data ? '' : 'disabled'}>Full report</button></div>
      ${open ? body() : ''}</div>`;
  }

  function body() {
    if (loading && !data) return `<div class="rs-empty">Loading research for ${esc(ins?.display || '')} from NSE, Yahoo Finance and Angel One…</div>`;
    if (err && !data) return `<div class="rs-empty">Could not load research: ${esc(err)}</div>`;
    if (!data) return '';
    return `<div class="rs-tabs">${TABS.map(([id, l]) => `<button class="rs-tab${tab === id ? ' on' : ''}" data-tab="${id}">${l}</button>`).join('')}</div>
      ${loading ? '<div class="rs-mini muted">Updating…</div>' : ''}
      <div class="rs-pane">${pane(tab, data)}</div>${foot(data)}`;
  }

  host.addEventListener('click', e => {
    const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; app.prefs.researchTab = tab; app.savePrefs?.(); return render(); }
    const pv = e.target.closest('[data-piv]'); if (pv) { pivotP = pv.dataset.piv; return render(); }
    const pr = e.target.closest('[data-peer]'); if (pr && pr.dataset.peer) return app.openSymbol(pr.dataset.peer);
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'toggle') { open = !open; app.prefs.researchOpen = open; app.savePrefs?.(); render(); if (open && !data && !loading) load(); }
    if (a === 'more') { const p = e.target.previousElementSibling; p.classList.toggle('clamp'); e.target.textContent = p.classList.contains('clamp') ? 'Show more' : 'Show less'; }
    if (a === 'refresh') load();
    if (a === 'full' && data) full();
  });

  function full() {
    const d = data;
    const el = document.createElement('div'); el.className = 'rs rs-full';
    const draw = () => {
      el.innerHTML = `<div class="rs-fhead"><div><b>${esc(d.name || d.symbol)}</b> <span class="muted">${esc(d.symbol)} · NSE · ₹${fmtPrice(d.price)}</span></div>${verdictChips(d.score)}</div>
        <div class="rs-grid">${TABS.map(([id, l]) => `<section class="rs-card"><h3>${l}</h3>${pane(id, d, true)}</section>`).join('')}</div>${foot(d)}`;
    };
    draw();
    el.addEventListener('click', e => {
      const pv = e.target.closest('[data-piv]'); if (pv) { pivotP = pv.dataset.piv; draw(); }
      const pr = e.target.closest('[data-peer]'); if (pr && pr.dataset.peer) app.openSymbol(pr.dataset.peer);
    });
    modal({ title: `Research report: ${d.name || d.symbol}`, body: el, wide: true, cls: 'rs-modal' });
  }

  return {
    show(next) {
      if (!eligible(next)) { if (key) { key = null; ins = null; data = null; err = null; req++; render(); } return; }
      if (next.key === key) return;
      key = next.key; ins = next; data = null; err = null; loading = false; req++;
      render(); if (open) load();
    },
    refresh() { if (key && open) load(); },
    destroy() { req++; host.innerHTML = ''; },
  };

  // ------------------------------------------------------------------ panes
  function pane(id, d, wide = false) {
    try {
      return id === 'score' ? paneScore(d) : id === 'business' ? paneBusiness(d, wide) : id === 'fin' ? paneFin(d) : id === 'tech' ? paneTech(d) : panePeers(d);
    } catch (e) { return `<div class="rs-empty">This section could not be drawn (${esc(e.message)}).</div>`; }
  }

  function src(list, d, extra = '') {
    const s = (list || []).filter(Boolean);
    return `<div class="rs-src">As of ${esc(fmtDateTime(d.asof))}${extra ? ' · ' + esc(extra) : ''} · Source: ${s.length ? esc(s.join(', ')) : 'none available'}</div>`;
  }

  function sec(title, inner, openSec = true) {
    return `<details class="rs-sec"${openSec ? ' open' : ''}><summary>${esc(title)}</summary><div class="rs-sec-b">${inner}</div></details>`;
  }

  function kv(rows) {
    return `<div class="rs-kv">${rows.map(r => `<span title="${esc(r.hint || '')}">${esc(r.k)}${r.hint ? ' <i class="rs-q">?</i>' : ''}</span><b>${esc(r.v ?? D)}</b>`).join('')}</div>`;
  }

  function verdictChips(s) {
    if (!s || s.overall == null) return '<span class="chip">Not enough data to score</span>';
    return `<span class="rs-chip ${tone(s.overall)}">${esc(s.label)} · ${s.overall}/100</span>${s.view ? `<span class="rs-chip view-${s.view.toLowerCase()}">Model view: ${esc(s.view)}</span>` : ''}`;
  }

  function paneScore(d) {
    const s = d.score || {}, f = s.fair;
    const bars = (s.subs || []).map(x => `<div class="rs-sub"><div class="rs-sub-h"><span>${esc(x.label)}</span><b>${x.score == null ? D : x.score}</b></div>
      <div class="rs-bar"><i class="${tone(x.score)}" style="width:${x.score ?? 0}%"></i></div><div class="rs-why">${esc(x.reason)}</div></div>`).join('');
    let fair = '<div class="muted">Fair value range: not available (needs earnings and a sector PE, or 3+ analyst targets).</div>';
    if (f) {
      const lo = Math.min(f.low, d.price ?? f.low) * 0.97, hi = Math.max(f.high, d.price ?? f.high) * 1.03, x = v => ((v - lo) / (hi - lo) * 100).toFixed(1);
      fair = `<div class="rs-fair"><div class="rs-fair-h">Fair value range <b>₹${fmtPrice(f.low)} – ₹${fmtPrice(f.high)}</b> <span class="${updn(f.upside)}">(middle ${pct(f.upside, true)} from ₹${fmtPrice(d.price)})</span></div>
        <div class="rs-fbar"><span class="rng" style="left:${x(f.low)}%;width:${(x(f.high) - x(f.low)).toString()}%"></span><span class="mk" style="left:${x(d.price)}%" title="Current price"></span></div>
        <ul class="rs-list">${f.methods.map(m => `<li>${esc(m.name)}: <b>₹${fmtPrice(m.value)}</b> <span class="muted">(${esc(m.note)})</span></li>`).join('')}</ul></div>`;
    }
    return `<div class="rs-score"><div class="rs-big ${tone(s.overall)}">${s.overall ?? D}<small>/100</small></div><div>${verdictChips(s)}
        <div class="rs-mini muted">Weighted from ${s.weight_used ?? 0}% of the scorecard that had data</div></div></div>
      ${bars}${fair}<div class="rs-note">${esc(s.note || d.note)}</div>
      ${src(['NSE', 'Yahoo Finance', 'Angel One daily candles'], d, 'how it is worked out: docs/RESEARCH_SCORE.md')}`;
  }

  function paneBusiness(d, wide) {
    const b = d.business || {}, c = b.classification || {}, own = b.ownership || {}, sh = own.shareholding || [];
    const desc = b.description ? `<p class="rs-desc${wide ? '' : ' clamp'}">${esc(b.description)}</p>${wide ? '' : '<button class="rs-more" data-act="more">Show more</button>'}` : '<div class="muted">No business description available.</div>';
    const kind = { bank: 'Bank', lender: 'Lender (finance company)', insurer: 'Insurance company', company: 'Operating company' }[b.kind] || D;
    const cls = kv([{ k: 'Sector', v: c.sector || c.macro || D }, { k: 'Industry', v: c.industry || D }, { k: 'Business type (NSE)', v: c.basic_industry || D },
      { k: 'Market value', v: b.mcap_text || D }, { k: 'Size', v: b.cap_category || D, hint: 'From Nifty index membership: Nifty 100 = large, Midcap 150 = mid, others = small' },
      { k: 'Kind of company', v: kind }, { k: 'Listed on NSE since', v: b.listed || D }, { k: 'Employees', v: b.employees ? Number(b.employees).toLocaleString('en-IN') : D },
      { k: 'Head office', v: b.city || D }]);
    const shp = sh.length ? `<table class="tbl rs-tbl"><tr><th>Quarter</th><th>Promoters</th><th>Public</th></tr>${sh.slice().reverse().map(r => `<tr><td>${shortDate(r.date)}</td><td>${pct(r.promoter, false, 2)}</td><td>${pct(r.public, false, 2)}</td></tr>`).join('')}</table>` : '<div class="muted">Shareholding pattern not available.</div>';
    return sec('What the company does', desc + (b.segments ? `<div class="rs-seg"><b>Segments:</b> ${esc(b.segments)}</div>` : '') + (/^https?:\/\//.test(b.website || '') ? `<div class="rs-mini"><a href="${esc(b.website)}" target="_blank" rel="noopener noreferrer">${esc(b.website.replace(/^https?:\/\//, ''))}</a></div>` : ''))
      + (b.not_do?.length ? sec('What it does not do', `<ul class="rs-list">${b.not_do.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`) : '')
      + sec('Sector and size', cls)
      + sec('Who owns it', shp + kv([{ k: 'Institutions (funds, FIIs, insurers)', v: pct(own.institutions) }, { k: 'Insiders', v: pct(own.insiders), hint: 'Yahoo Finance figure' }]) + '<div class="rs-mini muted">Pledged promoter shares are not in these free sources.</div>')
      + (b.next_meeting ? sec('Next board meeting', `<div>${shortDate(b.next_meeting.date)}: ${esc(b.next_meeting.purpose)}</div>`) : '')
      + src(b.sources, d);
  }

  function paneFin(d) {
    const f = d.financials || {}, q = f.quarters || [];
    const qt = q.length ? `<div class="rs-scroll"><table class="tbl rs-tbl"><tr><th>Quarter</th><th>Total income</th><th>Profit</th><th>Margin</th><th>Profit vs yr ago</th><th>EPS</th></tr>
      ${q.map(r => `<tr><td>${shortDate(r.period)}</td><td>${crore(r.income)}</td><td class="${updn(r.profit)}">${crore(r.profit)}</td><td>${pct(r.margin)}</td><td class="${updn(r.profit_yoy)}">${pct(r.profit_yoy, true)}</td><td>${num(r.eps, 2)}</td></tr>`).join('')}</table></div>
      <div class="rs-mini muted">${esc(f.quarters_basis || '')} results as filed with NSE (NSE shows the last ${q.length} filings). Quarter vs quarter: ${q.slice(0, 4).map(r => pct(r.profit_qoq, true)).join(', ')} profit change.</div>` : '<div class="muted">Quarterly results not available from NSE.</div>';
    const an = (f.annual || []).length ? `<table class="tbl rs-tbl"><tr><th>Year</th><th>Revenue</th><th>Profit</th><th>Free cash flow</th></tr>${f.annual.slice().reverse().map(a => `<tr><td>${esc(a.year)}</td><td>${esc(a.revenue)}</td><td>${esc(a.profit)}</td><td>${esc(a.fcf)}</td></tr>`).join('')}</table>` : '<div class="muted">Yearly figures not available.</div>';
    return (f.summary?.length ? `<ul class="rs-list rs-plain">${f.summary.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '')
      + sec('Key numbers', kv(f.rows || [])) + sec('Price and value', kv(f.valuation || []))
      + sec('Last quarters', qt) + sec('Last years', an, false) + src(f.sources, d);
  }

  function paneTech(d) {
    const t = d.technicals || {};
    if (t.price == null) return `<div class="rs-empty">No daily candles available from Angel One for technicals.</div>${src([], d)}`;
    const e = t.ema || {}, rel = n => e[n] == null ? D : `₹${fmtPrice(e[n])} <span class="${t.price > e[n] ? 'up' : 'down'}">${t.price > e[n] ? 'above' : 'below'}</span>`;
    const lv = (a, cls) => (a || []).length ? a.map(x => `<span class="rs-lv ${cls}" title="${x.touches} touch${x.touches > 1 ? 'es' : ''}">₹${fmtPrice(x.price)}</span>`).join('') : '<span class="muted">none found</span>';
    const piv = (t.pivots || {})[pivotP];
    const names = ['R4', 'R3', 'R2', 'R1', 'P', 'S1', 'S2', 'S3', 'S4'];
    const pt = piv ? `<table class="tbl rs-tbl"><tr><th></th><th>Classic</th><th>Fibonacci</th><th>Camarilla</th></tr>${names.filter(n => ['classic', 'fibonacci', 'camarilla'].some(m => piv[m]?.[n] != null)).map(n => `<tr class="${n === 'P' ? 'rs-pp' : ''}"><td>${n === 'P' ? 'Pivot' : n}</td>${['classic', 'fibonacci', 'camarilla'].map(m => `<td>${piv[m]?.[n] != null ? fmtPrice(piv[m][n]) : D}</td>`).join('')}</tr>`).join('')}</table><div class="rs-mini muted">From ${esc(/^\d{4}-\d\d-\d\d$/.test(piv.from) ? shortDate(piv.from) : piv.from)} high, low and close. R = resistance above, S = support below.</div>` : '<div class="muted">Not enough history.</div>';
    const pos = t.pos52 == null ? D : `<div class="wl-rng"><span>${fmtPrice(t.low52)}</span><div class="wl-rbar"><i style="left:${Math.max(0, Math.min(100, t.pos52))}%"></i></div><span>${fmtPrice(t.high52)}</span></div>`;
    return `<div class="rs-trend">${esc(t.trend || '')}</div>${t.warning ? `<div class="rs-err">${esc(t.warning)}</div>` : ''}`
      + sec('Trend and momentum', `<div class="rs-kv"><span>Price (last close)</span><b>₹${fmtPrice(t.price)}</b><span>20-day average</span><b>${rel(20)}</b><span>50-day average</span><b>${rel(50)}</b><span>200-day average</span><b>${rel(200)}</b>
        <span>RSI (14)</span><b>${num(t.rsi)}</b><span>MACD</span><b>${t.macd ? `${num(t.macd.macd, 2)} / ${num(t.macd.signal, 2)}` : D}</b><span>1-year return</span><b class="${updn(t.ret_1y)}">${pct(t.ret_1y, true)}</b></div>
        <ul class="rs-list">${[t.rsi_text && `RSI: ${t.rsi_text}.`, t.macd_text, t.vol_text].filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`)
      + sec('52-week range', `${pos}<div class="rs-mini">${t.pos52 == null ? '' : `${num(t.pos52, 0)}% of the way from the low to the high · ${pct(t.from_high, true)} from the high${t.range_source ? ' · range from NSE' : ''}`}</div>`)
      + sec('Typical daily move', `<div>On a normal day the price moves about <b>₹${fmtPrice(t.atr)}</b> (${pct(t.atr_pct, false, 2)}), based on the 14-day average true range.</div>`)
      + sec('Support and resistance', `<div class="rs-mini muted">Price turning points of the last year, nearest first.</div><div class="rs-lvs"><span class="rs-lvh">Resistance</span>${lv(t.resistance, 'res')}</div><div class="rs-lvs"><span class="rs-lvh">Support</span>${lv(t.support, 'sup')}</div>`)
      + sec('Pivot points', `<div class="rs-seg-btns">${['daily', 'weekly', 'monthly'].map(p => `<button class="rs-tab${pivotP === p ? ' on' : ''}" data-piv="${p}">${p[0].toUpperCase() + p.slice(1)}</button>`).join('')}</div>${pt}`)
      + src(t.sources, d, `${t.bars} daily candles to ${shortDate(t.bar_date)}`);
  }

  function panePeers(d) {
    const p = d.peers || {}, rows = p.rows || [], me = p.self || {};
    if (!rows.length) return `<div class="rs-empty">No peers found${p.error ? ': ' + esc(p.error) : ''}.</div>${src([], d)}`;
    return `<div class="rs-mini muted">Companies in the same NSE industry${p.industry ? ` (${esc(p.industry)})` : ''}, closest in size first. Click one to open its chart.</div>
      <div class="rs-scroll"><table class="tbl rs-tbl rs-peers"><tr><th>Company</th><th>PE</th><th>Market value</th><th>1 year</th></tr>
      <tr class="rs-me"><td>${esc(d.symbol)} <span class="muted">(this)</span></td><td>${num(me.pe)}</td><td>${crore(me.mcap)}</td><td class="${updn(me.ret_1y)}">${pct(me.ret_1y, true)}</td></tr>
      ${rows.map(r => `<tr data-peer="${esc(r.key || '')}" class="${r.key ? 'rs-click' : ''}" title="${esc(r.name)}${r.basic_industry ? ' · ' + esc(r.basic_industry) : ''} · ${esc(r.match)}"><td>${esc(r.symbol)}</td><td>${num(r.pe)}</td><td>${crore(r.mcap)}</td><td class="${updn(r.ret_1y)}">${pct(r.ret_1y, true)}</td></tr>`).join('')}</table></div>
      ${src(['NSE (PE, market value, industry)', 'Yahoo Finance (1-year return)'], d)}`;
  }

  function foot(d) {
    const e = d.errors || [];
    return (e.length ? `<div class="rs-err">Some sources did not answer: ${e.map(x => `${esc(x.source)} (${esc(x.message)})`).join('; ')}. Their numbers show as —.</div>` : '')
      + `<div class="rs-mini muted">${d.cached ? 'Saved copy from' : 'Fetched'} ${esc(fmtDateTime(d.asof))}. Refreshed from the sources at most every 10 minutes.</div>`;
  }
}
