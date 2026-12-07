// Drawing tool definitions. Each tool turns its anchor points (in pixels) into geometry primitives; the
// manager draws and hit-tests those primitives, so every tool gets the same select/drag/resize behaviour.
// Primitive kinds: line {a,b,ext:[l,r]}, poly {pts, closed, fill}, ellipse {cx,cy,rx,ry,rot,fill,start,end},
// text {x,y,text,align,baseline,size,bg,color}, rect {x,y,w,h,fill}.
import { fmtPrice, fmtDateTime, hexA } from '../core/util.js';

export const FIB_LEVELS = [
  { v: 0, c: '#9aa3b5' }, { v: 0.236, c: '#f0485b' }, { v: 0.382, c: '#f59e0b' }, { v: 0.5, c: '#22c55e' },
  { v: 0.618, c: '#14b8a6' }, { v: 0.786, c: '#3b82f6' }, { v: 1, c: '#9aa3b5' }, { v: 1.618, c: '#7c5cff' },
  { v: 2.618, c: '#ec4899' }, { v: 3.618, c: '#f0485b' }, { v: 4.236, c: '#a855f7' }];
const GANN_ANGLES = [[1, 8], [1, 4], [1, 3], [1, 2], [1, 1], [2, 1], [3, 1], [4, 1], [8, 1]];

const L = (a, b, o = {}) => ({ k: 'line', a, b, ...o });
const T = (x, y, text, o = {}) => ({ k: 'text', x, y, text, ...o });
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function fibLevels(d) { return (d.style.levels || FIB_LEVELS).filter(l => l.on !== false); }
// prices of two pixel points on the main pane; fib levels are computed in PRICE space (correct on log scale too)
const prOf = (ch, y) => ch.priceAt(ch.mainPane, y);
const yOfP = (ch, v) => ch.yOf(ch.mainPane, v);
const fmtP = (ch, v) => fmtPrice(v, ch.priceDec);
const lvlTxt = v => String(+v.toFixed(3));
// time-price helpers for handles: convert a pixel back to a stored point
const ext2 = d => [!!d.style.extendL, !!d.style.extendR];

