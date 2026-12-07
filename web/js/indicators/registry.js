// MWS Charts - indicator registry.
//
// INDICATORS[id] = def, see README.md in this folder for the formulas.
// computeIndicator(id, bars, inputs, ctx) fills input defaults, runs def.calc
// and returns { plots: {key: Float64Array}, colors?, markers?, profile?,
// offsets?, error? }.
//
// Non-repainting contract: unless a def documents `repaint`, every plotted
// value at index i depends only on bars[0..i], so computing on a prefix of the
// bars gives identical first values. Plot keys that do repaint are listed in
// def.repaintKeys. Markers that need later bars to confirm carry `confirmedAt`
// (the bar index on which they became known) and are only emitted once that
// bar exists.

import {
  source, sma, ema, wma, vwma, hma, dema, tema, rma, ma, stdev, highest, lowest,
  change, roc, tr, atr, linreg, fitLine, correlation, nanArray, istPeriodKey,
  volumeProfile, SOURCES, sum,
} from './lib.js';

// ---------------------------------------------------------------- palette

const C = {
  up: '#1fa187', down: '#e5484d', blue: '#3b6cf6', orange: '#f08a24', purple: '#8257e6',
  teal: '#14a3b8', gray: '#8a8f98', yellow: '#d9a400', pink: '#d6409f', green: '#3fa34d',
  upLight: '#9fdcca', downLight: '#f5b3b5',
  fillBlue: 'rgba(59,108,246,0.08)', fillUp: 'rgba(31,161,135,0.12)', fillDown: 'rgba(229,72,77,0.12)',
  fillGray: 'rgba(138,143,152,0.10)', level: 'rgba(138,143,152,0.6)',
};

// ---------------------------------------------------------------- input helpers

const intIn = (key, label, def, min = 1, max = 5000) => ({ key, label, type: 'int', default: def, min, max, step: 1 });
const floatIn = (key, label, def, min = 0, max = 1e9, step = 0.1) => ({ key, label, type: 'float', default: def, min, max, step });
const srcIn = (def = 'close') => ({ key: 'source', label: 'Source', type: 'source', default: def, options: SOURCES });
const boolIn = (key, label, def) => ({ key, label, type: 'bool', default: def });
const selIn = (key, label, options, def) => ({ key, label, type: 'select', options, default: def ?? options[0] });
const lenIn = (def) => intIn('length', 'Length', def);
const line = (key, title, color, extra = {}) => ({ key, title, type: 'line', color, lineWidth: 1.5, ...extra });

const n_ = (bars) => bars.close.length;
const mapArr = (n, f) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = f(i); return o; };

// ---------------------------------------------------------------- moving averages

function maDef(id, name, fn, extraNote) {
  return {
    id, name, group: 'Moving averages', overlay: true,
    inputs: [lenIn(id === 'hma' ? 9 : 20), srcIn()],
    plots: [line('ma', id.toUpperCase(), C.blue)],
    ...(extraNote ? { notes: extraNote } : {}),
    calc(bars, p) {
      const s = source(bars, p.source);
      return { plots: { ma: id === 'vwma' ? vwma(s, bars.volume, p.length) : fn(s, p.length) } };
    },
  };
}

// ---------------------------------------------------------------- momentum

function rsiSeries(src, len) {
  const n = src.length, gain = nanArray(n), loss = nanArray(n);
  for (let i = 1; i < n; i++) {
    const d = src[i] - src[i - 1];
    if (d === d) { gain[i] = Math.max(d, 0); loss[i] = Math.max(-d, 0); }
  }
  const ag = rma(gain, len), al = rma(loss, len), out = nanArray(n);
  for (let i = 0; i < n; i++) {
    if (ag[i] !== ag[i] || al[i] !== al[i]) continue;
    out[i] = al[i] === 0 ? 100 : ag[i] === 0 ? 0 : 100 - 100 / (1 + ag[i] / al[i]);
  }
  return out;
}

// ---------------------------------------------------------------- pivots (shared)

/**
 * For every bar, the high/low/close of the PREVIOUS completed IST period
 * (Day/Week/Month). Bars of the first period in the data get NaN. Note: if
 * the data starts mid-period, that partial period is used as "previous" for
 * the next period.
 */
function prevPeriodHLC(bars, tf) {
  const { time, high, low, close } = bars;
  const n = close.length;
  const H = nanArray(n), L = nanArray(n), Cc = nanArray(n), O = nanArray(n);
  let key = null, ch = -Infinity, cl = Infinity, cc = NaN;
  let ph = NaN, pl = NaN, pc = NaN, curOpen = NaN;
  for (let i = 0; i < n; i++) {
    const k = istPeriodKey(time[i], tf);
    if (k !== key) {
      if (key !== null) { ph = ch; pl = cl; pc = cc; }
      key = k; ch = -Infinity; cl = Infinity; curOpen = bars.open[i];
    }
    if (high[i] > ch) ch = high[i];
    if (low[i] < cl) cl = low[i];
    cc = close[i];
    H[i] = ph; L[i] = pl; Cc[i] = pc; O[i] = curOpen;
  }
  return { H, L, C: Cc, O };
}

function pivotDef(id, name, keys, formula, note) {
  const colors = { P: C.orange, R1: C.down, R2: C.down, R3: C.down, R4: C.down, S1: C.up, S2: C.up, S3: C.up, S4: C.up };
  return {
    id, name, group: 'Other', overlay: true,
    inputs: [selIn('timeframe', 'Timeframe', ['Day', 'Week', 'Month'], 'Day')],
    plots: keys.map((k) => ({ key: k, title: k, type: 'step', color: colors[k], lineWidth: 1 })),
    notes: `Levels come from the previous completed IST period's high/low/close and stay fixed for the whole current period. ${note || ''}`.trim(),
    calc(bars, p) {
      const n = n_(bars);
      const { H, L, C: Cl } = prevPeriodHLC(bars, p.timeframe);
      const plots = {};
      for (const k of keys) plots[k] = nanArray(n);
      for (let i = 0; i < n; i++) {
        if (H[i] !== H[i]) continue;
        const r = formula(H[i], L[i], Cl[i]);
        for (const k of keys) plots[k][i] = r[k];
      }
      return { plots };
    },
  };
}

