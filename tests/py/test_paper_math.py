"""Paper-trading maths: average price, partial closes, reversals, charges per leg, balance/equity, margin and
buying power, lot/tick rules, limit/stop fill prices, bracket OCO, MIS square-off, account statistics."""
import datetime as dt
import time

import pytest
from fastapi import HTTPException

from server import charges, db, hub, paper
from server.providers.angel import instruments as I

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
SBIN = {"key": "NSE:3045", "exch": "NSE", "token": "3045", "symbol": "SBIN-EQ", "name": "SBIN", "type": "EQ", "expiry": None,
        "strike": None, "option": None, "lot": 1, "tick": 0.05, "itype": "", "display": "SBIN"}
NIFTYFUT = {**SBIN, "key": "NFO:7001", "exch": "NFO", "token": "7001", "symbol": "NIFTY30DEC26FUT", "name": "NIFTY", "type": "FUT",
            "lot": 75, "tick": 0.1, "display": "NIFTY DEC FUT"}
NIFTYCE = {**NIFTYFUT, "key": "NFO:7002", "token": "7002", "symbol": "NIFTY30DEC2626000CE", "type": "OPT", "strike": 26000.0,
           "option": "CE", "tick": 0.05, "display": "NIFTY 26000 CE"}
BTC = {"key": "BINANCE:BTCUSDT", "exch": "BINANCE", "token": "BTCUSDT", "symbol": "BTCUSDT", "display": "BTCUSDT", "name": "BTC / USDT",
       "type": "CRYPTO", "expiry": None, "strike": None, "option": None, "lot": 1, "step": 0.00001, "tick": 0.01}
XAU = {"key": "MT5:XAUUSD", "exch": "MT5", "token": "XAUUSD", "symbol": "XAUUSD", "display": "XAUUSD", "name": "Gold", "type": "COMMODITY",
       "expiry": None, "strike": None, "option": None, "lot": 1, "step": 0.01, "tick": 0.01, "contract": 100}
_uid = [5000]


@pytest.fixture()
def user(monkeypatch):
    db.init()
    for x in (SBIN, NIFTYFUT, NIFTYCE, BTC, XAU):
        I.BY_KEY[x["key"]] = x
        if x not in I.LIST:
            I.LIST.append(x)
    monkeypatch.setattr(paper, "market_open", lambda exch, now=None: True)
    monkeypatch.setattr(paper, "_cutoff_ts", lambda exch, ts: ts + 10 ** 9)      # no square-off unless a test asks
    monkeypatch.setattr(hub, "push_user", lambda uid, msg: None)
    monkeypatch.setattr(hub, "want", lambda *a, **k: None)
    _uid[0] += 1
    return {"id": _uid[0], "email": f"p{_uid[0]}@t", "role": "user"}


class _S:
    def __init__(self):
        self.last = {}


def price(key, ltp):
    sid = hub.sid_for_key("platform", key)
    hub.STREAMS.setdefault(sid, _S()).last[key] = {"ltp": ltp, "t": time.time()}


def buy(u, key, qty, otype="MARKET", **kw):
    return paper.place(u, {"key": key, "side": "BUY", "qty": qty, "otype": otype, **kw})


def sell(u, key, qty, otype="MARKET", **kw):
    return paper.place(u, {"key": key, "side": "SELL", "qty": qty, "otype": otype, **kw})


def pos_of(u, key):
    return next(p for p in paper.positions(u["id"]) if p["key"] == key)


def fills(u):
    return db.q("SELECT * FROM paper_fills WHERE user_id=? ORDER BY id", (u["id"],))


# ---------------------------------------------------------------- pure book keeping
def test_apply_fill_average_partial_and_reversal():
    p = paper.new_pos("X")
    paper.apply_fill(p, "BUY", 10, 100, 2.0, 1, 1)
    paper.apply_fill(p, "BUY", 30, 120, 6.0, 1, 2)
    assert p["qty"] == 40 and p["avg"] == pytest.approx(115.0)             # (10*100 + 30*120) / 40
    tr = paper.apply_fill(p, "SELL", 10, 130, 1.0, 1, 3)                    # partial close
    assert tr[0]["gross"] == pytest.approx(150.0) and p["qty"] == 30 and p["avg"] == pytest.approx(115.0)
    assert tr[0]["charges"] == pytest.approx(8.0 * 10 / 40 + 1.0)          # entry charges pro-rata + exit leg
    tr = paper.apply_fill(p, "SELL", 50, 110, 5.0, 1, 4)                     # reversal: close 30, open short 20
    assert tr[0]["qty"] == 30 and tr[0]["gross"] == pytest.approx(-150.0)
    assert p["qty"] == -20 and p["avg"] == 110 and p["open_charges"] == pytest.approx(2.0)
    assert p["realized"] == pytest.approx(0.0)
    tr = paper.apply_fill(p, "BUY", 20, 100, 1.0, 1, 5)                      # short covered lower: profit
    assert tr[0]["side"] == "SHORT" and tr[0]["gross"] == pytest.approx(200.0) and p["qty"] == 0


