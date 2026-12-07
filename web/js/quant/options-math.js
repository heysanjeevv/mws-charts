// Option pricing and strategy payoff math. Pure functions, no DOM, no data access.
// Conventions: sigma and r are decimals (0.15 = 15 %), T in years, prices in rupees per unit of underlying.
// A leg is { side:'BUY'|'SELL', type:'CE'|'PE', strike, lots, premium, iv? } ; qty = lots * lotSize.

const SQRT2PI = Math.sqrt(2 * Math.PI);

export function normPdf(x) { return Math.exp(-0.5 * x * x) / SQRT2PI; }

/** Standard normal CDF (Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7). */
export function normCdf(x) {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

export function intrinsic(type, S, K) { return type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S); }

/** Black-Scholes (continuous dividend yield q) price of a European option. */
export function bsPrice(type, S, K, T, r, sigma, q = 0) {
  if (!(S > 0) || !(K > 0)) return type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S);
  if (!(T > 0) || !(sigma > 0)) {
    const fwd = S * Math.exp(-q * Math.max(T, 0)), disc = K * Math.exp(-r * Math.max(T, 0));
    return type === 'CE' ? Math.max(0, fwd - disc) : Math.max(0, disc - fwd);
  }
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / sq, d2 = d1 - sq;
  if (type === 'CE') return S * Math.exp(-q * T) * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
  return K * Math.exp(-r * T) * normCdf(-d2) - S * Math.exp(-q * T) * normCdf(-d1);
}

/** Black-76 price on a forward / futures price F. */
export function black76(type, F, K, T, r, sigma) {
  const df = Math.exp(-r * Math.max(T, 0));
  if (!(T > 0) || !(sigma > 0) || !(F > 0)) return df * intrinsic(type, F, K);
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / sq, d2 = d1 - sq;
  return type === 'CE' ? df * (F * normCdf(d1) - K * normCdf(d2)) : df * (K * normCdf(-d2) - F * normCdf(-d1));
}

