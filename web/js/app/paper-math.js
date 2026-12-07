// Pure paper-trading helpers shared by the order panel, the chart trading overlay and the menus (unit-tested in
// tests/js/paper-math.test.mjs). Money is INR; k = contract multiplier x FX rate (1 for Indian instruments).

export const GLOBAL_EXCH = ['BINANCE', 'KRAKEN', 'MT5', 'FX'];
export const isGlobal = ins => GLOBAL_EXCH.includes(ins?.exch);

/** Quantity step: F&O lot, global min step, else 1 share. */
export function qtyStep(ins) {
  if (!ins) return 1;
  if (ins.type === 'FUT' || ins.type === 'OPT') return ins.lot || 1;
  if (isGlobal(ins)) return ins.step || 0.00001;
  return 1;
}
const stepDec = s => { const t = String(s); if (t.includes('e-')) return +t.split('e-')[1]; const d = t.split('.')[1]; return d ? d.length : 0; };
/** Round a quantity DOWN to the instrument's step (never sizes above the risk budget). */
export function floorQty(q, ins) {
  const s = qtyStep(ins); if (!(q > 0)) return 0;
  const n = Math.floor(q / s + 1e-9) * s;
  return +n.toFixed(Math.min(10, stepDec(s)));
}
export function roundTick(p, tick) { if (!tick) return p; const d = Math.max(0, stepDec(tick)); return +(Math.round(p / tick) * tick).toFixed(Math.min(10, d)); }

/** TradingView rule for a price-level order: buy below market = limit, above = stop; sell above = limit, below = stop. */
export function orderTypeAt(side, price, market) {
  if (market == null || !isFinite(market)) return 'LIMIT';
  if (side === 'BUY') return price <= market ? 'LIMIT' : 'STOP';
  return price >= market ? 'LIMIT' : 'STOP';
}

/** Price of a TP or SL given in price / ticks / % / amount (INR for the whole quantity). */
export function bracketPrice({ side, kind, mode, value, entry, qty = 0, tick = 0.05, k = 1 }) {
  if (value == null || value === '' || !isFinite(+value) || !entry) return null;
  const v = +value, dir = side === 'BUY' ? 1 : -1, sgn = kind === 'tp' ? dir : -dir;
  let dist;
  if (mode === 'price') return roundTick(v, tick);
  if (mode === 'ticks') dist = v * tick;
  else if (mode === 'pct') dist = entry * v / 100;
  else if (mode === 'amount') { if (!qty || !k) return null; dist = v / (qty * k); }
  else return null;
  return roundTick(entry + sgn * dist, tick);
}

/** Inverse: describe a TP/SL price as ticks, % and INR amount. */
export function bracketInfo({ side, entry, price, qty, tick = 0.05, k = 1 }) {
  const dir = side === 'BUY' ? 1 : -1, d = (price - entry) * dir;
  return { ticks: Math.round(Math.abs(price - entry) / tick), pct: entry ? d / entry * 100 : 0, amount: d * qty * k };
}

/** Risk-based size: qty so that (|entry - stop| x qty x k) <= risk, floored to the step. */
export function riskQty({ risk, entry, stop, ins, k = 1 }) {
  const per = Math.abs(entry - stop) * k;
  if (!(risk > 0) || !(per > 0)) return 0;
  return floorQty(risk / per, ins);
}

/** Unrealised P&L of a position at `ltp`. */
export const pnl = (pos, ltp) => (pos && ltp != null && pos.qty) ? (ltp - pos.avg) * pos.qty * (pos.mult || 1) * (pos.fx || 1) : 0;
/** Projected P&L (INR) for closing `qty` of a `side` entry at `entry` with an exit at `exit`. */
export const projected = (side, entry, exit, qty, k = 1) => (exit - entry) * qty * (side === 'BUY' ? 1 : -1) * k;

export function fmtMoney(v, dec = 2) {
  if (v == null || !isFinite(v)) return '—';
  const s = Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return (v < 0 ? '-' : v > 0 ? '+' : '') + '₹' + s;
}
export const fmtQty = q => { const a = Math.abs(q); return a >= 1 && Number.isInteger(a) ? String(a) : String(+a.toFixed(8)); };
/** Short label for an order type (TradingView wording). */
export const typeLabel = o => o.parent_id ? (o.otype === 'LIMIT' ? 'TP' : 'SL') : ({ MARKET: 'MKT', LIMIT: 'LIMIT', 'SL-M': 'STOP', SL: 'STOP LMT' }[o.otype] || o.otype);
/** The draggable price of a working order: limit price for LIMIT, trigger for stops. */
export const orderPrice = o => o.otype === 'LIMIT' ? o.price : (o.trigger ?? o.price);
export const orderField = o => o.otype === 'LIMIT' ? 'price' : 'trigger';
