"""Unit tests: timeframes, charges, WebSocket 2.0 packet decoding, indicators (server), rate limiter, totp."""
import datetime as dt
import struct
import time

import numpy as np
import pytest

from server import charges, ta
from server import timeframes as TF
from server.providers.angel import client as C
from server.providers.angel import stream as S

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def ist(y, mo, d, h=0, mi=0):
    return int(dt.datetime(y, mo, d, h, mi, tzinfo=IST).timestamp())


# ---------------------------------------------------------------- timeframes
def test_session_anchored_buckets():
    assert TF.bucket(ist(2026, 11, 23, 9, 15), "4H") == ist(2026, 11, 23, 9, 15)
    assert TF.bucket(ist(2026, 11, 23, 13, 14), "4H") == ist(2026, 11, 23, 9, 15)
    assert TF.bucket(ist(2026, 11, 23, 13, 15), "4H") == ist(2026, 11, 23, 13, 15)
    assert TF.bucket(ist(2026, 11, 23, 10, 44), "45m") == ist(2026, 11, 23, 10, 0)
    assert TF.bucket(ist(2026, 11, 23, 9, 20), "1H", "MCX") == ist(2026, 11, 23, 9, 0)


def test_week_month_buckets():
    assert TF.bucket(ist(2026, 11, 26, 9, 15), "1W") == ist(2026, 11, 23)      # Monday
    assert TF.bucket(ist(2026, 11, 26), "1M") == ist(2026, 11, 1)
    assert TF.bucket(ist(2026, 11, 26), "3M") == ist(2026, 10, 1)              # Oct-Dec quarter
    assert TF.bucket(ist(2026, 11, 26), "12M") == ist(2026, 1, 1)


def test_aggregate_ohlcv():
    bars = [[ist(2026, 11, 23, 9, 15 + i), 100 + i, 101 + i, 99 + i, 100.5 + i, 10] for i in range(6)]
    out = TF.aggregate(bars, "3m")
    assert len(out) == 2
    t, o, h, l, c, v = out[0]
    assert (t, o, h, l, c, v) == (ist(2026, 11, 23, 9, 15), 100, 103, 99, 102.5, 30)


def test_multi_day_groups_trading_days():
    bars = [[ist(2026, 11, d), 1, 2, 0.5, 1.5, 1] for d in (17, 18, 19, 20, 23)]
    out = TF.aggregate(bars, "2D")
    assert [x[5] for x in out] == [2, 2, 1]


def test_base_for():
    assert TF.base_for("1m") == ("1m", False)
    assert TF.base_for("20m") == ("10m", True)
    assert TF.base_for("45m") == ("15m", True)
    assert TF.base_for("4H") == ("1H", True)
    assert TF.base_for("1W") == ("1D", True)
    assert TF.base_for("5s") == (None, True)
    with pytest.raises(ValueError):
        TF.parse("7x")


# ---------------------------------------------------------------- charges
def test_equity_intraday_charges():
    r = charges.round_trip(100, 1000, 1010, "EQ_INTRADAY")
    # brokerage capped at 20/leg (0.03% of 1 lakh = 30)
    assert r["buy"]["brokerage"] == 20 and r["sell"]["brokerage"] == 20
    assert r["sell"]["stt"] == round(101000 * 0.00025, 2)
    assert r["buy"]["stamp"] == round(100000 * 0.00003, 2) and r["sell"]["stamp"] == 0
    assert r["gross"] == 1000 and r["net"] == round(1000 - r["charges"], 2)


def test_delivery_and_options():
    d = charges.leg("SELL", 10, 500, "EQ_DELIVERY")
    assert d["stt"] == 5.0 and d["dp"] == 15.93
    o = charges.leg("BUY", 75, 100, "OPT")
    assert o["brokerage"] == 20 and o["stt"] == 0


# ---------------------------------------------------------------- websocket 2.0 decoding (layout from the official doc)
def _packet(mode, exch, token, seq, ts_ms, ltp_paise, extra=b""):
    b = struct.pack("<bb", mode, exch) + token.encode().ljust(25, b"\x00") + struct.pack("<qqq", seq, ts_ms, ltp_paise)
    return b + extra


def test_parse_ltp_packet():
    p = _packet(1, 1, "2885", 7, 1795400000000, 135100)
    assert len(p) == 51
    t = S.parse(p)
    assert t["key"] == "NSE:2885" and t["ltp"] == 1351.0 and t["t"] == 1795400000 and t["seq"] == 7


