// Bundled MWS Script examples (original, written for MWS Charts).
export const EXAMPLES = [
  {
    name: 'RSI Cross',
    source: `//@name RSI Cross
//@overlay false
//@description RSI with 70/30 levels, a buy marker when RSI crosses up through 30 and an alert when it falls back below 70.
len = input("Length", 14, 2, 200)
r = rsi(close, len)
plot(r, "RSI", "#7c5cff")
hline(70, "#f0485b")
hline(30, "#1fbf8f")
buy = crossover(r, 30)
signal(buy, "buy", "RSI up")
alert(crossunder(r, 70), "RSI down from 70")
barcolor(r > 70 ? "#f59e0b" : na)
log(r, "RSI")
`,
  },
  {
    name: 'EMA Trend Strategy',
    source: `//@name EMA Trend Strategy
//@overlay true
//@description Long when the fast EMA crosses above the slow EMA while price is above the 200 EMA; exit on the opposite cross. Open it in the Tester to backtest.
fastLen = input.int("Fast EMA", 9, 2, 100)
slowLen = input.int("Slow EMA", 21, 3, 300)
fast = ema(close, fastLen)
slow = ema(close, slowLen)
trend = ema(close, 200)
p1 = plot(fast, "Fast", "#3b82f6")
p2 = plot(slow, "Slow", "#f59e0b")
plot(trend, "EMA 200", "#8a8f98")
fill(p1, p2, "rgba(59,130,246,0.10)")
longOk = crossover(fast, slow) and close > trend
signal(longOk, "buy", "Long")
signal(crossunder(fast, slow), "sell", "Exit")
strategy.entry("L", "long", longOk)
strategy.close("L", crossunder(fast, slow))
`,
  },
  {
    name: 'Bollinger Squeeze',
    source: `//@name Bollinger Squeeze
//@overlay true
//@description Highlights bars where the Bollinger band width is the narrowest of the lookback (a volatility squeeze) and marks closes outside the bands.
len = input("Length", 20, 5, 200)
mult = input.float("StdDev", 2.0, 0.5, 5)
look = input("Squeeze lookback", 120, 20, 1000)
b = bb(close, len, mult)
plot(b.basis, "Basis", "#f59e0b")
u = plot(b.upper, "Upper", "#3b82f6")
l = plot(b.lower, "Lower", "#3b82f6")
fill(u, l, "rgba(59,130,246,0.08)")
width = (b.upper - b.lower) / b.basis
squeeze = width <= lowest(width, look)
bgcolor(squeeze ? "rgba(245,158,11,0.12)" : na)
signal(crossover(close, b.upper), "buy", "Up")
signal(crossunder(close, b.lower), "sell", "Down")
log(width, "band width")
`,
  },
  {
    name: 'Supertrend + Volume',
    source: `//@name Supertrend + Volume
//@overlay true
//@description Long when Supertrend turns up on above-average volume, short when it turns down on above-average volume. Demonstrates functions, history references and if expressions.
atrLen = input.int("ATR length", 10, 2, 100)
factor = input.float("Factor", 3.0, 0.5, 10)
volLen = input.int("Volume average", 20, 2, 200)
st = supertrend(atrLen, factor)
fn above_avg(v, n) => v > sma(v, n)
flipUp = st.dir == 1 and st.dir[1] == -1
flipDn = st.dir == -1 and st.dir[1] == 1
strength = if st.dir == 1
    (close - st.line) / atr(14)
else
    (st.line - close) / atr(14)
plot(st.line, "Supertrend", st.dir == 1 ? "#1fbf8f" : "#f0485b", 2)
loud = above_avg(volume, volLen)
signal(flipUp and loud, "buy", "ST up")
signal(flipDn and loud, "sell", "ST down")
strategy.entry("L", "long", flipUp and loud)
strategy.close("L", flipDn)
strategy.entry("S", "short", flipDn and loud)
strategy.close("S", flipUp)
log(strength, "distance in ATRs")
`,
  },
];