function stdPivots(H, L, Cl) {
  const P = (H + L + Cl) / 3, R = H - L;
  return { P, R1: 2 * P - L, S1: 2 * P - H, R2: P + R, S2: P - R, R3: H + 2 * (P - L), S3: L - 2 * (H - P) };
}

// ---------------------------------------------------------------- confirmed pivots (fractals / swings)

/**
 * Pivot highs/lows with `left` bars before and `right` bars after. A pivot
 * high at j needs high[j] > every high in [j-left, j-1] and >= every high in
 * [j+1, j+right] (a flat top marks its first bar); lows mirrored. Emitted only
 * when bar j+right exists (confirmedAt = j+right).
 */
function confirmedPivots(bars, left, right, strictRight = false) {
  const { high, low } = bars;
  const n = high.length, out = [];
  for (let j = left; j + right < n; j++) {
    let isH = high[j] === high[j], isL = low[j] === low[j];
    for (let k = j - left; k < j && (isH || isL); k++) {
      if (!(high[j] > high[k])) isH = false;
      if (!(low[j] < low[k])) isL = false;
    }
    for (let k = j + 1; k <= j + right && (isH || isL); k++) {
      if (strictRight ? !(high[j] > high[k]) : !(high[j] >= high[k])) isH = false;
      if (strictRight ? !(low[j] < low[k]) : !(low[j] <= low[k])) isL = false;
    }
    if (isH) out.push({ i: j, price: high[j], kind: 'high', confirmedAt: j + right });
    if (isL) out.push({ i: j, price: low[j], kind: 'low', confirmedAt: j + right });
  }
  return out;
}

// ---------------------------------------------------------------- zigzag

function zigzag(bars, devPct, depth) {
  const { high, low } = bars;
  const n = high.length, dev = devPct / 100;
  const pivots = []; // {i, price, kind, confirmedAt}
  let dir = 0; // 1 = up leg (tracking a high), -1 = down leg (tracking a low)
  let maxI = 0, minI = 0; // used while dir == 0
  let ext = -1; // index of the running extreme of the current leg
  let opp = -1; // index of the opposite extreme since ext
  let lastPivot = -Infinity;
  const confirm = (i, kind, at) => {
    pivots.push({ i, price: kind === 'high' ? high[i] : low[i], kind, confirmedAt: at });
    lastPivot = i;
  };
  const scanOpp = (from, to, kind) => {
    let k = -1;
    for (let j = from; j <= to; j++) {
      if (k < 0 || (kind === 'low' ? low[j] < low[k] : high[j] > high[k])) k = j;
    }
    return k;
  };
  for (let i = 0; i < n; i++) {
    if (high[i] !== high[i] || low[i] !== low[i]) continue;
    if (dir === 0) {
      if (high[i] > high[maxI]) maxI = i;
      if (low[i] < low[minI]) minI = i;
      const dropFromMax = low[i] <= high[maxI] * (1 - dev) && maxI < i;
      const riseFromMin = high[i] >= low[minI] * (1 + dev) && minI < i;
      if (dropFromMax && (!riseFromMin || maxI <= minI)) {
        confirm(maxI, 'high', i); dir = -1; ext = scanOpp(maxI + 1, i, 'low'); opp = -1;
      } else if (riseFromMin) {
        confirm(minI, 'low', i); dir = 1; ext = scanOpp(minI + 1, i, 'high'); opp = -1;
      }
      continue;
    }
    if (dir === 1) {
      if (high[i] > high[ext]) { ext = i; opp = -1; continue; }
      if (opp < 0 || low[i] < low[opp]) opp = i;
      if (low[opp] <= high[ext] * (1 - dev) && i - lastPivot >= depth) {
        confirm(ext, 'high', i);
        dir = -1; ext = opp; opp = scanOpp(ext + 1, i, 'high');
        if (opp >= 0 && opp > ext) { /* keep */ } else opp = -1;
      }
    } else {
      if (low[i] < low[ext]) { ext = i; opp = -1; continue; }
      if (opp < 0 || high[i] > high[opp]) opp = i;
      if (high[opp] >= low[ext] * (1 + dev) && i - lastPivot >= depth) {
        confirm(ext, 'low', i);
        dir = 1; ext = opp; opp = scanOpp(ext + 1, i, 'low');
        if (!(opp >= 0 && opp > ext)) opp = -1;
      }
    }
  }
  let provisional = null;
  if (dir !== 0 && ext >= 0) {
    provisional = { i: ext, price: dir === 1 ? high[ext] : low[ext], kind: dir === 1 ? 'high' : 'low', provisional: true };
  }
  return { pivots, provisional };
}

// ---------------------------------------------------------------- registry

