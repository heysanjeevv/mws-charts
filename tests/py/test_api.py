"""API integration tests (FastAPI TestClient, temp DB, no network): auth, CSRF header, user isolation, documents,
alerts, paper trading fills against injected prices, live-trading gate."""
import json
import time

import pytest
from fastapi.testclient import TestClient

from server import alerts, db, hub, paper
from server.main import app
from server.providers.angel import instruments as I

H = {"X-Requested-With": "mws"}
RELIANCE = {"key": "NSE:2885", "exch": "NSE", "token": "2885", "symbol": "RELIANCE-EQ", "name": "RELIANCE", "type": "EQ",
            "expiry": None, "strike": None, "option": None, "lot": 1, "tick": 0.1, "itype": "", "display": "RELIANCE"}
NIFTYFUT = {**RELIANCE, "key": "NFO:1111", "exch": "NFO", "token": "1111", "symbol": "NIFTY30DEC26FUT", "type": "FUT", "lot": 65, "tick": 0.1, "display": "NIFTY30DEC26FUT"}


@pytest.fixture(scope="module")
def env():
    I.LIST[:] = [RELIANCE, NIFTYFUT]
    I.BY_KEY.clear()
    I.BY_KEY.update({x["key"]: x for x in I.LIST})
    with TestClient(app) as c:
        yield c


def client_for(env, email, pw="password123"):
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"email": email, "password": pw}, headers=H)
    assert r.status_code == 200, r.text
    return c


def test_register_login_logout(env):
    a = client_for(env, "a@test.local")
    me = a.get("/api/auth/me").json()
    assert me["user"]["email"] == "a@test.local" and me["user"]["role"] == "admin"   # first account
    b = client_for(env, "b@test.local")
    assert b.get("/api/auth/me").json()["user"]["role"] == "user"
    assert b.post("/api/auth/logout", headers=H).status_code == 200
    assert b.get("/api/auth/me").json()["user"] is None
    bad = TestClient(app).post("/api/auth/login", json={"email": "b@test.local", "password": "wrong-pass"}, headers=H)
    assert bad.status_code == 401
    ok = TestClient(app).post("/api/auth/login", json={"email": "b@test.local", "password": "password123"}, headers=H)
    assert ok.status_code == 200 and "mws_session" in ok.cookies
    row = db.one("SELECT pw_hash FROM users WHERE email='b@test.local'")
    assert row["pw_hash"].startswith("scrypt$") and "password123" not in row["pw_hash"]


def test_validation_and_csrf(env):
    c = TestClient(app)
    assert c.post("/api/auth/register", json={"email": "x@test.local", "password": "short"}, headers=H).status_code == 400
    assert c.post("/api/auth/register", json={"email": "not-an-email", "password": "password123"}, headers=H).status_code == 400
    assert c.post("/api/auth/login", json={"email": "a@test.local", "password": "password123"}).status_code == 403
    u = client_for(env, "csrf@test.local")
    assert u.post("/api/docs/watchlist", json={"name": "x", "data": {}}).status_code == 403   # no header
    assert u.get("/api/docs/watchlist").status_code == 200


def test_user_isolation_docs_alerts_paper(env):
    u1 = client_for(env, "iso1@test.local")
    u2 = client_for(env, "iso2@test.local")
    d = u1.post("/api/docs/watchlist", json={"name": "secret list", "data": {"items": [{"key": "NSE:2885"}]}}, headers=H).json()
    assert u2.get(f"/api/docs/watchlist/{d['id']}").status_code == 404
    assert all(x["name"] != "secret list" for x in u2.get("/api/docs/watchlist").json())
    assert u2.put(f"/api/docs/watchlist/{d['id']}", json={"name": "hacked"}, headers=H).status_code == 404
    u2.delete(f"/api/docs/watchlist/{d['id']}", headers=H)
    assert u1.get(f"/api/docs/watchlist/{d['id']}").json()["name"] == "secret list"
    a = u1.post("/api/alerts", json={"kind": "price", "key": "NSE:2885", "params": {"op": "above", "value": 1400}}, headers=H).json()
    assert all(x["id"] != a["id"] for x in u2.get("/api/alerts").json())
    u2.delete(f"/api/alerts/{a['id']}", headers=H)
    assert any(x["id"] == a["id"] for x in u1.get("/api/alerts").json())


def test_non_admin_blocked_from_admin_and_platform_feed(env):
    u = client_for(env, "plain@test.local")
    assert u.get("/api/admin/angel").status_code == 403
    assert u.get("/api/admin/users").status_code == 403
    # no keys: free data is used (never the platform account); choosing the API without keys is refused clearly
    assert u.get("/api/data/source").json()["active"] == "free"
    assert u.post("/api/data/source", json={"source": "api"}, headers=H).json()["active"] == "api"
    r = u.get("/api/history?key=NSE:2885&tf=1D")
    assert r.status_code == 403 and "not connected" in r.json()["detail"].lower()
    assert u.post("/api/data/source", json={"source": "bogus"}, headers=H).status_code == 400
    assert u.post("/api/data/source", json={"source": "free"}, headers=H).json()["active"] == "free"
    assert u.get("/api/options/chain?name=NIFTY&expiry=2026-12-31").status_code == 403    # F&O needs the API
    assert u.get("/api/broker/orders").status_code == 403


