// Chart types: build the display series (real or synthetic) and draw it.
import { heikinAshi, renko, lineBreak, kagi, pointFigure, rangeBars, tpoProfile, sessionVolumeProfile } from './transforms.js';
import { atr } from '../indicators/lib.js';
import { hexA } from './util.js';

export const CHART_TYPES = [
  { id: 'candles', name: 'Candles' }, { id: 'hollow', name: 'Hollow candles' }, { id: 'bars', name: 'Bars (OHLC)' },
  { id: 'hlc', name: 'HLC bars' }, { id: 'highlow', name: 'High-low' }, { id: 'line', name: 'Line' },
  { id: 'linemarkers', name: 'Line with markers' }, { id: 'step', name: 'Step line' }, { id: 'area', name: 'Area' },
  { id: 'hlcarea', name: 'HLC area' }, { id: 'baseline', name: 'Baseline' }, { id: 'columns', name: 'Columns' },
  { id: 'volcandles', name: 'Volume candles' },
  { id: 'heikinashi', name: 'Heikin Ashi', synthetic: true }, { id: 'renko', name: 'Renko', synthetic: true, params: ['boxSize', 'atrLength'] },
  { id: 'linebreak', name: 'Line break', synthetic: true, params: ['lines'] }, { id: 'kagi', name: 'Kagi', synthetic: true, params: ['reversal', 'percent'] },
  { id: 'pnf', name: 'Point & figure', synthetic: true, params: ['boxSize', 'reversal'] }, { id: 'range', name: 'Range bars', synthetic: true, params: ['range'] },
  { id: 'svp', name: 'Session volume profile' }, { id: 'tpo', name: 'Time price opportunity (TPO)' },
  { id: 'footprint', name: 'Volume footprint', disabled: 'Needs tick-by-tick trades with aggressor side; Angel One does not provide them. Not faked.' },
];

const asF = a => (a instanceof Float64Array ? a : Float64Array.from(a));
function f64Bars(b) { return { time: asF(b.time), open: asF(b.open), high: asF(b.high), low: asF(b.low), close: asF(b.close), volume: asF(b.volume) }; }

function autoBox(b, mult = 1) { // ATR(14) of the LAST bar, rounded: documented repaint, so we freeze it per data load
  const a = atr(b, 14); let v = NaN; for (let i = a.length - 1; i >= 0; i--) if (isFinite(a[i])) { v = a[i]; break; }
  if (!isFinite(v)) v = (b.close[b.close.length - 1] || 1) * 0.01;
  const m = Math.pow(10, Math.floor(Math.log10(v * mult)));
  return Math.max(0.05, Math.round(v * mult / m) * m);
}

export function buildDisplay(bars, type, params = {}, meta = {}) {
  const n = bars.time.length;
  if (!n) return Object.assign(f64Bars(bars), { synthetic: false });
  const b = f64Bars(bars);
  let d;
  switch (type) {
    case 'heikinashi': d = heikinAshi(b); d.label = 'Heikin Ashi'; break;
    case 'renko': { const box = +params.boxSize || (params._autoBox ||= autoBox(b)); d = renko(b, { boxSize: box }); d.label = `Renko ${box}`; break; }
    case 'linebreak': d = lineBreak(b, { lines: +params.lines || 3 }); d.label = `${+params.lines || 3}-line break`; break;
    case 'range': { const r = +params.range || (params._autoRange ||= autoBox(b, 1)); d = rangeBars(b, { range: r }); d.label = `Range ${r} (OHLC approx.)`; break; }
    case 'kagi': {
      const rev = +params.reversal || (params._autoRev ||= autoBox(b, 2));
      const k = kagi(b, { reversal: rev, percent: !!params.percent });
      const L = k.lines, m = L.length;
      d = { time: new Float64Array(m), open: new Float64Array(m), high: new Float64Array(m), low: new Float64Array(m), close: new Float64Array(m), volume: new Float64Array(m), synthetic: true, kagi: L, label: `Kagi ${rev}${params.percent ? '%' : ''}` };
      L.forEach((l, i) => { d.time[i] = l.time; d.open[i] = l.from; d.close[i] = l.to; d.high[i] = Math.max(l.from, l.to); d.low[i] = Math.min(l.from, l.to); });
      break;
    }
    case 'pnf': {
      const box = +params.boxSize || (params._autoBox ||= autoBox(b));
      const p = pointFigure(b, { boxSize: box, reversal: +params.reversal || 3 });
      const C = p.columns, m = C.length;
      d = { time: new Float64Array(m), open: new Float64Array(m), high: new Float64Array(m), low: new Float64Array(m), close: new Float64Array(m), volume: new Float64Array(m), synthetic: true, pnf: p, label: `P&F ${box}×${+params.reversal || 3}` };
      C.forEach((c, i) => { d.time[i] = c.endTime; d.high[i] = c.top + box / 2; d.low[i] = c.bottom - box / 2; d.open[i] = c.type === 'X' ? c.bottom : c.top; d.close[i] = c.type === 'X' ? c.top : c.bottom; });
      break;
    }
    default: d = b; d.synthetic = false;
  }
  if (type === 'tpo' && meta.intraday) d.tpo = tpoProfile(b, { periodMinutes: 30, sessionStartIST: '09:15' });
  if (type === 'svp' && meta.intraday) d.svp = sessionVolumeProfile(b, { rows: 24, sessionStartIST: '00:00' });
  d.bars = d.synthetic ? d : b;
  return d;
}

