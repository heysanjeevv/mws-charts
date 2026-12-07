"""Company research: parsers, scoring maths, pivots, fair value and the full report built from recorded source data
(tests/py/fixtures/research_*.json, recorded 25 Nov 2026 from NSE, Yahoo Finance and Angel One, trimmed). No network."""
import json
from pathlib import Path

import pytest

from server import research as R
from server import universe

FIX = Path(__file__).parent / "fixtures"


def load(sym):
    raw = json.loads((FIX / f"research_{sym}.json").read_text())
    key = {"RELIANCE": "NSE:2885", "HDFCBANK": "NSE:1333"}[sym]
    ins = {"key": key, "exch": "NSE", "type": "EQ", "display": sym, "symbol": sym + "-EQ", "name": sym}
    return ins, raw


@pytest.fixture(scope="module")
def reliance():
    ins, raw = load("RELIANCE")
    return R.assemble(ins, raw, now=raw["now"])


@pytest.fixture(scope="module")
def hdfc():
    ins, raw = load("HDFCBANK")
    return R.assemble(ins, raw, now=raw["now"])


# ------------------------------------------------------------------ building blocks
def test_band_and_band_low():
    steps = [(20, 35), (12, 28), (8, 20), (4, 12), (0, 5)]
    assert R.band(25, steps) == 35 and R.band(12, steps) == 28 and R.band(0, steps) == 5 and R.band(-3, steps) == 0
    assert R.band(None, steps) is None
    low = [(0.1, 40), (0.5, 30), (1.0, 20), (2.0, 10)]
    assert R.band_low(0.05, low) == 40 and R.band_low(0.5, low) == 30 and R.band_low(3, low) == 0 and R.band_low(None, low) is None


def test_sub_score_rescales_and_needs_half_the_data():
    assert R._sub([(40, 40), (30, 30), (30, 30)]) == 100
    assert R._sub([(20, 40), (None, 30), (30, 30)]) == round(50 / 70 * 100)      # missing part dropped, rest rescaled
    assert R._sub([(20, 40), (None, 30), (None, 30)]) is None                    # only 40 of 100 points known


def test_cagr_and_indian_grouping():
    assert R.cagr(100, 133.1, 3) == pytest.approx(10.0, abs=1e-9)
    assert R.cagr(-5, 10, 3) is None and R.cagr(100, None, 3) is None
    assert R.group_in(1234567) == "12,34,567" and R.group_in(999) == "999" and R.group_in(-100000) == "-1,00,000"
    assert R.fmt_cr(5020490137600) == "₹5,02,049 cr" and R.fmt_cr(5.5e8) == "₹55.0 cr" and R.fmt_cr(None) == "—"
    assert R.fmt_cr(-13210000000) == "−₹1,321 cr"


def test_pivots_match_textbook_formulas():
    p = R.pivots(110.0, 90.0, 100.0)
    c = p["classic"]
    assert c["P"] == pytest.approx(100) and c["R1"] == pytest.approx(110) and c["S1"] == pytest.approx(90)
    assert c["R2"] == pytest.approx(120) and c["S2"] == pytest.approx(80) and c["R3"] == pytest.approx(130) and c["S3"] == pytest.approx(70)
    f = p["fibonacci"]
    assert f["R1"] == pytest.approx(107.64) and f["R2"] == pytest.approx(112.36) and f["S3"] == pytest.approx(80)
    k = p["camarilla"]
    assert k["R1"] == pytest.approx(100 + 20 * 1.1 / 12) and k["R4"] == pytest.approx(111) and k["S4"] == pytest.approx(89)


def test_unit_detection_from_profit_eps_and_shares():
    # RELIANCE Q2 FY27 standalone: profit 15,35,400 lakh, EPS 11.34, 1,353 crore shares -> lakh
    assert R.detect_unit(1535400, 11.34, 13532538722) == (1e5, True)
    # the same company filing in crore
    assert R.detect_unit(15354, 11.34, 13532538722) == (1e7, True)
    # no share count -> default lakh, flagged as unchecked
    assert R.detect_unit(1535400, 11.34, None) == (1e5, False)


