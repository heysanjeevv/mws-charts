"""Trend-line alerts: value interpolated in trading time, validation, a crossing fires exactly once."""
import calendar

import pytest
from fastapi.testclient import TestClient

from server import alerts, db
from server.main import app
from server.providers.angel import instruments as I

H = {"X-Requested-With": "mws"}
RELIANCE = {"key": "NSE:2885", "exch": "NSE", "token": "2885", "symbol": "RELIANCE-EQ", "name": "RELIANCE", "type": "EQ",
            "expiry": None, "strike": None, "option": None, "lot": 1, "tick": 0.1, "itype": "", "display": "RELIANCE"}


def ist(y, mo, d, h, mi):
    """epoch seconds for an IST wall-clock time"""
    return calendar.timegm((y, mo, d, h, mi, 0)) - 19800


@pytest.fixture(scope="module")
def env():
    I.LIST[:] = [RELIANCE]
    I.BY_KEY.clear()
    I.BY_KEY.update({x["key"]: x for x in I.LIST})
    db.init()                  # no lifespan here (starting the app twice in one session hangs on shutdown)
    yield TestClient(app)
    # leave the shared test DB as found: other modules expect the first account they register to become admin
    ids = [r["id"] for r in db.q("SELECT id FROM users WHERE email LIKE 'line-%@test.local'")]
    tables = [r["name"] for r in db.q("SELECT name FROM sqlite_master WHERE type='table'")
              if any(c["name"] == "user_id" for c in db.q(f"PRAGMA table_info({r['name']})"))]
    for uid in ids:
        for t in tables:
            db.run(f"DELETE FROM {t} WHERE user_id=?", (uid,))
        db.run("DELETE FROM users WHERE id=?", (uid,))


def test_trading_minute_interpolation_across_overnight_gap():
    # Tue 24 Nov 2026 15:00 -> Wed 25 Nov 10:00 IST: 30 + 45 = 75 trading minutes, the night counts for nothing
    t1, t2 = ist(2026, 11, 24, 15, 0), ist(2026, 11, 25, 10, 0)
    p = {"t1": t1, "p1": 100.0, "t2": t2, "p2": 175.0}
    assert alerts.line_value(p, "NSE", ist(2026, 11, 24, 15, 30)) == pytest.approx(130.0)   # session close
    assert alerts.line_value(p, "NSE", ist(2026, 11, 24, 22, 0)) == pytest.approx(130.0)    # overnight: flat
    assert alerts.line_value(p, "NSE", ist(2026, 11, 25, 9, 15)) == pytest.approx(130.0)    # next open
    assert alerts.line_value(p, "NSE", ist(2026, 11, 25, 9, 45)) == pytest.approx(160.0)
    # plain seconds for 24x7 markets: the 19 hours in between are linear
    assert alerts.line_value(p, "BINANCE", ist(2026, 11, 24, 22, 0)) == pytest.approx(100 + 75 * 7 / 19)


def test_weekend_and_extensions():
    # Fri 27 Nov 15:00 -> Mon 30 Nov 10:00: same 75 trading minutes as an overnight gap
    t1, t2 = ist(2026, 11, 27, 15, 0), ist(2026, 11, 30, 10, 0)
    p = {"t1": t1, "p1": 100.0, "t2": t2, "p2": 175.0}
    assert alerts.line_value(p, "NSE", ist(2026, 11, 28, 12, 0)) == pytest.approx(130.0)    # Saturday
    later = ist(2026, 11, 30, 11, 0)
    assert alerts.line_value(p, "NSE", later) is None                                      # past the segment
    assert alerts.line_value({**p, "extend_right": True}, "NSE", later) == pytest.approx(235.0)
    assert alerts.line_value(p, "NSE", ist(2026, 11, 27, 14, 0)) is None
    assert alerts.line_value({**p, "extend_left": True}, "NSE", ist(2026, 11, 27, 14, 0)) == pytest.approx(40.0)
    # points given right-to-left mean the same line
    q = {"t1": t2, "p1": 175.0, "t2": t1, "p2": 100.0}
    assert alerts.line_value(q, "NSE", ist(2026, 11, 30, 9, 45)) == pytest.approx(160.0)


