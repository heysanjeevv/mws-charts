// MWS Charts - event-driven bar backtester (browser + Node, no DOM).
//
// Execution model (stated in the UI as well):
//  - Signals are evaluated on the CLOSE of bar i. Orders they create fill at the OPEN of bar i+1,
//    adjusted by slippage (bps, always adverse). Nothing on bar i uses data from bar i+1 or later.
//  - Stop loss and target are resting orders checked intrabar from the fill bar onwards using high/low.
//    If the bar opens beyond a level (a gap), the fill is the open. If BOTH stop and target lie inside
//    one bar's range we cannot know the order from OHLC data, so we assume the STOP hit first
//    (conservative). Stops and market exits get adverse slippage; targets (limit orders) fill at the level.
//  - Trailing stop (percent or ATR multiple) is ratcheted on each bar CLOSE and applies from the next bar.
//  - Time exit after N bars held, exit rules and opposite entry signals exit at the next bar's open.
//  - Intraday mode: entries are not opened at/after the square-off time (IST) or across a day boundary;
//    an open position is squared off at the open of the first bar at/after the square-off time, or at
//    the close of the session's last bar if the data has no bar at/after it.
//  - Indian charges (charges.js, mirror of server/charges.py) are charged per leg on fill.
//  - A position still open on the last bar is closed at the last close, reason 'end of data'.

import { leg as chargeLeg, segmentFor } from './charges.js';
import { evalRule, atr as atrSeries, countConditions, toF64Bars } from './rules.js';
import { IST_OFFSET_SEC, istMonthKey } from '../indicators/lib.js';

export const DEFAULT_CONFIG = Object.freeze({
  direction: 'long',          // 'long' | 'short' | 'both'
  capital: 100000,
  sizing: { mode: 'fixed_qty', qty: 1, pct: 100, risk: 1000 }, // 'fixed_qty' | 'pct_equity' | 'risk'
  lot: 1,                     // F&O lot size; quantities are rounded DOWN to a multiple
  stop: { type: 'none', value: 0, atrLength: 14 },    // 'none' | 'pct' | 'atr'
  target: { type: 'none', value: 0 },                  // 'none' | 'pct' | 'r'
  trail: { type: 'none', value: 0, atrLength: 14 },   // 'none' | 'pct' | 'atr'
  timeExit: 0,                // bars held; 0 = off
  slippageBps: 0,
  costs: true,
  segment: 'EQ_INTRADAY',     // charges.js segment
  rates: null,                // optional charge-rate overrides
  intraday: false,
  squareOff: '15:15',         // IST, used when intraday
  from: null, to: null,       // optional unix-second range; bars outside are ignored
});

const IST = IST_OFFSET_SEC;
const todMin = (t) => Math.floor(((t + IST) % 86400) / 60);
const dayKey = (t) => Math.floor((t + IST) / 86400);
const r2 = (x) => Math.round(x * 100) / 100;

function mergeConfig(c) {
  const d = DEFAULT_CONFIG;
  return {
    ...d, ...c,
    sizing: { ...d.sizing, ...(c.sizing || {}) },
    stop: { ...d.stop, ...(c.stop || {}) },
    target: { ...d.target, ...(c.target || {}) },
    trail: { ...d.trail, ...(c.trail || {}) },
  };
}

/** Slice Float64Array bars to [from, to] (inclusive, unix seconds). */
export function sliceByTime(bars, from, to) {
  const t = bars.time, n = t.length;
  let a = 0, b = n;
  if (from != null) while (a < n && t[a] < from) a++;
  if (to != null) { b = a; while (b < n && t[b] <= to) b++; }
  const out = {};
  for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) out[k] = bars[k].subarray ? bars[k].subarray(a, b) : bars[k].slice(a, b);
  out.offset = a;
  return out;
}

/**
 * Entry/exit signals for a strategy object {entryLong, exitLong, entryShort, exitShort} of rule trees.
 * Trees with no conditions produce no signals. opts.htf passes multi-timeframe data to evalRule.
 */