def test_free_data_tickers():
    from server.providers import india_free as F
    assert F.ticker({"exch": "NSE", "type": "EQ", "symbol": "RELIANCE-EQ", "token": "2885"}) == "RELIANCE.NS"
    assert F.ticker({"exch": "NSE", "type": "EQ", "symbol": "M&M-EQ", "token": "2031"}) == "M&M.NS"
    assert F.ticker({"exch": "BSE", "type": "EQ", "symbol": "ZZBSEONLY", "name": "ZZBSEONLY", "token": "1"}) == "ZZBSEONLY.BO"
    assert F.ticker({"exch": "NSE", "type": "INDEX", "symbol": "Nifty 50", "token": "99926000"}) == "^NSEI"
    assert F.ticker({"exch": "BSE", "type": "INDEX", "symbol": "SENSEX", "token": "99919000"}) == "^BSESN"
    assert F.ticker({"exch": "NFO", "type": "FUT", "symbol": "NIFTY26DECFUT", "token": "1"}) is None
    q = F.PROVIDER.quotes(["NFO:1"])
    assert q["NFO:1"]["code"] == "NEEDS_API"


def _set_price(key, ltp):
    class Fake:
        def __init__(self):
            self.last = {}
    s = hub.STREAMS.setdefault("platform", Fake())
    s.last[key] = {"ltp": ltp, "t": time.time()}


def test_paper_limit_bracket_oco_and_pnl(env, monkeypatch):
    monkeypatch.setattr(paper, "market_open", lambda exch, now=None: True)
    monkeypatch.setattr(paper, "_cutoff_ts", lambda exch, ts: ts + 10 ** 9)   # independent of the wall clock (MIS cut-off)
    u = client_for(env, "trader@test.local")
    uid = u.get("/api/auth/me").json()["user"]["id"]
    _set_price("NSE:2885", 1360.0)
    o = u.post("/api/paper/orders", json={"key": "NSE:2885", "side": "BUY", "qty": 10, "otype": "LIMIT", "price": 1350.0,
                                         "sl": 1340.0, "tp": 1380.0, "client_id": "t1"}, headers=H).json()
    assert o["status"] == "OPEN"
    assert u.post("/api/paper/orders", json={"key": "NSE:2885", "side": "BUY", "qty": 10, "otype": "LIMIT", "price": 1350.0, "client_id": "t1"}, headers=H).status_code == 409
    paper.on_price(uid, "NSE:2885", 1349.9)                       # trades through the limit
    o = u.get("/api/paper/orders").json()
    entry = next(x for x in o if x["client_id"] == "t1")
    assert entry["status"] == "FILLED" and entry["fill_price"] == 1350.0
    exits = [x for x in o if x["parent_id"] == entry["id"]]
    assert {x["otype"] for x in exits} == {"SL-M", "LIMIT"}
    _set_price("NSE:2885", 1381.0)
    paper.on_price(uid, "NSE:2885", 1381.0)                       # target hit
    o = {x["otype"]: x for x in u.get("/api/paper/orders").json() if x["parent_id"] == entry["id"]}
    assert o["LIMIT"]["status"] == "FILLED" and o["SL-M"]["status"] == "CANCELLED"   # OCO
    tr = u.get("/api/paper/trades").json()
    assert len(tr) == 1 and tr[0]["gross"] == 300.0 and tr[0]["net"] < 300.0
    pos = u.get("/api/paper/summary").json()["positions"][0]
    assert pos["qty"] == 0 and pos["realized"] == 300.0


def test_paper_validation(env, monkeypatch):
    u = client_for(env, "val@test.local")
    bad = [{"key": "NSE:2885", "side": "BUY", "qty": 0, "otype": "MARKET"}, {"key": "NSE:2885", "side": "BUY", "qty": 1, "otype": "LIMIT", "price": 1350.03},
           {"key": "NFO:1111", "side": "BUY", "qty": 10, "otype": "LIMIT", "price": 100}, {"key": "NSE:NOPE", "side": "BUY", "qty": 1, "otype": "MARKET"}]
    for b in bad:
        assert u.post("/api/paper/orders", json=b, headers=H).status_code in (400, 404), b
    monkeypatch.setattr(paper, "market_open", lambda exch, now=None: False)
    r = u.post("/api/paper/orders", json={"key": "NSE:2885", "side": "BUY", "qty": 1, "otype": "MARKET"}, headers=H).json()
    assert r["status"] == "REJECTED" and "closed" in r["reject_reason"]


