// Stock screener core: column catalog, column sets, filter definitions and evaluation, number formats, CSV.
// Pure functions (no DOM) so they run in node tests. Field names match server/screener_data.py rows.

const DAY = 86400;
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
const ratio = (a, b) => (num(a) != null && num(b) ? a / b : null);
const pctOf = (a, b) => (num(a) != null && num(b) ? (a / b) * 100 : null);

/** Live market cap: shares x live price when both are known, else Yahoo's figure. */
export const mcap = (r) => (num(r.sh) && num(r.p) ? r.sh * r.p : num(r.mc));
const eps = (r) => num(r.epsttm) ?? num(r.eps);

// ---------------------------------------------------------------- ratings
export const RATING_LABELS = ['Strong sell', 'Sell', 'Neutral', 'Buy', 'Strong buy'];
/** TradingView bands for a -1..+1 technical rating. */
export function techBucket(v) {
  if (num(v) == null) return null;
  if (v >= 0.5) return 4;
  if (v >= 0.1) return 3;
  if (v > -0.1) return 2;
  if (v > -0.5) return 1;
  return 0;
}
/** Analyst consensus (1 = strong buy ... 5 = strong sell) to the same 5 buckets. */
export function analystBucket(v) {
  if (num(v) == null) return null;
  if (v <= 1.5) return 4;
  if (v <= 2.5) return 3;
  if (v <= 3.5) return 2;
  if (v <= 4.5) return 1;
  return 0;
}