def test_stats_profit_factor_drawdown():
    tr = [{"net": 100, "exit_ts": 1}, {"net": -50, "exit_ts": 2}, {"net": -30, "exit_ts": 3}, {"net": 200, "exit_ts": 4}]
    s = paper.stats(tr, 1000)
    assert s["win_rate"] == 50.0 and s["profit_factor"] == pytest.approx(300 / 80, rel=1e-3)
    assert s["max_drawdown"] == -80 and s["max_drawdown_pct"] == pytest.approx(-80 / 1100 * 100, rel=1e-3)


# ---------------------------------------------------------------- equity intraday end-to-end
def test_equity_mis_round_trip_balance_equity(user):
    price("NSE:3045", 800.0)
    o = buy(user, "NSE:3045", 100, product="MIS")
    fill_px = round(round(800 * (1 + paper.SLIPPAGE) / 0.05) * 0.05, 2)
    assert o["status"] == "FILLED" and o["fill_price"] == pytest.approx(fill_px)
    c1 = charges.leg("BUY", 100, fill_px, "EQ_INTRADAY")["total"]
    assert fills(user)[0]["charges"] == pytest.approx(c1, abs=1e-3)
    price("NSE:3045", 810.0)
    s = paper.summary(user["id"])
    assert s["unrealized"] == pytest.approx((810 - fill_px) * 100, abs=0.01)
    assert s["balance"] == pytest.approx(1_000_000 - c1, abs=0.01)
    assert s["equity"] == pytest.approx(s["balance"] + s["unrealized"], abs=0.01)
    assert s["margin_used"] == pytest.approx(0.2 * 100 * 810, abs=0.01)     # MIS 5x
    assert s["available"] == pytest.approx(s["equity"] - s["margin_used"], abs=0.01)
    o = sell(user, "NSE:3045", 100, product="MIS")
    sp = o["fill_price"]
    c2 = charges.leg("SELL", 100, sp, "EQ_INTRADAY")["total"]
    s = paper.summary(user["id"])
    assert s["realized"] == pytest.approx((sp - fill_px) * 100, abs=0.01)
    assert s["charges"] == pytest.approx(c1 + c2, abs=0.01)
    assert s["balance"] == pytest.approx(1_000_000 + s["realized"] - c1 - c2, abs=0.01) and s["unrealized"] == 0
    tr = paper.trades(user["id"])
    assert len(tr) == 1 and tr[0]["net"] == pytest.approx(s["realized"] - c1 - c2, abs=0.01)


def test_buying_power_rejects_and_cnc_short_blocked(user):
    price("NSE:3045", 800.0)
    o = buy(user, "NSE:3045", 1300, product="CNC")                          # 10.4 lakh > 10 lakh capital
    assert o["status"] == "REJECTED" and "Insufficient funds" in o["reject_reason"]
    o = buy(user, "NSE:3045", 1300, product="MIS")                          # 20% margin = 2.08 lakh: fine
    assert o["status"] == "FILLED"
    o = sell(user, "NSE:3045", 5, product="CNC", otype="LIMIT", price=900.0)
    assert o["status"] in ("OPEN", "FILLED")                                # reduces the long: allowed
    u2 = {**user, "id": user["id"] + 100000}
    o = sell(u2, "NSE:3045", 5, product="CNC")
    assert o["status"] == "REJECTED" and "CNC" in o["reject_reason"]


def test_lot_and_tick_rules(user):
    with pytest.raises(HTTPException):
        paper.validate({"key": "NFO:7001", "side": "BUY", "qty": 50, "otype": "MARKET"})
    with pytest.raises(HTTPException):
        paper.validate({"key": "NSE:3045", "side": "BUY", "qty": 1, "otype": "LIMIT", "price": 800.03})
    o = {"key": "BINANCE:BTCUSDT", "side": "BUY", "qty": 0.0123456, "otype": "LIMIT", "price": 90000.004}
    paper.validate(o)
    assert o["qty"] == pytest.approx(0.01235) and o["price"] == pytest.approx(90000.0)