export function strategySignals(strategy, bars, opts = {}) {
  const n = bars.close.length, cache = new Map();
  const one = (node) => (node && countConditions(node) > 0 ? evalRule(node, bars, { ...opts, cache }) : new Uint8Array(n));
  return { entryLong: one(strategy.entryLong), exitLong: one(strategy.exitLong), entryShort: one(strategy.entryShort), exitShort: one(strategy.exitShort) };
}

/**
 * Run a backtest. bars: {time, open, high, low, close, volume} (any array-like; converted to Float64Array).
 * signals: {entryLong?, exitLong?, entryShort?, exitShort?} arrays aligned to bars (truthy = signal at that bar's close).
 * Returns {trades, equity: Float64Array, drawdown: Float64Array, drawdownPct: Float64Array, time, metrics, monthly,
 * skipped, warnings, config}.
 */
export function runBacktest(barsIn, signals, config = {}) {
  const cfg = mergeConfig(config);
  let bars = toF64Bars(barsIn);
  let sig = signals;
  if (cfg.from != null || cfg.to != null) {
    const s = sliceByTime(bars, cfg.from, cfg.to);
    const off = s.offset, len = s.time.length;
    const cut = (a) => (a ? Uint8Array.from({ length: len }, (_, i) => (a[off + i] ? 1 : 0)) : null);
    sig = { entryLong: cut(signals.entryLong), exitLong: cut(signals.exitLong), entryShort: cut(signals.entryShort), exitShort: cut(signals.exitShort) };
    bars = s;
  }
  const { time, open, high, low, close } = bars;
  const n = close.length;
  const warnings = [];
  const allowLong = cfg.direction === 'long' || cfg.direction === 'both';
  const allowShort = cfg.direction === 'short' || cfg.direction === 'both';
  const z = new Uint8Array(n);
  const eL = allowLong && sig.entryLong ? sig.entryLong : z, xL = sig.exitLong || z;
  const eS = allowShort && sig.entryShort ? sig.entryShort : z, xS = sig.exitShort || z;
  const slip = (cfg.slippageBps || 0) / 10000;
  const lot = Math.max(1, Math.floor(cfg.lot || 1));
  const sqMin = cfg.intraday ? parseHHMM(cfg.squareOff || '15:15') : null;
  const needAtr = cfg.stop.type === 'atr' || cfg.trail.type === 'atr';
  const atrStop = cfg.stop.type === 'atr' ? atrSeries(bars, cfg.stop.atrLength || 14) : null;
  const atrTrail = cfg.trail.type === 'atr' ? (cfg.trail.atrLength === cfg.stop.atrLength && atrStop ? atrStop : atrSeries(bars, cfg.trail.atrLength || 14)) : null;
  if (cfg.sizing.mode === 'risk' && cfg.stop.type === 'none') warnings.push('Risk-based sizing needs a stop loss; no trades were sized.');
  if (cfg.target.type === 'r' && cfg.stop.type === 'none') warnings.push('An R-multiple target needs a stop loss; target ignored.');
  void needAtr;

  const legCost = (side, qty, price) => (cfg.costs ? chargeLeg(side, qty, price, cfg.segment, cfg.rates).total : 0);

  const trades = [];
  const equity = new Float64Array(n), inPos = new Uint8Array(n);
  let realized = 0; // net realized P&L
  let pos = null;   // {side:1|-1, qty, entry, entryI, entryTime, stop, target, trail, entryCharges, reason}
  let pendingEntry = null; // {side, signalI}
  let pendingExit = null;  // {reason}
  let skipped = 0;

  const closePos = (i, price, reason) => {
    const exitSide = pos.side === 1 ? 'SELL' : 'BUY';
    const exitCharges = legCost(exitSide, pos.qty, price);
    const gross = (price - pos.entry) * pos.qty * pos.side;
    const charges = r2(pos.entryCharges + exitCharges);
    const net = gross - pos.entryCharges - exitCharges;
    realized += net;
    trades.push({
      entryTime: pos.entryTime, exitTime: time[i], side: pos.side === 1 ? 'long' : 'short', qty: pos.qty,
      entry: pos.entry, exit: price, gross: r2(gross), charges, net: r2(net), reason, bars: i - pos.entryI + 1,
      entryIndex: pos.entryI, exitIndex: i, stop: pos.initStop, target: pos.target,
    });
    pos = null;
  };

  const sizeFor = (price, stopDist) => {
    const eq = cfg.capital + realized;
    let q = 0;
    const m = cfg.sizing.mode;
    if (m === 'fixed_qty') q = Math.floor(Number(cfg.sizing.qty) || 0);
    else if (m === 'pct_equity') q = Math.floor((eq * (Number(cfg.sizing.pct) || 0)) / 100 / price);
    else if (m === 'risk') q = stopDist > 0 ? Math.floor((Number(cfg.sizing.risk) || 0) / stopDist) : 0;
    q = Math.floor(q / lot) * lot;
    return q > 0 ? q : 0;
  };

  for (let i = 0; i < n; i++) {
    const t = time[i];
    const newDay = i > 0 && dayKey(t) !== dayKey(time[i - 1]);

    // 1) orders created at the previous close fill at this bar's open: exit first, then entry
    if (pendingExit && pos) { const px = open[i] * (1 - pos.side * slip); closePos(i, px, pendingExit.reason); }
    pendingExit = null;
    if (pendingEntry && !pos) {
      const pe = pendingEntry;
      const blocked = cfg.intraday && (newDay || todMin(t) >= sqMin);
      if (!blocked) {
        const side = pe.side, fill = open[i] * (1 + side * slip);
        let stop = NaN;
        if (cfg.stop.type === 'pct' && cfg.stop.value > 0) stop = fill * (1 - side * cfg.stop.value / 100);
        else if (cfg.stop.type === 'atr' && cfg.stop.value > 0) { const a = atrStop[pe.signalI]; if (a === a) stop = fill - side * cfg.stop.value * a; }
        const dist = stop === stop ? Math.abs(fill - stop) : NaN;
        let target = NaN;
        if (cfg.target.type === 'pct' && cfg.target.value > 0) target = fill * (1 + side * cfg.target.value / 100);
        else if (cfg.target.type === 'r' && cfg.target.value > 0 && dist > 0) target = fill + side * cfg.target.value * dist;
        const qty = sizeFor(fill, dist);
        if (qty > 0) {
          const entryCharges = legCost(side === 1 ? 'BUY' : 'SELL', qty, fill);
          pos = { side, qty, entry: fill, entryI: i, entryTime: t, stop, initStop: stop === stop ? stop : null, target: target === target ? target : null, tgt: target, trail: NaN, entryCharges };
        } else skipped++;
      }
    }
    pendingEntry = null;

    // 2) intraday square-off at the open of the first bar at/after the cut-off time
    if (pos && cfg.intraday && (todMin(t) >= sqMin || (newDay && pos.entryI < i))) {
      closePos(i, open[i] * (1 - pos.side * slip), 'square-off');
    }

    // 3) resting stop / target, checked on this bar's range (stop first when both are inside the bar)
    if (pos) {
      const s = pos.side, o = open[i];
      const st = effStop(pos);
      const tg = pos.tgt;
      const stopHit = st === st && (s === 1 ? low[i] <= st : high[i] >= st);
      const tgtHit = tg === tg && (s === 1 ? high[i] >= tg : low[i] <= tg);
      const gapStop = stopHit && (s === 1 ? o <= st : o >= st);
      const gapTgt = tgtHit && (s === 1 ? o >= tg : o <= tg);
      if (gapStop) closePos(i, o * (1 - s * slip), pos.trail === pos.trail && pos.trail === st ? 'trailing stop' : 'stop');
      else if (gapTgt) closePos(i, o, 'target');
      else if (stopHit) closePos(i, st * (1 - s * slip), pos.trail === pos.trail && pos.trail === st ? 'trailing stop' : 'stop');
      else if (tgtHit) closePos(i, tg, 'target');
    }

    // 4) end of the session in intraday mode: square off at this close if the next bar is another day
    if (pos && cfg.intraday && i + 1 < n && dayKey(time[i + 1]) !== dayKey(t)) closePos(i, close[i] * (1 - pos.side * slip), 'square-off');

    // 5) on the close: trail update, time exit, exit rules, new entries
    if (pos) {
      const s = pos.side;
      if (cfg.trail.type === 'pct' && cfg.trail.value > 0) {
        const lv = close[i] * (1 - s * cfg.trail.value / 100);
        pos.trail = pos.trail !== pos.trail ? lv : s === 1 ? Math.max(pos.trail, lv) : Math.min(pos.trail, lv);
      } else if (cfg.trail.type === 'atr' && cfg.trail.value > 0) {
        const a = atrTrail[i];
        if (a === a) {
          const lv = close[i] - s * cfg.trail.value * a;
          pos.trail = pos.trail !== pos.trail ? lv : s === 1 ? Math.max(pos.trail, lv) : Math.min(pos.trail, lv);
        }
      }
      const held = i - pos.entryI + 1;
      if (i + 1 < n) {
        if (cfg.timeExit > 0 && held >= cfg.timeExit) pendingExit = { reason: 'time exit' };
        else if (s === 1 && xL[i]) pendingExit = { reason: 'exit rule' };
        else if (s === -1 && xS[i]) pendingExit = { reason: 'exit rule' };
        else if (s === 1 && eS[i]) pendingExit = { reason: 'reverse' };
        else if (s === -1 && eL[i]) pendingExit = { reason: 'reverse' };
      }
    }
    if (i + 1 < n && (!pos || pendingExit)) {
      const wantL = eL[i] && !xL[i], wantS = eS[i] && !xS[i];
      const side = wantL && !wantS ? 1 : wantS && !wantL ? -1 : 0;
      if (side && !(pos && pos.side === side)) {
        if (!(cfg.intraday && (dayKey(time[i + 1]) !== dayKey(t) || todMin(time[i + 1]) >= sqMin))) pendingEntry = { side, signalI: i };
      }
    }

    // 6) mark to market at the close
    if (pos) inPos[i] = 1;
    equity[i] = cfg.capital + realized + (pos ? (close[i] - pos.entry) * pos.qty * pos.side - pos.entryCharges : 0);
  }
  if (pos && n) {
    closePos(n - 1, close[n - 1], 'end of data');
    equity[n - 1] = cfg.capital + realized;
  }

  const dd = new Float64Array(n), ddPct = new Float64Array(n);
  let peak = -Infinity;
  for (let i = 0; i < n; i++) {
    if (equity[i] > peak) peak = equity[i];
    dd[i] = equity[i] - peak;
    ddPct[i] = peak > 0 ? (dd[i] / peak) * 100 : 0;
  }
  const metrics = computeMetrics({ trades, equity, dd, ddPct, inPos, time, capital: cfg.capital });
  return { trades, equity, drawdown: dd, drawdownPct: ddPct, time: Float64Array.from(time), inPosition: inPos, metrics, monthly: monthlyReturns(time, equity, cfg.capital, trades), skipped, warnings, config: cfg };
}

