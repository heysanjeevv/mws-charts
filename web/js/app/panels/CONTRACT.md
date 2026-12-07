# Panel contract (MWS Charts)

Every panel is one ES module in `web/js/app/panels/<id>.js` with a default export:

```js
export default {
  id: 'screener',            // unique
  title: 'Screener',
  area: 'bottom',            // 'bottom' (tabbed bottom dock) or 'right' (right sidebar)
  icon: '<svg ...>…</svg>',  // 18x18 inline SVG using stroke="currentColor" (no emoji, no external assets)
  mount(el, app) {           // el: empty <div class="panel-body"> that fills the dock
    // build DOM inside el; return optional hooks
    return { show() {}, hide() {}, destroy() {} };
  },
};
```

Panels are lazily mounted the first time they are opened. `show()` runs every time the panel becomes visible
(refresh data there; do not poll in the background when hidden — the owner's rule is no background work).

## `app` object
- `app.api.get(path)`, `app.api.post(path, body)`, `app.api.put`, `app.api.del` — JSON; throw `ApiError(message,status)`.
- `app.live` — tick stream: `app.live.sub(keys)`, `app.live.unsub(keys)`, `app.live.on('tick:'+key, fn)` (returns an
  unsubscribe function), `app.live.ticks.get(key)` -> last tick `{ltp, open, high, low, close(prev close), vol, oi, t, depth?}`.
- `app.active()` -> active chart cell: `{ chart, feed, ins, tf }`. `cell.feed.bars` = `{time[],open[],high[],low[],close[],volume[]}`
  (real Angel One candles; time = unix seconds, bar open). `cell.ins` = instrument `{key, exch, token, symbol, display, name,
  type:'EQ'|'INDEX'|'FUT'|'OPT', lot, tick, expiry, strike, option}`.
- `app.openSymbol(keyOrInstrument, tf?)` loads a symbol on the active chart.
- `app.on(event, fn)`: events `'symbol'` (cell), `'bars'` (cell), `'tick'` (cell, tick), `'user'`.
- `app.user` -> `{id, email, name, role}`; `app.me` -> `/api/auth/me` response.
- `app.toast(message, kind='info'|'ok'|'warn'|'error')`.
- `app.modal({title, body: HTMLElement|string, buttons:[{label, primary?, danger?, value}]})` -> Promise(value|null).
- `app.addChartIndicator(def, inputs?)` adds an indicator definition (see below) to the active chart, returns instance id.
- `app.removeChartIndicator(id)`.
- `app.symbolPicker()` -> Promise(instrument|null) — the global symbol search dialog.
- `app.util` = everything exported by `web/js/core/util.js` (fmtPrice, fmtNum, fmtVol, fmtDate, fmtDateTime, esc, uid, …).
- `app.indicators` = `{ INDICATORS, computeIndicator }` from `web/js/indicators/registry.js`; `app.lib` = `web/js/indicators/lib.js`.
- `app.charges(side, qty, price, segment)` -> breakdown (JS mirror of server charges; segments EQ_INTRADAY, EQ_DELIVERY, FUT, OPT).

## Indicator definition shape (for scripts / strategy markers)
```js
{ id, name, short?, overlay: true|false, inputs:[{key,label,type:'int'|'float'|'source'|'bool'|'select'|'color',default,min,max,options}],
  plots:[{key,title,type:'line'|'histogram'|'area'|'dots'|'step'|'columns',color,lineWidth?}], levels?:[{value,color}], range?:[min,max],
  repaint?: 'explanation', calc(bars, inputs, ctx) -> { plots:{key:Float64Array}, colors?:{key:[css|null]}, markers?:[{i, price, kind:'buy'|'sell'|'high'|'low', text?, color?}], bgcolor?:[css|null] } }
```
`bars` passed to calc are Float64Array columns `{time, open, high, low, close, volume}`.

## Strategy rule format (shared with the server; server/ta.py evaluates it for background strategy alerts)
```
node    = {"all":[node,...]} | {"any":[node,...]} | {"not":node} | {"left":operand,"op":op,"right":operand}
op      = ">" | "<" | ">=" | "<=" | "crosses_above" | "crosses_below"
operand = number | {"ind": name, "params": {...}, "mult"?: number}
name    = close|open|high|low|volume|hl2|hlc3 | sma|ema|rsi (params: length, source) | macd|macd_signal|macd_hist (fast,slow,signal)
          | atr|adx|plus_di|minus_di (length) | supertrend|supertrend_dir (length, factor; dir +1 up / -1 down)
          | vwap | volume_sma (length)
```
Create a background alert with `POST /api/alerts {kind:'strategy', key, params:{tf, entry: node}, channels:['app','browser'], repeat:'every'}`.

## Styling
Use the CSS variables and utility classes in `web/css/app.css` (`.btn`, `.btn.primary`, `.input`, `.select`, `.tbl`, `.muted`,
`.up`, `.down`, `.chip`, `.row`, `.col`, `.grow`, `.card`, `.empty`, `.tabs`, `.tab`). Dark-first; also works in light theme.
Never fabricate data. When a data source is unavailable, show a clear "not available" state that says what is missing.