// ---------------------------------------------------------------- number formats (TradingView style)
export function fmtBig(v, dec = 2) {
  if (num(v) == null) return '—';
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  for (const [d, u] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= d) return s + (a / d).toFixed(dec) + ' ' + u;
  return s + a.toFixed(dec);
}
export function fmtNum(v, dec = 2) {
  if (num(v) == null) return '—';
  const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return (v < 0 ? '−' : '') + s;
}
export function fmtPrice(v) {
  if (num(v) == null) return '—';
  return fmtNum(v, Math.abs(v) >= 1000 ? 1 : 2);
}
export function fmtPct(v, sign = true, dec = 2) {
  if (num(v) == null) return '—';
  return (v > 0 && sign ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(dec) + '%';
}
export function fmtDate(t) {
  if (num(t) == null) return '—';
  const d = new Date((t + 19800) * 1000);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- column catalog
// kind: price | pct (signed, coloured) | pctu (unsigned %) | vol | big (INR) | num | ratio | text | date | rating | arating
// cat: the column picker category (TradingView: Security info, Market data, Technicals, Financials, Valuation, Growth,
// Margins, Dividends)
const C = (id, label, sub, title, kind, cat, get, extra = {}) => ({ id, label, sub, title, kind, cat, get, ...extra });
const f = (k) => (r) => num(r[k]);
const tf = (k) => (r) => num(r['t_' + k]);

export const COLUMNS = [
  // security info
  C('symbol', 'Symbol', '', 'Symbol', 'text', 'Security info', (r) => r.s),
  C('name', 'Name', '', 'Company name', 'text', 'Security info', (r) => r.n || null),
  C('sector', 'Sector', '', 'Sector (Yahoo Finance)', 'text', 'Security info', (r) => r.sec || null),
  C('industry', 'Industry', '', 'Industry (Yahoo Finance)', 'text', 'Security info', (r) => r.ind || null),
  C('nind', 'NSE industry', '', 'Industry in NSE index files', 'text', 'Security info', (r) => r.nind || null),
  C('series', 'Series', '', 'NSE series (EQ, BE, SM, ...)', 'text', 'Security info', (r) => r.ser || null),
  C('ar', 'Analyst rating', '', 'Analyst rating (consensus of covering analysts)', 'arating', 'Security info', f('ar')),
  C('nan', 'Analysts', '', 'Number of analysts covering', 'num0', 'Security info', f('nan')),
  C('erl', 'Recent earnings', '', 'Recent earnings date', 'date', 'Security info', f('erl')),
  C('ern', 'Upcoming earnings', '', 'Upcoming earnings date', 'date', 'Security info', f('ern')),
  C('flt', 'Free float', '', 'Free float shares', 'big', 'Security info', f('flt')),
  C('sh', 'Shares', '', 'Shares outstanding', 'big', 'Security info', f('sh')),
  C('insd', 'Insiders %', '', 'Shares held by insiders / promoters %', 'pctu', 'Security info', f('insd')),
  C('inst', 'Institutions %', '', 'Shares held by institutions %', 'pctu', 'Security info', f('inst')),
  // market data
  C('price', 'Price', '', 'Price', 'price', 'Market data', f('p')),
  C('chp', 'Chg %', '', 'Price change %, 1 day', 'pct', 'Market data', f('chp')),
  C('ch', 'Chg', '', 'Price change, 1 day', 'chg', 'Market data', f('ch')),
  C('vol', 'Vol', '', 'Volume, 1 day', 'vol', 'Market data', f('v')),
  C('rvol', 'Rel vol', '', 'Relative volume, 1 day (vs 10-day average)', 'num', 'Market data', f('rvol')),
  C('turn', 'Vol * Price', '', 'Traded value, 1 day', 'big', 'Market data', (r) => (num(r.v) != null && num(r.p) != null ? r.v * r.p : null)),
  C('av10', 'Avg vol', '10D', 'Average volume, 10 days', 'vol', 'Market data', f('av10')),
  C('av30', 'Avg vol', '30D', 'Average volume, 30 days', 'vol', 'Market data', f('av30')),
  C('av60', 'Avg vol', '60D', 'Average volume, 60 days', 'vol', 'Market data', f('av60')),
  C('av90', 'Avg vol', '90D', 'Average volume, 90 days', 'vol', 'Market data', f('av90')),
  C('mc', 'Mkt cap', '', 'Market capitalization', 'big', 'Market data', mcap),
  C('open', 'Open', '', 'Open, 1 day', 'price', 'Market data', f('o')),
  C('high', 'High', '', 'High, 1 day', 'price', 'Market data', f('hi')),
  C('low', 'Low', '', 'Low, 1 day', 'price', 'Market data', f('lo')),
  C('pclose', 'Prev close', '', 'Previous close', 'price', 'Market data', f('pc')),
  C('gap', 'Gap %', '', 'Gap %, 1 day (open vs previous close)', 'pct', 'Market data', (r) => (num(r.o) && num(r.pc) ? (r.o / r.pc - 1) * 100 : null)),
  C('chgo', 'Chg from open %', '', 'Change from open %, 1 day', 'pct', 'Market data', (r) => (num(r.o) && num(r.p) ? (r.p / r.o - 1) * 100 : null)),
  C('preo', 'Pre-open price', '', 'Pre-open price (NSE pre-open auction = official open)', 'price', 'Market data', f('o')),
  C('h52', '52W high', '', '52-week high', 'price', 'Market data', (r) => num(r.h52q) ?? num(r.h52)),
  C('l52', '52W low', '', '52-week low', 'price', 'Market data', (r) => num(r.l52q) ?? num(r.l52)),
  C('fromh', 'From 52W high', '', '% below the 52-week high', 'pct', 'Market data', (r) => { const h = num(r.h52q) ?? num(r.h52); return h && num(r.p) ? (r.p / h - 1) * 100 : null; }),
  C('froml', 'From 52W low', '', '% above the 52-week low', 'pct', 'Market data', (r) => { const l = num(r.l52q) ?? num(r.l52); return l && num(r.p) ? (r.p / l - 1) * 100 : null; }),
  C('uc', 'Upper circuit', '', 'Upper circuit limit', 'price', 'Market data', f('uc')),
  C('lc', 'Lower circuit', '', 'Lower circuit limit', 'price', 'Market data', f('lc')),
  C('beta', 'Beta', '1Y', 'Beta, 1 year', 'num', 'Market data', (r) => num(r.beta) ?? num(r.betak)),
  C('pw', 'Perf %', '1W', 'Performance %, 1 week', 'pct', 'Market data', f('pw')),
  C('p1m', 'Perf %', '1M', 'Performance %, 1 month', 'pct', 'Market data', f('p1m')),
  C('p3m', 'Perf %', '3M', 'Performance %, 3 months', 'pct', 'Market data', f('p3m')),
  C('p6m', 'Perf %', '6M', 'Performance %, 6 months', 'pct', 'Market data', f('p6m')),
  C('pytd', 'Perf %', 'YTD', 'Performance %, Year to date', 'pct', 'Market data', f('pytd')),
  C('p1y', 'Perf %', '1Y', 'Performance %, 1 year', 'pct', 'Market data', f('p1y')),
  C('p5y', 'Perf %', '5Y', 'Performance %, 5 years', 'pct', 'Market data', f('p5y')),
  C('p10y', 'Perf %', '10Y', 'Performance %, 10 years', 'pct', 'Market data', f('p10y')),
  C('pall', 'Perf %', 'All Time', 'Performance %, All Time', 'pct', 'Market data', f('pall')),
  C('vold', 'Volatility', '1D', 'Volatility, 1 day: (high - low) / low', 'pctu', 'Market data', f('vold')),
  C('volw', 'Volatility', '1W', 'Volatility, 1 week: average daily (high - low) / low', 'pctu', 'Market data', f('volw')),
  C('volm', 'Volatility', '1M', 'Volatility, 1 month: average daily (high - low) / low', 'pctu', 'Market data', f('volm')),
  // technicals (1 day)
  C('r_all', 'Tech rating', '', 'Technical rating, 1 day', 'rating', 'Technicals', f('r_all')),
  C('r_ma', 'MA rating', '', 'Moving averages rating, 1 day', 'rating', 'Technicals', f('r_ma')),
  C('r_os', 'Os rating', '', 'Oscillators rating, 1 day', 'rating', 'Technicals', f('r_os')),
  C('rsi', 'RSI', '14', 'Relative strength index, 14, 1 day', 'num', 'Technicals', tf('rsi')),
  C('mom', 'Mom', '10', 'Momentum, 10, 1 day', 'num', 'Technicals', tf('mom')),
  C('ao', 'AO', '', 'Awesome oscillator, 1 day', 'num', 'Technicals', tf('ao')),
  C('cci', 'CCI', '20', 'Commodity channel index, 20, 1 day', 'num', 'Technicals', tf('cci')),
  C('stk', 'Stoch', '14,3,3 %K', 'Stochastic, 14,3,3, 1 day, %K', 'num', 'Technicals', tf('stk')),
  C('std', 'Stoch', '14,3,3 %D', 'Stochastic, 14,3,3, 1 day, %D', 'num', 'Technicals', tf('std')),
  C('srk', 'Stoch RSI', 'Fast', 'Stochastic RSI fast (3,3,14,14), 1 day', 'num', 'Technicals', tf('srk')),
  C('macd', 'MACD', 'Level', 'MACD level (12, 26), 1 day', 'num', 'Technicals', tf('macd')),
  C('macds', 'MACD', 'Signal', 'MACD signal (12, 26, 9), 1 day', 'num', 'Technicals', tf('macds')),
  C('adx', 'ADX', '14', 'Average directional index, 14, 1 day', 'num', 'Technicals', tf('adx')),
  C('atr', 'ATR', '14', 'Average true range, 14, 1 day', 'num', 'Technicals', tf('atr')),
  C('wr', 'W%R', '14', 'Williams percent range, 14, 1 day', 'num', 'Technicals', tf('wr')),
  C('uo', 'UO', '7,14,28', 'Ultimate oscillator, 7,14,28, 1 day', 'num', 'Technicals', tf('uo')),
  C('bbp', 'BBP', '13', 'Bull bear power, 13, 1 day', 'num', 'Technicals', tf('bbp')),
  ...[5, 10, 20, 30, 50, 100, 200].flatMap((n) => [
    C('sma' + n, 'SMA', String(n), `Simple moving average, ${n}, 1 day`, 'price', 'Technicals', tf('sma' + n)),
    C('ema' + n, 'EMA', String(n), `Exponential moving average, ${n}, 1 day`, 'price', 'Technicals', tf('ema' + n)),
  ]),
  C('vwma', 'VWMA', '20', 'Volume weighted moving average, 20, 1 day', 'price', 'Technicals', tf('vwma')),
  C('hma', 'HullMA', '9', 'Hull moving average, 9, 1 day', 'price', 'Technicals', tf('hma')),
  C('ichb', 'Ichimoku BL', '9,26,52,26', 'Ichimoku base line, 1 day', 'price', 'Technicals', tf('ichb')),
  C('bbu', 'BB upper', '20', 'Bollinger upper band, 20, 2, 1 day', 'price', 'Technicals', tf('bbu')),
  C('bbl', 'BB lower', '20', 'Bollinger lower band, 20, 2, 1 day', 'price', 'Technicals', tf('bbl')),
  // financials (TTM unless stated)
  C('fp', 'Fiscal period end', 'Current', 'Fiscal period end date, Current', 'text', 'Financials', (r) => r.fpe_d || null),
  C('rev', 'Revenue', 'TTM', 'Total revenue, Trailing 12 months', 'big', 'Financials', (r) => num(r.revttm) ?? num(r.rev)),
  C('gpt', 'Gross profit', 'TTM', 'Gross profit, Trailing 12 months', 'big', 'Financials', (r) => num(r.gpt) ?? num(r.gpy)),
  C('opi', 'Op income', 'TTM', 'Operating income, Trailing 12 months', 'big', 'Financials', f('opi')),
  C('pti', 'Pretax income', 'TTM', 'Pretax income, Trailing 12 months', 'big', 'Financials', f('pti')),
  C('nit', 'Net income', 'TTM', 'Net income, Trailing 12 months', 'big', 'Financials', (r) => num(r.nit) ?? num(r.niy)),
  C('ebitda', 'EBITDA', 'TTM', 'EBITDA, Trailing 12 months', 'big', 'Financials', (r) => num(r.ebitdat) ?? num(r.ebitda)),
  C('eps', 'EPS dil', 'TTM', 'Earnings per share diluted, Trailing 12 months', 'price', 'Financials', eps),
  C('bsd', 'Balance sheet date', 'FQ', 'Balance sheet date, most recent quarter', 'text', 'Financials', (r) => r.bsd || null),
  C('ta', 'Total assets', 'FQ', 'Total assets, Quarterly', 'big', 'Financials', f('ta')),
  C('ca', 'Current assets', 'FQ', 'Total current assets, Quarterly', 'big', 'Financials', f('ca')),
  C('cash', 'Cash on hand', 'FQ', 'Cash and equivalents, Quarterly', 'big', 'Financials', (r) => num(r.cashq) ?? num(r.cashd) ?? num(r.cash)),
  C('tl', 'Total liabilities', 'FQ', 'Total liabilities, Quarterly', 'big', 'Financials', f('tl')),
  C('debt', 'Total debt', 'FQ', 'Total debt, Quarterly', 'big', 'Financials', (r) => num(r.tdq) ?? num(r.debt)),
  C('ndebt', 'Net debt', 'FQ', 'Net debt, Quarterly', 'big', 'Financials', f('ndq')),
  C('equity', 'Total equity', 'FQ', 'Total equity, Quarterly', 'big', 'Financials', f('eq')),
  C('cr', 'Current ratio', 'MRQ', 'Current ratio, most recent quarter', 'num', 'Financials', f('cr')),
  C('qr', 'Quick ratio', 'MRQ', 'Quick ratio, most recent quarter', 'num', 'Financials', f('qr')),
  C('de', 'Debt / equity', 'MRQ', 'Debt to equity ratio, most recent quarter', 'num', 'Financials', (r) => (num(r.de) != null ? r.de / 100 : null)),
  C('ocf', 'Operating CF', 'TTM', 'Cash from operating activities, Trailing 12 months', 'big', 'Financials', (r) => num(r.ocf) ?? num(r.ocfy)),
  C('icf', 'Investing CF', 'TTM', 'Cash from investing activities, Trailing 12 months', 'big', 'Financials', f('icf')),
  C('fncf', 'Financing CF', 'TTM', 'Cash from financing activities, Trailing 12 months', 'big', 'Financials', f('fncf')),
  C('fcf', 'Free cash flow', 'TTM', 'Free cash flow, Trailing 12 months', 'big', 'Financials', (r) => num(r.fcf) ?? num(r.fcfy)),
  C('capex', 'Capex', 'TTM', 'Capital expenditures, Trailing 12 months', 'big', 'Financials', f('capex')),
  C('rps', 'Revenue / share', 'TTM', 'Revenue per share, Trailing 12 months', 'price', 'Financials', f('rps')),
  C('bvps', 'Book value / share', 'MRQ', 'Book value per share, most recent quarter', 'price', 'Financials', f('bv')),
  C('cps', 'Cash / share', 'MRQ', 'Cash per share, most recent quarter', 'price', 'Financials', f('cps')),
  C('fcfps', 'FCF / share', 'TTM', 'Free cash flow per share, Trailing 12 months', 'price', 'Financials', (r) => ratio(num(r.fcf) ?? num(r.fcfy), r.sh)),
  C('ocfps', 'Op CF / share', 'TTM', 'Operating cash flow per share, Trailing 12 months', 'price', 'Financials', (r) => ratio(num(r.ocf) ?? num(r.ocfy), r.sh)),
  // forecasts
  C('epsf', 'EPS estimate', 'FY next', 'Earnings per share estimate, next fiscal year', 'price', 'Financials', f('epsf')),
  C('epscy', 'EPS estimate', 'FY current', 'Earnings per share estimate, current fiscal year', 'price', 'Financials', f('epscy')),
  C('tmean', 'Price target', 'Mean', 'Analyst price target, mean', 'price', 'Financials', f('tmean')),
  C('thigh', 'Price target', 'High', 'Analyst price target, high', 'price', 'Financials', f('thigh')),
  C('tlow', 'Price target', 'Low', 'Analyst price target, low', 'price', 'Financials', f('tlow')),
  C('upside', 'Target upside', '', 'Mean price target vs price %', 'pct', 'Financials', (r) => (num(r.tmean) && num(r.p) ? (r.tmean / r.p - 1) * 100 : null)),
  // valuation
  C('pe', 'P/E', '', 'Price to earnings ratio', 'num', 'Valuation', (r) => { const e = eps(r); return num(r.p) && e > 0 ? r.p / e : (e == null ? num(r.pe) : null); }),
  C('fpe', 'P/E fwd', '', 'Price to earnings ratio forward', 'num', 'Valuation', (r) => (num(r.p) && num(r.epsf) > 0 ? r.p / r.epsf : null)),
  C('peg', 'PEG', 'TTM', 'Price to earnings to growth, Trailing 12 months', 'num', 'Valuation', (r) => num(r.peg) ?? num(r.pegk)),
  C('ps', 'P/S', '', 'Price to sales ratio', 'num', 'Valuation', (r) => ratio(mcap(r), num(r.revttm) ?? num(r.rev)) ?? num(r.ps)),
  C('pb', 'P/B', '', 'Price to book ratio', 'num', 'Valuation', (r) => (num(r.p) && num(r.bv) > 0 ? r.p / r.bv : null)),
  C('pcf', 'P/CF', '', 'Price to cash flow ratio', 'num', 'Valuation', (r) => { const v = num(r.ocf) ?? num(r.ocfy); return v > 0 ? ratio(mcap(r), v) : null; }),
  C('pfcf', 'P/FCF', '', 'Price to free cash flow ratio', 'num', 'Valuation', (r) => { const v = num(r.fcf) ?? num(r.fcfy); return v > 0 ? ratio(mcap(r), v) : null; }),
  C('pcash', 'Price / cash', '', 'Price to cash ratio', 'num', 'Valuation', (r) => { const v = num(r.cashq) ?? num(r.cashd) ?? num(r.cash); return v > 0 ? ratio(mcap(r), v) : null; }),
  C('ev', 'EV', '', 'Enterprise value', 'big', 'Valuation', f('ev')),
  C('evr', 'EV / Revenue', 'TTM', 'Enterprise value to revenue ratio, Trailing 12 months', 'num', 'Valuation', f('evr')),
  C('evebit', 'EV / EBIT', 'TTM', 'Enterprise value to EBIT ratio, Trailing 12 months', 'num', 'Valuation', (r) => (num(r.opi) > 0 ? ratio(r.ev, r.opi) : null)),
  C('eve', 'EV / EBITDA', 'TTM', 'Enterprise value to EBITDA ratio, Trailing 12 months', 'num', 'Valuation', f('eve')),
  // growth
  C('epsg', 'EPS dil growth', 'TTM YoY', 'Earnings per share diluted growth %, TTM YoY', 'pct', 'Growth', f('epsg')),
  C('epsgq', 'EPS growth', 'FQ YoY', 'Earnings growth %, most recent quarter YoY', 'pct', 'Growth', f('epsgq')),
  C('revg', 'Revenue growth', 'TTM YoY', 'Revenue growth %, TTM YoY', 'pct', 'Growth', f('revg')),
  C('revgq', 'Revenue growth', 'FQ YoY', 'Revenue growth %, most recent quarter YoY', 'pct', 'Growth', f('revgq')),
  C('nig', 'Net income growth', 'TTM YoY', 'Net income growth %, TTM YoY', 'pct', 'Growth', f('nig')),
  // margins and returns
  C('gm', 'Gross margin', 'TTM', 'Gross margin %, Trailing 12 months', 'pctu', 'Margins', (r) => pctOf(r.gpt, r.revttm) ?? num(r.gm)),
  C('om', 'Op margin %', 'TTM', 'Operating margin %, Trailing 12 months', 'pctu', 'Margins', (r) => pctOf(r.opi, r.revttm) ?? num(r.om)),
  C('ptm', 'Pretax margin', 'TTM', 'Pretax margin %, Trailing 12 months', 'pctu', 'Margins', (r) => pctOf(r.pti, r.revttm)),
  C('nm', 'Net margin %', 'TTM', 'Net margin %, Trailing 12 months', 'pctu', 'Margins', (r) => pctOf(r.nit, r.revttm) ?? num(r.nm)),
  C('fcfm', 'FCF margin', 'TTM', 'Free cash flow margin %, Trailing 12 months', 'pctu', 'Margins', (r) => pctOf(num(r.fcf) ?? num(r.fcfy), num(r.revttm) ?? num(r.revd))),
  C('ebm', 'EBITDA margin', 'TTM', 'EBITDA margin %, Trailing 12 months', 'pctu', 'Margins', f('ebm')),
  C('roa', 'ROA', 'TTM', 'Return on assets %, Trailing 12 months', 'pctu', 'Margins', f('roa')),
  C('roe', 'ROE', 'TTM', 'Return on equity %, Trailing 12 months', 'pctu', 'Margins', f('roe')),
  // dividends
  C('dpsi', 'DPS', 'Indicated', 'Dividends per share, indicated annual', 'price', 'Dividends', f('dpsi')),
  C('dpsa', 'DPS', 'FY', 'Dividends per share, Annual', 'price', 'Dividends', f('dpsa')),
  C('dyi', 'Div yield %', 'Indicated', 'Dividend yield % (indicated)', 'pctu', 'Dividends', f('dyi')),
  C('dyt', 'Div yield %', 'TTM', 'Dividend yield %, Trailing 12 months', 'pctu', 'Dividends', (r) => (num(r.dyt) ? r.dyt : null)),
  C('payout', 'Payout ratio %', 'TTM', 'Dividend payout ratio %, Trailing 12 months', 'pctu', 'Dividends', f('payout')),
  C('dpsg', 'DPS growth', 'FY YoY', 'Dividends per share growth %, Annual YoY', 'pct', 'Dividends', f('dpsg')),
  C('dy5', 'Div yield %', '5Y avg', 'Dividend yield %, 5-year average', 'pctu', 'Dividends', f('dy5')),
  C('exd', 'Ex-dividend date', '', 'Last or next ex-dividend date', 'date', 'Dividends', (r) => num(r.exdd) ?? num(r.exd)),
];
export const COL = Object.fromEntries(COLUMNS.map((c) => [c.id, c]));
export const CATEGORIES = ['Security info', 'Market data', 'Technicals', 'Financials', 'Valuation', 'Growth', 'Margins', 'Dividends'];

// column sets = the text tabs above the table (TradingView order); custom sets are added by the user
export const SETS = [
  ['overview', 'Overview', ['price', 'chp', 'vol', 'rvol', 'mc', 'pe', 'eps', 'epsg', 'dyi', 'sector', 'ar']],
  ['performance', 'Performance', ['price', 'chp', 'pw', 'p1m', 'p3m', 'p6m', 'pytd', 'p1y', 'p5y', 'p10y', 'pall', 'volw', 'volm']],
  ['technicals', 'Technicals', ['r_all', 'r_ma', 'r_os', 'rsi', 'mom', 'ao', 'cci', 'stk', 'std', 'macd', 'adx', 'atr']],
  ['extended', 'Extended hours', ['price', 'chp', 'preo', 'gap', 'chgo', 'vol', 'high', 'low']],
  ['forecasts', 'Forecasts', ['mc', 'price', 'epscy', 'epsf', 'fpe', 'tmean', 'thigh', 'tlow', 'upside', 'nan', 'ar']],
  ['valuation', 'Valuation', ['mc', 'pe', 'peg', 'ps', 'pb', 'pcf', 'pfcf', 'pcash', 'ev', 'evr', 'evebit', 'eve']],
  ['dividends', 'Dividends', ['dpsi', 'dpsa', 'dyt', 'dyi', 'payout', 'dpsg', 'dy5', 'exd']],
  ['profitability', 'Profitability', ['gm', 'om', 'ptm', 'nm', 'fcfm', 'ebm', 'roa', 'roe']],
  ['income', 'Income statement', ['fp', 'rev', 'revg', 'gpt', 'opi', 'nit', 'ebitda', 'eps', 'epsg']],
  ['balance', 'Balance sheet', ['bsd', 'ta', 'ca', 'cash', 'tl', 'debt', 'ndebt', 'equity', 'cr', 'qr', 'de']],
  ['cashflow', 'Cash flow', ['fp', 'ocf', 'icf', 'fncf', 'fcf', 'capex', 'fcfm']],
  ['pershare', 'Per share', ['price', 'eps', 'rps', 'bvps', 'cps', 'fcfps', 'ocfps', 'dpsi']],
];
export const VISIBLE_SETS = 8;   // the rest go into the "More" dropdown, like TradingView

// ---------------------------------------------------------------- cell values
export function cellValue(row, colId) {
  const c = COL[colId];
  if (!c) return null;
  try { return c.get(row); } catch { return null; }
}
/** Display text, plus a css class (up/down/rating). */
export function cellText(row, colId) {
  const c = COL[colId];
  const v = cellValue(row, colId);
  if (v == null) return { text: '—', cls: 'muted' };
  switch (c.kind) {
    case 'price': return { text: fmtPrice(v), unit: 'INR' };
    case 'chg': return { text: (v > 0 ? '+' : '') + fmtPrice(v), cls: v > 0 ? 'up' : v < 0 ? 'down' : '' };
    case 'pct': return { text: fmtPct(v), cls: v > 0 ? 'up' : v < 0 ? 'down' : '' };
    case 'pctu': return { text: fmtPct(v, false) };
    case 'vol': return { text: fmtBig(v) };
    case 'big': return { text: fmtBig(v), unit: 'INR' };
    case 'num0': return { text: fmtNum(v, 0) };
    case 'num': return { text: fmtNum(v, 2) };
    case 'date': return { text: fmtDate(v) };
    case 'rating': { const b = techBucket(v); return { text: RATING_LABELS[b], cls: 'rt rt' + b, bucket: b }; }
    case 'arating': { const b = analystBucket(v); return { text: RATING_LABELS[b], cls: 'rt rt' + b, bucket: b }; }
    default: return { text: String(v) };
  }
}
/** Raw value for CSV (numbers unformatted, ratings as labels, dates as YYYY-MM-DD). */
export function csvValue(row, colId) {
  const c = COL[colId], v = cellValue(row, colId);
  if (v == null) return '';
  if (c.kind === 'rating') return RATING_LABELS[techBucket(v)];
  if (c.kind === 'arating') return RATING_LABELS[analystBucket(v)];
  if (c.kind === 'date') return fmtDate(v);
  if (typeof v === 'number') return String(Math.round(v * 1e4) / 1e4);
  return String(v);
}
const csvCell = (s) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
export function toCsv(rows, cols) {
  const head = ['Symbol', 'Name', ...cols.filter((c) => c !== 'symbol' && c !== 'name').map((c) => COL[c].title)];
  const ids = cols.filter((c) => c !== 'symbol' && c !== 'name');
  return [head.map(csvCell).join(','), ...rows.map((r) => [r.s, r.n || '', ...ids.map((c) => csvValue(r, c))].map(csvCell).join(','))].join('\n');
}

/** Sort comparator: missing values always last, strings by locale. */
export function sortRows(rows, colId, dir) {
  const vals = new Map(rows.map((r) => [r, colId === 'symbol' ? r.s : cellValue(r, colId)]));
  return rows.slice().sort((a, b) => {
    const x = vals.get(a), y = vals.get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

// ---------------------------------------------------------------- filters
// A filter: {id, f: column id, op, v, v2, target?: column id (instead of a number), period?, set?: [...] , preset?: label}
export const OPS = [
  ['gt', 'Above'], ['gte', 'Above or equal'], ['lt', 'Below'], ['lte', 'Below or equal'],
  ['xup', 'Crosses up'], ['xdown', 'Crosses down'], ['x', 'Crosses'],
  ['between', 'Between'], ['outside', 'Outside'], ['eq', 'Equal'],
  ['abovepct', 'Above %'], ['belowpct', 'Below %'],
];
export const OP_LABEL = Object.fromEntries(OPS);
// previous-bar values available for "crosses" (yesterday's close vs yesterday's indicator value)
export const CROSS_TARGETS = { sma20: 'tp_sma20', sma50: 'tp_sma50', sma200: 'tp_sma200', ema20: 'tp_ema20', ema50: 'tp_ema50', ema200: 'tp_ema200', bbu: 'tp_bbu', bbl: 'tp_bbl' };
export const PRICE_TARGETS = ['open', 'high', 'low', 'pclose', 'h52', 'l52', 'sma5', 'sma10', 'sma20', 'sma30', 'sma50', 'sma100', 'sma200',
  'ema5', 'ema10', 'ema20', 'ema30', 'ema50', 'ema100', 'ema200', 'vwma', 'hma', 'ichb', 'bbu', 'bbl', 'tmean'];

const P = (label, sub, flt) => ({ label, sub, flt });
const CR = 1e7;
// Pill definitions (TradingView's default pill row). type: num | set | index | watchlist | date | perf
export const PILLS = [
  { id: 'watchlist', label: 'Watchlist', type: 'watchlist' },
  { id: 'index', label: 'Index', type: 'index' },
  { id: 'price', label: 'Price', type: 'num', col: 'price', unit: 'INR', presets: [
    P('Above 1000', 'High-priced', { op: 'gt', v: 1000 }), P('100 to 1000', 'Mid-priced', { op: 'between', v: 100, v2: 1000 }),
    P('10 to 100', 'Low-priced', { op: 'between', v: 10, v2: 100 }), P('10 and below', 'Penny stocks', { op: 'lte', v: 10 }),
    P('Above EMA, 50', 'Uptrend', { op: 'gt', target: 'ema50' }), P('Below EMA, 50', 'Downtrend', { op: 'lt', target: 'ema50' }),
    P('Above SMA, 200', 'Long-term uptrend', { op: 'gt', target: 'sma200' }), P('Crosses up SMA, 50', 'Bullish cross', { op: 'xup', target: 'sma50' }),
    P('Crosses BB, 20, Upper', 'Overbought', { op: 'xup', target: 'bbu' }), P('Crosses BB, 20, Lower', 'Oversold', { op: 'xdown', target: 'bbl' })] },
  { id: 'chp', label: 'Chg %', type: 'num', col: 'chp', unit: '%', presets: [
    P('Above 5%', 'Strong up', { op: 'gt', v: 5 }), P('Above 2%', 'Up', { op: 'gt', v: 2 }), P('Above 0%', 'Positive', { op: 'gt', v: 0 }),
    P('Below 0%', 'Negative', { op: 'lt', v: 0 }), P('Below −2%', 'Down', { op: 'lt', v: -2 }), P('Below −5%', 'Strong down', { op: 'lt', v: -5 })] },
  { id: 'mc', label: 'Mkt cap', type: 'num', col: 'mc', unit: 'INR', scale: CR, scaleLabel: 'Cr', presets: [
    P('1 L Cr and above', 'Mega', { op: 'gte', v: 1e5 * CR }), P('20,000 Cr to 1 L Cr', 'Large', { op: 'between', v: 2e4 * CR, v2: 1e5 * CR }),
    P('5,000 to 20,000 Cr', 'Mid', { op: 'between', v: 5e3 * CR, v2: 2e4 * CR }), P('500 to 5,000 Cr', 'Small', { op: 'between', v: 500 * CR, v2: 5e3 * CR }),
    P('100 to 500 Cr', 'Micro', { op: 'between', v: 100 * CR, v2: 500 * CR }), P('100 Cr and below', 'Nano', { op: 'lte', v: 100 * CR })] },
  { id: 'pe', label: 'P/E', type: 'num', col: 'pe', presets: [
    P('Below 15', 'Value', { op: 'lt', v: 15 }), P('15 to 25', 'Fair', { op: 'between', v: 15, v2: 25 }), P('25 to 50', 'Growth', { op: 'between', v: 25, v2: 50 }),
    P('Above 50', 'Expensive', { op: 'gt', v: 50 })] },
  { id: 'epsg', label: 'EPS dil growth', type: 'num', col: 'epsg', unit: '%', presets: [
    P('Above 50%', 'Hyper growth', { op: 'gt', v: 50 }), P('Above 25%', 'High growth', { op: 'gt', v: 25 }), P('Above 10%', 'Growth', { op: 'gt', v: 10 }),
    P('Above 0%', 'Positive', { op: 'gt', v: 0 }), P('Below 0%', 'Declining', { op: 'lt', v: 0 })] },
  { id: 'dy', label: 'Div yield %', type: 'num', col: 'dyi', unit: '%', presets: [
    P('Above 5%', 'High yield', { op: 'gt', v: 5 }), P('Above 3%', 'Good yield', { op: 'gt', v: 3 }), P('Above 1%', 'Some yield', { op: 'gt', v: 1 }),
    P('Above 0%', 'Pays a dividend', { op: 'gt', v: 0 })] },
  { id: 'sector', label: 'Sector', type: 'set', col: 'sector' },
  { id: 'ar', label: 'Analyst rating', type: 'rating', col: 'ar' },
  { id: 'perf', label: 'Perf %', type: 'perf', periods: [['pw', '1 week'], ['p1m', '1 month'], ['p3m', '3 months'], ['p6m', '6 months'], ['pytd', 'Year to date'], ['p1y', '1 year'], ['p5y', '5 years'], ['p10y', '10 years'], ['pall', 'All time']],
    presets: [P('Above 30%', 'Exceptional up', { op: 'gt', v: 30 }), P('Above 20%', 'Very strong up', { op: 'gt', v: 20 }), P('Above 10%', 'Strong up', { op: 'gt', v: 10 }),
      P('Above 5%', 'Moderate up', { op: 'gt', v: 5 }), P('0% to 5%', 'Weak up', { op: 'between', v: 0, v2: 5 }), P('Above 0%', 'Up', { op: 'gt', v: 0 }),
      P('Below 0%', 'Down', { op: 'lt', v: 0 }), P('−5% to 0%', 'Weak down', { op: 'between', v: -5, v2: 0 }), P('Below −5%', 'Moderate down', { op: 'lt', v: -5 }),
      P('Below −10%', 'Strong down', { op: 'lt', v: -10 }), P('Below −20%', 'Very strong down', { op: 'lt', v: -20 })] },
  { id: 'revg', label: 'Revenue growth', type: 'num', col: 'revg', unit: '%', presets: [
    P('Above 50%', 'Hyper growth', { op: 'gt', v: 50 }), P('Above 25%', 'High growth', { op: 'gt', v: 25 }), P('Above 10%', 'Growth', { op: 'gt', v: 10 }),
    P('Above 0%', 'Positive', { op: 'gt', v: 0 }), P('Below 0%', 'Declining', { op: 'lt', v: 0 })] },
  { id: 'peg', label: 'PEG', type: 'num', col: 'peg', presets: [P('Below 1', 'Undervalued', { op: 'lt', v: 1 }), P('1 to 2', 'Fair', { op: 'between', v: 1, v2: 2 }), P('Above 2', 'Overvalued', { op: 'gt', v: 2 })] },
  { id: 'roe', label: 'ROE', type: 'num', col: 'roe', unit: '%', presets: [P('Above 30%', 'Excellent', { op: 'gt', v: 30 }), P('Above 20%', 'Very good', { op: 'gt', v: 20 }), P('Above 15%', 'Good', { op: 'gt', v: 15 }), P('Above 0%', 'Positive', { op: 'gt', v: 0 }), P('Below 0%', 'Negative', { op: 'lt', v: 0 })] },
  { id: 'beta', label: 'Beta', type: 'num', col: 'beta', presets: [P('Above 1.5', 'Very volatile', { op: 'gt', v: 1.5 }), P('Above 1', 'More volatile than market', { op: 'gt', v: 1 }), P('0 to 1', 'Less volatile', { op: 'between', v: 0, v2: 1 }), P('Below 0', 'Inverse', { op: 'lt', v: 0 })] },
  { id: 'erl', label: 'Recent earnings date', type: 'date', col: 'erl', dir: -1 },
  { id: 'ern', label: 'Upcoming earnings date', type: 'date', col: 'ern', dir: 1 },
  { id: 'vol', label: 'Volume', type: 'num', col: 'vol', presets: [P('Above 1 M', 'Very liquid', { op: 'gt', v: 1e6 }), P('Above 100 K', 'Liquid', { op: 'gt', v: 1e5 }), P('Below 10 K', 'Illiquid', { op: 'lt', v: 1e4 })] },
  { id: 'rvol', label: 'Rel Volume', type: 'num', col: 'rvol', presets: [P('Above 5', 'Extreme', { op: 'gt', v: 5 }), P('Above 2', 'Unusual', { op: 'gt', v: 2 }), P('Above 1.5', 'High', { op: 'gt', v: 1.5 }), P('Below 0.5', 'Quiet', { op: 'lt', v: 0.5 })] },
];
export const PILL = Object.fromEntries(PILLS.map((p) => [p.id, p]));

export const DATE_PRESETS = {
  '-1': [['today', 'Today'], ['yesterday', 'Yesterday'], ['last5', 'Last 5 days'], ['thisweek', 'This week'], ['lastweek', 'Last week'], ['thismonth', 'This month'], ['last30', 'Last 30 days']],
  1: [['today', 'Current trading day'], ['tomorrow', 'Next day'], ['next5', 'Next 5 days'], ['thisweek', 'This week'], ['nextweek', 'Next week'], ['thismonth', 'This month'], ['next30', 'Next 30 days']],
};
/** [from, to) epoch range (IST calendar) for a date preset. */
export function dateRange(key, nowSec) {
  const ist = nowSec + 19800;
  const d0 = Math.floor(ist / DAY) * DAY - 19800;               // today 00:00 IST in epoch
  const dow = (Math.floor(ist / DAY) + 3) % 7;                   // 0 = Monday
  const w0 = d0 - dow * DAY;
  const dt = new Date(ist * 1000);
  const m0 = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) / 1000 - 19800;
  const m1 = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / 1000 - 19800;
  return ({
    today: [d0, d0 + DAY], yesterday: [d0 - DAY, d0], tomorrow: [d0 + DAY, d0 + 2 * DAY],
    last5: [d0 - 4 * DAY, d0 + DAY], next5: [d0, d0 + 5 * DAY], thisweek: [w0, w0 + 7 * DAY], lastweek: [w0 - 7 * DAY, w0],
    nextweek: [w0 + 7 * DAY, w0 + 14 * DAY], thismonth: [m0, m1], last30: [d0 - 29 * DAY, d0 + DAY], next30: [d0, d0 + 30 * DAY],
  })[key] || null;
}

const cmp = (x, op, a, b) => {
  switch (op) {
    case 'gt': return x > a;
    case 'gte': return x >= a;
    case 'lt': return x < a;
    case 'lte': return x <= a;
    case 'eq': return Math.abs(x - a) <= Math.abs(a) * 1e-9 + 1e-9;
    case 'between': return x >= Math.min(a, b) && x <= Math.max(a, b);
    case 'outside': return x < Math.min(a, b) || x > Math.max(a, b);
    default: return false;
  }
};

/** Does one row pass one filter? ctx: {indexKeys: Set|null, watchKeys: Set|null, now}. Missing data never passes. */
export function passes(row, flt, ctx = {}) {
  if (!flt) return true;
  const pill = PILL[flt.pill];
  const type = pill?.type || flt.type || 'num';
  if (type === 'index') return !ctx.indexKeys || ctx.indexKeys.has(row.k);
  if (type === 'watchlist') return !ctx.watchKeys || ctx.watchKeys.has(row.k);
  if (type === 'set') { if (!flt.set?.length) return true; const v = cellValue(row, flt.f || pill.col); return v != null && flt.set.includes(v); }
  if (type === 'rating') {
    if (!flt.set?.length) return true;
    const v = cellValue(row, flt.f || pill.col);
    const b = COL[flt.f || pill.col].kind === 'rating' ? techBucket(v) : analystBucket(v);
    return b == null ? flt.set.includes('none') : flt.set.includes(RATING_LABELS[b]);
  }
  if (type === 'date') {
    const v = cellValue(row, flt.f || pill.col);
    const rng = dateRange(flt.preset, ctx.now ?? Date.now() / 1000);
    return v != null && !!rng && v >= rng[0] && v < rng[1];
  }
  const col = type === 'perf' ? (flt.period || 'p1y') : (flt.f || pill?.col);
  const x = cellValue(row, col);
  if (x == null) return false;
  if (flt.target) {
    const t = cellValue(row, flt.target);
    if (t == null) return false;
    if (flt.op === 'xup' || flt.op === 'xdown' || flt.op === 'x') {
      const px = num(row.t_pclose), pt = flt.target === 'open' ? null : num(row[CROSS_TARGETS[flt.target]]);
      if (px == null || pt == null) return false;
      const up = px <= pt && x > t, dn = px >= pt && x < t;
      return flt.op === 'xup' ? up : flt.op === 'xdown' ? dn : up || dn;
    }
    if (flt.op === 'abovepct') return x >= t * (1 + (Number(flt.v) || 0) / 100);
    if (flt.op === 'belowpct') return x <= t * (1 - (Number(flt.v) || 0) / 100);
    return cmp(x, flt.op, t, t);
  }
  const a = Number(flt.v), b = Number(flt.v2);
  if (!isFinite(a)) return true;                                      // incomplete filter = no filter
  if (flt.op === 'xup' || flt.op === 'xdown' || flt.op === 'x') {
    const px = num(row.t_pclose);
    if (px == null || col !== 'price') return false;
    const up = px <= a && x > a, dn = px >= a && x < a;
    return flt.op === 'xup' ? up : flt.op === 'xdown' ? dn : up || dn;
  }
  if ((flt.op === 'between' || flt.op === 'outside') && !isFinite(b)) return true;
  return cmp(x, flt.op, a, b);
}

/** Is a filter set to something (an empty pill is inactive)? */
export function isActive(flt) {
  if (!flt) return false;
  const type = PILL[flt.pill]?.type || flt.type || 'num';
  if (type === 'index' || type === 'watchlist' || type === 'set' || type === 'rating') return !!flt.set?.length;
  if (type === 'date') return !!flt.preset;
  if (flt.target) return true;
  return flt.v !== '' && flt.v != null && isFinite(Number(flt.v));
}

/** Short pill text for an active filter, e.g. "Above 100", "1 L Cr and above", "3 selected". */
export function pillValue(flt) {
  if (!isActive(flt)) return '';
  if (flt.preset && flt.presetLabel) return flt.presetLabel;
  const type = PILL[flt.pill]?.type || flt.type || 'num';
  if (type === 'set' || type === 'rating' || type === 'index' || type === 'watchlist') return flt.set.length === 1 ? (flt.setLabels?.[0] || flt.set[0]) : `${flt.set.length} selected`;
  if (type === 'date') return (DATE_PRESETS[PILL[flt.pill].dir] || []).find((d) => d[0] === flt.preset)?.[1] || flt.preset;
  const pill = PILL[flt.pill];
  const sc = pill?.scale || 1, unit = pill?.scaleLabel ? ' ' + pill.scaleLabel : pill?.unit === '%' ? '%' : '';
  const vv = (x) => fmtNum(Number(x) / sc, Number(x) / sc % 1 ? 2 : 0) + unit;
  const tgt = flt.target ? (COL[flt.target].label + (COL[flt.target].sub ? ', ' + COL[flt.target].sub : '')) : null;
  const opl = OP_LABEL[flt.op] || flt.op;
  if (tgt) return `${opl} ${flt.op.endsWith('pct') ? fmtNum(Number(flt.v) || 0, 0) + '% ' : ''}${tgt}`;
  if (flt.op === 'between' || flt.op === 'outside') return `${opl} ${vv(flt.v)} and ${vv(flt.v2)}`;
  return `${opl} ${vv(flt.v)}`;
}

// quick screens (the chips under the screen title)
export const QUICK = [
  ['all', 'All stocks', null],
  ['largest', 'Most capitalized', { sort: ['mc', -1] }],
  ['gainers', 'Top gainers', { sort: ['chp', -1], filters: [{ pill: 'chp', op: 'gt', v: 0 }] }],
  ['losers', 'Top losers', { sort: ['chp', 1], filters: [{ pill: 'chp', op: 'lt', v: 0 }] }],
  ['active', 'Most active', { sort: ['turn', -1] }],
  ['unusual', 'Unusual volume', { sort: ['rvol', -1], filters: [{ pill: 'rvol', op: 'gt', v: 2 }] }],
  ['high52', 'New 52-week high', { sort: ['chp', -1], filters: [{ pill: 'price', op: 'gte', target: 'h52' }] }],
  ['low52', 'New 52-week low', { sort: ['chp', 1], filters: [{ pill: 'price', op: 'lte', target: 'l52' }] }],
  ['divs', 'High dividend', { sort: ['dyi', -1], filters: [{ pill: 'dy', op: 'gt', v: 3 }] }],
  ['strongbuy', 'Technical strong buy', { sort: ['mc', -1], view: 'technicals', filters: [{ type: 'rating', f: 'r_all', set: ['Strong buy'] }] }],
  ['oversold', 'Oversold (RSI below 30)', { sort: ['rsi', 1], view: 'technicals', filters: [{ type: 'num', f: 'rsi', op: 'lt', v: 30 }] }],
  ['overbought', 'Overbought (RSI above 70)', { sort: ['rsi', -1], view: 'technicals', filters: [{ type: 'num', f: 'rsi', op: 'gt', v: 70 }] }],
  ['value', 'Low P/E with high ROE', { sort: ['mc', -1], filters: [{ pill: 'pe', op: 'between', v: 0, v2: 15 }, { pill: 'roe', op: 'gt', v: 15 }] }],
];