export const TOOLS = {
  // ---------------------------------------------------------------- lines
  trend: { name: 'Trend line', group: 'Lines', n: 2, key: 'Alt+T', lineLike: true, lineAlert: true, geom: (P, d) => [L(P[0], P[1], { ext: [d.style.extendL, d.style.extendR] })] },
  ray: { name: 'Ray', group: 'Lines', n: 2, lineLike: true, lineAlert: true, geom: (P, d) => [L(P[0], P[1], { ext: [false, true] })] },
  extended: { name: 'Extended line', group: 'Lines', n: 2, lineLike: true, lineAlert: true, geom: P => [L(P[0], P[1], { ext: [true, true] })] },
  arrowline: { name: 'Arrow', group: 'Lines', n: 2, lineLike: true, geom: P => [L(P[0], P[1], { arrow: true })] },
  angle: {
    name: 'Trend angle', group: 'Lines', n: 2, lineLike: true, geom: (P, d, ch) => {
      const ang = Math.atan2(P[0][1] - P[1][1], P[1][0] - P[0][0]) * 180 / Math.PI;
      return [L(P[0], P[1]), L(P[0], [P[0][0] + 60, P[0][1]], { dash: [3, 3], width: 1 }),
        { k: 'ellipse', cx: P[0][0], cy: P[0][1], rx: 30, ry: 30, start: -Math.max(0, ang) * Math.PI / 180, end: -Math.min(0, ang) * Math.PI / 180, noFill: true },
        T(P[0][0] + 36, P[0][1] - 8, ang.toFixed(1) + '°')];
    } },
  hline: { name: 'Horizontal line', group: 'Lines', n: 1, key: 'Alt+H', axisPrice: true, lock: 'p', priceAlert: true, geom: (P, d, ch) => [L([0, P[0][1]], [1, P[0][1]], { ext: [true, true] })] },
  hray: { name: 'Horizontal ray', group: 'Lines', n: 1, axisPrice: true, priceAlert: true, geom: P => [L(P[0], [P[0][0] + 1, P[0][1]], { ext: [false, true] })] },
  vline: { name: 'Vertical line', group: 'Lines', n: 1, key: 'Alt+V', axisTime: true, lock: 't', geom: (P, d, ch) => [L([P[0][0], 0], [P[0][0], 1], { ext: [true, true] })] },
  crossline: { name: 'Cross line', group: 'Lines', n: 1, axisPrice: true, axisTime: true, geom: P => [L([0, P[0][1]], [1, P[0][1]], { ext: [true, true] }), L([P[0][0], 0], [P[0][0], 1], { ext: [true, true] })] },

  // ---------------------------------------------------------------- channels
  parallel: {
    name: 'Parallel channel', group: 'Channels', n: 3, geom: (P, d) => {
      const dy = P[2][1] - P[0][1] - (P[1][1] - P[0][1]) * ((P[2][0] - P[0][0]) / ((P[1][0] - P[0][0]) || 1));
      const a2 = [P[0][0], P[0][1] + dy], b2 = [P[1][0], P[1][1] + dy];
      const ext = [d.style.extendL, d.style.extendR];
      return [{ k: 'poly', pts: [P[0], P[1], b2, a2], closed: true, fill: true, noStroke: true }, L(P[0], P[1], { ext }), L(a2, b2, { ext }), L(mid(P[0], a2), mid(P[1], b2), { dash: [4, 4], width: 1, ext })];
    } },
  regression: {
    name: 'Regression channel', group: 'Channels', n: 2, handles: (P, d, ch, g) => { const c = g.find(x => x.k === 'line' && x.dash); return c ? (P[0][0] <= P[1][0] ? [c.a, c.b] : [c.b, c.a]) : P; }, geom: (P, d, ch) => {
      const i0 = Math.round(ch.indexAtX(Math.min(P[0][0], P[1][0]))), i1 = Math.round(ch.indexAtX(Math.max(P[0][0], P[1][0])));
      const a = Math.max(0, i0), b = Math.min(ch.n - 1, i1); if (b - a < 2) return [L(P[0], P[1])];
      const cl = ch.disp.close; let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (let i = a; i <= b; i++) { n++; sx += i; sy += cl[i]; sxx += i * i; sxy += i * cl[i]; }
      const m = (n * sxy - sx * sy) / (n * sxx - sx * sx), c0 = (sy - m * sx) / n;
      let dev = 0; for (let i = a; i <= b; i++) dev += (cl[i] - (m * i + c0)) ** 2; dev = Math.sqrt(dev / n) * (d.style.devs || 2);
      const pane = ch.mainPane, pt = (i, off) => [ch.xOf(i), ch.yOf(pane, m * i + c0 + off)];
      const ext = ext2(d);
      return [{ k: 'poly', pts: [pt(a, dev), pt(b, dev), pt(b, -dev), pt(a, -dev)], closed: true, fill: true, noStroke: true },
        L(pt(a, 0), pt(b, 0), { dash: [4, 4], ext }), L(pt(a, dev), pt(b, dev), { ext }), L(pt(a, -dev), pt(b, -dev), { ext })];
    } },
  disjoint: { name: 'Disjoint channel', group: 'Channels', n: 4, geom: (P, d) => [{ k: 'poly', pts: [P[0], P[1], P[3], P[2]], closed: true, fill: true, noStroke: true }, L(P[0], P[1], { ext: ext2(d) }), L(P[2], P[3], { ext: ext2(d) })] },
  flatchannel: {
    name: 'Flat top/bottom', group: 'Channels', n: 3, geom: (P, d) => {
      const a2 = [P[0][0], P[2][1]], b2 = [P[1][0], P[2][1]];
      return [{ k: 'poly', pts: [P[0], P[1], b2, a2], closed: true, fill: true, noStroke: true }, L(P[0], P[1], { ext: ext2(d) }), L(a2, b2, { ext: ext2(d) })];
    } },

  // ---------------------------------------------------------------- fibonacci
  fibret: {
    name: 'Fib retracement', group: 'Fibonacci', n: 2, key: 'Alt+F', fib: true, geom: (P, d, ch) => {
      const out = [], x0 = Math.min(P[0][0], P[1][0]), x1 = Math.max(P[0][0], P[1][0]);
      let a = prOf(ch, P[0][1]), b = prOf(ch, P[1][1]); if (d.style.reverse) [a, b] = [b, a];
      const levels = fibLevels(d).filter(l => l.v <= 1 || d.style.showExt !== false).sort((u, v) => u.v - v.v);
      let prev = null;
      for (const l of levels) {
        const price = b + (a - b) * l.v, y = yOfP(ch, price);   // level 0 at the 2nd point, 1 at the 1st (TradingView)
        if (prev) out.push({ k: 'rect', x: x0, y: Math.min(prev.y, y), w: x1 - x0, h: Math.abs(prev.y - y), fill: hexA(l.c, 0.08), ext: ext2(d) });
        out.push(L([x0, y], [x1, y], { color: l.c, width: 1, ext: ext2(d) }));
        out.push(T(x0 - 4, y, `${lvlTxt(l.v)} (${fmtP(ch, price)})`, { align: 'right', baseline: 'middle', color: l.c, size: 10 }));
        prev = { y };
      }
      out.push(L(P[0], P[1], { dash: [3, 3], width: 1 }));
      return out;
    } },
  fibext: {
    name: 'Fib extension', group: 'Fibonacci', n: 2, fib: true, geom: (P, d, ch) => {
      const out = [], x0 = Math.min(P[0][0], P[1][0]), x1 = Math.max(P[0][0], P[1][0]) + 80;
      let a = prOf(ch, P[0][1]), b = prOf(ch, P[1][1]); if (d.style.reverse) [a, b] = [b, a];
      for (const l of fibLevels(d)) { const price = a + (b - a) * l.v, y = yOfP(ch, price); out.push(L([x0, y], [x1, y], { color: l.c, width: 1, ext: ext2(d) })); out.push(T(x1 + 4, y, `${lvlTxt(l.v)} (${fmtP(ch, price)})`, { color: l.c, size: 10, baseline: 'middle' })); }
      out.push(L(P[0], P[1], { dash: [3, 3], width: 1 })); return out;
    } },
  fibtrend: {
    name: 'Trend-based fib extension', group: 'Fibonacci', n: 3, fib: true, geom: (P, d, ch) => {
      // levels = C + (B - A) * level, drawn from C to the right (3 points: A, B, C)
      const out = [L(P[0], P[1], { dash: [3, 3], width: 1 }), L(P[1], P[2], { dash: [3, 3], width: 1 })];
      const A = prOf(ch, P[0][1]), B = prOf(ch, P[1][1]), C = prOf(ch, P[2][1]);
      const sgn = d.style.reverse ? -1 : 1, x0 = Math.min(P[1][0], P[2][0]), x1 = Math.max(P[1][0], P[2][0]) + Math.max(60, Math.abs(P[2][0] - P[1][0]));
      for (const l of fibLevels(d)) { const price = C + sgn * (B - A) * l.v, y = yOfP(ch, price); out.push(L([x0, y], [x1, y], { color: l.c, width: 1, ext: ext2(d) })); out.push(T(x0 - 4, y, `${lvlTxt(l.v)} (${fmtP(ch, price)})`, { color: l.c, size: 10, baseline: 'middle', align: 'right' })); }
      return out;
    } },
  fibchannel: {
    name: 'Fib channel', group: 'Fibonacci', n: 3, fib: true, geom: (P, d, ch) => {
      const dy = P[2][1] - P[0][1] - (P[1][1] - P[0][1]) * ((P[2][0] - P[0][0]) / ((P[1][0] - P[0][0]) || 1));
      const out = [];
      for (const l of fibLevels(d)) { const v = d.style.reverse ? 1 - l.v : l.v, a = [P[0][0], P[0][1] + dy * v], b = [P[1][0], P[1][1] + dy * v]; out.push(L(a, b, { color: l.c, width: 1, ext: ext2(d) }), T(Math.min(a[0], b[0]) - 4, P[0][0] <= P[1][0] ? a[1] : b[1], lvlTxt(l.v), { color: l.c, size: 10, baseline: 'middle', align: 'right' })); }
      return out;
    } },
  fibfan: {
    name: 'Fib speed fan', group: 'Fibonacci', n: 2, fib: true, geom: (P, d) => {
      const out = [];
      for (const l of fibLevels(d).filter(l => l.v > 0 && l.v <= 1)) {
        out.push(L(P[0], [P[1][0], P[1][1] + (P[0][1] - P[1][1]) * l.v], { color: l.c, width: 1, ext: [false, true] }));
        out.push(L(P[0], [P[1][0] + (P[0][0] - P[1][0]) * l.v, P[1][1]], { color: l.c, width: 1, ext: [false, true] }));
      }
      out.push({ k: 'poly', pts: [P[0], [P[1][0], P[0][1]], P[1], [P[0][0], P[1][1]]], closed: true, dash: [2, 4], width: 1 });
      return out;
    } },
  fibarc: {
    name: 'Fib arcs', group: 'Fibonacci', n: 2, fib: true, geom: (P, d) => {
      const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]), up = P[1][1] < P[0][1];
      const out = [L(P[0], P[1], { dash: [3, 3], width: 1 })];
      for (const l of fibLevels(d).filter(l => l.v > 0 && l.v <= 1)) out.push({ k: 'ellipse', cx: P[1][0], cy: P[1][1], rx: r * l.v, ry: r * l.v, start: up ? 0 : Math.PI, end: up ? Math.PI : 2 * Math.PI, color: l.c, noFill: true }, T(P[1][0] + 3, P[1][1] + (up ? 1 : -1) * r * l.v, lvlTxt(l.v), { color: l.c, size: 10, baseline: up ? 'top' : 'bottom' }));
      return out;
    } },
  fibtime: {
    name: 'Fib time zones', group: 'Fibonacci', n: 2, fib: true, geom: (P, d) => {
      const dx = P[1][0] - P[0][0], out = [];
      for (const k of [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89]) { const x = P[0][0] + dx * k; out.push(L([x, 0], [x, 1], { ext: [true, true], width: 1, color: k < 2 ? undefined : '#7c5cff' })); out.push(T(x + 3, P[0][1], String(k), { size: 10 })); }
      return out;
    } },
  fibspiral: {
    name: 'Fib spiral', group: 'Fibonacci', n: 2, fib: true, geom: P => {
      const r0 = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]), a0 = Math.atan2(P[1][1] - P[0][1], P[1][0] - P[0][0]);
      const phi = 1.618033988749895, pts = [];
      for (let th = -4 * Math.PI; th <= 2 * Math.PI; th += 0.08) { const r = r0 * Math.pow(phi, th / (Math.PI / 2)); if (r > 4000) break; pts.push([P[0][0] + r * Math.cos(a0 + th), P[0][1] + r * Math.sin(a0 + th)]); }
      return [{ k: 'poly', pts, closed: false }, L(P[0], P[1], { dash: [3, 3], width: 1 })];
    } },

  // ---------------------------------------------------------------- gann
  gannfan: {
    name: 'Gann fan', group: 'Gann', n: 2, geom: P => {
      const dx = P[1][0] - P[0][0], dy = P[1][1] - P[0][1];
      return [...GANN_ANGLES.map(([a, b]) => L(P[0], [P[0][0] + dx, P[0][1] + dy * a / b], { ext: [false, true], width: a === b ? 1.6 : 1 })),
        ...GANN_ANGLES.map(([a, b]) => T(P[0][0] + dx + 3, P[0][1] + dy * a / b, `${a}/${b}`, { size: 9, baseline: 'middle' }))];
    } },
  gannbox: {
    name: 'Gann box', group: 'Gann', n: 2, geom: P => {
      const out = [{ k: 'rect', x: Math.min(P[0][0], P[1][0]), y: Math.min(P[0][1], P[1][1]), w: Math.abs(P[1][0] - P[0][0]), h: Math.abs(P[1][1] - P[0][1]), fill: 'rgba(124,92,255,0.06)', stroke: true }];
      for (const f of [0.25, 0.382, 0.5, 0.618, 0.75]) { const p = lerp(P[0], P[1], f); out.push(L([p[0], P[0][1]], [p[0], P[1][1]], { width: 1, dash: [2, 3] }), L([P[0][0], p[1]], [P[1][0], p[1]], { width: 1, dash: [2, 3] })); }
      out.push(L(P[0], P[1], { width: 1 }), L([P[0][0], P[1][1]], [P[1][0], P[0][1]], { width: 1 }));
      return out;
    } },
  gannsquare: {
    name: 'Gann square', group: 'Gann', n: 2, geom: P => {
      const s = Math.max(Math.abs(P[1][0] - P[0][0]), Math.abs(P[1][1] - P[0][1])), sx = Math.sign(P[1][0] - P[0][0]) || 1, sy = Math.sign(P[1][1] - P[0][1]) || 1;
      const Q = [P[0][0] + s * sx, P[0][1] + s * sy], out = [{ k: 'rect', x: Math.min(P[0][0], Q[0]), y: Math.min(P[0][1], Q[1]), w: s, h: s, fill: 'rgba(124,92,255,0.05)', stroke: true }];
      for (let k = 1; k < 4; k++) { const f = k / 4; out.push(L([P[0][0] + s * sx * f, P[0][1]], [P[0][0] + s * sx * f, Q[1]], { width: 1, dash: [2, 3] }), L([P[0][0], P[0][1] + s * sy * f], [Q[0], P[0][1] + s * sy * f], { width: 1, dash: [2, 3] })); }
      out.push(L(P[0], Q, { width: 1 }), L([P[0][0], Q[1]], [Q[0], P[0][1]], { width: 1 }));
      return out;
    } },
  ganngrid: {
    name: 'Gann grid', group: 'Gann', n: 2, geom: P => {
      const dx = P[1][0] - P[0][0], dy = P[1][1] - P[0][1], out = [];
      for (let k = -6; k <= 6; k++) { out.push(L([P[0][0] + k * dx, P[0][1]], [P[1][0] + k * dx, P[1][1]], { width: 1, ext: [true, true] })); out.push(L([P[0][0] + k * dx, P[1][1]], [P[1][0] + k * dx, P[0][1]], { width: 1, ext: [true, true], dash: [2, 3] })); }
      return out;
    } },

  // ---------------------------------------------------------------- pitchforks
  pitchfork: { name: 'Andrews pitchfork', group: 'Pitchfork', n: 3, geom: (P, d) => fork(P[0], P[1], P[2], d) },
  schiff: { name: 'Schiff pitchfork', group: 'Pitchfork', n: 3, geom: (P, d) => fork([P[0][0], (P[0][1] + P[1][1]) / 2], P[1], P[2], d, P[0]) },
  modschiff: { name: 'Modified Schiff', group: 'Pitchfork', n: 3, geom: (P, d) => fork(mid(P[0], P[1]), P[1], P[2], d, P[0]) },
  insidefork: { name: 'Inside pitchfork', group: 'Pitchfork', n: 3, geom: (P, d) => fork(mid(P[0], mid(P[1], P[2])), P[1], P[2], d, P[0]) },

  // ---------------------------------------------------------------- shapes
  rect: { name: 'Rectangle', group: 'Shapes', n: 2, key: 'Alt+Shift+R', geom: (P, d) => [{ k: 'rect', x: Math.min(P[0][0], P[1][0]), y: Math.min(P[0][1], P[1][1]), w: Math.abs(P[1][0] - P[0][0]), h: Math.abs(P[1][1] - P[0][1]), fill: true, stroke: true, ext: ext2(d) }] },
  rotrect: {
    name: 'Rotated rectangle', group: 'Shapes', n: 3, geom: P => {
      const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], len = Math.hypot(ux, uy) || 1, nx = -uy / len, ny = ux / len;
      const w = (P[2][0] - P[0][0]) * nx + (P[2][1] - P[0][1]) * ny;
      return [{ k: 'poly', pts: [P[0], P[1], [P[1][0] + nx * w, P[1][1] + ny * w], [P[0][0] + nx * w, P[0][1] + ny * w]], closed: true, fill: true }];
    } },
  circle: { name: 'Circle', group: 'Shapes', n: 2, geom: P => { const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]); return [{ k: 'ellipse', cx: P[0][0], cy: P[0][1], rx: r, ry: r, fill: true }]; } },
  ellipse: { name: 'Ellipse', group: 'Shapes', n: 2, geom: P => [{ k: 'ellipse', cx: (P[0][0] + P[1][0]) / 2, cy: (P[0][1] + P[1][1]) / 2, rx: Math.abs(P[1][0] - P[0][0]) / 2, ry: Math.abs(P[1][1] - P[0][1]) / 2, fill: true }] },
  triangle: { name: 'Triangle', group: 'Shapes', n: 3, geom: P => [{ k: 'poly', pts: P, closed: true, fill: true }] },
  polyline: { name: 'Polyline', group: 'Shapes', n: -1, partial: true, geom: P => [{ k: 'poly', pts: P, closed: false }] },
  path: { name: 'Path', group: 'Annotation', n: -1, partial: true, geom: P => [{ k: 'poly', pts: P, closed: false }, ...(P.length > 1 ? [L(P[P.length - 2], P[P.length - 1], { arrow: true })] : [])] },
  curve: { name: 'Curve', group: 'Annotation', n: 3, geom: P => { const pts = []; for (let t = 0; t <= 1.0001; t += 0.04) { const a = lerp(P[0], P[2], t), b = lerp(P[2], P[1], t); pts.push(lerp(a, b, t)); } return [{ k: 'poly', pts, closed: false }]; } },
  arc: { name: 'Arc', group: 'Shapes', n: 3, geom: P => [{ k: 'poly', pts: arc3(P[0], P[2], P[1]), closed: false }] },

  // ---------------------------------------------------------------- patterns
  hs: { name: 'Head and shoulders', group: 'Patterns', n: 7, partial: true, geom: (P) => pattern(P, ['', 'LS', '', 'Head', '', 'RS', ''], true) },
  ihs: { name: 'Inverse head and shoulders', group: 'Patterns', n: 7, partial: true, geom: (P) => pattern(P, ['', 'LS', '', 'Head', '', 'RS', ''], true) },
  abcd: { name: 'ABCD pattern', group: 'Patterns', n: 4, partial: true, geom: (P, d, ch) => [...pattern(P, ['A', 'B', 'C', 'D']), ...ratioLabels(P, ch, 0)] },
  xabcd: {
    name: 'XABCD pattern', group: 'Patterns', n: 5, partial: true, geom: (P, d, ch) => {
      const out = [{ k: 'poly', pts: P.slice(0, 3), closed: true, fill: true, noStroke: true }];
      if (P.length >= 5) out.push({ k: 'poly', pts: [P[2], P[3], P[4]], closed: true, fill: true, noStroke: true });
      out.push(...pattern(P, ['X', 'A', 'B', 'C', 'D']), ...ratioLabels(P, ch, 0));
      if (P.length >= 5) {   // D measured against XA (dashed X-D)
        const pr = P.map(p => prOf(ch, p[1])), r = Math.abs(pr[4] - pr[1]) / (Math.abs(pr[1] - pr[0]) || 1), m = mid(P[0], P[4]);
        out.push(L(P[0], P[4], { dash: [3, 3], width: 1 }), T(m[0], m[1], r.toFixed(3), { size: 10, align: 'center', baseline: 'middle', bg: true }));
      }
      return out;
    } },
  elliott5: { name: 'Elliott impulse wave', group: 'Patterns', n: 6, partial: true, geom: P => pattern(P, ['(0)', '(1)', '(2)', '(3)', '(4)', '(5)']) },
  elliott3: { name: 'Elliott correction (ABC)', group: 'Patterns', n: 4, partial: true, geom: P => pattern(P, ['(0)', '(A)', '(B)', '(C)']) },
  trianglepat: { name: 'Triangle pattern', group: 'Patterns', n: 4, partial: true, geom: P => [...(P.length >= 4 ? [{ k: 'poly', pts: [P[0], P[1], P[3], P[2]], closed: true, fill: true, noStroke: true }, L(P[1], P[3], { ext: [false, true] })] : []), ...(P.length >= 3 ? [L(P[0], P[2], { ext: [false, true] })] : []), ...pattern(P, ['A', 'B', 'C', 'D'])] },

  // ---------------------------------------------------------------- measurement / position
  pricerange: { name: 'Price range', group: 'Measure', n: 2, geom: (P, d, ch) => measure(P, ch, true, false) },
  daterange: { name: 'Date range', group: 'Measure', n: 2, geom: (P, d, ch) => measure(P, ch, false, true) },
  datepricerange: { name: 'Date and price range', group: 'Measure', n: 2, key: 'Shift+click', geom: (P, d, ch) => measure(P, ch, true, true) },
  long: { name: 'Long position', group: 'Measure', n: 3, position: 'long', handles: P => positionHandles(P), geom: (P, d, ch) => position(P, d, ch, true) },
  short: { name: 'Short position', group: 'Measure', n: 3, position: 'short', handles: P => positionHandles(P), geom: (P, d, ch) => position(P, d, ch, false) },

  // ---------------------------------------------------------------- annotation
  text: { name: 'Text', group: 'Annotation', n: 1, text: true, free: true, geom: (P, d) => [T(P[0][0], P[0][1], d.style.text || 'Text', { size: d.style.fontSize || 14, color: d.style.color, hitBox: true })] },
  anchoredtext: { name: 'Anchored text', group: 'Annotation', n: 1, text: true, anchored: true, geom: (P, d) => [T(P[0][0], P[0][1], d.style.text || 'Note', { size: d.style.fontSize || 14, color: d.style.color, bg: true, hitBox: true })] },
  note: { name: 'Note', group: 'Annotation', n: 1, text: true, geom: (P, d) => [{ k: 'rect', x: P[0][0] - 7, y: P[0][1] - 7, w: 14, h: 14, fill: d.style.color, stroke: true }, ...(d.style.text ? [T(P[0][0] + 12, P[0][1], d.style.text, { size: 12, bg: true, baseline: 'middle' })] : [])] },
  callout: { name: 'Callout', group: 'Annotation', n: 2, text: true, geom: (P, d) => [L(P[0], P[1], { width: 1 }), T(P[1][0], P[1][1], d.style.text || 'Callout', { size: d.style.fontSize || 13, bg: true, baseline: 'middle', hitBox: true })] },
  arrow: { name: 'Arrow marker', group: 'Annotation', n: 2, lineLike: true, geom: P => [L(P[0], P[1], { arrow: true, width: 2 })] },
  arrowup: { name: 'Arrow mark up', group: 'Annotation', n: 1, defColor: '#089981', geom: (P, d) => [{ k: 'poly', pts: [[P[0][0], P[0][1]], [P[0][0] - 8, P[0][1] + 12], [P[0][0] - 3, P[0][1] + 12], [P[0][0] - 3, P[0][1] + 22], [P[0][0] + 3, P[0][1] + 22], [P[0][0] + 3, P[0][1] + 12], [P[0][0] + 8, P[0][1] + 12]], closed: true, fill: d.style.color || '#1fbf8f', solid: true }] },
  arrowdown: { name: 'Arrow mark down', group: 'Annotation', n: 1, defColor: '#f23645', geom: (P, d) => [{ k: 'poly', pts: [[P[0][0], P[0][1]], [P[0][0] - 8, P[0][1] - 12], [P[0][0] - 3, P[0][1] - 12], [P[0][0] - 3, P[0][1] - 22], [P[0][0] + 3, P[0][1] - 22], [P[0][0] + 3, P[0][1] - 12], [P[0][0] + 8, P[0][1] - 12]], closed: true, fill: d.style.color || '#f0485b', solid: true }] },
  pricelabel: { name: 'Price label', group: 'Annotation', n: 1, geom: (P, d, ch) => [T(P[0][0] + 6, P[0][1] - 10, fmtPrice(ch.priceAt(ch.mainPane, P[0][1]), ch.priceDec), { bg: true, size: 12, baseline: 'middle', hitBox: true }), L(P[0], [P[0][0] + 6, P[0][1] - 10], { width: 1 })] },
  brush: { name: 'Brush', group: 'Annotation', n: -2, free: true, partial: true, geom: P => [{ k: 'poly', pts: P, closed: false, smooth: true }] },
  highlighter: { name: 'Highlighter', group: 'Annotation', n: -2, free: true, partial: true, highlighter: true, defColor: '#f59e0b', geom: (P, d) => [{ k: 'poly', pts: P, closed: false, width: 14, color: hexA(d.style.color || '#f59e0b', 0.35), cap: 'round' }] },
  // ---------------------------------------------------------------- more TradingView tools (30 Nov)
  infoline: { name: 'Info line', group: 'Lines', n: 2, lineLike: true, lineAlert: true, geom: (P, d, ch) => {
    const p0 = prOf(ch, P[0][1]), p1 = prOf(ch, P[1][1]), i0 = Math.round(ch.indexAtX(P[0][0])), i1 = Math.round(ch.indexAtX(P[1][0]));
    const ang = Math.atan2(P[0][1] - P[1][1], P[1][0] - P[0][0]) * 180 / Math.PI, m = mid(P[0], P[1]);
    const txt = `${p1 - p0 >= 0 ? '' : '−'}${fmtP(ch, Math.abs(p1 - p0))} (${((p1 / p0 - 1) * 100).toFixed(2)}%)\n${i1 - i0} bars, ${dur(ch.indexToTime(i1) - ch.indexToTime(i0))}\n${ang.toFixed(1)}°`;
    return [L(P[0], P[1], { ext: ext2(d) }), T(m[0] + 8, m[1] + 8, txt, { size: 11, bg: true, baseline: 'top' })];
  } },
  cypher: { name: 'Cypher pattern', group: 'Patterns', n: 5, partial: true, geom: (P, d, ch) => {
    const out = [{ k: 'poly', pts: P.slice(0, 3), closed: true, fill: true, noStroke: true }];
    if (P.length >= 5) out.push({ k: 'poly', pts: [P[2], P[3], P[4]], closed: true, fill: true, noStroke: true });
    out.push(...pattern(P, ['X', 'A', 'B', 'C', 'D']), ...ratioLabels(P, ch, 0));
    if (P.length >= 5) {   // cypher: D measured against XC
      const pr = P.map(p => prOf(ch, p[1])), r = Math.abs(pr[4] - pr[3]) / (Math.abs(pr[3] - pr[0]) || 1), m = mid(P[0], P[4]);
      out.push(L(P[0], P[4], { dash: [3, 3], width: 1 }), T(m[0], m[1], r.toFixed(3), { size: 10, align: 'center', baseline: 'middle', bg: true }));
    }
    return out;
  } },
  threedrives: { name: 'Three drives pattern', group: 'Patterns', n: 7, partial: true, geom: (P, d, ch) => [...pattern(P, ['', '', 'Drive 1', '', 'Drive 2', '', 'Drive 3']), ...(P.length >= 7 ? [L(P[2], P[4], { dash: [3, 3], width: 1 }), L(P[4], P[6], { dash: [3, 3], width: 1 })] : [])] },
  elliotttri: { name: 'Elliott triangle wave', group: 'Patterns', n: 6, partial: true, geom: P => pattern(P, ['(0)', '(A)', '(B)', '(C)', '(D)', '(E)']) },
  elliottdbl: { name: 'Elliott double combo wave', group: 'Patterns', n: 4, partial: true, geom: P => pattern(P, ['(0)', '(W)', '(X)', '(Y)']) },
  elliotttpl: { name: 'Elliott triple combo wave', group: 'Patterns', n: 6, partial: true, geom: P => pattern(P, ['(0)', '(W)', '(X)', '(Y)', '(X)', '(Z)']) },
  cyclic: { name: 'Cyclic lines', group: 'Patterns', n: 2, geom: (P, d, ch) => {
    const dx = P[1][0] - P[0][0], out = [];
    if (Math.abs(dx) < 2) return [L([P[0][0], 0], [P[0][0], 1], { ext: [true, true] })];
    const X1 = ch.plotX0 + ch.plotW; for (let x = P[0][0], k = 0; k < 400 && (dx > 0 ? x <= X1 + 2 : x >= ch.plotX0 - 2); x += dx, k++) out.push(L([x, 0], [x, 1], { ext: [true, true], width: k ? 1 : undefined }));
    return out;
  } },
  timecycles: { name: 'Time cycles', group: 'Patterns', n: 2, geom: (P, d, ch) => {
    const w = Math.abs(P[1][0] - P[0][0]), r = Math.max(2, w / 2), up = P[1][1] <= P[0][1], out = [];
    const X1 = ch.plotX0 + ch.plotW; let x = Math.min(P[0][0], P[1][0]);
    while (x > ch.plotX0 && w > 2) x -= w;
    for (let k = 0; k < 300 && x <= X1; k++, x += Math.max(w, 4)) out.push({ k: 'ellipse', cx: x + r, cy: P[0][1], rx: r, ry: Math.max(2, Math.abs(P[1][1] - P[0][1]) || r), start: up ? Math.PI : 0, end: up ? 2 * Math.PI : Math.PI, fill: true });
    return out;
  } },
  sine: { name: 'Sine line', group: 'Patterns', n: 2, geom: (P, d, ch) => {
    // P0 = a peak (or trough), P1 = the next trough (or peak): half a period between them
    const half = P[1][0] - P[0][0], amp = (P[0][1] - P[1][1]) / 2, cy = (P[0][1] + P[1][1]) / 2, pts = [];
    if (Math.abs(half) < 2) return [L(P[0], P[1])];
    for (let x = ch.plotX0 - 2; x <= ch.plotX0 + ch.plotW + 2; x += 2) pts.push([x, cy + amp * Math.cos(Math.PI * (x - P[0][0]) / half)]);
    return [{ k: 'poly', pts, closed: false }];
  } },
  doublecurve: { name: 'Double curve', group: 'Shapes', n: 3, geom: P => {
    // S-curve from P0 to P1; P2 bends the first half, its mirror bends the second half
    const c2 = [P[0][0] + P[1][0] - P[2][0], P[0][1] + P[1][1] - P[2][1]], pts = [];
    for (let t = 0; t <= 1.0001; t += 0.03) { const u = 1 - t; pts.push([u ** 3 * P[0][0] + 3 * u * u * t * P[2][0] + 3 * u * t * t * c2[0] + t ** 3 * P[1][0], u ** 3 * P[0][1] + 3 * u * u * t * P[2][1] + 3 * u * t * t * c2[1] + t ** 3 * P[1][1]]); }
    return [{ k: 'poly', pts, closed: false }];
  } },
  pricenote: { name: 'Price note', group: 'Annotation', n: 2, text: true, geom: (P, d, ch) => [L(P[0], P[1], { width: 1 }), { k: 'ellipse', cx: P[0][0], cy: P[0][1], rx: 3, ry: 3, fill: true }, T(P[1][0], P[1][1], (d.style.text ? d.style.text + '\n' : '') + fmtP(ch, prOf(ch, P[0][1])), { size: d.style.fontSize || 12, bg: true, baseline: 'middle', hitBox: true })] },
  pin: { name: 'Pin', group: 'Annotation', n: 1, text: true, geom: (P, d) => {
    const [x, y] = P[0], pts = []; for (let a = -Math.PI * 1.25; a <= Math.PI * 0.25 + 1e-9; a += Math.PI / 16) pts.push([x + 8 * Math.cos(a), y - 20 + 8 * Math.sin(a)]);
    return [{ k: 'poly', pts: [[x, y], ...pts], closed: true, fill: d.style.color, solid: true }, { k: 'ellipse', cx: x, cy: y - 20, rx: 3, ry: 3, fill: true, color: '#fff' },
      ...(d.style.text ? [T(x + 12, y - 20, d.style.text, { size: d.style.fontSize || 12, bg: true, baseline: 'middle' })] : [])];
  } },
  comment: { name: 'Comment', group: 'Annotation', n: 1, text: true, geom: (P, d) => {
    const [x, y] = P[0];
    return [T(x + 4, y - 14, d.style.text || 'Comment', { size: d.style.fontSize || 13, bg: true, baseline: 'bottom', hitBox: true }), { k: 'poly', pts: [[x, y], [x + 4, y - 15], [x + 12, y - 15]], closed: true, fill: hexA('#808080', 0.6), solid: true }];
  } },
  signpost: { name: 'Signpost', group: 'Annotation', n: 1, text: true, geom: (P, d) => {
    const [x, y] = P[0];
    return [L([x, y], [x, y - 40], { width: 1 }), { k: 'ellipse', cx: x, cy: y, rx: 3, ry: 3, fill: true }, T(x, y - 40, d.style.text || 'Signpost', { size: d.style.fontSize || 12, bg: d.style.color, color: '#fff', align: 'center', baseline: 'bottom', hitBox: true })];
  } },
  flag: { name: 'Flag mark', group: 'Annotation', n: 1, defColor: '#2962ff', geom: (P, d) => {
    const [x, y] = P[0];
    return [L([x, y], [x, y - 24], { width: 1.5 }), { k: 'poly', pts: [[x, y - 24], [x + 14, y - 24], [x + 10, y - 19], [x + 14, y - 14], [x, y - 14]], closed: true, fill: d.style.color, solid: true }];
  } },
};