def test_parse_quote_and_snap_packet():
    quote = struct.pack("<qqq", 5, 135050, 1000) + struct.pack("<dd", 1500.0, 900.0) + struct.pack("<qqqq", 134000, 136000, 133000, 137700)
    p = _packet(2, 1, "2885", 1, 1795400000000, 135100, quote)
    assert len(p) == 123
    t = S.parse(p)
    assert t["vol"] == 1000 and t["open"] == 1340.0 and t["close"] == 1377.0 and t["atp"] == 1350.5 and t["tbq"] == 1500.0
    snap = struct.pack("<qqd", 1795400000000, 12345, 0.0)
    for k in range(5):
        snap += struct.pack("<hqqh", 1, 100 + k, 135000 - k * 5, 3)
    for k in range(5):
        snap += struct.pack("<hqqh", 0, 200 + k, 135100 + k * 5, 4)
    snap += struct.pack("<qqqq", 150000, 120000, 160000, 110000)
    p3 = _packet(3, 2, "43219", 1, 1795400000000, 135100, quote + snap)
    assert len(p3) == 379
    t3 = S.parse(p3)
    assert t3["key"] == "NFO:43219" and t3["oi"] == 12345
    assert t3["depth"]["buy"][0] == {"price": 1350.0, "qty": 100, "orders": 3}
    assert t3["depth"]["sell"][4]["price"] == 1351.2
    assert (t3["uc"], t3["lc"], t3["h52"], t3["l52"]) == (1500.0, 1200.0, 1600.0, 1100.0)


def test_stream_drops_out_of_order_and_duplicates():
    s = S.Stream(session=None)
    s._on_message(None, _packet(1, 1, "2885", 10, 1795400010000, 135100))
    s._on_message(None, _packet(1, 1, "2885", 10, 1795400010000, 135100))   # duplicate
    s._on_message(None, _packet(1, 1, "2885", 9, 1795400000000, 135000))    # 10 s older
    assert s.status["ticks"] == 1 and s.status["dropped_dupe"] == 1 and s.status["dropped_old"] == 1
    assert s.last["NSE:2885"]["ltp"] == 1351.0


def test_subscription_limit():
    s = S.Stream(session=None)
    s.subs = {f"NSE:{i}": 2 for i in range(S.MAX_SUBS)}
    s.subscribe(["NSE:999999"])
    assert "NSE:999999" not in s.subs and s.status["failed_subs"]


# ---------------------------------------------------------------- server indicators + rules
def _bars(n=300, seed=1):
    rng = np.random.default_rng(seed)
    c = 100 + np.cumsum(rng.normal(0, 1, n))
    t0 = ist(2026, 1, 1, 9, 15)
    return [[t0 + i * 300, c[i] - 0.2, c[i] + 1, c[i] - 1, c[i], 1000 + i] for i in range(n)]


def test_rsi_matches_wilder_reference():
    c = np.array([44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28])
    r = ta.rsi(c, 14)
    assert np.isnan(r[13]) and abs(r[14] - 70.464) < 0.01


def test_rule_crosses_and_no_lookahead():
    bars = _bars()
    rule = {"all": [{"left": {"ind": "ema", "params": {"length": 9}}, "op": "crosses_above", "right": {"ind": "ema", "params": {"length": 21}}},
                    {"left": {"ind": "rsi", "params": {"length": 14}}, "op": ">", "right": 40}]}
    full = ta.eval_cond(rule, bars)
    for k in (60, 150, 299):
        part = ta.eval_cond(rule, bars[:k])
        assert (part == full[:k]).all()
    assert full.dtype == bool


def test_supertrend_direction_values():
    st, d = ta.supertrend([b[2] for b in _bars()], [b[3] for b in _bars()], [b[4] for b in _bars()])
    assert set(np.unique(d[20:])) <= {1.0, -1.0}


# ---------------------------------------------------------------- client utilities
def test_totp_known_vector():
    # RFC 6238 SHA1 test secret "12345678901234567890" (base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ) at t=59 -> 94287082 (8 digits) -> 287082
    assert C.totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", at=59) == "287082"


def test_rate_limiter_blocks_over_limit():
    rl = C.RateLimiter()
    path = C.P_CANDLES                    # 1 per second
    t0 = time.time()
    rl.acquire(path)
    rl.acquire(path)
    assert time.time() - t0 >= 0.85
    assert rl.usage()[path]["last_min"] == 2


def test_scrub_removes_tokens():
    assert "<token>" in C._scrub("bad token eyJhbGciOiJIUzUxMiJ9.eyJ1c2VybmFtZSI6IkExMjMifQ.abcdefghijklmnop")


def test_screener_forming_bar_only_when_traded_today():
    from server import screener
    today = dt.datetime.now(IST).strftime("%d-%b-%Y")
    assert screener.traded_today({"trade_time": today + " 15:29:59"})
    assert not screener.traded_today({"trade_time": "23-Nov-2026 15:29:59"} if today != "23-Nov-2026" else {"trade_time": "22-Nov-2026 10:00:00"})
    assert not screener.traded_today({})