/** Black-Scholes greeks. theta per calendar day, vega per 1 vol point (1 %). */
export function bsGreeks(type, S, K, T, r, sigma, q = 0) {
  if (!(T > 0) || !(sigma > 0) || !(S > 0) || !(K > 0)) {
    const itm = type === 'CE' ? S > K : S < K;
    return { delta: itm ? (type === 'CE' ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 };
  }
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / sq, d2 = d1 - sq;
  const eq = Math.exp(-q * T), er = Math.exp(-r * T);
  const gamma = eq * normPdf(d1) / (S * sq);
  const vega = S * eq * normPdf(d1) * Math.sqrt(T) / 100;
  let delta, theta;
  if (type === 'CE') {
    delta = eq * normCdf(d1);
    theta = -S * eq * normPdf(d1) * sigma / (2 * Math.sqrt(T)) - r * K * er * normCdf(d2) + q * S * eq * normCdf(d1);
  } else {
    delta = eq * (normCdf(d1) - 1);
    theta = -S * eq * normPdf(d1) * sigma / (2 * Math.sqrt(T)) + r * K * er * normCdf(-d2) - q * S * eq * normCdf(-d1);
  }
  return { delta, gamma, theta: theta / 365, vega };
}

/** Implied volatility by bisection (Black-Scholes). Returns null if the price is outside no-arbitrage bounds. */
export function impliedVol(type, price, S, K, T, r = 0, q = 0) {
  if (!(price > 0) || !(T > 0)) return null;
  let lo = 1e-4, hi = 5;
  const f = (s) => bsPrice(type, S, K, T, r, s, q) - price;
  if (f(lo) > 0 || f(hi) < 0) return null;
  for (let i = 0; i < 100; i++) {
    const m = (lo + hi) / 2;
    if (f(m) > 0) hi = m; else lo = m;
    if (hi - lo < 1e-7) break;
  }
  return (lo + hi) / 2;
}

/** Angel One reports IV in percent (e.g. 13.8). Normalise any IV input to a decimal; null if unusable. */
export function ivToDecimal(iv) {
  if (iv == null || !isFinite(iv) || iv <= 0) return null;
  return iv > 3 ? iv / 100 : iv;
}

const sgn = (leg) => (leg.side === 'SELL' ? -1 : 1);
const qtyOf = (leg, lot) => (Number(leg.lots) || 0) * (lot || 1);

/** P&L of all legs at expiry if the underlying settles at S (rupees, using lot size). */
export function payoffAtExpiry(legs, S, lot = 1) {
  let v = 0;
  for (const l of legs) v += sgn(l) * qtyOf(l, lot) * (intrinsic(l.type, S, l.strike) - (Number(l.premium) || 0));
  return v;
}

/**
 * P&L "today" (before expiry) at underlying S, each leg valued with its own IV.
 * opts: { T (years), r (decimal), basis (futures/spot ratio, default 1 -> Black-76 on F = S*basis) }.
 * Returns null if any leg lacks a usable IV.
 */
export function payoffToday(legs, S, lot = 1, opts = {}) {
  const T = opts.T ?? 0, r = opts.r ?? 0, basis = opts.basis || 1;
  let v = 0;
  for (const l of legs) {
    const sig = ivToDecimal(l.iv);
    if (sig == null) return null;
    const px = black76(l.type, S * basis, l.strike, T, r, sig);
    v += sgn(l) * qtyOf(l, lot) * (px - (Number(l.premium) || 0));
  }
  return v;
}

/** Net premium: positive = credit received, negative = debit paid (rupees). */
export function netPremium(legs, lot = 1) {
  let v = 0;
  for (const l of legs) v -= sgn(l) * qtyOf(l, lot) * (Number(l.premium) || 0);
  return v;
}

/**
 * Exact analysis of the expiry payoff (piecewise linear in S, kinks at strikes).
 * Returns { breakevens[], maxProfit, maxLoss, unlimitedProfit, unlimitedLoss, netPremium, riskReward, slopeUp }.
 * maxProfit/maxLoss are null when unlimited. maxLoss is reported as a negative number (or 0).
 */
export function analyze(legs, lot = 1) {
  const active = legs.filter(l => (Number(l.lots) || 0) > 0 && l.strike > 0);
  const net = netPremium(active, lot);
  if (!active.length) return { breakevens: [], maxProfit: null, maxLoss: null, unlimitedProfit: false, unlimitedLoss: false, netPremium: 0, riskReward: null, slopeUp: 0 };
  // slope for S beyond the highest strike = net long call quantity
  let slopeUp = 0;
  for (const l of active) if (l.type === 'CE') slopeUp += sgn(l) * qtyOf(l, lot);
  const strikes = [...new Set(active.map(l => +l.strike))].sort((a, b) => a - b);
  const pts = [0, ...strikes];
  const vals = pts.map(s => payoffAtExpiry(active, s, lot));
  const eps = 1e-9;
  let maxP = Math.max(...vals), minP = Math.min(...vals);
  const unlimitedProfit = slopeUp > eps, unlimitedLoss = slopeUp < -eps;
  // breakevens: zero crossings on each linear segment, plus beyond the last strike
  const be = [];
  const push = (x) => { if (x >= 0 && !be.some(b => Math.abs(b - x) < 1e-6)) be.push(x); };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = vals[i], b = vals[i + 1];
    if (Math.abs(a) < eps && i > 0) push(pts[i]);
    if ((a < -eps && b > eps) || (a > eps && b < -eps)) push(pts[i] + (pts[i + 1] - pts[i]) * (a / (a - b)));
  }
  const last = pts[pts.length - 1], vLast = vals[vals.length - 1];
  if (Math.abs(vLast) < eps) push(last);
  if (Math.abs(slopeUp) > eps) {
    const x = last - vLast / slopeUp;
    if (x > last + 1e-9) push(x);
  }
  be.sort((a, b) => a - b);
  const maxProfit = unlimitedProfit ? null : maxP;
  const maxLoss = unlimitedLoss ? null : Math.min(0, minP);
  let riskReward = null;
  if (maxProfit != null && maxLoss != null && maxLoss < 0 && maxProfit > 0) riskReward = maxProfit / -maxLoss;
  return { breakevens: be, maxProfit, maxLoss, unlimitedProfit, unlimitedLoss, netPremium: net, riskReward, slopeUp };
}