export const INDICATORS = {
  // ------------------------------------------------ Moving averages
  sma: maDef('sma', 'Simple Moving Average', sma),
  ema: maDef('ema', 'Exponential Moving Average', ema),
  wma: maDef('wma', 'Weighted Moving Average', wma),
  vwma: maDef('vwma', 'Volume Weighted Moving Average', null),
  hma: maDef('hma', 'Hull Moving Average', hma),
  dema: maDef('dema', 'Double EMA', dema),
  tema: maDef('tema', 'Triple EMA', tema),
  rma: maDef('rma', "Wilder's Moving Average (RMA)", rma),

  // ------------------------------------------------ Momentum
  rsi: {
    id: 'rsi', name: 'Relative Strength Index', group: 'Momentum', overlay: false,
    inputs: [lenIn(14), srcIn(), intIn('maLength', 'Signal MA length (0 = off)', 0, 0, 500)],
    plots: [line('rsi', 'RSI', C.purple), line('signal', 'RSI MA', C.yellow, { lineWidth: 1 })],
    levels: [{ value: 70, color: C.level, dash: [4, 4] }, { value: 50, color: C.level, dash: [2, 4] }, { value: 30, color: C.level, dash: [4, 4] }],
    range: [0, 100],
    calc(bars, p) {
      const r = rsiSeries(source(bars, p.source), p.length);
      return { plots: { rsi: r, signal: p.maLength > 0 ? sma(r, p.maLength) : nanArray(r.length) } };
    },
  },
  stoch: {
    id: 'stoch', name: 'Stochastic', group: 'Momentum', overlay: false,
    inputs: [intIn('kLength', '%K length', 14), intIn('kSmooth', '%K smoothing', 1), intIn('dSmooth', '%D smoothing', 3)],
    plots: [line('k', '%K', C.blue), line('d', '%D', C.orange)],
    levels: [{ value: 80, color: C.level, dash: [4, 4] }, { value: 20, color: C.level, dash: [4, 4] }],
    range: [0, 100],
    notes: 'A window with highest high == lowest low gives NaN (undefined).',
    calc(bars, p) {
      const n = n_(bars);
      const hh = highest(bars.high, p.kLength), ll = lowest(bars.low, p.kLength);
      const raw = mapArr(n, (i) => (hh[i] > ll[i] ? (100 * (bars.close[i] - ll[i])) / (hh[i] - ll[i]) : NaN));
      const k = sma(raw, p.kSmooth);
      return { plots: { k, d: sma(k, p.dSmooth) } };
    },
  },
  cci: {
    id: 'cci', name: 'Commodity Channel Index', group: 'Momentum', overlay: false,
    inputs: [lenIn(20), srcIn('hlc3')],
    plots: [line('cci', 'CCI', C.teal)],
    levels: [{ value: 100, color: C.level, dash: [4, 4] }, { value: 0, color: C.level, dash: [2, 4] }, { value: -100, color: C.level, dash: [4, 4] }],
    calc(bars, p) {
      const s = source(bars, p.source), m = sma(s, p.length), n = s.length, L = p.length;
      const out = nanArray(n);
      for (let i = L - 1; i < n; i++) {
        if (m[i] !== m[i]) continue;
        let md = 0;
        for (let j = i - L + 1; j <= i; j++) md += Math.abs(s[j] - m[i]);
        md /= L;
        out[i] = md === 0 ? 0 : (s[i] - m[i]) / (0.015 * md);
      }
      return { plots: { cci: out } };
    },
  },
  roc: {
    id: 'roc', name: 'Rate of Change', group: 'Momentum', overlay: false,
    inputs: [lenIn(9), srcIn()],
    plots: [line('roc', 'ROC %', C.blue)],
    levels: [{ value: 0, color: C.level, dash: [2, 4] }],
    calc: (bars, p) => ({ plots: { roc: roc(source(bars, p.source), p.length) } }),
  },
  mom: {
    id: 'mom', name: 'Momentum', group: 'Momentum', overlay: false,
    inputs: [lenIn(10), srcIn()],
    plots: [line('mom', 'Momentum', C.blue)],
    levels: [{ value: 0, color: C.level, dash: [2, 4] }],
    calc: (bars, p) => ({ plots: { mom: change(source(bars, p.source), p.length) } }),
  },
  willr: {
    id: 'willr', name: 'Williams %R', group: 'Momentum', overlay: false,
    inputs: [lenIn(14)],
    plots: [line('wr', '%R', C.purple)],
    levels: [{ value: -20, color: C.level, dash: [4, 4] }, { value: -80, color: C.level, dash: [4, 4] }],
    range: [-100, 0],
    calc(bars, p) {
      const hh = highest(bars.high, p.length), ll = lowest(bars.low, p.length);
      return { plots: { wr: mapArr(n_(bars), (i) => (hh[i] > ll[i] ? (-100 * (hh[i] - bars.close[i])) / (hh[i] - ll[i]) : NaN)) } };
    },
  },

  // ------------------------------------------------ Trend
  supertrend: {
    id: 'supertrend', name: 'Supertrend', group: 'Trend', overlay: true,
    inputs: [intIn('atrLength', 'ATR length', 10), floatIn('factor', 'Factor', 3, 0.1, 50, 0.1)],
    plots: [line('up', 'Up trend', C.up, { lineWidth: 2 }), line('down', 'Down trend', C.down, { lineWidth: 2 })],
    notes: 'ATR is Wilder (RMA). A flip is decided on the bar close; markers carry kind buy/sell at the flip bar.',
    calc(bars, p) {
      const n = n_(bars), a = atr(bars, p.atrLength), { high, low, close } = bars;
      const up = nanArray(n), down = nanArray(n), markers = [];
      let ub = NaN, lb = NaN, trend = 0;
      for (let i = 0; i < n; i++) {
        if (a[i] !== a[i]) continue;
        const mid = (high[i] + low[i]) / 2;
        const bu = mid + p.factor * a[i], bl = mid - p.factor * a[i];
        if (trend === 0) {
          ub = bu; lb = bl; trend = -1;
        } else {
          const pc = close[i - 1];
          lb = bl > lb || pc < lb ? bl : lb;
          ub = bu < ub || pc > ub ? bu : ub;
          const prev = trend;
          trend = prev === -1 ? (close[i] > ub ? 1 : -1) : (close[i] < lb ? -1 : 1);
          if (trend !== prev) markers.push({ i, price: trend === 1 ? lb : ub, kind: trend === 1 ? 'buy' : 'sell', confirmedAt: i });
        }
        if (trend === 1) up[i] = lb; else down[i] = ub;
      }
      return { plots: { up, down }, markers };
    },
  },
  adx: {
    id: 'adx', name: 'Average Directional Index (DMI)', group: 'Trend', overlay: false,
    inputs: [intIn('diLength', 'DI length', 14), intIn('adxSmoothing', 'ADX smoothing', 14)],
    plots: [line('plusDI', '+DI', C.up, { lineWidth: 1 }), line('minusDI', '-DI', C.down, { lineWidth: 1 }), line('adx', 'ADX', C.purple, { lineWidth: 2 })],
    levels: [{ value: 25, color: C.level, dash: [4, 4] }],
    calc(bars, p) {
      const n = n_(bars), { high, low } = bars;
      const pdm = nanArray(n), mdm = nanArray(n);
      for (let i = 1; i < n; i++) {
        const u = high[i] - high[i - 1], d = low[i - 1] - low[i];
        pdm[i] = u > d && u > 0 ? u : 0;
        mdm[i] = d > u && d > 0 ? d : 0;
      }
      const trur = rma(tr(bars, false), p.diLength), sp = rma(pdm, p.diLength), sm = rma(mdm, p.diLength);
      const plusDI = nanArray(n), minusDI = nanArray(n), dx = nanArray(n);
      for (let i = 0; i < n; i++) {
        if (trur[i] !== trur[i]) continue;
        plusDI[i] = trur[i] > 0 ? (100 * sp[i]) / trur[i] : 0;
        minusDI[i] = trur[i] > 0 ? (100 * sm[i]) / trur[i] : 0;
        const s = plusDI[i] + minusDI[i];
        dx[i] = s > 0 ? (100 * Math.abs(plusDI[i] - minusDI[i])) / s : 0;
      }
      return { plots: { plusDI, minusDI, adx: rma(dx, p.adxSmoothing) } };
    },
  },
  aroon: {
    id: 'aroon', name: 'Aroon', group: 'Trend', overlay: false,
    inputs: [lenIn(14)],
    plots: [line('up', 'Aroon Up', C.up), line('down', 'Aroon Down', C.down)],
    range: [0, 100],
    notes: 'Window is length+1 bars; on ties the most recent extreme counts.',
    calc(bars, p) {
      const n = n_(bars), L = p.length, up = nanArray(n), down = nanArray(n);
      for (let i = L; i < n; i++) {
        let hi = i, lo = i;
        for (let j = i - 1; j >= i - L; j--) {
          if (bars.high[j] > bars.high[hi]) hi = j;
          if (bars.low[j] < bars.low[lo]) lo = j;
        }
        up[i] = (100 * (L - (i - hi))) / L;
        down[i] = (100 * (L - (i - lo))) / L;
      }
      return { plots: { up, down } };
    },
  },
  psar: {
    id: 'psar', name: 'Parabolic SAR', group: 'Trend', overlay: true,
    inputs: [floatIn('start', 'Start', 0.02, 0.001, 1, 0.01), floatIn('increment', 'Increment', 0.02, 0.001, 1, 0.01), floatIn('maximum', 'Maximum', 0.2, 0.01, 1, 0.01)],
    plots: [{ key: 'sar', title: 'SAR', type: 'dots', color: C.blue, lineWidth: 2 }],
    notes: "Wilder's SAR. Initial direction from close[1] vs close[0]. On a reversal bar the plotted SAR is the prior extreme point.",
    calc(bars, p) {
      const n = n_(bars), { high: H, low: L, close: Cl } = bars, sar = nanArray(n);
      if (n < 2) return { plots: { sar } };
      let up = Cl[1] > Cl[0];
      let ep = up ? H[1] : L[1];
      let s = up ? L[0] : H[0];
      let af = p.start;
      let first = true;
      for (let i = 1; i < n; i++) {
        s = s + af * (ep - s);
        let reversed = false;
        if (up) {
          if (s > L[i]) { reversed = true; up = false; s = Math.max(H[i], ep); ep = L[i]; af = p.start; }
        } else if (s < H[i]) { reversed = true; up = true; s = Math.min(L[i], ep); ep = H[i]; af = p.start; }
        if (!reversed && !first) {
          if (up && H[i] > ep) { ep = H[i]; af = Math.min(af + p.increment, p.maximum); }
          if (!up && L[i] < ep) { ep = L[i]; af = Math.min(af + p.increment, p.maximum); }
        }
        if (up) { s = Math.min(s, L[i - 1]); if (i > 1) s = Math.min(s, L[i - 2]); }
        else { s = Math.max(s, H[i - 1]); if (i > 1) s = Math.max(s, H[i - 2]); }
        sar[i] = s;
        first = false;
      }
      return { plots: { sar } };
    },
  },
  ichimoku: {
    id: 'ichimoku', name: 'Ichimoku Cloud', group: 'Trend', overlay: true,
    inputs: [intIn('conversion', 'Conversion (Tenkan)', 9), intIn('base', 'Base (Kijun)', 26), intIn('spanB', 'Leading span B', 52), intIn('displacement', 'Displacement', 26, 1, 500)],
    plots: [
      line('conversion', 'Conversion line', C.blue, { lineWidth: 1 }),
      line('base', 'Base line', C.down, { lineWidth: 1 }),
      line('lagging', 'Lagging span', C.green, { lineWidth: 1, offset: -26 }),
      line('spanA', 'Leading span A', C.up, { lineWidth: 1, offset: 26 }),
      line('spanB', 'Leading span B', C.down, { lineWidth: 1, offset: 26 }),
    ],
    fills: [{ from: 'spanA', to: 'spanB', color: C.fillUp, colorBelow: C.fillDown }],
    repaint: 'By design: leading spans are drawn `displacement` bars ahead and the lagging span (close) is drawn `displacement` bars back, so the lagging-span point shown at bar j is only known at bar j+displacement. The stored values themselves are causal (value at i uses bars 0..i). result.offsets carries the offsets for the current displacement input.',
    calc(bars, p) {
      const mid = (len) => {
        const h = highest(bars.high, len), l = lowest(bars.low, len);
        return mapArr(n_(bars), (i) => (h[i] + l[i]) / 2);
      };
      const conversion = mid(p.conversion), base = mid(p.base), spanB = mid(p.spanB);
      const spanA = mapArr(n_(bars), (i) => (conversion[i] + base[i]) / 2);
      const d = p.displacement;
      return {
        plots: { conversion, base, lagging: Float64Array.from(bars.close), spanA, spanB },
        offsets: { conversion: 0, base: 0, lagging: -d, spanA: d, spanB: d },
      };
    },
  },

  // ------------------------------------------------ Volatility
  atr: {
    id: 'atr', name: 'Average True Range', group: 'Volatility', overlay: false,
    inputs: [lenIn(14), selIn('smoothing', 'Smoothing', ['RMA', 'SMA', 'EMA', 'WMA'], 'RMA')],
    plots: [line('atr', 'ATR', C.down)],
    calc: (bars, p) => ({ plots: { atr: ma(p.smoothing, tr(bars, true), p.length) } }),
  },
  bb: {
    id: 'bb', name: 'Bollinger Bands', group: 'Volatility', overlay: true,
    inputs: [lenIn(20), srcIn(), floatIn('mult', 'StdDev multiplier', 2, 0.01, 50, 0.1)],
    plots: [line('basis', 'Basis', C.orange, { lineWidth: 1 }), line('upper', 'Upper', C.blue, { lineWidth: 1 }), line('lower', 'Lower', C.blue, { lineWidth: 1 })],
    fills: [{ from: 'upper', to: 'lower', color: C.fillBlue }],
    notes: 'Population standard deviation (divide by N).',
    calc(bars, p) {
      const s = source(bars, p.source), b = sma(s, p.length), d = stdev(s, p.length), n = s.length;
      return { plots: { basis: b, upper: mapArr(n, (i) => b[i] + p.mult * d[i]), lower: mapArr(n, (i) => b[i] - p.mult * d[i]) } };
    },
  },
  kc: {
    id: 'kc', name: 'Keltner Channels', group: 'Volatility', overlay: true,
    inputs: [lenIn(20), floatIn('mult', 'Multiplier', 2, 0.01, 50, 0.1), srcIn(), boolIn('useEma', 'Use EMA', true), selIn('bandStyle', 'Bands style', ['Average True Range', 'True Range', 'Range'], 'Average True Range'), intIn('atrLength', 'ATR length', 10)],
    plots: [line('basis', 'Basis', C.blue, { lineWidth: 1 }), line('upper', 'Upper', C.blue, { lineWidth: 1 }), line('lower', 'Lower', C.blue, { lineWidth: 1 })],
    fills: [{ from: 'upper', to: 'lower', color: C.fillBlue }],
    calc(bars, p) {
      const s = source(bars, p.source), n = s.length;
      const basis = p.useEma ? ema(s, p.length) : sma(s, p.length);
      let range;
      if (p.bandStyle === 'True Range') range = tr(bars, true);
      else if (p.bandStyle === 'Range') range = rma(mapArr(n, (i) => bars.high[i] - bars.low[i]), p.length);
      else range = atr(bars, p.atrLength);
      return { plots: { basis, upper: mapArr(n, (i) => basis[i] + p.mult * range[i]), lower: mapArr(n, (i) => basis[i] - p.mult * range[i]) } };
    },
  },
  dc: {
    id: 'dc', name: 'Donchian Channels', group: 'Volatility', overlay: true,
    inputs: [lenIn(20)],
    plots: [line('upper', 'Upper', C.blue, { lineWidth: 1 }), line('basis', 'Basis', C.orange, { lineWidth: 1 }), line('lower', 'Lower', C.blue, { lineWidth: 1 })],
    fills: [{ from: 'upper', to: 'lower', color: C.fillBlue }],
    calc(bars, p) {
      const u = highest(bars.high, p.length), l = lowest(bars.low, p.length);
      return { plots: { upper: u, lower: l, basis: mapArr(u.length, (i) => (u[i] + l[i]) / 2) } };
    },
  },
  stdev: {
    id: 'stdev', name: 'Standard Deviation', group: 'Volatility', overlay: false,
    inputs: [lenIn(20), srcIn()],
    plots: [line('stdev', 'StdDev', C.blue)],
    notes: 'Population standard deviation (divide by N).',
    calc: (bars, p) => ({ plots: { stdev: stdev(source(bars, p.source), p.length) } }),
  },

  // ------------------------------------------------ Volume
  vol: {
    id: 'vol', name: 'Volume', group: 'Volume', overlay: false,
    inputs: [intIn('maLength', 'MA length (0 = off)', 20, 0, 1000)],
    plots: [{ key: 'volume', title: 'Volume', type: 'columns', color: C.up }, line('ma', 'Volume MA', C.blue, { lineWidth: 1 })],
    calc(bars, p) {
      const n = n_(bars), v = Float64Array.from(bars.volume);
      const colors = new Array(n);
      for (let i = 0; i < n; i++) colors[i] = bars.close[i] >= bars.open[i] ? C.upLight : C.downLight;
      return { plots: { volume: v, ma: p.maLength > 0 ? sma(v, p.maLength) : nanArray(n) }, colors: { volume: colors } };
    },
  },
  obv: {
    id: 'obv', name: 'On Balance Volume', group: 'Volume', overlay: false,
    inputs: [],
    plots: [line('obv', 'OBV', C.blue)],
    notes: 'Starts at 0 on the first bar of the loaded data, so the absolute level depends on the history loaded; only its shape matters.',
    calc(bars) {
      const n = n_(bars), o = new Float64Array(n), { close: c, volume: v } = bars;
      for (let i = 1; i < n; i++) {
        const vol = v[i] === v[i] ? v[i] : 0;
        o[i] = o[i - 1] + (c[i] > c[i - 1] ? vol : c[i] < c[i - 1] ? -vol : 0);
      }
      return { plots: { obv: o } };
    },
  },
  mfi: {
    id: 'mfi', name: 'Money Flow Index', group: 'Volume', overlay: false,
    inputs: [lenIn(14)],
    plots: [line('mfi', 'MFI', C.purple)],
    levels: [{ value: 80, color: C.level, dash: [4, 4] }, { value: 20, color: C.level, dash: [4, 4] }],
    range: [0, 100],
    calc(bars, p) {
      const n = n_(bars), tp = source(bars, 'hlc3'), pos = nanArray(n), neg = nanArray(n);
      for (let i = 1; i < n; i++) {
        const mf = tp[i] * bars.volume[i];
        pos[i] = tp[i] > tp[i - 1] ? mf : 0;
        neg[i] = tp[i] < tp[i - 1] ? mf : 0;
      }
      const sp = sma(pos, p.length), sn = sma(neg, p.length), out = nanArray(n);
      for (let i = 0; i < n; i++) {
        if (sp[i] !== sp[i]) continue;
        out[i] = sn[i] === 0 ? 100 : sp[i] === 0 ? 0 : 100 - 100 / (1 + sp[i] / sn[i]);
      }
      return { plots: { mfi: out } };
    },
  },
  vwap: {
    id: 'vwap', name: 'VWAP', group: 'Volume', overlay: true,
    inputs: [selIn('anchor', 'Anchor (IST)', ['Session', 'Week', 'Month'], 'Session'), srcIn('hlc3'), boolIn('bands', 'Std dev bands', true), floatIn('mult1', 'Band 1 multiplier', 1, 0, 10, 0.5), floatIn('mult2', 'Band 2 multiplier', 2, 0, 10, 0.5)],
    plots: [
      line('vwap', 'VWAP', C.blue, { lineWidth: 2 }),
      line('upper1', 'Upper 1', C.up, { lineWidth: 1 }), line('lower1', 'Lower 1', C.up, { lineWidth: 1 }),
      line('upper2', 'Upper 2', C.orange, { lineWidth: 1 }), line('lower2', 'Lower 2', C.orange, { lineWidth: 1 }),
    ],
    fills: [{ from: 'upper1', to: 'lower1', color: C.fillUp }],
    notes: 'Resets at each IST day (Session), Monday (Week) or 1st of month (Month). Bands = volume-weighted std dev sqrt(sum(v*p^2)/sum(v) - vwap^2). NaN while cumulative volume is 0 (e.g. index symbols without volume).',
    calc(bars, p) {
      const n = n_(bars), s = source(bars, p.source), v = bars.volume;
      const plots = { vwap: nanArray(n), upper1: nanArray(n), lower1: nanArray(n), upper2: nanArray(n), lower2: nanArray(n) };
      let key = null, sv = 0, sw = 0, sv2 = 0;
      for (let i = 0; i < n; i++) {
        const k = istPeriodKey(bars.time[i], p.anchor === 'Session' ? 'Day' : p.anchor);
        if (k !== key) { key = k; sv = 0; sw = 0; sv2 = 0; }
        const vol = v[i], px = s[i];
        if (vol > 0 && px === px) { sv += px * vol; sw += vol; sv2 += px * px * vol; }
        if (!(sw > 0)) continue;
        const vw = sv / sw;
        plots.vwap[i] = vw;
        if (p.bands) {
          const sd = Math.sqrt(Math.max(0, sv2 / sw - vw * vw));
          plots.upper1[i] = vw + p.mult1 * sd; plots.lower1[i] = vw - p.mult1 * sd;
          plots.upper2[i] = vw + p.mult2 * sd; plots.lower2[i] = vw - p.mult2 * sd;
        }
      }
      return { plots };
    },
  },
  cmf: {
    id: 'cmf', name: 'Chaikin Money Flow', group: 'Volume', overlay: false,
    inputs: [lenIn(20)],
    plots: [line('cmf', 'CMF', C.up)],
    levels: [{ value: 0, color: C.level, dash: [2, 4] }],
    calc(bars, p) {
      const n = n_(bars), { high: h, low: l, close: c, volume: v } = bars;
      const mfv = mapArr(n, (i) => (h[i] > l[i] ? (((c[i] - l[i]) - (h[i] - c[i])) / (h[i] - l[i])) * v[i] : 0));
      const a = sum(mfv, p.length), b = sum(v, p.length);
      return { plots: { cmf: mapArr(n, (i) => (b[i] > 0 ? a[i] / b[i] : NaN)) } };
    },
  },
  vp: {
    id: 'vp', name: 'Volume Profile (visible range)', group: 'Volume', overlay: true,
    inputs: [intIn('rows', 'Rows', 24, 2, 500), floatIn('valueArea', 'Value area %', 70, 1, 100, 1), selIn('range', 'Range', ['Visible', 'All'], 'Visible')],
    plots: [],
    repaint: 'The profile is built from every bar in the visible (or whole) range, so it changes as bars are added or the view is scrolled. It is a context tool, not a per-bar signal. Volume inside each bar is spread evenly over its high-low range (OHLC approximation).',
    calc(bars, p, ctx) {
      const n = n_(bars);
      let from = 0, to = n - 1;
      if (p.range === 'Visible' && ctx && ctx.visibleRange) {
        from = Math.max(0, ctx.visibleRange.from | 0);
        to = Math.min(n - 1, ctx.visibleRange.to | 0);
      }
      return { plots: {}, profile: n ? volumeProfile(bars, from, to, p.rows, p.valueArea / 100) : null };
    },
  },
  updownvol: {
    id: 'updownvol', name: 'Up/Down Volume (candle approximation)', group: 'Volume', overlay: false,
    inputs: [selIn('reset', 'Cumulative reset (IST)', ['Session', 'Week', 'Month', 'Never'], 'Session')],
    plots: [{ key: 'delta', title: 'Signed volume', type: 'columns', color: C.up }, line('cum', 'Cumulative', C.blue)],
    notes: 'NOT true bid/ask order-flow delta. Each bar\'s whole volume is counted as buying when close > open and as selling when close < open (0 when equal). Real delta needs tick-level trade-side data, which OHLCV bars do not contain.',
    calc(bars, p) {
      const n = n_(bars), delta = new Float64Array(n), cum = new Float64Array(n), colors = new Array(n);
      let key = null, acc = 0;
      for (let i = 0; i < n; i++) {
        if (p.reset !== 'Never') {
          const k = istPeriodKey(bars.time[i], p.reset === 'Session' ? 'Day' : p.reset);
          if (k !== key) { key = k; acc = 0; }
        }
        const v = bars.volume[i] === bars.volume[i] ? bars.volume[i] : 0;
        const d = bars.close[i] > bars.open[i] ? v : bars.close[i] < bars.open[i] ? -v : 0;
        delta[i] = d; acc += d; cum[i] = acc;
        colors[i] = d >= 0 ? C.upLight : C.downLight;
      }
      return { plots: { delta, cum }, colors: { delta: colors } };
    },
  },

  // ------------------------------------------------ Other
  macd: {
    id: 'macd', name: 'MACD', group: 'Other', overlay: false,
    inputs: [intIn('fast', 'Fast length', 12), intIn('slow', 'Slow length', 26), intIn('signal', 'Signal length', 9), srcIn(), selIn('oscMa', 'Oscillator MA', ['EMA', 'SMA'], 'EMA'), selIn('sigMa', 'Signal MA', ['EMA', 'SMA'], 'EMA')],
    plots: [{ key: 'hist', title: 'Histogram', type: 'histogram', color: C.up }, line('macd', 'MACD', C.blue), line('signal', 'Signal', C.orange)],
    levels: [{ value: 0, color: C.level, dash: [2, 4] }],
    notes: 'Histogram colour: above zero strong green when rising, light green when falling; below zero strong red when falling, light red when rising.',
    calc(bars, p) {
      const s = source(bars, p.source), n = s.length;
      const f = ma(p.oscMa, s, p.fast), sl = ma(p.oscMa, s, p.slow);
      const m = mapArr(n, (i) => f[i] - sl[i]);
      const sig = ma(p.sigMa, m, p.signal);
      const hist = mapArr(n, (i) => m[i] - sig[i]);
      const colors = new Array(n).fill(null);
      for (let i = 0; i < n; i++) {
        const h = hist[i];
        if (h !== h) continue;
        const prev = i > 0 ? hist[i - 1] : NaN;
        colors[i] = h >= 0 ? (prev === prev && h < prev ? C.upLight : C.up) : (prev === prev && h > prev ? C.downLight : C.down);
      }
      return { plots: { hist, macd: m, signal: sig }, colors: { hist: colors } };
    },
  },
  pivots_std: pivotDef('pivots_std', 'Pivot Points Standard', ['P', 'R1', 'R2', 'R3', 'S1', 'S2', 'S3'], stdPivots,
    'P=(H+L+C)/3, R1=2P-L, S1=2P-H, R2=P+(H-L), S2=P-(H-L), R3=H+2(P-L), S3=L-2(H-P).'),
  pivots_fib: pivotDef('pivots_fib', 'Pivot Points Fibonacci', ['P', 'R1', 'R2', 'R3', 'S1', 'S2', 'S3'], (H, L, Cl) => {
    const P = (H + L + Cl) / 3, R = H - L;
    return { P, R1: P + 0.382 * R, R2: P + 0.618 * R, R3: P + R, S1: P - 0.382 * R, S2: P - 0.618 * R, S3: P - R };
  }, 'P=(H+L+C)/3, R/S = P +/- 0.382, 0.618, 1.000 x (H-L).'),
  pivots_cam: pivotDef('pivots_cam', 'Pivot Points Camarilla', ['P', 'R1', 'R2', 'R3', 'R4', 'S1', 'S2', 'S3', 'S4'], (H, L, Cl) => {
    const R = (H - L) * 1.1;
    return { P: (H + L + Cl) / 3, R1: Cl + R / 12, R2: Cl + R / 6, R3: Cl + R / 4, R4: Cl + R / 2, S1: Cl - R / 12, S2: Cl - R / 6, S3: Cl - R / 4, S4: Cl - R / 2 };
  }, 'R/S n = C +/- 1.1(H-L)/12, /6, /4, /2; P=(H+L+C)/3 shown for reference.'),
  pivots_woodie: pivotDef('pivots_woodie', 'Pivot Points Woodie', ['P', 'R1', 'R2', 'R3', 'S1', 'S2', 'S3'], (H, L, Cl) => {
    const P = (H + L + 2 * Cl) / 4, R = H - L;
    return { P, R1: 2 * P - L, S1: 2 * P - H, R2: P + R, S2: P - R, R3: H + 2 * (P - L), S3: L - 2 * (H - P) };
  }, 'P=(H+L+2C)/4 using the previous close (some variants use the current open instead).'),
  zigzag: {
    id: 'zigzag', name: 'ZigZag', group: 'Other', overlay: true,
    inputs: [floatIn('deviation', 'Deviation %', 5, 0.01, 100, 0.1), intIn('depth', 'Depth (min bars from last pivot to confirmation)', 10, 1, 1000)],
    plots: [{ key: 'zz', title: 'ZigZag', type: 'zigzag', color: C.orange, lineWidth: 2 }],
    repaintKeys: ['zz'],
    repaint: 'A pivot is drawn at the bar of the extreme but only becomes known later, when price has reversed by Deviation % (markers carry confirmedAt). Confirmed pivots never move. The final point (the current leg extreme, marker provisional:true) repaints until it is confirmed.',
    calc(bars, p) {
      const n = n_(bars), zz = nanArray(n);
      const { pivots, provisional } = zigzag(bars, p.deviation, p.depth);
      for (const pv of pivots) zz[pv.i] = pv.price;
      const markers = pivots.slice();
      if (provisional) { zz[provisional.i] = provisional.price; markers.push(provisional); }
      return { plots: { zz }, markers };
    },
  },
  fractals: {
    id: 'fractals', name: 'Williams Fractals', group: 'Other', overlay: true,
    inputs: [intIn('periods', 'Periods (bars each side)', 2, 1, 50)],
    plots: [],
    repaint: 'Confirmation delay: a fractal needs `periods` (default 2) bars after it. The marker sits on the fractal bar but is only emitted once those bars exist (confirmedAt = i + periods); it never disappears afterwards.',
    calc(bars, p) {
      return { plots: {}, markers: confirmedPivots(bars, p.periods, p.periods, true) };
    },
  },
  linreg: {
    id: 'linreg', name: 'Linear Regression (curve + channel)', group: 'Other', overlay: true,
    inputs: [lenIn(100), srcIn(), floatIn('dev', 'Channel deviation', 2, 0, 10, 0.1), boolIn('channel', 'Show channel', true)],
    plots: [line('curve', 'LinReg curve', C.blue), line('chMid', 'Channel mid', C.orange, { lineWidth: 1 }), line('chUp', 'Channel upper', C.orange, { lineWidth: 1 }), line('chLo', 'Channel lower', C.orange, { lineWidth: 1 })],
    fills: [{ from: 'chUp', to: 'chLo', color: C.fillGray }],
    repaintKeys: ['chMid', 'chUp', 'chLo'],
    repaint: 'The channel is one straight line fitted to the LAST `length` bars and is refitted every new bar (it repaints by design). The curve (end-point of a rolling fit) does not repaint. Channel width = dev x std dev of residuals.',
    calc(bars, p) {
      const s = source(bars, p.source), n = s.length;
      const curve = linreg(s, p.length, 0);
      const chMid = nanArray(n), chUp = nanArray(n), chLo = nanArray(n);
      if (p.channel && n >= p.length) {
        const from = n - p.length, f = fitLine(s, from, p.length);
        if (f) {
          let ss = 0;
          for (let k = 0; k < p.length; k++) { const r = s[from + k] - (f.intercept + f.slope * k); ss += r * r; }
          const sd = Math.sqrt(ss / p.length);
          for (let k = 0; k < p.length; k++) {
            const y = f.intercept + f.slope * k;
            chMid[from + k] = y; chUp[from + k] = y + p.dev * sd; chLo[from + k] = y - p.dev * sd;
          }
        }
      }
      return { plots: { curve, chMid, chUp, chLo } };
    },
  },
  correl: {
    id: 'correl', name: 'Correlation Coefficient', group: 'Other', overlay: false,
    inputs: [lenIn(20)],
    plots: [line('corr', 'Correlation', C.blue)],
    levels: [{ value: 0, color: C.level, dash: [2, 4] }],
    range: [-1, 1],
    notes: 'Pearson correlation of this symbol\'s close with ctx.compare (2nd symbol close aligned to bar times).',
    calc(bars, p, ctx) {
      const n = n_(bars);
      if (!ctx || !ctx.compare || ctx.compare.length !== n) return { plots: { corr: nanArray(n) }, error: 'needs compare symbol' };
      return { plots: { corr: correlation(bars.close, ctx.compare, p.length) } };
    },
  },
  swings: {
    id: 'swings', name: 'Swing High/Low', group: 'Other', overlay: true,
    inputs: [intIn('left', 'Left bars', 5, 1, 500), intIn('right', 'Right bars', 5, 1, 500)],
    plots: [{ key: 'lastHigh', title: 'Last swing high', type: 'step', color: C.down, lineWidth: 1 }, { key: 'lastLow', title: 'Last swing low', type: 'step', color: C.up, lineWidth: 1 }],
    repaint: 'Confirmation delay: a swing at bar j needs `right` later bars, so its marker (placed at j) is only emitted at confirmedAt = j + right. The lastHigh/lastLow step lines change only on the confirmation bar, so they do not repaint.',
    calc(bars, p) {
      const n = n_(bars), markers = confirmedPivots(bars, p.left, p.right, false);
      const lastHigh = nanArray(n), lastLow = nanArray(n);
      const byConf = new Map();
      for (const m of markers) { if (!byConf.has(m.confirmedAt)) byConf.set(m.confirmedAt, []); byConf.get(m.confirmedAt).push(m); }
      let h = NaN, l = NaN;
      for (let i = 0; i < n; i++) {
        const ms = byConf.get(i);
        if (ms) for (const m of ms) { if (m.kind === 'high') h = m.price; else l = m.price; }
        lastHigh[i] = h; lastLow[i] = l;
      }
      return { plots: { lastHigh, lastLow }, markers };
    },
  },
};

