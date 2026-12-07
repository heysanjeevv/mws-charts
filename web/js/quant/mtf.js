// Multi-timeframe data for rules: fetch higher-timeframe bars of the same symbol from /api/history and align
// them to the base bars without look-ahead (rules.alignIndex).
import { alignIndex, toF64Bars } from './rules.js';

const UNIT = { s: 1, m: 60, H: 3600, D: 86400, W: 604800, M: 2592000 };
export const tfSeconds = (tf) => parseInt(tf, 10) * UNIT[String(tf).slice(-1)];
export const RULE_TFS = ['1m', '3m', '5m', '10m', '15m', '30m', '1H', '2H', '4H', '1D', '1W'];
export const higherTfs = (base) => RULE_TFS.filter((t) => tfSeconds(t) > tfSeconds(base));

export function rowsToBars(rows) {
  const n = rows.length, b = { time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  rows.forEach((r, i) => { b.time[i] = r[0]; b.open[i] = r[1]; b.high[i] = r[2]; b.low[i] = r[3]; b.close[i] = r[4]; b.volume[i] = r[5] ?? 0; });
  return b;
}

/** -> { [tf]: {bars, idx, tfSec} } for the given timeframes; throws a readable error when a fetch fails. */
export async function loadHtf(app, key, baseTf, baseBars, tfs) {
  const out = {};
  const base = toF64Bars(baseBars), bsec = tfSeconds(baseTf);
  for (const tf of tfs) {
    let r;
    try { r = await app.api.get(`/api/history?key=${encodeURIComponent(key)}&tf=${encodeURIComponent(tf)}`); } catch (e) { throw new Error(`could not load ${tf} bars: ${e.message || e}`); }
    const bars = rowsToBars(r.bars || []);
    if (!bars.time.length) throw new Error(`no ${tf} bars available for this symbol`);
    out[tf] = { bars, idx: alignIndex(base.time, bsec, bars.time, tfSeconds(tf)), tfSec: tfSeconds(tf) };
  }
  return out;
}

/** Re-align already loaded higher-tf bars to another set of base bars (e.g. chart recalculation). */
export function realign(htf, baseTime, baseTf) {
  const out = {};
  for (const [tf, v] of Object.entries(htf)) out[tf] = { bars: v.bars, idx: alignIndex(baseTime, tfSeconds(baseTf), v.bars.time, v.tfSec) };
  return out;
}
