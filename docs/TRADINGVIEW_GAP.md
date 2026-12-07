# TradingView vs MWS Charts: button-by-button comparison (25 Nov 2026)

Method: opened TradingView in Chrome (the owner's own layout) and MWS Charts side by side, clicked each control,
and compared what opens. "Same" = same layout and behaviour (our own icons and logo; TradingView's logo, icons and
artwork are not copied).
Status: ✅ same · 🟡 partly same (difference noted) · ❌ missing in MWS Charts · 🚫 blocked (needs data or licence we
don't have).

## 1. Frame and chart
| Area | TradingView | MWS Charts | Status |
|---|---|---|---|
| Frame | Black panels, 4px gaps, 38px top bar, 52px left bar, 45px right strip | Same sizes and gaps | ✅ |
| Font and colours | System font 14px; green #089981, red #f23645, blue #2962ff | Same | ✅ |
| Chart canvas | Candles, crosshair, axes, last-price label with countdown | Same | ✅ |
| Legend | Logo · name · interval · exchange, "Closed" pill, O H L C + change, SELL/BUY buttons, indicator rows with eye / gear / × / ⋯ on hover | Same layout; letter badge instead of logo | 🟡 (no company logos) |
| Price-scale "+" button | Hover "+" on the price scale: add alert / order / line | Same (paper orders) | ✅ |
| A / L buttons on the scale (auto / log) | Hover buttons | Right-click scale or the % / log / auto buttons in the bottom bar | 🟡 |
| Navigation buttons on hover (zoom, scroll, reset) | Bottom-centre of the chart | Same | ✅ |
| Pane buttons (maximise, move up/down, collapse) | On each indicator pane | Move up/down, maximise/restore, remove | ✅ |
| Several price scales per pane | Yes | One per pane; compare uses % | 🟡 |
| Data window | Object tree → Data window tab | Same tab (values at the crosshair bar) | ✅ |

## 2. Top toolbar
| Button | TradingView opens | MWS Charts opens | Status |
|---|---|---|---|
| Symbol pill | Symbol Search: search box, Clear, category pills, rows with logo, name, type tag, exchange | Same layout; Angel One instruments (NSE/BSE/NFO/BFO/MCX/CDS), letter badge | 🟡 (no logos; no crypto/forex/bonds/economy) |
| ⊕ Compare | "Compare symbol" dialog with Overlay / New price scale / New pane | Symbol search → % overlay | 🟡 |
| Intervals + ▾ | Menu: Add custom interval, ticks, seconds, minutes, hours, days, ranges, star favourites | Same, without ticks and ranges | 🟡 (ticks: Angel One has no tick history) |
| Chart type | Menu with ~20 types and icons, favourites | 21 types plus favourites; volume footprint disabled | 🟡 (no icons in the menu; footprint 🚫 needs trade-by-trade data) |
| Indicators | "Indicators, metrics, and strategies": Favorites, My scripts, Invite-only, Purchased, Technicals, Fundamentals, Editors' picks, Top, Trending, Store | Favorites, My scripts, Technicals (group pills), Public library | 🟡 (41 built-ins vs 400+; no fundamentals 🚫) |
| Indicator templates | Dropdown: save / apply | Same | ✅ |
| Alert | "Create alert on …" with Settings / Message / Notifications tabs | Same tabs: price, % change, volume, indicator conditions, watchlist, portfolio; in-app, pop-up, webhook, e-mail/Telegram once configured | 🟡 (no alerts on trendlines or channels; no sound) |
| Replay | Bottom replay bar: Select bar, Select date, Random bar, play, speed, forward, jump to real-time, update interval; buy/sell panel | Select bar, Date, Random, step, play, speed, qty, buy/sell, P&L, save | 🟡 (no tick-by-tick replay 🚫) |
| Undo / Redo | Yes | Yes | ✅ |
| Layout setup | 16 layout shapes, sync options | 9 layouts; sync symbol, interval, crosshair, time, range, drawings | 🟡 |
| Manage layouts | List, rename, copy, autosave, share link | List, new, duplicate, rename, export/import, delete, autosave | 🟡 (no share link) |
| Quick search | Command search | Command palette (Ctrl+K) | ✅ |
| Settings | Symbol · Status line · Scales and lines · Canvas · Trading · Alerts · Events | Same 7 tabs, live preview, Template, Cancel/Ok | 🟡 (Events: no dividends or earnings data 🚫) |
| Fullscreen | Yes | Yes | ✅ |
| Snapshot | Download, copy, copy link, open in new tab, post | Download PNG | 🟡 |
| Trade | Broker list (paper + real brokers) | Paper order ticket; Angel One account in Broker tab; live orders off | 🟡 |
| Publish | Publish an idea to the community | Snapshot download | ❌ (no community) |

## 3. Left drawing toolbar
| Group | TradingView | MWS Charts | Status |
|---|---|---|---|
| Cursors | Cross, Dot, Arrow, Demonstration, Eraser | Cross, Dot, Arrow, Eraser | 🟡 |
| Trend tools | Lines, channels, pitchforks (~20) | 16 tools | 🟡 (no info line, no trend angle variants) |
| Gann and Fibonacci | ~15 | 12 | 🟡 (no Fib wedge, no Fib circles, no pitchfan) |
| Patterns | XABCD, cypher, H&S, ABCD, triangle, three drives, Elliott ×5, cycles ×3 | 7 | 🟡 |
| Forecasting and measurement | Long, short, forecast, bars pattern, ghost feed, projection, anchored VWAP, fixed-range volume profile, price/date range | Long, short, 3 ranges | 🟡 (anchored VWAP and fixed-range VP not on the toolbar) |
| Geometric shapes | Brush, highlighter, arrows, rectangle, circle, path, curves… | 11 | 🟡 |
| Annotation | Text, note, callout, comment, price label, flag, signpost, table… | 9 | 🟡 |
| Icons / emojis / stickers | Hundreds | — | ❌ |
| AI range | Copilot range analysis | — | ❌ (we have the rule-based assistant panel instead) |
| Measure, zoom, magnet, keep drawing, lock, hide, sync, remove, favourites | Each with an options sub-menu | All present; sub-menu options are fewer | 🟡 |
| Floating drawing toolbar on select | Template, colour, fill, width, style, text, settings, alert, lock, delete, ⋯ | Same set | ✅ |
| Drawing settings | Style / Text / Coordinates / Visibility tabs | Same tabs | ✅ |

## 4. Right strip
| Button | TradingView | MWS Charts | Status |
|---|---|---|---|
| Watchlist, details and news | List (sections, flags, columns, advanced view) + details (price, status, key stats, financials, news, seasonals, technicals) | List (sections, flags, columns, notes, CSV) + details (price, status, volume, day/52-week range, OHLC, circuits) | 🟡 (no financials, news, seasonals or technicals gauge 🚫) |
| Alerts | Alerts list + log, search, sort, clone, restart | List + log, search, clone, pause/resume, edit, delete | ✅ |
| Object tree and data window | Two tabs | Object tree + Data window | ✅ |
| AI Copilot | LLM assistant | Rule-based chart assistant (no LLM) | 🟡 |
| Screeners | Stock, ETF, bond, crypto, forex screeners with hundreds of fields | Opens our screener (NSE indices, quote fields + technical rules) | 🟡 |
| Pine Screener / Pine Editor | Script screener and editor | MWS Script editor (own language) | 🟡 (no script-based screener) |
| Calendars | Economic, earnings, dividends, IPO | "Not connected" + NSE holidays | 🚫 |
| Community, notifications, chats, products | Social features | — | ❌ |
| Depth / order ticket / symbol details | Inside the Trading panel / DOM | Separate panels | ✅ (extra) |

## 5. Bottom panel
| Tab | TradingView | MWS Charts | Status |
|---|---|---|---|
| Stock Screener | Filter pills, column tabs, dense table, filters apply instantly | Same pills and tabs (Overview / Performance / Technicals / Heatmap), sortable table; scan runs on the "Run scan" button | 🟡 (NSE indices only; fewer fields) |
| Pine Editor | Code editor, title ▾ menu, Save, Add to chart, Publish, console | Same layout (MWS Script, our own language), versions, library, console + bar inspector | 🟡 (different language) |
| Strategy Tester | Overview, Performance Summary, List of Trades, Properties | Same tabs plus Monthly returns; big metrics and equity curve; All/Long/Short table; trade list with run-up/drawdown | ✅ |
| Replay Trading | Replay buy/sell panel | Built into the replay bar | 🟡 |
| Trading Panel | Account summary + positions / orders / history / notifications | Same summary strip and tabs (paper) | 🟡 (no margin model, no notifications log) |
| Extra in MWS | — | Strategy builder (no-code), options chain + payoff, heatmap, journal, portfolio, logs, admin | ✅ (extra) |

## 6. Context menus
| Menu | TradingView | MWS Charts | Status |
|---|---|---|---|
| Chart background | Reset view, Copy price, Paste, Add alert, Buy/Sell limit, Add order, Lock cursor by time, Table view, Object tree, Chart template, Remove indicators, Settings | Reset, Copy price, Add alert, Buy/Sell (paper), Draw line, Object tree, Template, Remove indicators/drawings, Hide, Snapshot, Export data, Settings | 🟡 (no Paste, Table view or Lock cursor) |
| Price scale | Auto, lock, scale modes, labels, placement, more | Auto, modes, invert, lock, left axis, countdown | 🟡 |
| Drawing | Full menu | Settings, text, lock, hide, clone, order, alert, delete | ✅ |
| Indicator legend ⋯ | Settings, visibility, move to, pin to scale, add alert, about | Settings, hide, duplicate, move pane, alert, remove | 🟡 |

## 7. Data that cannot be the same without a provider (🚫)
Company logos, fundamentals and financial statements, news, economic/earnings/dividend calendars, tick-by-tick
footprint and order flow, crypto/forex/global markets, community ideas. Each needs a licensed data source.
Forex options are covered in the forex answer to the owner.

## 8. What was changed today to match TradingView
Frame and colours, top bar order and pill style, interval favourites, left toolbar grouping (TradingView's 7
groups), right-strip order, chart colours and fonts, legend (status pill, SELL/BUY, hover tools), Settings dialog
(7 tabs, live preview), Indicators dialog, Symbol Search, Create Alert dialog (3 tabs), context menu order,
interval menu, floating drawing toolbar, tabbed indicator and drawing settings with per-timeframe visibility,
watchlist with the details section, bottom date-range bar with clock and connection state, chart alert lines,
hover navigation buttons, price-scale "+" menu, pane buttons, data window, replay Date/Random, alert search/clone.