def test_support_resistance_merges_nearby_turns():
    import numpy as np
    c = np.array([96, 98, 99, 100, 104, 108, 104, 100, 96, 92, 96, 100, 104, 108.5, 104, 100, 96, 92.5, 96, 100, 101, 102, 103], float)
    sup, res = R.support_resistance(c + 0.5, c - 0.5, c, 100.0, w=3)
    assert res and res[0]["price"] == pytest.approx(108.75, abs=0.01) and res[0]["touches"] == 2
    assert sup and sup[0]["price"] == pytest.approx(91.75, abs=0.01) and sup[0]["touches"] == 2


def test_company_kind_and_cap_category():
    assert R.company_kind({"industry": "Banks", "basic_industry": "Private Sector Bank"}, {}) == "bank"
    assert R.company_kind({"industry": "Finance", "basic_industry": "Non Banking Financial Company (NBFC)"}, {}) == "lender"
    assert R.company_kind({"industry": "Insurance", "basic_industry": "Life Insurance"}, {}) == "insurer"
    assert R.company_kind({"industry": "Pharmaceuticals & Biotechnology", "basic_industry": "Pharmaceuticals"}, {}) == "company"
    assert R.cap_category(["NIFTY 50", "NIFTY 100"]) == "Large cap"
    assert R.cap_category(["NIFTY MIDCAP 150", "NIFTY 500"]) == "Mid cap"
    assert R.cap_category(["NIFTY SMALLCAP 250"]) == "Small cap" and R.cap_category([]) is None


def test_scorecard_rules_on_a_made_up_company():
    fm = {"kind": "company", "roe_avg3": 22, "op_margin": 25, "fcf_positive_years": 4, "fcf_years": 4,
          "rev_cagr3": 15, "profit_cagr3": 25, "rev_growth_q": 6, "profit_growth_q": 20,
          "net_margin": 15, "roe": 21, "roce": 26, "de": 0.05, "interest_cover": None, "current_ratio": 1.6,
          "pe": 20, "sector_pe": 25, "pb": 4}
    tech = {"ema": {20: 95, 50: 90, 200: 80}, "above": [20, 50, 200], "rsi": 60, "pos52": 80, "macd": {"hist": 1}}
    own = {"shareholding": [{"promoter": 60}, {"promoter": 60}, {"promoter": 60}, {"promoter": 60.5}], "institutions": 25}
    fair = {"upside": 15}
    s = R.scorecard(fm, tech, own, fair, 100)
    sub = {x["id"]: x["score"] for x in s["subs"]}
    assert sub["quality"] == 100                      # 40 + 30 + 30
    assert sub["growth"] == round((28 + 35 + 10 + 15) / 100 * 100)
    assert sub["profitability"] == round((28 + 35 + 30) / 100 * 100)
    assert sub["strength"] == 100                     # almost no debt: interest cover not needed
    assert sub["valuation"] == round((32 + 30 + 22) / 100 * 100)   # PE/sector 0.8, PEG 0.8, upside 15%
    assert sub["momentum"] == 100
    assert sub["ownership"] == round((35 + 30 + 25) / 100 * 100)
    overall = round(sum(sub[k] * w for k, w in R.WEIGHTS.items()) / 100)
    assert s["overall"] == overall and s["label"] == ("Strong" if overall >= 75 else "Good")
    assert s["view"] == "Buy"                         # score >= 60 and fair value 15% above the price


def test_view_rules():
    base = {"kind": "company"}
    weak = R.scorecard({**base, "roe_avg3": 1, "op_margin": -2, "fcf_positive_years": 0, "fcf_years": 4, "rev_cagr3": -5,
                        "profit_cagr3": -9, "net_margin": -3, "roe": -2, "roce": 1, "de": 3, "interest_cover": 0.5,
                        "current_ratio": 0.7, "pe": -5, "sector_pe": 20}, None, {"shareholding": []}, {"upside": -30}, 100)
    assert weak["label"] == "Weak" and weak["view"] == "Avoid"
    assert next(x for x in weak["subs"] if x["id"] == "momentum")["score"] is None