// ---------------------------------------------------------------- public API

/** Resolve inputs: defaults filled in, ints rounded, numbers clamped, selects validated. */
export function resolveInputs(def, inputs = {}) {
  const out = {};
  for (const inp of def.inputs) {
    let v = inputs && inputs[inp.key] !== undefined ? inputs[inp.key] : inp.default;
    if (inp.type === 'int' || inp.type === 'float') {
      v = Number(v);
      if (!Number.isFinite(v)) v = inp.default;
      if (inp.type === 'int') v = Math.round(v);
      if (inp.min !== undefined) v = Math.max(inp.min, v);
      if (inp.max !== undefined) v = Math.min(inp.max, v);
    } else if (inp.type === 'bool') {
      v = Boolean(v);
    } else if ((inp.type === 'select' || inp.type === 'source') && inp.options && !inp.options.includes(v)) {
      v = inp.default;
    }
    out[inp.key] = v;
  }
  return out;
}

/**
 * Compute indicator `id` on `bars`. Every plot key declared by the def is
 * present in the result (NaN-filled if the calc did not produce it).
 */
export function computeIndicator(id, bars, inputs = {}, ctx = {}) {
  const def = INDICATORS[id];
  if (!def) throw new Error(`unknown indicator "${id}"`);
  const p = resolveInputs(def, inputs);
  const n = bars.close.length;
  const res = def.calc(bars, p, ctx || {}) || {};
  const plots = res.plots || {};
  for (const pl of def.plots) if (!plots[pl.key]) plots[pl.key] = nanArray(n);
  const out = { plots, inputs: p };
  if (res.colors) out.colors = res.colors;
  if (res.markers) out.markers = res.markers;
  if (res.profile !== undefined) out.profile = res.profile;
  if (res.offsets) out.offsets = res.offsets;
  if (res.error) out.error = res.error;
  return out;
}

export const INDICATOR_GROUPS = ['Moving averages', 'Momentum', 'Trend', 'Volatility', 'Volume', 'Other'];