function effStop(pos) {
  const a = pos.stop, b = pos.trail;
  if (a !== a) return b;
  if (b !== b) return a;
  return pos.side === 1 ? Math.max(a, b) : Math.min(a, b);
}

function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m) throw new Error(`bad time "${s}", expected HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

// ------------------------------------------------------------------ metrics

export function computeMetrics({ trades, equity, dd, ddPct, inPos, time, capital }) {
  const n = equity.length;
  const nets = trades.map((t) => t.net);
  const wins = nets.filter((x) => x > 0), losses = nets.filter((x) => x <= 0);
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const grossWin = sum(wins), grossLoss = -sum(losses.filter((x) => x < 0));
  const finalEq = n ? equity[n - 1] : capital;
  const net = finalEq - capital;
  const span = n > 1 ? time[n - 1] - time[0] : 0;
  const years = span / (365.25 * 86400);
  let maxDD = 0, maxDDPct = 0;
  for (let i = 0; i < n; i++) { if (dd[i] < maxDD) maxDD = dd[i]; if (ddPct[i] < maxDDPct) maxDDPct = ddPct[i]; }
  // daily returns from the last equity value of each IST day
  const daily = [];
  let prevEq = capital, curDay = null, curEq = capital;
  for (let i = 0; i < n; i++) {
    const d = Math.floor((time[i] + IST) / 86400);
    if (curDay !== null && d !== curDay) { daily.push(prevEq ? curEq / prevEq - 1 : 0); prevEq = curEq; }
    curDay = d; curEq = equity[i];
  }
  if (curDay !== null) daily.push(prevEq ? curEq / prevEq - 1 : 0);
  let sharpe = null;
  if (daily.length > 2) {
    const m = sum(daily) / daily.length;
    const v = daily.reduce((s, x) => s + (x - m) ** 2, 0) / (daily.length - 1);
    sharpe = v > 0 ? (m / Math.sqrt(v)) * Math.sqrt(252) : null;
  }
  let exposed = 0;
  for (let i = 0; i < n; i++) exposed += inPos[i];
  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? sum(losses) / losses.length : 0;
  return {
    netPnl: r2(net),
    returnPct: capital ? (net / capital) * 100 : 0,
    cagrPct: years > 1 && finalEq > 0 ? ((finalEq / capital) ** (1 / years) - 1) * 100 : null,
    maxDrawdown: r2(maxDD),
    maxDrawdownPct: maxDDPct,
    trades: trades.length,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null),
    avgWin: r2(avgWin),
    avgLoss: r2(avgLoss),
    expectancy: trades.length ? r2(sum(nets) / trades.length) : null,
    payoffRatio: avgLoss < 0 ? avgWin / -avgLoss : null,
    largestWin: wins.length ? Math.max(...wins) : 0,
    largestLoss: losses.length ? Math.min(...losses) : 0,
    exposurePct: n ? (exposed / n) * 100 : 0,
    sharpe,
    avgBarsHeld: trades.length ? sum(trades.map((t) => t.bars)) / trades.length : null,
    totalCharges: r2(sum(trades.map((t) => t.charges))),
    grossPnl: r2(sum(trades.map((t) => t.gross))),
    finalEquity: r2(finalEq),
    spanYears: years,
    tradingDays: daily.length,
  };
}

/** Monthly returns (IST months) from month-end equity: [{key, year, month (1-12), returnPct, pnl, trades}]. */
export function monthlyReturns(time, equity, capital, trades = []) {
  const out = [];
  let prevEnd = capital, cur = null, curEnd = capital;
  const push = () => { if (cur) out.push({ key: cur, year: Math.floor(cur / 12), month: (cur % 12) + 1, pnl: r2(curEnd - prevEnd), returnPct: prevEnd ? (curEnd / prevEnd - 1) * 100 : 0, trades: 0 }); };
  for (let i = 0; i < time.length; i++) {
    const k = istMonthKey(time[i]);
    if (cur !== null && k !== cur) { push(); prevEnd = curEnd; }
    cur = k; curEnd = equity[i];
  }
  push();
  const byKey = new Map(out.map((m) => [m.key, m]));
  for (const t of trades) { const m = byKey.get(istMonthKey(t.exitTime)); if (m) m.trades++; }
  return out;
}

/** CSV of trades (IST times). */
export function tradesToCsv(trades) {
  const fmt = (t) => { const d = new Date((t + IST) * 1000); return d.toISOString().slice(0, 16).replace('T', ' '); };
  const rows = [['entry_time_ist', 'exit_time_ist', 'side', 'qty', 'entry', 'exit', 'gross', 'charges', 'net', 'reason', 'bars']];
  for (const t of trades) rows.push([fmt(t.entryTime), fmt(t.exitTime), t.side, t.qty, t.entry.toFixed(2), t.exit.toFixed(2), t.gross.toFixed(2), t.charges.toFixed(2), t.net.toFixed(2), t.reason, t.bars]);
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}

export { segmentFor };
