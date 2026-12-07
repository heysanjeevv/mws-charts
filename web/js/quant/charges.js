// MWS Charts - Indian transaction costs. Exact JS mirror of server/charges.py (same defaults, same
// per-component rounding, Python's round-half-even on exact ties). Segments: EQ_INTRADAY, EQ_DELIVERY, FUT, OPT.
// Every rate can be overridden per call (shallow merge, like dict.update in the server).

export const DEFAULTS = Object.freeze({
  brokerage_flat: 20.0,
  brokerage_pct: { EQ_INTRADAY: 0.0003, EQ_DELIVERY: 0.0, FUT: 0.0003, OPT: null },
  stt: { EQ_INTRADAY: [0, 0.00025], EQ_DELIVERY: [0.001, 0.001], FUT: [0, 0.0002], OPT: [0, 0.001] },
  exch: { EQ_INTRADAY: 0.0000297, EQ_DELIVERY: 0.0000297, FUT: 0.0000173, OPT: 0.0003503 },
  sebi: 0.000001,
  stamp: { EQ_INTRADAY: 0.00003, EQ_DELIVERY: 0.00015, FUT: 0.00002, OPT: 0.00003 },
  gst: 0.18,
  dp_charge_sell: 15.93,
});

export const SEGMENTS = ['EQ_INTRADAY', 'EQ_DELIVERY', 'FUT', 'OPT'];

/** Python 3 round(x, nd) for doubles: exact decimal value, ties to even (ties only exist for dyadic x). */
export function pyRound(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const p = 10 ** nd, d = x * p;
  if (Number.isInteger(x * 2 ** (nd + 1)) && Math.abs(d % 1) === 0.5) {
    const f = Math.floor(d);
    return (f % 2 === 0 ? f : f + 1) / p;
  }
  return Number(x.toFixed(nd));
}

/** Mirror of segment_for(ins_type, product). product 'CNC' (or 'delivery') -> EQ_DELIVERY for equities. */
export function segmentFor(insType, product) {
  if (insType === 'OPT') return 'OPT';
  if (insType === 'FUT') return 'FUT';
  return product === 'CNC' || product === 'delivery' ? 'EQ_DELIVERY' : 'EQ_INTRADAY';
}

/** Charges for one leg ('BUY' | 'SELL'). Returns a breakdown with `total` (same keys as the server). */
export function leg(side, qty, price, seg, rates = null) {
  const r = Object.assign({}, DEFAULTS, rates || {});
  if (!r.stt[seg]) throw new Error(`unknown segment "${seg}"`);
  const turnover = Math.abs(qty) * price;
  const pct = r.brokerage_pct[seg];
  let brk;
  if (pct === null || pct === undefined) brk = r.brokerage_flat;
  else if (pct === 0) brk = 0.0;
  else brk = Math.min(r.brokerage_flat, turnover * pct);
  const [sttB, sttS] = r.stt[seg];
  const stt = turnover * (side === 'BUY' ? sttB : sttS);
  const exch = turnover * r.exch[seg];
  const sebi = turnover * r.sebi;
  const stamp = side === 'BUY' ? turnover * r.stamp[seg] : 0.0;
  const gst = (brk + exch + sebi) * r.gst;
  const dp = seg === 'EQ_DELIVERY' && side === 'SELL' ? r.dp_charge_sell : 0.0;
  const total = brk + stt + exch + sebi + stamp + gst + dp;
  return {
    turnover: pyRound(turnover, 2), brokerage: pyRound(brk, 2), stt: pyRound(stt, 2), exchange: pyRound(exch, 2),
    sebi: pyRound(sebi, 4), stamp: pyRound(stamp, 2), gst: pyRound(gst, 2), dp, total: pyRound(total, 2),
  };
}

/** Mirror of round_trip(qty, buy, sell, seg). */
export function roundTrip(qty, buy, sell, seg, rates = null) {
  const a = leg('BUY', qty, buy, seg, rates), b = leg('SELL', qty, sell, seg, rates);
  const gross = (sell - buy) * qty;
  const tot = pyRound(a.total + b.total, 2);
  return {
    buy: a, sell: b, charges: tot, gross: pyRound(gross, 2), net: pyRound(gross - tot, 2),
    breakeven_points: qty ? pyRound(tot / qty, 4) : null,
  };
}