def test_line_alert_validation(env):
    u = TestClient(app)
    assert u.post("/api/auth/register", json={"email": "line-v@test.local", "password": "password123"}, headers=H).status_code == 200
    bad = [{}, {"t1": 1, "p1": 1, "t2": 1, "p2": 2}, {"t1": 1, "p1": 1, "t2": 100, "p2": 2, "op": "above"}, {"t1": "x", "p1": 1, "t2": 100, "p2": 2}]
    for prm in bad:
        assert u.post("/api/alerts", json={"kind": "line", "key": "NSE:2885", "params": prm}, headers=H).status_code == 400, prm
    ok = u.post("/api/alerts", json={"kind": "line", "key": "NSE:2885", "params": {"t1": 1, "p1": 1, "t2": 100, "p2": 2, "extend_right": 1}}, headers=H)
    assert ok.status_code == 200
    row = next(x for x in u.get("/api/alerts").json() if x["id"] == ok.json()["id"])
    assert row["params"]["op"] == "cross" and row["params"]["extend_right"] is True


def test_line_crossing_fires_once(env, monkeypatch):
    u = TestClient(app)
    assert u.post("/api/auth/register", json={"email": "line-f@test.local", "password": "password123"}, headers=H).status_code == 200
    uid = u.get("/api/auth/me").json()["user"]["id"]
    t1, t2 = ist(2026, 11, 24, 15, 0), ist(2026, 11, 25, 10, 0)
    a = u.post("/api/alerts", json={"kind": "line", "key": "NSE:2885",
                                     "params": {"t1": t1, "p1": 100, "t2": t2, "p2": 175, "extend_right": True, "op": "cross_up"}}, headers=H).json()
    sid = f"user{uid}"
    events = lambda: [e for e in u.get("/api/alerts/events").json() if e["alert_id"] == a["id"]]
    monkeypatch.setattr(alerts, "_now", lambda: ist(2026, 11, 25, 9, 45))   # line at 160
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 150.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 159.0}})
    assert not events()
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 161.0}})                       # crosses up through 160
    assert len(events()) == 1 and "trend line" in events()[0]["message"]
    monkeypatch.setattr(alerts, "_now", lambda: ist(2026, 11, 25, 9, 46))   # line at 161: below, then above again
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 155.0}})
    alerts.on_ticks(sid, {"NSE:2885": {"ltp": 170.0}})
    assert len(events()) == 1
    assert next(x for x in u.get("/api/alerts").json() if x["id"] == a["id"])["status"] == "triggered"


def test_line_outside_segment_does_not_fire(env, monkeypatch):
    u = TestClient(app)
    assert u.post("/api/auth/register", json={"email": "line-o@test.local", "password": "password123"}, headers=H).status_code == 200
    uid = u.get("/api/auth/me").json()["user"]["id"]
    t1, t2 = ist(2026, 11, 24, 15, 0), ist(2026, 11, 25, 10, 0)
    a = u.post("/api/alerts", json={"kind": "line", "key": "NSE:2885", "params": {"t1": t1, "p1": 100, "t2": t2, "p2": 175}}, headers=H).json()
    monkeypatch.setattr(alerts, "_now", lambda: ist(2026, 11, 25, 11, 0))   # after the segment, not extended
    alerts.on_ticks(f"user{uid}", {"NSE:2885": {"ltp": 100.0}})
    alerts.on_ticks(f"user{uid}", {"NSE:2885": {"ltp": 300.0}})
    assert not [e for e in u.get("/api/alerts/events").json() if e["alert_id"] == a["id"]]
