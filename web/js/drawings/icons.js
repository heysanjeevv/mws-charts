// Drawing-tool icons: original 28x28 one-pixel stroke drawings, one per tool, shaped after the TradingView glyph for the
// same tool (anchor dots, line style, layout) so they read the same. Hand-drawn here; no TradingView artwork is used.
// Used by the left toolbar, the group flyouts, the favourites bar and the floating drawing toolbar.

const R = 1.75;                       // anchor dot radius
const f = v => +v.toFixed(2);
const S = (body, extra = '') => `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"${extra}>${body}</svg>`;
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="${R}"/>`;
/** segment a-b; ends that sit on an anchor dot (da / db) stop at the dot's edge so the dot stays hollow */
function seg(a, b, da = false, db = false, attrs = '') {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, g = R + 0.45;
  const p = da ? [a[0] + dx / len * g, a[1] + dy / len * g] : a, q = db ? [b[0] - dx / len * g, b[1] - dy / len * g] : b;
  return `<path d="M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}"${attrs}/>`;
}
/** polyline through pts with a dot on every point listed in dots (indices); 'all' = every point */
function chain(pts, dots = 'all', attrs = '') {
  const on = k => dots === 'all' || dots.includes(k);
  let s = '';
  for (let k = 1; k < pts.length; k++) s += seg(pts[k - 1], pts[k], on(k - 1), on(k), attrs);
  return s + pts.filter((_, k) => on(k)).map(p => dot(p[0], p[1])).join('');
}
const dash = ' stroke-dasharray="2 2"';
const txt = (x, y, t, size = 7) => `<text x="${x}" y="${y}" font-size="${size}" font-family="-apple-system,Segoe UI,Roboto,sans-serif" fill="currentColor" stroke="none" text-anchor="middle">${t}</text>`;
const arrowHead = (b, a, s = 4) => { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]); return `<path d="M${f(b[0] - s * Math.cos(ang - 0.5))} ${f(b[1] - s * Math.sin(ang - 0.5))}L${b[0]} ${b[1]}L${f(b[0] - s * Math.cos(ang + 0.5))} ${f(b[1] - s * Math.sin(ang + 0.5))}"/>`; };

function fork(a, b, c, anchor) {
  // pitchfork glyph: median from a through mid(b,c), two tines parallel to it, b-c base; anchor = original first point
  const m = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2], dx = m[0] - a[0], dy = m[1] - a[1], l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l, L = 9;
  const tip = p => [f(p[0] + ux * L), f(p[1] + uy * L)];
  let s = seg(a, tip(m), !anchor, false) + seg(b, tip(b), true, false) + seg(c, tip(c), true, false) + seg(b, c, true, true) + dot(b[0], b[1]) + dot(c[0], c[1]);
  if (anchor) s += seg(anchor, a, true, false, dash) + dot(anchor[0], anchor[1]);
  else s += dot(a[0], a[1]);
  return s;
}
const FB = [5, 23], FC = [12, 16], FA = [4, 24];

export const TOOL_ICON = {
  // ------------------------------------------------------------ lines
  trend: S(chain([[6, 22], [22, 6]])),
  ray: S(seg([6, 22], [12, 16], true, true) + seg([12, 16], [24, 4], true, false) + dot(6, 22) + dot(12, 16)),
  infoline: S(chain([[5, 20], [17, 8]]) + '<rect x="16" y="16" width="8" height="6" rx="2"/>' + seg([11, 14], [16, 17])),
  extended: S(seg([3, 25], [10, 18], false, true) + seg([10, 18], [18, 10], true, true) + seg([18, 10], [25, 3], true, false) + dot(10, 18) + dot(18, 10)),
  arrowline: S(seg([6, 22], [22, 6], true, false) + dot(6, 22) + arrowHead([22, 6], [6, 22], 5)),
  angle: S(chain([[6, 21], [21, 7]]) + seg([6, 21], [23, 21], true, false) + '<path d="M13 21a7 7 0 0 0-2-5"/>'),
  hline: S(seg([3, 14], [14, 14], false, true) + seg([14, 14], [25, 14], true, false) + dot(14, 14)),
  hray: S(seg([6, 14], [25, 14], true, false) + dot(6, 14)),
  vline: S(seg([14, 3], [14, 14], false, true) + seg([14, 14], [14, 25], true, false) + dot(14, 14)),
  crossline: S(seg([3, 14], [14, 14], false, true) + seg([14, 14], [25, 14], true, false) + seg([14, 3], [14, 14], false, true) + seg([14, 14], [14, 25], true, false) + dot(14, 14)),
  // ------------------------------------------------------------ channels
  parallel: S(chain([[4, 16], [16, 4]]) + seg([11, 23], [24, 10], true, false) + dot(11, 23)),
  regression: S('<path d="M4 14L24 5M4 23L24 14"/>' + seg([4, 18.5], [24, 9.5], false, false, dash) + '<path d="M4 14v9M24 5v9"/>'),
  flatchannel: S(seg([5, 7], [24, 7], true, false) + dot(5, 7) + chain([[5, 22], [22, 14]])),
  disjoint: S(chain([[5, 12], [22, 5]]) + chain([[5, 16], [22, 23]])),
  pitchfork: S(fork(FA, [9, 12], [16, 19])),
  schiff: S(fork([4, 18], [9, 12], [16, 19], [4, 24])),
  modschiff: S(fork([6.5, 18], [9, 12], [16, 19], [4, 24])),
  insidefork: S(fork([8.2, 19.8], [9, 12], [16, 19], [4, 24])),
  // ------------------------------------------------------------ fibonacci
  fibret: S(seg([4, 6], [21, 6], false, true) + dot(23, 6) + '<path d="M4 11.5h20M4 16.5h20"/>' + seg([7, 22], [24, 22], true, false) + dot(5, 22) + seg([5, 22], [23, 6], true, true, dash)),
  fibtrend: S(chain([[4, 11], [10, 4], [14, 9]]) + '<path d="M16 9h8M4 14h20M4 18.5h20M4 23h20"/>'),
  fibext: S(chain([[4, 23], [10, 9]], 'all', dash) + '<path d="M13 5h11M13 10h11M13 15h11M13 20h11"/>'),
  fibchannel: S(seg([4, 11], [24, 3], true, false) + dot(4, 11) + seg([4, 17], [24, 9]) + seg([4, 23], [24, 15], true, false) + dot(4, 23)),
  fibtime: S(seg([4, 3], [4, 12], false, true) + dot(4, 14) + seg([4, 14], [4, 25], true, false) + seg([8, 3], [8, 18], false, true) + dot(8, 20) + seg([8, 20], [8, 25], true, false) + '<path d="M12 3v22M17 3v22M24 3v22"/>'),
  fibfan: S(dot(5, 23) + seg([5, 23], [24, 4], true) + seg([5, 23], [24, 11], true) + seg([5, 23], [24, 17], true) + seg([5, 23], [11, 4], true) + seg([5, 23], [17, 4], true) + `<path d="M5 4h19v19"${dash}/>`),
  fibspiral: S('<path d="M14 15a1.5 1.5 0 0 1 3 0a3 3 0 0 1-6 0a5 5 0 0 1 10 0a8 8 0 0 1-16 0a12 12 0 0 1 21-8"/>' + dot(14, 15)),
  fibarc: S('<path d="M4 22a10 10 0 0 1 20 0M7 22a7 7 0 0 1 14 0M10.5 22a3.5 3.5 0 0 1 7 0"/>' + dot(14, 22) + seg([14, 22], [24, 6], true, false, dash)),
  // ------------------------------------------------------------ gann
  gannbox: S('<path d="M6 4h18v18M4 6v18h18"/><path d="M10.5 4v20M15 4v20M19.5 4v20M4 10.5h20M4 15h20M4 19.5h20"/>' + dot(4, 4) + dot(24, 24)),
  gannsquare: S('<rect x="4" y="4" width="20" height="20"/><path d="M9 4v20M14 4v20M19 4v20M4 9h20M4 14h20M4 19h20"/><path d="M4 24L24 4M4 4l20 20"/>'),
  gannfan: S(dot(5, 23) + [[24, 4], [24, 9], [24, 15], [24, 20], [9, 4], [15, 4], [20, 4]].map(p => seg([5, 23], p, true)).join('')),
  ganngrid: S('<path d="M4 14L14 4M4 24L24 4M14 24L24 14M4 4l20 20M4 14l10 10M14 4l10 10"/>'),
  // ------------------------------------------------------------ patterns
  xabcd: S(chain([[4, 18], [9, 5], [14, 15], [19, 8], [24, 22]]) + seg([4, 18], [14, 15], true, true, dash) + seg([14, 15], [24, 22], true, true, dash)),
  cypher: S(chain([[4, 20], [9, 6], [13, 14], [18, 4], [24, 18]]) + seg([4, 20], [24, 18], true, true, dash) + txt(10, 26, 'C', 6)),
  hs: S(chain([[3, 22], [7, 13], [10, 18], [14, 5], [18, 18], [21, 13], [25, 22]], [1, 3, 5]) + `<path d="M8 18h12"${dash}/>`),
  ihs: S(chain([[3, 6], [7, 15], [10, 10], [14, 23], [18, 10], [21, 15], [25, 6]], [1, 3, 5]) + `<path d="M8 10h12"${dash}/>`),
  abcd: S(chain([[5, 22], [11, 7], [17, 16], [23, 4]]) + seg([5, 22], [17, 16], true, true, dash) + seg([11, 7], [23, 4], true, true, dash)),
  trianglepat: S(chain([[4, 6], [9, 21], [15, 9], [20, 18]]) + seg([4, 6], [24, 13], true, false, dash) + seg([9, 21], [24, 14], true, false, dash)),
  threedrives: S(chain([[3, 24], [7, 15], [10, 19], [15, 10], [18, 14], [24, 4]], [1, 3, 5]) + txt(7, 11, '1', 6) + txt(15, 6, '2', 6)),
  elliott5: S(chain([[3, 24], [8, 15], [11, 19], [17, 8], [20, 12], [25, 4]], [1, 2, 3, 4, 5]) + txt(8, 11, '1', 6) + txt(21, 6, '5', 6)),
  elliott3: S(chain([[4, 6], [11, 19], [16, 12], [24, 24]], [1, 2, 3]) + txt(10, 25, 'A', 6) + txt(16, 8, 'B', 6)),
  elliotttri: S(chain([[3, 18], [8, 6], [12, 20], [16, 9], [20, 17], [25, 12]], [1, 2, 3, 4, 5]) + txt(25, 8, 'E', 6)),
  elliottdbl: S(chain([[4, 6], [10, 18], [16, 11], [24, 23]], [1, 2, 3]) + txt(9, 25, 'W', 6) + txt(16, 7, 'X', 6)),
  elliotttpl: S(chain([[3, 5], [8, 16], [12, 11], [17, 21], [20, 16], [25, 25]], [1, 2, 3, 4, 5]) + txt(12, 7, 'X', 6) + txt(20, 12, 'Z', 6)),
  cyclic: S(seg([5, 3], [5, 12], false, true) + dot(5, 14) + seg([5, 14], [5, 25], true, false) + seg([11, 3], [11, 12], false, true) + dot(11, 14) + seg([11, 14], [11, 25], true, false) + '<path d="M17 3v22M23 3v22"/>'),
  timecycles: S('<path d="M3 20a4 4 0 0 1 8 0a4 4 0 0 1 8 0a4 4 0 0 1 8 0"/><path d="M3 20h22"/>' + dot(3, 20)),
  sine: S('<path d="M3 14c2.5-9 5.5-9 8 0s5.5 9 8 0 4-6 6-4"/>' + dot(7, 7.3) + dot(15, 20.7)),
  // ------------------------------------------------------------ forecasting and measurement
  long: S('<path d="M4 6h20M4 22h20"/>' + seg([7, 14], [24, 14], true, false) + dot(5, 14) + '<rect x="12" y="7.5" width="8" height="5" rx="1"/>' + txt(16, 11.8, 'L', 5)),
  short: S('<path d="M4 6h20M4 22h20"/>' + seg([7, 14], [24, 14], true, false) + dot(5, 14) + '<rect x="12" y="15.5" width="8" height="5" rx="1"/>' + txt(16, 19.8, 'S', 5)),
  pricerange: S(seg([5, 5], [22, 5], true, false) + dot(5, 5) + seg([6, 23], [23, 23], false, true) + dot(23, 23) + '<path d="M14 21V8"/>' + arrowHead([14, 7], [14, 21], 3.5)),
  daterange: S(seg([5, 5], [5, 22], true, false) + dot(5, 5) + seg([23, 6], [23, 23], false, true) + dot(23, 23) + '<path d="M7 14h13"/>' + arrowHead([21, 14], [7, 14], 3.5)),
  datepricerange: S('<rect x="5" y="5" width="18" height="18"/><path d="M14 21V8M7 14h13"/>' + arrowHead([14, 7], [14, 21], 3.5) + arrowHead([21, 14], [7, 14], 3.5)),
  // ------------------------------------------------------------ geometric shapes
  brush: S('<path d="M13 15l9.5-9.5a1.4 1.4 0 0 1 2 2L15 17"/><path d="M13 15c-2.5-.5-4.5 1-4.8 3.6-.2 1.5-1.2 2.8-3.2 3.4 3.6 1.4 8.4.6 9.6-2.3.5-1.2.3-2.6-1.6-4.7z"/>'),
  highlighter: S('<path d="M9 16l9-11 5 4-10 10z"/><path d="M9 16l-2 4 3 2 3-3"/><path d="M4 25h20" stroke-width="2"/>'),
  arrow: S('<path d="M6 21.5l11.5-11.5-2.5-2.5 8-2-2 8-2.5-2.5L7 22.5z"/>'),
  arrowup: S('<path d="M14 4l8 9h-5v11h-6V13H6z"/>'),
  arrowdown: S('<path d="M14 24l8-9h-5V4h-6v11H6z"/>'),
  rect: S(chain([[5, 7], [23, 7], [23, 21], [5, 21], [5, 7]])),
  rotrect: S(chain([[4, 15], [13, 6], [24, 13], [15, 22], [4, 15]])),
  path: S(chain([[4, 20], [10, 12], [16, 17]]) + seg([16, 17], [24, 8], true, false) + arrowHead([24, 8], [16, 17], 4)),
  circle: S('<circle cx="14" cy="14" r="10"/>' + dot(14, 14)),
  ellipse: S('<ellipse cx="14" cy="14" rx="11" ry="7"/>' + dot(14, 14)),
  polyline: S(chain([[5, 9], [12, 4], [22, 9], [17, 15], [23, 23], [7, 21], [5, 9]])),
  triangle: S(chain([[5, 22], [11, 5], [23, 22], [5, 22]])),
  arc: S('<path d="M6.5 21A10 10 0 0 1 21.5 7"/>' + dot(5, 23) + dot(23, 5) + dot(10, 11)),
  curve: S('<path d="M6.4 21.2C9 10 15 7 21.6 6.8"/>' + dot(5, 23) + dot(23, 6)),
  doublecurve: S('<path d="M6 21.5c6-7 10 1 16-14.5"/>' + dot(5, 23) + dot(23, 5)),
  // ------------------------------------------------------------ annotation
  text: S('<path d="M7 6h14M14 6v17M11 23h6"/>'),
  anchoredtext: S('<rect x="4" y="4" width="20" height="16" rx="1"/><path d="M9 8h10M14 8v9"/>' + seg([14, 20], [14, 23]) + dot(14, 25)),
  note: S('<rect x="6" y="4" width="16" height="14" rx="1"/><path d="M10 8h8M14 8v7"/><path d="M14 18v3.5"/>' + dot(14, 24)),
  pricenote: S('<rect x="10" y="4" width="15" height="10" rx="1"/><path d="M13 9h9"/>' + seg([5, 22], [12, 14], true, false) + dot(5, 22)),
  pin: S('<path d="M14 25s7-7.5 7-13a7 7 0 0 0-14 0c0 5.5 7 13 7 13z"/><circle cx="14" cy="12" r="2.5"/>'),
  callout: S('<path d="M5 5h18v13H12l-5 5v-5H5z"/>'),
  comment: S('<path d="M9 5h10a5 5 0 0 1 0 10h-7l-5 5v-6.2A5 5 0 0 1 9 5z"/>'),
  pricelabel: S('<path d="M8 5h15v12H11l-4 6V6a1 1 0 0 1 1-1z"/><path d="M11 11h9"/>'),
  signpost: S('<circle cx="14" cy="9" r="5.5"/><path d="M14 14.5v7"/>' + dot(14, 24) + '<path d="M14 6.5l.8 1.6 1.8.3-1.3 1.2.3 1.8-1.6-.9-1.6.9.3-1.8-1.3-1.2 1.8-.3z"/>'),
  flag: S('<path d="M7 25V4"/><path d="M7 5h14l-3.5 4.5L21 14H7"/>'),
  table: S('<rect x="4" y="5" width="20" height="18" rx="1"/><path d="M4 11h20M4 17h20M11 5v18"/>'),
};

/** extra toolbar glyphs in the same style (magnet modes, stay in drawing mode, lock, zoom) */
export const TOOLBAR_ICON = {
  magnetWeak: S('<path d="M8 4v8a6 6 0 0 0 12 0V4h-3.5v8a2.5 2.5 0 0 1-5 0V4z"/><path d="M8 7h3.5M16.5 7H20"/><path d="M11 21l-1.5 3 2 0-1 2.5M18 21l-1.5 3 2 0-1 2.5" stroke-width=".9"/>'),
  magnetStrong: S('<path d="M8 4v8a6 6 0 0 0 12 0V4h-3.5v8a2.5 2.5 0 0 1-5 0V4z" fill="currentColor" fill-opacity=".25"/><path d="M8 7h3.5M16.5 7H20"/><path d="M11 21l-1.5 3 2 0-1 2.5M18 21l-1.5 3 2 0-1 2.5" stroke-width=".9"/>'),
  stay: S('<path d="M5 19L17 7l3 3L8 22H5z"/><path d="M15 9l3 3"/><rect x="17" y="18" width="7" height="6" rx="1"/><path d="M18.5 18v-1.5a2 2 0 0 1 4 0V18"/>'),
  lockAll: S('<rect x="7" y="13" width="14" height="10" rx="1.5"/><path d="M10 13V9.5a4 4 0 0 1 8 0V13"/><path d="M14 17v2"/>'),
  unlockAll: S('<rect x="7" y="13" width="14" height="10" rx="1.5"/><path d="M10 13V9.5a4 4 0 0 1 7.6-1.7"/><path d="M14 17v2"/>'),
  eyeDraw: S('<path d="M3 14s4-6.5 11-6.5S25 14 25 14s-4 6.5-11 6.5S3 14 3 14z"/><circle cx="14" cy="14" r="3"/>'),
  eyeOffDraw: S('<path d="M5 5l18 18"/><path d="M11.4 8a11.4 11.4 0 0 1 2.6-.5C21 7.5 25 14 25 14a18.6 18.6 0 0 1-3 3.6M8 9.6C4.8 11.5 3 14 3 14s4 6.5 11 6.5a10.9 10.9 0 0 0 4.2-.8"/>'),
  zoomIn: S('<circle cx="12.5" cy="12.5" r="7"/><path d="M17.5 17.5L24 24M9.5 12.5h6M12.5 9.5v6"/>'),
  zoomOut: S('<circle cx="12.5" cy="12.5" r="7"/><path d="M17.5 17.5L24 24M9.5 12.5h6"/>'),
  ruler: S('<path d="M4 18L18 4l6 6-14 14z"/><path d="M8 14l2 2M11 11l3 3M14 8l2 2M17 5l1.5 1.5"/>'),
  trash: S('<path d="M5 8h18M11 8V5h6v3M7.5 8l1 15h11l1-15M12 12v7M16 12v7"/>'),
  link: S('<path d="M12 16a4.5 4.5 0 0 0 6.4 0l3.3-3.3a4.5 4.5 0 0 0-6.4-6.4l-1.1 1.1"/><path d="M16 12a4.5 4.5 0 0 0-6.4 0l-3.3 3.3a4.5 4.5 0 0 0 6.4 6.4l1.1-1.1"/>'),
};

/** icon for a tool id; falls back to a neutral glyph so nothing renders blank */
export function toolIcon(id, fallback = '') { return TOOL_ICON[id] || fallback || S('<circle cx="14" cy="14" r="3"/>'); }
