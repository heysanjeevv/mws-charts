// Panel registry: metadata here, code loaded lazily on first open.
import { ICON } from '../ui.js';
const P = (id, title, area, icon, load, extra = {}) => ({ id, title, area, icon, load, ...extra });
export const PANELS = [
  P('watchlist', 'Watchlist, details and news', 'right', ICON.watchlist, () => import('./watchlist.js')),
  P('alerts', 'Alerts', 'right', ICON.alert, () => import('./alerts.js')),
  P('objects', 'Object tree and data window', 'right', ICON.objects, () => import('./objects.js')),
  P('ai', 'Chart assistant', 'right', ICON.ai, () => import('./ai.js')),
  P('details', 'Symbol details', 'right', ICON.details, () => import('./details.js')),
  P('depth', 'Market depth', 'right', ICON.depth, () => import('./depth.js')),
  P('trade', 'Order panel (paper)', 'right', ICON.trade, () => import('./trade.js')),
  P('calendar', 'Economic calendar', 'right', ICON.calendar, () => import('./calendar.js')),
  P('news', 'News', 'right', ICON.news, () => import('./news.js')),
  P('screener', 'Screener', 'bottom', ICON.search, () => import('./screener.js')),
  P('builder', 'Strategy builder', 'bottom', ICON.indicators, () => import('./builder.js')),
  P('tester', 'Strategy tester', 'bottom', ICON.indicators, () => import('./tester.js')),
  P('paper', 'Paper trading', 'bottom', ICON.paper, () => import('./paper.js')),
  P('broker', 'Broker account', 'bottom', ICON.trade, () => import('./broker.js')),
  P('options', 'Options', 'bottom', ICON.candles, () => import('./options.js')),
  P('heatmap', 'Heatmap', 'bottom', ICON.layout, () => import('./heatmap.js')),
  P('script', 'Script editor', 'bottom', ICON.console, () => import('./script.js')),
  P('journal', 'Journal', 'bottom', ICON.paper, () => import('./journal.js')),
  P('portfolio', 'Portfolio', 'bottom', ICON.paper, () => import('./portfolio.js')),
  P('console', 'Logs', 'bottom', ICON.console, () => import('./console.js')),
];