export function seriesRange(d, a, b, type) {
  let lo = Infinity, hi = -Infinity;
  const lineOnly = ['line', 'linemarkers', 'step', 'area', 'baseline', 'columns'].includes(type);
  for (let i = a; i <= b; i++) {
    if (lineOnly) { const v = d.close[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    else { if (d.low[i] < lo) lo = d.low[i]; if (d.high[i] > hi) hi = d.high[i]; }
  }
  if (type === 'columns') lo = Math.min(lo, 0);
  return [lo, hi];
}

export function renderSeries(ch, c, p, a, b) {
  const d = ch.disp, th = ch.theme, sp = ch.view.spacing, type = ch.settings.type;
  const bw = Math.max(1, sp * ch.settings.candleWidth);
  const X = i => ch.xOf(i), Y = v => ch.yOf(p, v);
  const up = ch.settings.colorByPrev ? (i => d.close[i] >= (i > 0 ? d.close[i - 1] : d.open[i])) : (i => d.close[i] >= d.open[i]);
  if (type === 'kagi' && d.kagi) {
    let prevTo = null;
    for (let i = a; i <= b; i++) {
      const l = d.kagi[i]; if (!l) continue;
      const x = X(i);
      if (i > 0 && d.kagi[i - 1]) { c.strokeStyle = th.text; c.lineWidth = 1; c.beginPath(); c.moveTo(X(i - 1), Y(l.from)); c.lineTo(x, Y(l.from)); c.stroke(); }
      for (const pt of l.parts || [{ from: l.from, to: l.to, yang: l.dir === 'up' }]) {
        c.strokeStyle = pt.yang ? th.up : th.down; c.lineWidth = pt.yang ? 3 : 1.2;
        c.beginPath(); c.moveTo(x, Y(pt.from)); c.lineTo(x, Y(pt.to)); c.stroke();
      }
      prevTo = l.to;
    }
    return;
  }
  if (type === 'pnf' && d.pnf) {
    const box = d.pnf.boxSize, h = Math.abs(Y(0) - Y(box)) || Math.abs(Y(d.close[0]) - Y(d.close[0] + box));
    const r = Math.max(2, Math.min(sp, h) * 0.42);
    c.lineWidth = 1.5;
    for (let i = a; i <= b; i++) {
      const col = d.pnf.columns[i]; if (!col) continue;
      const x = X(i);
      for (let k = 0; k < col.boxes; k++) {
        const y = Y(col.bottom + k * box);
        if (col.type === 'X') { c.strokeStyle = th.up; c.beginPath(); c.moveTo(x - r, y - r); c.lineTo(x + r, y + r); c.moveTo(x + r, y - r); c.lineTo(x - r, y + r); c.stroke(); }
        else { c.strokeStyle = th.down; c.beginPath(); c.arc(x, y, r, 0, 7); c.stroke(); }
      }
    }
    return;
  }
  if (type === 'tpo' && d.tpo) { renderTPO(ch, c, p, a, b); return; }
  if (['line', 'linemarkers', 'step', 'area', 'baseline'].includes(type)) {
    const col = th.line;
    const pts = []; for (let i = a; i <= b; i++) pts.push([X(i), Y(d.close[i])]);
    if (type === 'area' || type === 'baseline') {
      const baseV = type === 'baseline' ? (ch.settings.typeParams.base || d.close[Math.max(0, a)]) : null;
      const yb = baseV != null ? Y(baseV) : p.top + p.height;
      if (type === 'baseline') {
        for (const [clipTop, color] of [[true, th.up], [false, th.down]]) {
          c.save(); c.beginPath(); clipTop ? c.rect(0, p.top, ch.W, yb - p.top) : c.rect(0, yb, ch.W, p.top + p.height - yb); c.clip();
          c.fillStyle = hexA(color, 0.18); c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.lineTo(pts[pts.length - 1][0], yb); c.lineTo(pts[0][0], yb); c.fill();
          c.strokeStyle = color; c.lineWidth = 1.6; c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); c.restore();
        }
        c.strokeStyle = hexA(th.text, 0.5); c.setLineDash([4, 4]); c.beginPath(); c.moveTo(ch.plotX0, yb); c.lineTo(ch.plotX0 + ch.plotW, yb); c.stroke(); c.setLineDash([]);
        return;
      }
      const g = c.createLinearGradient(0, p.top, 0, p.top + p.height); g.addColorStop(0, hexA(col, 0.35)); g.addColorStop(1, hexA(col, 0.02));
      c.fillStyle = g; c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); if (pts.length) { c.lineTo(pts[pts.length - 1][0], yb); c.lineTo(pts[0][0], yb); } c.fill();
    }
    c.strokeStyle = col; c.lineWidth = 1.8; c.beginPath();
    pts.forEach(([x, y], k) => { if (!k) c.moveTo(x, y); else if (type === 'step') { c.lineTo(x, pts[k - 1][1]); c.lineTo(x, y); } else c.lineTo(x, y); });
    c.stroke();
    if (type === 'linemarkers') { c.fillStyle = col; for (const [x, y] of pts) { c.beginPath(); c.arc(x, y, Math.min(3, sp / 3), 0, 7); c.fill(); } }
    return;
  }
  if (type === 'hlcarea') {
    const ptsH = [], ptsL = [], ptsC = [];
    for (let i = a; i <= b; i++) { ptsH.push([X(i), Y(d.high[i])]); ptsL.push([X(i), Y(d.low[i])]); ptsC.push([X(i), Y(d.close[i])]); }
    c.fillStyle = hexA(th.up, 0.12); c.beginPath(); ptsH.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); for (let k = ptsC.length - 1; k >= 0; k--) c.lineTo(...ptsC[k]); c.fill();
    c.fillStyle = hexA(th.down, 0.12); c.beginPath(); ptsC.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); for (let k = ptsL.length - 1; k >= 0; k--) c.lineTo(...ptsL[k]); c.fill();
    for (const [pts, col] of [[ptsH, th.up], [ptsL, th.down], [ptsC, th.line]]) { c.strokeStyle = col; c.lineWidth = 1.3; c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); }
    return;
  }
  if (type === 'columns') {
    const y0 = Y(Math.max(p.min, 0));
    for (let i = a; i <= b; i++) { c.fillStyle = i > 0 && d.close[i] >= d.close[i - 1] ? th.up : th.down; const y = Y(d.close[i]); c.fillRect(Math.round(X(i) - bw / 2), Math.min(y, y0), Math.max(1, Math.round(bw)), Math.abs(y0 - y)); }
    return;
  }
  // bar-like types
  let vmax = 0;
  if (type === 'volcandles') for (let i = a; i <= b; i++) vmax = Math.max(vmax, d.volume[i]);
  const thin = bw < 3;
  let barCol = null;   // script barcolor() overrides (last visible indicator wins)
  if (!ch.hiddenIndicators) for (const inst of ch.indicators.values()) if (inst.visible && inst.result?.barcolor) barCol = inst.result.barcolor;
  for (let i = a; i <= b; i++) {
    const x = Math.round(X(i)), o = d.open[i], h = d.high[i], l = d.low[i], cl = d.close[i], isUp = up(i);
    const yo = Y(o), yh = Y(h), yl = Y(l), yc = Y(cl);
    const col = barCol?.[i] || (isUp ? th.up : th.down);
    if (type === 'bars' || type === 'hlc' || type === 'highlow') {
      c.strokeStyle = type === 'highlow' ? th.line : col; c.lineWidth = Math.max(1, Math.min(2, bw / 4));
      const half = Math.max(2, bw / 2);
      c.beginPath(); c.moveTo(x + 0.5, yh); c.lineTo(x + 0.5, yl);
      if (type !== 'highlow') { if (type === 'bars') { c.moveTo(x - half, yo); c.lineTo(x + 0.5, yo); } c.moveTo(x + 0.5, yc); c.lineTo(x + half, yc); }
      c.stroke();
      continue;
    }
    let w = bw;
    if (type === 'volcandles' && vmax) w = Math.max(1, bw * (0.25 + 0.75 * Math.sqrt(d.volume[i] / vmax)) * 1.3);
    // wick
    c.strokeStyle = isUp ? th.wickUp : th.wickDown; c.lineWidth = 1;
    c.beginPath(); c.moveTo(x + 0.5, yh); c.lineTo(x + 0.5, yl); c.stroke();
    const top = Math.min(yo, yc), hh = Math.max(1, Math.abs(yo - yc));
    if (thin) { c.fillStyle = col; c.fillRect(x, top, 1, hh); continue; }
    const xl = Math.round(x - w / 2), ww = Math.round(w);
    if (type === 'hollow') {
      // hollow: close>open hollow; color by close vs previous close
      const pc = i > 0 ? d.close[i - 1] : o, colH = cl >= pc ? th.up : th.down;
      c.strokeStyle = colH; c.fillStyle = colH;
      if (cl >= o) { c.fillStyle = th.bg; c.fillRect(xl, top, ww, hh); c.strokeRect(xl + 0.5, top + 0.5, ww - 1, hh - 1); }
      else c.fillRect(xl, top, ww, hh);
      continue;
    }
    c.fillStyle = col; c.fillRect(xl, top, ww, hh);
    const bc = barCol?.[i] || (isUp ? th.borderUp : th.borderDown);
    if (bc !== col) { c.strokeStyle = bc; c.strokeRect(xl + 0.5, top + 0.5, ww - 1, hh - 1); }
  }
  if (type === 'svp' && d.svp) renderSVP(ch, c, p, a, b);
}