def test_fair_value_methods():
    fm = {"eps_ttm": 50.0, "sector_pe": 20.0}
    f = R.fair_value(900, fm, {"targetMeanPrice": 1100, "numberOfAnalystOpinions": 12, "targetLowPrice": 900, "targetHighPrice": 1300}, 18.0)
    assert [m["value"] for m in f["methods"]] == [1000, 900, 1100]
    assert f["low"] == 900 and f["high"] == 1100 and f["mid"] == 1000 and f["upside"] == pytest.approx(11.1)
    one = R.fair_value(900, fm, {"targetMeanPrice": 1100, "numberOfAnalystOpinions": 2}, None)   # < 3 analysts ignored
    assert one["low"] == 900 and one["high"] == 1100 and one["mid"] == 1000
    assert R.fair_value(900, {"eps_ttm": -4, "sector_pe": 20}, {}, None) is None                  # loss-making, no targets


def test_own_pe_history_refuses_inconsistent_eps():
    import datetime as dt
    monthly = [(dt.date(y, 3, 1), 100.0 * (y - 2020)) for y in range(2022, 2027)]
    eps = [(f"{y}-03-31", 5.0 * (y - 2020)) for y in range(2022, 2027)]          # PE 20 every year
    med, pes = R.own_pe_history(eps, monthly, 21.0, 600.0)
    assert med == pytest.approx(20) and len(pes) == 5
    med2, _ = R.own_pe_history(eps, monthly, 60.0, 600.0)                       # NSE PE 3x off -> split suspected
    assert med2 is None


# ------------------------------------------------------------------ full report from recorded data
def test_reliance_report(reliance):
    r = reliance
    assert r["kind"] == "company" and r["name"] == "Reliance Industries Limited"
    q = r["financials"]["quarters"][0]
    assert q["period"] == "2026-09-30" and q["profit"] == pytest.approx(1535400 * 1e5) and r["financials"]["unit_checked"]
    assert q["profit_yoy"] == 68.2
    m = r["financials"]["metrics"]
    assert m["de"] == 0.44 and m["roce"] == 9.0 and m["rev_cagr3"] == 6.4 and m["div_12m"] == 6.0
    assert any("Not a bank or lender" in x for x in r["business"]["not_do"])
    assert r["business"]["cap_category"] == "Large cap" and "segments" in (r["business"]["segments"] or "")
    t = r["technicals"]
    assert t["above"] == [20, 50, 200] and t["rsi"] == 68.9 and t["range_source"] == "NSE"
    assert set(t["pivots"]) == {"daily", "weekly", "monthly"} and t["pivots"]["monthly"]["from"] == "Oct 2026"
    s = r["score"]
    assert {x["id"] for x in s["subs"]} == set(R.WEIGHTS) and all(x["reason"] for x in s["subs"])
    assert s["overall"] == 59 and s["label"] == "Average" and s["view"] == "Hold"
    assert s["fair"]["low"] == 1373.96 and s["fair"]["high"] == 1699.07 and len(s["fair"]["methods"]) == 3
    assert s["note"] == R.NOTE
    keys = [x["k"] for x in r["financials"]["rows"]]
    assert "Debt to equity" in keys and "Return on capital employed (ROCE)" in keys


def test_bank_report_uses_lender_metrics(hdfc):
    r = hdfc
    assert r["kind"] == "bank"
    keys = [x["k"] for x in r["financials"]["rows"]]
    assert "Debt to equity" not in keys and "Total debt" not in keys and "Return on assets (ROA)" in keys
    m = r["financials"]["metrics"]
    assert m["de"] is None and m["roce"] is None and m["fcf_ttm"] is None
    strength = next(x for x in r["score"]["subs"] if x["id"] == "strength")
    assert strength["reason"].startswith("Lender")
    assert any("no promoter group" in x for x in r["business"]["not_do"])
    assert not any("Not a bank" in x for x in r["business"]["not_do"])
    assert r["score"]["overall"] == 80 and r["score"]["label"] == "Strong"
    assert r["score"]["fair"]["upside"] == 9.6 and r["score"]["view"] == "Hold"     # strong, but fair value < 10% above price