def test_price_alert_fires_once_on_cross(env):
    u = client_for(env, "alert@test.local")
    uid = u.get("/api/auth/me").json()["user"]["id"]
    a = u.post("/api/alerts", json={"kind": "price", "key": "NSE:2885", "params": {"op": "cross_up", "value": 1400}}, headers=H).json()
    alerts.on_ticks("platform", {"NSE:2885": {"ltp": 1390.0}})   # platform feed: this user is not entitled -> ignored
    alerts.on_ticks("platform", {"NSE:2885": {"ltp": 1401.0}})
    assert not [e for e in u.get("/api/alerts/events").json() if e["alert_id"] == a["id"]]
    sid = f"user{uid}"                                             # the user's own broker feed
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 1390.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 1401.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 1390.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 1402.0}})
    ev = u.get("/api/alerts/events").json()
    assert len([e for e in ev if e["alert_id"] == a["id"]]) == 1
    assert next(x for x in u.get("/api/alerts").json() if x["id"] == a["id"])["status"] == "triggered"


def test_live_trading_disabled_by_default(env):
    a = TestClient(app)
    a.post("/api/auth/login", json={"email": "a@test.local", "password": "password123"}, headers=H)
    r = a.post("/api/live/preview", json={"key": "NSE:2885", "side": "BUY", "qty": 1, "otype": "MARKET"}, headers=H)
    assert r.status_code == 403 and "disabled" in r.json()["detail"].lower()


def test_no_secrets_in_static_files():
    from pathlib import Path
    web = Path(__file__).resolve().parents[2] / "web"
    blob = "".join(p.read_text(errors="ignore") for p in web.rglob("*") if p.is_file() and p.suffix in (".js", ".html", ".css", ".json"))
    for word in ("totp_secret\":", "X-PrivateKey", "jwtToken"):
        assert word not in blob


def test_marketable_limit_fills_at_market(env, monkeypatch):
    monkeypatch.setattr(paper, "market_open", lambda exch, now=None: True)
    monkeypatch.setattr(paper, "_cutoff_ts", lambda exch, ts: ts + 10 ** 9)   # independent of the wall clock (MIS cut-off)
    u = client_for(env, "mkt-limit@test.local")
    _set_price("NSE:2885", 1360.0)
    o = u.post("/api/paper/orders", json={"key": "NSE:2885", "side": "BUY", "qty": 1, "otype": "LIMIT", "price": 1365.0, "client_id": "ml1"}, headers=H).json()
    assert o["status"] == "FILLED" and o["fill_price"] == 1360.0


def test_alert_ids_not_reused_after_delete(env):
    u = client_for(env, "reuse@test.local")
    uid = u.get("/api/auth/me").json()["user"]["id"]
    a = u.post("/api/alerts", json={"kind": "price", "key": "NSE:2885", "params": {"op": "cross_up", "value": 2000}}, headers=H).json()
    alerts.on_ticks(f"user{uid}", {"NSE:2885": {"ltp": 1990.0}})
    alerts.on_ticks(f"user{uid}", {"NSE:2885": {"ltp": 2001.0}})
    u.delete(f"/api/alerts/{a['id']}", headers=H)
    b = u.post("/api/alerts", json={"kind": "price", "key": "NSE:2885", "params": {"op": "cross_up", "value": 3000}}, headers=H).json()
    assert b["id"] != a["id"]
    assert not [e for e in u.get("/api/alerts/events").json() if e["alert_id"] == b["id"]]


def test_alert_edit_saves_trigger_expiry_channels_and_rearm(env):
    u = client_for(env, "alertedit@test.local")
    uid = u.get("/api/auth/me").json()["user"]["id"]
    a = u.post("/api/alerts", json={"kind": "price", "key": "NSE:2885", "params": {"op": "cross_up", "value": 2500}}, headers=H).json()
    exp = time.time() + 3600
    r = u.put(f"/api/alerts/{a['id']}", json={"params": {"op": "cross_up", "value": 2500}, "status": "active", "repeat": "every",
                                              "cooldown": 5, "expires": exp, "channels": ["app", "browser", "bogus"]}, headers=H)
    assert r.status_code == 200
    row = next(x for x in u.get("/api/alerts").json() if x["id"] == a["id"])
    assert row["repeat"] == "every" and row["cooldown"] == 5 and abs(row["expires"] - exp) < 1 and row["channels"] == ["app", "browser"]
    sid = f"user{uid}"
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 2490.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 2501.0}})               # fires; 'every' keeps it active
    row = next(x for x in u.get("/api/alerts").json() if x["id"] == a["id"])
    assert row["status"] == "active" and row["last_trigger"]
    u.put(f"/api/alerts/{a['id']}", json={"status": "paused"}, headers=H)
    u.put(f"/api/alerts/{a['id']}", json={"status": "active"}, headers=H)  # re-arm clears the last trigger (no stale cooldown)
    assert next(x for x in u.get("/api/alerts").json() if x["id"] == a["id"])["last_trigger"] is None


def test_no_login_mode_opens_local_owner(env, monkeypatch):
    from server import config
    monkeypatch.setattr(config, "NO_LOGIN", True)
    c = TestClient(app)                                  # no cookie, never signed in
    me = c.get("/api/auth/me").json()
    assert me["user"] and me["user"]["role"] == "admin" and me["no_login"] is True
    assert c.get("/api/instruments/status").status_code == 200
    assert c.post("/api/docs/layout", json={"name": "x", "data": {}}).status_code == 403   # CSRF header still required