function fork(a, b, c, d, anchor) {
  const m = mid(b, c), dx = m[0] - a[0], dy = m[1] - a[1];
  const ext = (p) => [p[0] + dx * 3, p[1] + dy * 3], e = [false, !!d.style.extendR];
  const out = [];
  if (anchor) out.push(L(anchor, a, { dash: [3, 3], width: 1 }));
  out.push(L(b, c, { width: 1 }));
  out.push({ k: 'poly', pts: [b, ext(b), ext(c), c], closed: true, fill: true, noStroke: true });
  out.push(L(a, ext(m), { ext: e }), L(b, ext(b), { ext: e }), L(c, ext(c), { ext: e }));
  for (const f of [0.25, 0.75]) { const p = lerp(b, c, f); out.push(L(p, ext(p), { width: 1, dash: [2, 4], ext: e })); }
  return out;
}

function pattern(P, labels, neckline) {
  const out = [{ k: 'poly', pts: P, closed: false }];
  P.forEach((p, k) => { if (labels[k] && (k === 0 || Math.hypot(p[0] - P[k - 1][0], p[1] - P[k - 1][1]) > 1 || k === P.length - 1)) { const above = k > 0 && k < P.length - 1 ? p[1] <= Math.min(P[k - 1][1], P[k + 1][1]) : (k === 0 ? p[1] < (P[1]?.[1] ?? p[1] + 1) : p[1] < P[k - 1][1]); out.push(T(p[0], above ? p[1] - 12 : p[1] + 12, labels[k], { align: 'center', baseline: 'middle', size: 11, bold: true })); } });
  if (neckline && P.length >= 7) out.push(L(P[2], P[4], { dash: [4, 3], ext: [true, true], width: 1 }));
  return out;
}
function ratioLabels(P, ch) {
  // each leg as a ratio of the previous leg (in price), on a dashed line joining the leg's ends: XB, AC, BD
  const out = [], pr = P.map(p => prOf(ch, p[1]));
  for (let k = 2; k < P.length; k++) {
    const r = Math.abs(pr[k] - pr[k - 1]) / (Math.abs(pr[k - 1] - pr[k - 2]) || 1);
    const m = mid(P[k], P[k - 2]);
    out.push(L(P[k - 2], P[k], { dash: [3, 3], width: 1 }), T(m[0], m[1], r.toFixed(3), { size: 10, align: 'center', baseline: 'middle', bg: true }));
  }
  return out;
}
function arc3(a, b, c) {
  // circular arc from a through b to c (falls back to a straight line when the points are collinear)
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return [a, c];
  const s2 = p => p[0] * p[0] + p[1] * p[1];
  const ux = (s2(a) * (b[1] - c[1]) + s2(b) * (c[1] - a[1]) + s2(c) * (a[1] - b[1])) / d, uy = (s2(a) * (c[0] - b[0]) + s2(b) * (a[0] - c[0]) + s2(c) * (b[0] - a[0])) / d;
  const r = Math.hypot(a[0] - ux, a[1] - uy), A = Math.atan2(a[1] - uy, a[0] - ux), B = Math.atan2(b[1] - uy, b[0] - ux), C = Math.atan2(c[1] - uy, c[0] - ux);
  const norm = x => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let sweep = norm(C - A); if (norm(B - A) > sweep) sweep -= 2 * Math.PI;   // go the way that passes through b
  const pts = [], N = 48; for (let k = 0; k <= N; k++) { const t = A + sweep * k / N; pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]); }
  return pts;
}