def test_futures_margin_and_charges(user):
    price("NFO:7001", 26000.0)
    o = buy(user, "NFO:7001", 75, product="NRML")
    assert o["status"] == "FILLED"
    p = pos_of(user, "NFO:7001")
    assert p["margin"] == pytest.approx(0.12 * 75 * 26000, abs=0.01)         # index futures SPAN approx
    assert fills(user)[0]["charges"] == pytest.approx(charges.leg("BUY", 75, o["fill_price"], "FUT")["total"], abs=1e-3)
    price("NFO:7002", 120.0)
    o = sell(user, "NFO:7002", 75, product="NRML")                           # short option: strike-based estimate
    assert o["status"] == "FILLED" and pos_of(user, "NFO:7002")["margin"] == pytest.approx(0.12 * 75 * 26000, abs=0.01)


def test_limit_fill_prices_cross_vs_gap(user):
    price("NSE:3045", 800.0)
    o = buy(user, "NSE:3045", 10, "LIMIT", price=790.0)
    assert o["status"] == "OPEN"
    paper.on_price(user["id"], "NSE:3045", 789.0)                            # traded down through the resting limit
    assert paper.order(user["id"], o["id"])["fill_price"] == 790.0
    o = buy(user, "NSE:3045", 10, "LIMIT", price=780.0)
    paper._last.pop((user["id"], "NSE:3045"), None)                          # e.g. next session's first tick
    paper.on_price(user["id"], "NSE:3045", 770.0)                            # gap below the limit -> better price
    assert paper.order(user["id"], o["id"])["fill_price"] == 770.0
    o = buy(user, "NSE:3045", 10, "LIMIT", price=900.0)                      # marketable limit -> current price
    assert o["status"] == "FILLED" and o["fill_price"] == 800.0


def test_stop_orders_side_check_and_trigger(user):
    price("NSE:3045", 800.0)
    o = buy(user, "NSE:3045", 10, "SL-M", trigger=790.0)                    # buy stop below market: rejected
    assert o["status"] == "REJECTED" and "above" in o["reject_reason"]
    o = buy(user, "NSE:3045", 10, "STOP", trigger=810.0)
    assert o["status"] == "OPEN" and o["otype"] == "SL-M"
    paper.on_price(user["id"], "NSE:3045", 805.0)
    assert paper.order(user["id"], o["id"])["status"] == "OPEN"
    paper.on_price(user["id"], "NSE:3045", 811.0)
    f = paper.order(user["id"], o["id"])
    assert f["status"] == "FILLED" and f["fill_price"] == pytest.approx(round(811 * (1 + paper.SLIPPAGE) / 0.05) * 0.05)


def test_bracket_oco_reduce_only_and_position_brackets(user):
    price("NSE:3045", 800.0)
    o = buy(user, "NSE:3045", 10, sl=780.0, tp=840.0)
    with pytest.raises(HTTPException):
        paper._check_brackets({"side": "BUY", "sl": 820.0}, 800.0)
    kids = db.q("SELECT * FROM paper_orders WHERE parent_id=?", (o["id"],))
    assert {k["otype"] for k in kids} == {"SL-M", "LIMIT"} and all(k["qty"] == 10 for k in kids)
    sell(user, "NSE:3045", 4)                                                 # partial manual close: exits shrink to 6
    kids = db.q("SELECT * FROM paper_orders WHERE parent_id=? AND status='OPEN'", (o["id"],))
    assert all(k["qty"] == 6 for k in kids)
    paper.on_price(user["id"], "NSE:3045", 779.0)                            # SL hit
    st = {k["otype"]: k["status"] for k in db.q("SELECT * FROM paper_orders WHERE parent_id=?", (o["id"],))}
    assert st == {"SL-M": "FILLED", "LIMIT": "CANCELLED"}
    assert pos_of(user, "NSE:3045")["qty"] == 0
    # position-level brackets (drag TP/SL out of the position line)
    price("NSE:3045", 800.0)
    buy(user, "NSE:3045", 5)
    with pytest.raises(HTTPException):
        paper.set_brackets(user["id"], "NSE:3045", {"sl": 805.0})            # SL above price for a long
    ks = paper.set_brackets(user["id"], "NSE:3045", {"sl": 790.0, "tp": 830.0})
    assert sorted((k["otype"], k["qty"]) for k in ks) == [("LIMIT", 5), ("SL-M", 5)]
    ks = paper.set_brackets(user["id"], "NSE:3045", {"tp": None})
    assert [k["otype"] for k in ks] == ["SL-M"]
    paper.on_price(user["id"], "NSE:3045", 831.0)                            # removed TP does nothing
    assert pos_of(user, "NSE:3045")["qty"] == 5