def test_missing_sources_show_dashes_not_numbers():
    ins, raw = load("RELIANCE")
    r = R.assemble(ins, {"bars": raw["bars"], "errors": [{"source": "NSE quote", "message": "HTTP 403"}]}, now=raw["now"])
    assert r["errors"] and r["financials"]["quarters"] == []
    vals = {x["k"]: x["v"] for x in r["financials"]["rows"]}
    assert vals["Net margin"] == "—" and vals["Debt to equity"] == "—"
    assert r["business"]["not_do"] == []                 # nothing claimed without a source
    assert r["score"]["fair"] is None
    assert r["technicals"]["price"] is not None           # candles alone still give technicals


def test_report_cache_and_non_equity(monkeypatch):
    calls = []
    eq = {"key": "NSE:2885", "exch": "NSE", "type": "EQ", "display": "RELIANCE", "symbol": "RELIANCE-EQ"}
    idx = {"key": "NSE:99926000", "exch": "NSE", "type": "INDEX", "display": "NIFTY"}
    monkeypatch.setattr(R.I, "get", lambda k: {"NSE:2885": eq, "NSE:99926000": idx}.get(k))
    monkeypatch.setattr(R, "collect", lambda ins, prov: calls.append(1) or {"errors": []})
    R._CACHE.clear()
    a = R.report("NSE:2885", None)
    b = R.report("NSE:2885", None)
    assert len(calls) == 1 and a["cached"] is False and b["cached"] is True
    with pytest.raises(ValueError):
        R.report("NSE:99926000", None)
    R._CACHE.clear()


# ------------------------------------------------------------------ ready-made lists
def test_parse_index_csv_header_variants():
    a = "Company Name,Industry,Symbol,Series,ISIN Code\nTata Consultancy Services Ltd.,Information Technology,TCS,EQ,INE467B01029\n"
    b = "﻿Company,Industry,Symbol,Series,ISIN Code\nACC Ltd.,CEMENT & CEMENT PRODUCTS,ACC,EQ,INE012A01025\n"
    assert universe.parse_csv(a) == [{"symbol": "TCS", "name": "Tata Consultancy Services Ltd.", "industry": "Information Technology"}]
    assert universe.parse_csv(b)[0]["name"] == "ACC Ltd."
    assert universe.parse_csv("<!DOCTYPE html><html>Error 404</html>") == []


def test_catalog_has_indices_and_sectors():
    cat = universe.catalog()
    names = {c["name"] for c in cat}
    assert {"NIFTY50", "NIFTYNEXT50", "NIFTY500", "NIFTYBANK", "NIFTYMIDCAP150", "NIFTYSMALLCAP250", "NIFTYIT", "NIFTYPHARMA",
            "NIFTYPSUBANK", "NIFTYPVTBANK", "NIFTYDEFENCE", "NIFTYCPSE", "NIFTYCHEMICALS"} <= names
    assert {c["group"] for c in cat} == {"Indices", "Sectors"}
    assert "NIFTYTOTALMARKET" not in names                 # used for peers only


def test_preset_uses_saved_copy_when_download_fails(monkeypatch):
    p = universe.DIR / "NIFTYIT.json"
    p.write_text(json.dumps([{"symbol": "TCS", "name": "TCS", "industry": "IT"}]))
    import os
    import time as _t
    os.utime(p, (_t.time() - 3 * 86400, _t.time() - 3 * 86400))
    universe._LAST_TRY.pop("NIFTYIT", None)

    def boom(name):
        raise universe.ListError("offline")
    monkeypatch.setattr(universe, "_download", boom)
    monkeypatch.setattr(universe.I, "ensure", lambda: None)
    data, meta = universe._load("NIFTYIT")
    assert data[0]["symbol"] == "TCS" and meta["stale"] and "offline" in meta["error"]
    universe._LAST_TRY.pop("NIFTYSMALLCAP50", None)
    with pytest.raises(universe.ListError):
        universe._load("NIFTYSMALLCAP50")                 # nothing saved and no download -> honest error