function measure(P, ch, price, time) {
  // live readout (also while creating): price change + %, bars + duration, volume over the span
  const pane = ch.mainPane, p0 = prOf(ch, P[0][1]), p1 = prOf(ch, P[1][1]);
  const i0 = Math.round(ch.indexAtX(P[0][0])), i1 = Math.round(ch.indexAtX(P[1][0])), t0 = ch.indexToTime(i0), t1 = ch.indexToTime(i1);
  const up = price ? p1 >= p0 : i1 >= i0, col = up ? '#2962ff' : '#f23645';
  const x0 = Math.min(P[0][0], P[1][0]), x1 = Math.max(P[0][0], P[1][0]), y0 = Math.min(P[0][1], P[1][1]), y1 = Math.max(P[0][1], P[1][1]);
  const out = [{ k: 'rect', x: x0, y: y0, w: x1 - x0, h: Math.max(1, y1 - y0), fill: hexA(col, 0.15), noStroke: true }];
  if (price) out.push(L([(x0 + x1) / 2, P[0][1]], [(x0 + x1) / 2, P[1][1]], { color: col, arrow: true, width: 1 }));
  if (time) out.push(L([P[0][0], (y0 + y1) / 2], [P[1][0], (y0 + y1) / 2], { color: col, arrow: true, width: 1 }));
  if (price && !time) out.push(L([x0, P[0][1]], [x1, P[0][1]], { color: col, width: 1 }), L([x0, P[1][1]], [x1, P[1][1]], { color: col, width: 1 }));
  if (time && !price) out.push(L([P[0][0], y0], [P[0][0], y1], { color: col, width: 1 }), L([P[1][0], y0], [P[1][0], y1], { color: col, width: 1 }));
  const lines = [];
  if (price) { const tick = ch.meta?.instrument?.tick || 0; lines.push(`${p1 - p0 >= 0 ? '' : '−'}${fmtP(ch, Math.abs(p1 - p0))} (${((p1 / p0 - 1) * 100).toFixed(2)}%)${tick ? ', ' + Math.round((p1 - p0) / tick).toLocaleString('en-IN') + ' ticks' : ''}`); }
  if (time) { const bars = i1 - i0; lines.push(`${bars} bar${Math.abs(bars) === 1 ? '' : 's'}, ${dur(t1 - t0)}`); }
  if (time && ch.disp?.volume) { let v = 0; for (let i = Math.max(0, Math.min(i0, i1)); i <= Math.min(ch.n - 1, Math.max(i0, i1)); i++) v += ch.disp.volume[i] || 0; if (v) lines.push('Vol ' + fmtVol(v)); }
  const below = price ? !up : false;
  out.push(T((x0 + x1) / 2, below ? y1 + 8 : y0 - 8, lines.join('\n'), { align: 'center', baseline: below ? 'top' : 'bottom', bg: col, color: '#fff', size: 11 }));
  return out;
}
function fmtVol(v) { return v >= 1e7 ? (v / 1e7).toFixed(2) + ' Cr' : v >= 1e5 ? (v / 1e5).toFixed(2) + ' L' : v >= 1e3 ? (v / 1e3).toFixed(1) + ' K' : String(Math.round(v)); }
function dur(s) { const neg = s < 0; s = Math.abs(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (neg ? '−' : '') + (d ? `${d}d${h ? ' ' + h + 'h' : ''}` : h ? `${h}h${m ? ' ' + m + 'm' : ''}` : `${m}m`); }

// Long / short position. pts[0] = entry (time, price); pts[1].p = stop, pts[2].p = target; pts[1].t = pts[2].t = right edge.
// Handles (TradingView): 0 entry (moves the whole position), 1 stop (price only), 2 target (price only), 3 right edge (time only).
function positionHandles(P) { const x0 = P[0][0], x1 = Math.max(P[1][0], P[2][0], x0 + 8); return [P[0], [x0, P[1][1]], [x0, P[2][1]], [x1, P[0][1]]]; }
function position(P, d, ch, long) {
  const x0 = P[0][0], x1 = Math.max(P[1][0], P[2][0], x0 + 8);
  const e = prOf(ch, P[0][1]), s = prOf(ch, P[1][1]), t = prOf(ch, P[2][1]);
  const risk = Math.abs(e - s), reward = Math.abs(t - e), rr = risk ? reward / risk : 0;
  const qty = d.style.riskAmount && risk ? Math.max(1, Math.floor(d.style.riskAmount / risk)) : (d.style.qty || 1);
  const pct = v => `${v >= e ? '' : '−'}${Math.abs((v / e - 1) * 100).toFixed(2)}%`, cx = (x0 + x1) / 2;
  const tUp = P[2][1] < P[0][1], sUp = P[1][1] < P[0][1];
  return [
    { k: 'rect', x: x0, y: Math.min(P[0][1], P[2][1]), w: x1 - x0, h: Math.abs(P[2][1] - P[0][1]), fill: 'rgba(8,153,129,0.2)', noStroke: true },
    { k: 'rect', x: x0, y: Math.min(P[0][1], P[1][1]), w: x1 - x0, h: Math.abs(P[1][1] - P[0][1]), fill: 'rgba(242,54,69,0.2)', noStroke: true },
    L([x0, P[0][1]], [x1, P[0][1]], { width: 1, color: '#787b86' }),
    T(cx, P[2][1] + (tUp ? -4 : 4), `Target: ${fmtP(ch, t)} (${pct(t)}), Amount: ${fmtPrice(reward * qty, 2)}`, { align: 'center', baseline: tUp ? 'bottom' : 'top', size: 11, bg: '#089981', color: '#fff' }),
    T(cx, P[1][1] + (sUp ? -4 : 4), `Stop: ${fmtP(ch, s)} (${pct(s)}), Amount: ${fmtPrice(risk * qty, 2)}`, { align: 'center', baseline: sUp ? 'bottom' : 'top', size: 11, bg: '#f23645', color: '#fff' }),
    T(cx, P[0][1], `${long ? 'Long' : 'Short'} ${qty} @ ${fmtP(ch, e)}\nRisk/Reward Ratio: ${rr.toFixed(2)}`, { align: 'center', baseline: 'middle', size: 11, bg: long ? '#089981' : '#f23645', color: '#fff' }),
  ];
}

const TV_GROUPS = [
  ['Trend tools', ['trend', 'ray', 'infoline', 'extended', 'angle', 'hline', 'hray', 'vline', 'crossline', 'parallel', 'regression', 'flatchannel', 'disjoint', 'pitchfork', 'schiff', 'modschiff', 'insidefork']],
  ['Gann and Fibonacci', ['fibret', 'fibtrend', 'fibchannel', 'fibtime', 'fibfan', 'fibext', 'fibspiral', 'fibarc', 'gannbox', 'gannsquare', 'gannfan', 'ganngrid']],
  ['Patterns', ['xabcd', 'cypher', 'hs', 'ihs', 'abcd', 'trianglepat', 'threedrives', 'elliott5', 'elliott3', 'elliotttri', 'elliottdbl', 'elliotttpl', 'cyclic', 'timecycles', 'sine']],
  ['Forecasting and measurement', ['long', 'short', 'pricerange', 'daterange', 'datepricerange']],
  ['Geometric shapes', ['brush', 'highlighter', 'arrow', 'arrowline', 'arrowup', 'arrowdown', 'rect', 'rotrect', 'path', 'circle', 'ellipse', 'polyline', 'triangle', 'arc', 'curve', 'doublecurve']],
  ['Annotation', ['text', 'anchoredtext', 'note', 'pricenote', 'pin', 'callout', 'comment', 'pricelabel', 'signpost', 'flag']],
];
export const TOOL_GROUPS = [
  { id: 'cursor', name: 'Cursors', items: [{ id: 'cross', name: 'Cross' }, { id: 'dot', name: 'Dot' }, { id: 'cursor', name: 'Arrow' }, { id: 'eraser', name: 'Eraser' }] },
  ...TV_GROUPS.map(([g, ids]) => ({ id: g, name: g, items: ids.filter(id => TOOLS[id]).map(id => ({ id, name: TOOLS[id].name, key: TOOLS[id].key })) })),
];
export { fmtDateTime };
