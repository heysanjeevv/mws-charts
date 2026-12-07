"""Tick recorder (server/ticks.py): synthetic NSE ticks -> recorded -> seconds candles from /api/history; retention;
stale snapshots skipped; Binance never recorded. No network."""
import datetime as dt

import pytest
from fastapi.testclient import TestClient

from server import registry, ticks
from server.main import app

H = {"X-Requested-With": "mws"}
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
KEY = "NSE:99999"


def _t(day, hh, mm, ss=0.0):
    return dt.datetime(2026, 11, day, hh, mm, 0, tzinfo=IST).timestamp() + ss


def _feed(key, day, n=40, vol0=1000):
    """n ticks, one every 0.5 s from 10:00:00 IST: price walks 100.0, 100.5, 100.0, ... ; cumulative volume +10 each."""
    out = []
    for i in range(n):
        t = _t(day, 10, 0, i * 0.5)
        p = 100.0 + (0.5 if i % 2 else 0.0) + (i // 10)
        ticks.add(key, t, p, vol0 + 10 * i, rx=t + 0.2)
        out.append((t, p, vol0 + 10 * i))
    ticks.flush()
    return out


def test_bars_from_ticks_buckets_and_volume():
    rows = [(1000_000, 10.0, 100), (1001_000, 11.0, 105), (1004_900, 9.0, 120), (1005_000, 10.5, 130), (1009_999, 10.2, 90)]
    bars = ticks.bars_from_ticks(rows, 5)
    assert bars == [[1000, 10.0, 11.0, 9.0, 9.0, 20], [1005, 10.5, 10.5, 10.2, 10.2, 10]]   # counter reset (90 < 130) adds 0


def test_record_and_history_5s():
    src = _feed(KEY, 23)
    h = ticks.history(KEY, 5, _t(23, 10, 0), _t(23, 10, 0, 30))
    assert h["recorded_since"] == pytest.approx(src[0][0], abs=0.01)
    assert h["source"].startswith("Seconds history recorded from live ticks since 23 Nov 2026 10:00")
    b = h["bars"]
    assert [x[0] for x in b] == [int(_t(23, 10, 0, s)) for s in range(0, 20, 5)]   # 40 ticks x 0.5 s = 20 s = 4 bars
    assert all(x[0] % 5 == 0 for x in b)
    first = b[0]
    assert first[1] == 100.0 and first[2] == 100.5 and first[3] == 100.0 and first[4] == 100.5   # o h l c of ticks 0..9
    assert first[5] == 90                                                                         # 9 deltas of 10
    assert sum(x[5] for x in b) == 10 * 39
    one = ticks.history(KEY, 1, _t(23, 10, 0), _t(23, 10, 0, 30))["bars"]
    assert len(one) == 20 and one[1][0] - one[0][0] == 1


def test_default_range_and_info():
    h = ticks.history(KEY, 10, None, _t(23, 12, 0))
    assert len(h["bars"]) == 2 and h["bars"][0][0] == int(_t(23, 10, 0))
    inf = ticks.info(KEY)
    assert inf["since"] is not None and inf["last"] >= inf["since"]
    empty = ticks.history("NSE:424242", 5, None, None)
    assert empty["bars"] == [] and empty["recorded_since"] is None


def test_stale_and_binance_skipped():
    before = ticks.health()["written"]
    ticks.add("NSE:777", _t(24, 10, 0), 50.0, 1, rx=_t(24, 10, 10))      # exchange time 10 min old: stale snapshot
    ticks.add("BINANCE:BTCUSDT", _t(24, 10, 0), 50000.0, 1, rx=_t(24, 10, 0))
    ticks.add("NSE:777", _t(24, 10, 0), float("nan"), 1, rx=_t(24, 10, 0))
    ticks.flush()
    assert ticks.health()["written"] == before
    assert ticks.info("NSE:777")["since"] is None


def test_batch_listener_dedupes_and_writes_at_most_once_a_second():
    t = _t(25, 11, 0)
    ticks.STATE["last_write"] = 0
    ticks.on_batch("mt5", {"MT5:XAUUSD": {"ltp": 2400.5, "t": t, "cvol": 3, "rx": t}})
    assert ticks.info("MT5:XAUUSD")["since"] == pytest.approx(t, abs=0.01)
    ticks.on_batch("mt5", {"MT5:XAUUSD": {"ltp": 2400.5, "t": t, "cvol": 3, "rx": t}})     # same tick again: not recorded
    ticks.add("MT5:XAUUSD", t + 1, 2401.0, 4, rx=t + 1)
    ticks.flush_if_due(now=ticks.STATE["last_write"] + 0.3)                                 # < 1 s since the last write
    assert ticks.health()["pending"] == 1
    ticks.flush()
    bars = ticks.history("MT5:XAUUSD", 1, t - 1, t + 5)["bars"]
    assert [b[4] for b in bars] == [2400.5, 2401.0]


def test_retention_keeps_latest_trading_days():
    for d in (2, 3, 4):
        ticks.add("NSE:555", _t(d, 10, 0), 10.0 + d, 1, rx=_t(d, 10, 0))
    ticks.flush()
    c = ticks._conn()
    n_days = c.execute("SELECT COUNT(*) FROM tick_days").fetchone()[0]
    removed = ticks.prune(c, keep=n_days - 1)            # drop the oldest recorded day (2 Nov)
    assert removed == 1
    assert ticks.info("NSE:555")["since"] == pytest.approx(_t(3, 10, 0), abs=0.01)


def test_api_history_seconds_from_recorded_ticks(monkeypatch):
    monkeypatch.setattr(registry, "provider_for", lambda u, k: object())   # no Angel One in tests
    with TestClient(app) as c:
        r = c.post("/api/auth/register", json={"email": "ticks@test.local", "password": "password123"}, headers=H)
        assert r.status_code == 200, r.text
        j = c.get(f"/api/history?key={KEY}&tf=5s&start={int(_t(23, 10, 0))}&end={int(_t(23, 10, 1))}").json()
        assert len(j["bars"]) == 4 and "recorded from live ticks" in j["source"]
        assert c.get(f"/api/ticks/info?key={KEY}").json()["since"] is not None
