# Indicators

`registry.js` exports `INDICATORS` and `computeIndicator(id, bars, inputs, ctx)`; `lib.js` holds the series math.
Conventions: Wilder smoothing = RMA (alpha 1/len, seeded with the SMA of the first full valid window); EMA alpha 2/(len+1), seeded the same way; standard deviation is population (divide by N); all IST periods use UTC+05:30 with no DST.

"No look-ahead" means the value at bar i uses only bars 0..i, so computing on a prefix of the data gives identical values (tested for every indicator). Exceptions are listed in the last column and in `def.repaint` / `def.repaintKeys`.

| id | Name | Formula summary | Repaint / confirmation |
|---|---|---|---|
| sma | Simple MA | mean of last N | none |
| ema | Exponential MA | e = e + 2/(N+1)·(x − e), SMA seed | none |
| wma | Weighted MA | Σ x·w / Σw, w = 1..N (newest = N) | none |
| vwma | Volume-weighted MA | Σ(x·v)/Σv over N | none |
| hma | Hull MA | WMA(2·WMA(x,N/2) − WMA(x,N), ⌊√N⌋) | none |
| dema | Double EMA | 2·E1 − EMA(E1) | none |
| tema | Triple EMA | 3·E1 − 3·E2 + E3 | none |
| rma | Wilder MA | e = e + (x − e)/N, SMA seed | none |
| rsi | RSI | 100 − 100/(1 + RMA(gain)/RMA(loss)); loss 0 → 100; optional SMA signal | none |
| stoch | Stochastic | %K = SMA(100·(C − LL)/(HH − LL), smooth), %D = SMA(%K, d); defaults 14/1/3 | none (flat window → NaN) |
| cci | CCI | (src − SMA)/(0.015 · mean abs deviation), src hlc3 | none |
| roc | Rate of change | 100·(x − x[N])/x[N] | none |
| mom | Momentum | x − x[N] | none |
| willr | Williams %R | −100·(HH − C)/(HH − LL) | none |
| supertrend | Supertrend | hl2 ± f·ATR(RMA); bands ratchet (lower only rises, upper only falls unless the previous close crossed); trend flips on a close through the band; `up` plot when long, `down` when short; buy/sell markers on the flip bar | none (decided on bar close) |
| adx | ADX / DMI | ±DM, TR (no TR on bar 0); ±DI = 100·RMA(±DM)/RMA(TR); DX = 100·abs(+DI − −DI)/(+DI + −DI); ADX = RMA(DX) | none |
| aroon | Aroon | 100·(N − bars since highest high / lowest low) / N over N+1 bars; ties → most recent | none |
| psar | Parabolic SAR | Wilder: SAR += AF·(EP − SAR), AF start .02 +.02 per new extreme, max .2; capped by the prior 2 lows/highs; on reversal SAR = prior EP | none |
| ichimoku | Ichimoku | Tenkan/Kijun/Span B = Donchian mids 9/26/52; Span A = (Tenkan+Kijun)/2; spans drawn offset +26, lagging span (close) offset −26; cloud fill | by design: displaced plots. Stored values are causal; the lagging-span point drawn at bar j is known only at j+26. `result.offsets` follows the displacement input |
| atr | ATR | smoothing(TR) — RMA default (SMA/EMA/WMA selectable); TR on bar 0 = H − L | none |
| bb | Bollinger Bands | SMA ± k·stdev (population), 20/2 | none |
| kc | Keltner Channels | EMA(20) (or SMA) ± 2·ATR(10) (or TR, or RMA(H − L)) | none |
| dc | Donchian Channels | highest high / lowest low of N, mid | none |
| stdev | Standard deviation | population stdev of N | none |
| vol | Volume | volume columns (green close ≥ open, red otherwise) + SMA | none |
| obv | On-balance volume | cumulative ±volume by close vs previous close; starts at 0 | none (level depends on history loaded) |
| mfi | Money Flow Index | typical price·volume split by TP up/down; 100 − 100/(1 + Σ+/Σ−) over N | none |
| vwap | VWAP | Σ(src·v)/Σv, reset each IST day / Monday / month; bands ± k·√(Σv·p²/Σv − vwap²) | none (NaN while cumulative volume is 0) |
| cmf | Chaikin Money Flow | Σ(((C − L) − (H − C))/(H − L)·V)/ΣV over N | none |
| vp | Volume Profile | volume of the visible (or all) bars spread over rows (24) by high-low overlap; up/down by candle; POC = max row; value area 70% grown from POC | repaints: built from the whole range; OHLC approximation |
| updownvol | Up/Down Volume (candle approximation) | +volume if close > open, −volume if close < open, 0 if equal; cumulative, reset per IST session/week/month | none; NOT true bid/ask order-flow delta (needs tick trade-side data) |
| macd | MACD | EMA12 − EMA26, signal EMA9, histogram with 4-colour rising/falling scheme | none |
| pivots_std | Pivot Points Standard | from previous IST Day/Week/Month H, L, C: P = (H+L+C)/3, R1 = 2P − L, S1 = 2P − H, R2/S2 = P ± (H − L), R3 = H + 2(P − L), S3 = L − 2(H − P) | none (prior period only) |
| pivots_fib | Pivot Points Fibonacci | P ± 0.382/0.618/1.0·(H − L) | none |
| pivots_cam | Pivot Points Camarilla | C ± 1.1·(H − L)/12, /6, /4, /2 (R1–R4, S1–S4), P for reference | none |
| pivots_woodie | Pivot Points Woodie | P = (H + L + 2C)/4, then R/S as Standard | none |
| zigzag | ZigZag | percent-reversal zigzag; a pivot is confirmed when price reverses by Deviation % and at least Depth bars have passed since the last pivot | repaints: points are drawn at the extreme bar but known only at `confirmedAt`; the last leg (provisional marker) moves until confirmed |
| fractals | Williams Fractals | high > 2 highs each side (low mirrored) | confirmation: emitted only once the 2 bars after exist (`confirmedAt = i + 2`) |
| linreg | Linear Regression | curve = rolling least-squares end point over N; channel = one line fitted to the last N bars ± dev·stdev(residuals) | curve none; channel repaints (refit every bar) |
| correl | Correlation coefficient | Pearson r of close vs `ctx.compare` over N | none; without `ctx.compare` → NaN + `error: 'needs compare symbol'` |
| swings | Swing High/Low | high > all `left` highs and ≥ all `right` highs (low mirrored); step lines of the last confirmed swing high/low | confirmation: markers at bar j appear at `confirmedAt = j + right`; step lines change only on confirmation |

## Result shape

```
{ plots: { key: Float64Array }, inputs: resolvedInputs,
  colors?: { plotKey: Array<string|null> },        // per-bar colours (vol, macd, updownvol)
  markers?: [{ i, price, kind, confirmedAt?, provisional? }],
  profile?: { rows: [{lo, hi, up, down}], poc, pocIndex, vah, val, from, to, total },
  offsets?: { plotKey: bars },                      // ichimoku, follows the displacement input
  error?: string }
```

Synthetic chart types (Heikin Ashi, Renko, line break, Kagi, Point & Figure, range bars) and TPO / session volume profiles are in `../core/transforms.js`.