def test_global_fx_and_contract_multiplier(user):
    price("BINANCE:BTCUSDT", 90000.0)
    paper.set_settings(user["id"], {"fx_usd": 85.0})
    o = buy(user, "BINANCE:BTCUSDT", 0.1)
    assert o["status"] == "FILLED"
    f = fills(user)[0]
    assert f["fx"] == 85.0 and f["charges"] == pytest.approx(0.1 * o["fill_price"] * 0.001 * 85, abs=1e-3)
    price("BINANCE:BTCUSDT", 91000.0)
    p = pos_of(user, "BINANCE:BTCUSDT")
    assert p["unrealized"] == pytest.approx((91000 - o["fill_price"]) * 0.1 * 85, abs=0.01)
    o = buy(user, "BINANCE:BTCUSDT", 2)                                       # 2 BTC = 1.5 crore INR: rejected
    assert o["status"] == "REJECTED"
    price("MT5:XAUUSD", 2650.0)
    o = sell(user, "MT5:XAUUSD", 0.1)
    assert o["status"] == "FILLED"
    price("MT5:XAUUSD", 2640.0)
    p = pos_of(user, "MT5:XAUUSD")
    assert p["unrealized"] == pytest.approx((o["fill_price"] - 2640) * 0.1 * 100 * 85, abs=0.01)
    assert p["margin"] == pytest.approx(0.01 * 0.1 * 100 * 2640 * 85, abs=0.01)


def test_mis_square_off_after_cutoff(user, monkeypatch):
    price("NSE:3045", 800.0)
    buy(user, "NSE:3045", 10, product="MIS")
    w = buy(user, "NSE:3045", 10, "LIMIT", price=700.0, product="MIS")
    buy(user, "NSE:3045", 3, product="CNC")
    monkeypatch.setattr(paper, "_cutoff_ts", lambda exch, ts: ts - 1)          # cut-off has passed
    price("NSE:3045", 805.0)
    done = paper.squareoff(user["id"])
    assert done == ["NSE:3045"]
    assert paper.order(user["id"], w["id"])["status"] == "CANCELLED"
    p = pos_of(user, "NSE:3045")
    assert p["qty"] == 0                                                      # per-symbol position flattened
    o = buy(user, "NSE:3045", 1, product="MIS")
    assert o["status"] == "REJECTED" and "square-off" in o["reject_reason"]


def test_cutoff_and_market_hours():
    t = dt.datetime(2026, 11, 25, 10, 0, tzinfo=IST).timestamp()
    assert paper._cutoff_ts("NSE", t) == dt.datetime(2026, 11, 25, 15, 20, tzinfo=IST).timestamp()
    sat = dt.datetime(2026, 11, 28, 12, 0, tzinfo=IST).timestamp()
    assert paper.market_open("BINANCE", sat) and not paper.market_open("NSE", sat) and not paper.market_open("MT5", sat)
    assert paper.market_open("NSE", t) and not paper.market_open("NSE", dt.datetime(2026, 11, 25, 15, 30, tzinfo=IST).timestamp())


def test_preview_projected_pnl(user):
    price("NSE:3045", 800.0)
    pv = paper.preview(user["id"], {"key": "NSE:3045", "side": "BUY", "qty": 100, "otype": "LIMIT", "price": 800.0, "sl": 790.0, "tp": 830.0, "product": "MIS"})
    assert pv["ok"] and pv["value"] == 80000 and pv["margin"] == 16000 and pv["rr"] == 3.0
    assert pv["tp"]["gross"] == 3000 and pv["sl"]["gross"] == -1000
    rt = charges.leg("BUY", 100, 800, "EQ_INTRADAY")["total"] + charges.leg("SELL", 100, 830, "EQ_INTRADAY")["total"]
    assert pv["tp"]["net"] == pytest.approx(3000 - rt, abs=0.01)


def test_charges_new_segments():
    assert charges.segment_for("FUT", "NRML", "MCX") == "COM_FUT" and charges.segment_for("OPT", "NRML", "CDS") == "CUR_OPT"
    assert charges.segment_for("INDEX", "MIS", "NSE") == "NO_FEE"
    s = charges.leg("SELL", 1, 100000, "COM_FUT")
    assert s["stt"] == 10.0 and s["stamp"] == 0
    b = charges.leg("BUY", 1000, 84.0, "CUR_FUT")
    assert b["stt"] == 0 and b["brokerage"] == pytest.approx(min(20, 84000 * 0.0003), abs=0.01)