function renderSVP(ch, c, p, a, b) {
  const th = ch.theme;
  for (const s of ch.disp.svp) {
    if (s.endIndex < a || s.startIndex > b) continue;
    const x0 = ch.xOf(s.startIndex) - ch.view.spacing / 2, wMax = (s.endIndex - s.startIndex + 1) * ch.view.spacing * 0.9;
    const mx = Math.max(...s.rows.map(r => r.up + r.down)); if (!mx) continue;
    for (const r of s.rows) {
      const y1 = ch.yOf(p, r.hi), y2 = ch.yOf(p, r.lo), h = Math.max(1, Math.abs(y2 - y1) - 1);
      const inVA = r.lo >= s.val - 1e-9 && r.hi <= s.vah + 1e-9;
      const w = (r.up + r.down) / mx * wMax;
      c.fillStyle = hexA(th.accent, inVA ? 0.28 : 0.12); c.fillRect(x0, Math.min(y1, y2), w, h);
    }
    c.strokeStyle = '#f59e0b'; c.lineWidth = 1; const yp = ch.yOf(p, s.poc); c.beginPath(); c.moveTo(x0, yp); c.lineTo(x0 + wMax, yp); c.stroke();
  }
}

function renderTPO(ch, c, p, a, b) {
  const th = ch.theme;
  c.font = '9px ui-monospace, Menlo, monospace'; c.textBaseline = 'middle'; c.textAlign = 'left';
  for (const s of ch.disp.tpo) {
    if (s.endIndex < a || s.startIndex > b) continue;
    const x0 = ch.xOf(s.startIndex) - ch.view.spacing / 2, maxW = (s.endIndex - s.startIndex + 1) * ch.view.spacing;
    const rowH = Math.abs(ch.yOf(p, 0) - ch.yOf(p, s.tickSize)) || 6;
    const cw = Math.min(7, maxW / Math.max(1, ...s.rows.map(r => r.count)));
    for (const r of s.rows) {
      const y = ch.yOf(p, r.price), inVA = r.price >= s.val && r.price <= s.vah;
      if (rowH < 7 || cw < 5) { c.fillStyle = hexA(r.price === s.poc ? '#f59e0b' : th.accent, inVA ? 0.6 : 0.3); c.fillRect(x0, y - Math.max(1, rowH / 2), r.count * Math.max(cw, 1.5), Math.max(1, rowH - 1)); }
      else { c.fillStyle = r.price === s.poc ? '#f59e0b' : inVA ? th.textStrong : th.text; c.fillText(r.letters, x0, y); }
    }
  }
  c.font = '11px -apple-system, BlinkMacSystemFont, Trebuchet MS, Roboto, sans-serif';
}