/** Evenly spaced curve points for plotting. fn(S) -> value|null. */
export function curve(fn, lo, hi, n = 200) {
  const xs = [], ys = [];
  for (let i = 0; i <= n; i++) { const x = lo + (hi - lo) * i / n; xs.push(x); ys.push(fn(x)); }
  return { xs, ys };
}

export const PRESETS = {
  long_call: 'Long call', long_put: 'Long put', bull_call_spread: 'Bull call spread', bear_put_spread: 'Bear put spread',
  straddle: 'Long straddle', strangle: 'Long strangle', iron_condor: 'Short iron condor', butterfly: 'Long call butterfly',
};

/**
 * Leg templates for a preset around the ATM strike. strikes = sorted available strikes.
 * width = number of strike steps between wings (default 1 for spreads, 2 for condor shorts).
 * Returns [{side,type,strike,lots}] (premium filled in by the caller from real chain LTPs).
 */
export function presetLegs(name, strikes, atm, width = 1) {
  const s = [...strikes].sort((a, b) => a - b);
  if (!s.length) return [];
  let i = s.indexOf(atm);
  if (i < 0) i = s.reduce((bi, k, j) => (Math.abs(k - atm) < Math.abs(s[bi] - atm) ? j : bi), 0);
  const at = (o) => s[Math.max(0, Math.min(s.length - 1, i + o))];
  const w = Math.max(1, width | 0);
  const L = (side, type, strike, lots = 1) => ({ side, type, strike, lots });
  switch (name) {
    case 'long_call': return [L('BUY', 'CE', at(0))];
    case 'long_put': return [L('BUY', 'PE', at(0))];
    case 'bull_call_spread': return [L('BUY', 'CE', at(0)), L('SELL', 'CE', at(w))];
    case 'bear_put_spread': return [L('BUY', 'PE', at(0)), L('SELL', 'PE', at(-w))];
    case 'straddle': return [L('BUY', 'CE', at(0)), L('BUY', 'PE', at(0))];
    case 'strangle': return [L('BUY', 'CE', at(w)), L('BUY', 'PE', at(-w))];
    case 'iron_condor': return [L('BUY', 'PE', at(-2 * w)), L('SELL', 'PE', at(-w)), L('SELL', 'CE', at(w)), L('BUY', 'CE', at(2 * w))];
    case 'butterfly': return [L('BUY', 'CE', at(-w)), L('SELL', 'CE', at(0), 2), L('BUY', 'CE', at(w))];
    default: return [];
  }
}

/** Max pain strike from [{strike, ceOI, peOI}] (writers' minimum payout). */
export function maxPain(rows) {
  let best = null;
  for (const k of rows) {
    let tot = 0;
    for (const r of rows) tot += (r.ceOI || 0) * Math.max(0, k.strike - r.strike) + (r.peOI || 0) * Math.max(0, r.strike - k.strike);
    if (!best || tot < best[0]) best = [tot, k.strike];
  }
  return best ? best[1] : null;
}

/** Years from now (ms epoch) to NSE expiry close 15:30 IST on an ISO date 'YYYY-MM-DD'. */
export function yearsToExpiry(isoDate, nowMs = Date.now()) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  if (!y) return 0;
  const exp = Date.UTC(y, m - 1, d, 10, 0, 0); // 15:30 IST = 10:00 UTC
  return Math.max(0, (exp - nowMs) / (365 * 86400000));
}
