# MWS Charts user manual

## Getting started
1. Open http://127.0.0.1:8860 and sign in (or create an account).
2. If you are not the admin, connect your own Angel One SmartAPI account: user icon → Account → Broker.
3. Type any letter to search for a symbol, or click the symbol button. Search accepts symbol, company name,
   token, or a strike such as "NIFTY 24500 CE".

## Top bar
Symbol · add/compare symbol · favourite intervals (star them in the interval menu) · interval menu (including
custom intervals, e.g. 7m or 2H) · chart type · Indicators (`/`) · templates · Alert · Replay · undo/redo ·
layout and sync · workspace (save, new, duplicate, rename, export/import, delete) · snapshot · theme ·
settings · full screen · account.

## Left toolbar (drawing)
Cursor, crosshair, dot, eraser, then groups: Lines, Channels, Fibonacci, Gann, Pitchfork, Shapes, Patterns,
Measure (price/date range, long/short position), Annotation (text, notes, callouts, arrows, price label, brush,
highlighter, path, curve). Right-click or long-press a group for every tool in it. At the bottom: magnet (snap
to OHLC), stay in drawing mode, lock all, hide all, remove.
- Click a drawing to select it; drag its anchors or its body. Double-click it for settings (colour, width,
  style, fill, transparency, extend left/right, text, Fibonacci levels, position quantity or risk amount).
  Right-click it for lock, hide, duplicate, front/back, delete, and "alert on this level" for horizontal lines.
- Drawings are stored per symbol, in time and price, so they keep their position when you change timeframe.

## Chart
Wheel to zoom, drag to pan, Shift+wheel to scroll. Drag the price axis to scale prices, drag the time axis to
scale time. Double-click an axis to reset it. Right-click the price axis for log, percent, indexed to 100,
invert, lock and left axis. Drag the divider between panes to resize them. The legend shows OHLC and change at
the crosshair. Hover an indicator line in the legend for hide, settings and remove.
Synthetic chart types (Heikin Ashi, Renko, Line break, Kagi, Point & figure, Range bars) carry a
"synthetic prices" badge.

## Bottom range bar
1D 5D 1M 3M 6M YTD 1Y 5Y All (each switches to a suitable interval) · Go to date · % / log / auto scale.

## Replay
Click Replay, then click a bar. Use play/pause (Space), step (Shift+← / Shift+→), speed and quantity, and
Buy/Sell to paper-trade inside the replay with running P&L. Save stores the session. Exit returns to live data.
Future bars and future indicator values are never shown.

## Panels
- Right: watchlist (lists, folders, flags, notes, columns, CSV), symbol details, alerts, market depth with
  time & sales, paper order ticket, object tree, chart assistant, news and calendar (need a licensed source).
- Bottom: screener, strategy builder, strategy tester, paper trading, broker account, options (chain and
  strategy payoff), heatmap, script editor, journal, portfolio, logs.

## Alerts
Price (crossing, up, down, above, below), % change, day volume, indicator conditions on closed bars, any
watchlist symbol, paper portfolio. Delivery: in-app, browser notification, webhook, and e-mail/Telegram when the
server is configured for them. Choose once or every time, with a cooldown and an optional expiry. Alerts run on
the server, so they fire even when the page is closed.

## Paper trading
Virtual ₹10 lakh by default (reset with any amount). Order types: MARKET, LIMIT, SL, SL-M, plus optional
stop-loss and target as a bracket (OCO). Fills use live Angel One prices. Market orders are refused while the
market is closed. Indian charges are applied per fill.

## Live trading
Off by default. When the operator enables it, the Broker account tab shows a preview, then asks you to type the
exact phrase (for example "BUY 1 RELIANCE") within 60 seconds. "Accepted by broker" does not mean executed:
check the order book.

## Keyboard
Press `?`-style help from the account menu → Keyboard shortcuts. Highlights: letters = symbol search, digits =
interval, Ctrl/⌘K = command palette, Alt+T/H/V/F = trend/horizontal/vertical/Fibonacci, Delete = delete
drawing, Ctrl/⌘Z = undo, Ctrl/⌘S = save, Esc = cursor.
