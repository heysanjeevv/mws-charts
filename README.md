# MWS Charts

An original charting and trading-analysis platform for Indian markets, built on Angel One SmartAPI.
Status: **working local application for private testing.** It is not production-ready for commercial
redistribution (see [docs/LICENSING.md](docs/LICENSING.md)).

```
./run.sh                    # macOS / Linux: http://127.0.0.1:8860   (Windows: run.bat)
```
One command, one port: the server also serves Market Lab (Smart Money, Sector Map, Strategy Lab) at `/lab`.

The first account you register becomes the administrator. A local test admin created during development is
described in `data/LOCAL_ADMIN.txt` (mode 600). Change its password in Account, or delete it in Admin → Users.

## Quick start for a new user
1. Install **Python 3.11 or newer** (python.org; on Windows tick "Add python.exe to PATH").
2. Get the code (`git clone …` from the private repo, or unzip it) and open a terminal in the folder.
3. Run `./run.sh` (Windows: double-click or run `run.bat`). The first run creates `.venv` and installs
   `requirements.txt` (a minute or two); later runs start at once. Open http://127.0.0.1:8860.
4. **Register** the first account: it becomes the administrator of your copy.
5. **Account → Broker**: paste your own Angel One SmartAPI **API key**, **client code**, **MPIN** and **TOTP secret**
   (the base32 text behind the authenticator QR code), then Connect. MWS logs in once to check them and stores them
   encrypted (`data/app_secret.key`); they never leave your machine except to Angel One.
   Get the key at smartapi.angelbroking.com → My Apps (a "Trading" app), and enable TOTP in your Angel One account.
6. Done: charts, watchlist, screener, heatmap, alerts and paper trading use your account. **Heatmap → scroll down**
   shows Smart Money and the Sector Map live (Market Lab), fed by the same keys.

Optional settings go in a `.env` file (copy `.env.example`); nothing there is required. Instead of per-user keys,
one person's keys can be given to the whole server with `MWS_ANGEL_SECRETS=/path/secrets.json` (admins only unless
`MWS_SHARE_PLATFORM_FEED=1`, which needs a market-data redistribution licence: see docs/LICENSING.md).

Optional extras:
- **MetaTrader 5** (forex, gold, silver, CFDs from your own broker, free): install MT5, log in once, attach
  `mt5/MWS_Feed.mq5` to any chart (it only writes price files, never trades). macOS (Wine build):
  `scripts/start_mt5_feed.sh` does it for you. MWS finds the MT5 files folder itself; override with `MWS_MT5_FILES`.
- **OANDA** forex: being added as a separate provider; its settings will be listed in `.env.example` when it lands.
- Never commit `data/` or `.env`: they hold your database, keys and recordings (`.gitignore` already excludes them).
  Before publishing run `.venv/bin/python scripts/secret_scan.py`; GitHub steps are in `scripts/publish_to_github.md`.

## Market Lab (`marketlab/`, served at `/lab`)
Copied from the standalone Market Lab app and mounted in this server: `/lab/smart.html` (Smart Money: every F&O stock
and the indices, live), `/lab/sector.html` (Sector Map), `/lab/lab.html` (Strategy Lab), all behind the MWS sign-in.
- **Angel One**: one live WebSocket for ~1,000 symbols, using MWS credentials (the server-wide keys for users allowed
  the platform feed, else the signed-in user's own keys from Account → Broker). Without keys it falls back to public
  delayed data (Yahoo / NSE). One account's live data is never shown to another user.
- **Runs only while watched**: its loops (Smart Money tape, Sector Map, paper journal, swing scan, Angel feed, news,
  universe) start on the first `/lab` request and pause, with the WebSocket closed, two minutes after the last Lab page
  closes. They stop with the server.
- **Data**: `data/marketlab/` (git-ignored). First run seeds the sector classification and research results from
  `marketlab/seed/`. Price history for the chart Trades layer, Smart Money replay and the swing scan:
  `.venv/bin/python -m marketlab.lab.bars` (Yahoo, slow and polite; then extended every evening while the Lab is open).
- Research CLIs (offline): `python -m marketlab.lab.run_test 5m`, `python -m marketlab.lab.report`,
  `python -m marketlab.lab.swing`. Not included: the Global Intelligence / Global Markets / World map parts of the
  original app (they were already unmounted there).

## What is in the box
| Area | Where |
|---|---|
| Chart engine (canvas, panes, scales, crosshair, 22 chart types) | `web/js/core/` |
| 41 indicators + synthetic chart transforms | `web/js/indicators/`, `web/js/core/transforms.js` |
| 60 drawing tools | `web/js/drawings/` |
| App shell, multi-chart layouts, replay, undo/redo, shortcuts | `web/js/app/main.js`, `cell.js`, `dialogs.js` |
| Panels (watchlist, alerts, depth, screener, options, tester, …) | `web/js/app/panels/` |
| Strategy builder, backtester, MWS Script, chart assistant | `web/js/quant/` |
| Server: FastAPI, SQLite, Angel One adapter, alerts, paper trading | `server/` |
| Market Lab: Smart Money, Sector Map, Strategy Lab (at `/lab`) | `marketlab/` |
| Tests | `tests/py` (pytest), `tests/js` (node:test) |

## Documentation
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, data flow, database schema
- [docs/ANGEL_ONE.md](docs/ANGEL_ONE.md): the SmartAPI integration, limits and diagnostics
- [docs/API.md](docs/API.md): REST and WebSocket API
- [docs/DEPLOY.md](docs/DEPLOY.md): install, local development, deployment
- [docs/USER_MANUAL.md](docs/USER_MANUAL.md): how to use the app
- [docs/SECURITY.md](docs/SECURITY.md): the security and performance audit
- [docs/LICENSING.md](docs/LICENSING.md): market-data and broker licensing requirements
- [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md): the feature matrix, test evidence and known limitations
- [docs/ROADMAP.md](docs/ROADMAP.md): future expansion

## Tests
```
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest tests/py -q
node --test tests/js/
```
