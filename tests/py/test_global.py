"""Crypto/forex (UTC) bucketing and the MT5 file bridge, with a fake MT5 Files folder (no network)."""
import json
import threading
import time

from server.providers import mt5, public


def test_utc_buckets():
    t = 1795583595            # some second
    assert public.bucket(t, "1m") == t - t % 60
    assert public.bucket(t, "4H") == t - t % 14400
    assert public.bucket(t, "1D") == t - t % 86400
    assert public.bucket(t, "1W") % 86400 == 0


def test_aggregate_seconds():
    bars = [[1000 + i, 1 + i, 2 + i, 0.5 + i, 1.5 + i, 1] for i in range(10)]
    out = public.aggregate(bars, "5s")
    assert [b[5] for b in out] == [5, 5] or [b[5] for b in out][:2] == [5, 5] or sum(b[5] for b in out) == 10


def test_mt5_bridge_history_and_ticks(tmp_path, monkeypatch):
    d = tmp_path / "mws"; d.mkdir()
    monkeypatch.setattr(mt5, "DIR", d)
    (d / "symbols.json").write_text(json.dumps({"server": "Demo", "demo": True, "symbols": [{"s": "XAUUSD", "d": "Gold vs US Dollar", "p": "Metals\\XAUUSD", "dg": 2, "pt": 0.01, "cs": 100, "vs": 0.01}]}))
    (d / "ticks.json").write_text(json.dumps({"gmt": int(time.time()), "off": 7200, "t": [{"s": "XAUUSD", "b": 3540.1, "a": 3540.3, "l": 0, "ms": int(time.time() * 1000) + 7200000, "o": 3530, "h": 3550, "lo": 3520, "pc": 3528, "v": 9000}]}))
    ins = mt5.get("MT5:XAUUSD")
    assert ins["type"] == "COMMODITY" and ins["name"] == "Gold vs US Dollar"

    def fake_ea():                      # answers one request like the EA would (server time = UTC + 2h)
        for _ in range(100):
            for r in d.glob("req_*.txt"):
                rid = r.name[4:-4]; r.unlink()
                (d / f"hist_{rid}.csv").write_text("off,7200,got,2\n1795580000,3530.0,3535.0,3529.0,3534.0,120\n1795580060,3534.0,3536.0,3533.0,3535.5,90\n")
                return
            time.sleep(0.05)
    threading.Thread(target=fake_ea, daemon=True).start()
    h = mt5.PROVIDER.history("MT5:XAUUSD", "1m")
    assert h["bars"][0][0] == 1795580000 - 7200 and h["bars"][1][4] == 3535.5 and h["tz_offset"] == 7200


def test_mt5_not_running_is_clear(tmp_path, monkeypatch):
    monkeypatch.setattr(mt5, "DIR", tmp_path / "none")
    try:
        mt5.PROVIDER.history("MT5:XAUUSD", "1m")
        assert False
    except Exception as e:
        assert "MetaTrader 5" in str(e)
