"""News & events: NSE / Google / Yahoo parsers, tagging, rule-based sentiment and sector effects.
Fixture tests/py/fixtures/events_RELIANCE.json was recorded 26 Nov 2026 from nseindia.com and news.google.com
(trimmed; the two Yahoo items are hand-trimmed copies of a real search response). No network."""
import datetime as dt
import json
from pathlib import Path

import pytest

from server import events as E
from server import news_impact as N

FX = json.loads((Path(__file__).parent / "fixtures" / "events_RELIANCE.json").read_text())
NOW = FX["now"]                                    # 26 Nov 2026 08:00 IST
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def ist(t):
    return dt.datetime.fromtimestamp(t, IST)


# ------------------------------------------------------------------ NSE corporate actions
def test_reliance_actions_match_nse_dates():
    ev = E.parse_actions(FX["RELIANCE"]["actions"], "RELIANCE", NOW)
    by = {(e["kind"], ist(e["t"]).date().isoformat()) for e in ev}
    # Real NSE ex-dates: bonus 1:1 on 28 Oct 2024 and 7 Sep 2017, Rs 6 dividend on 5 Jun 2026, rights 1:15 on 13 May 2020
    assert ("bonus", "2024-10-28") in by and ("bonus", "2017-09-07") in by
    assert ("dividend", "2026-06-05") in by and ("rights", "2020-05-13") in by and ("demerger", "2023-07-20") in by
    div = next(e for e in ev if e["kind"] == "dividend" and ist(e["t"]).date().isoformat() == "2026-06-05")
    assert "Rs 6 Per Share" in div["detail"] and "Ex-date 05-Jun-2026" in div["detail"] and div["upcoming"] is False
    assert ist(div["t"]).hour == 9 and ist(div["t"]).minute == 15          # placed at the session open of the ex-date
    assert all(e["source"] == "NSE corporate actions" and e["url"].startswith("https://www.nseindia.com/") for e in ev)


def test_itc_actions_kinds_and_upcoming_flag():
    ev = E.parse_actions(FX["ITC"]["actions"], "ITC", NOW)
    kinds = {e["kind"] for e in ev}
    assert {"dividend", "bonus", "demerger"} <= kinds
    assert any(e["kind"] == "bonus" and ist(e["t"]).date().isoformat() == "2016-07-01" for e in ev)
    later = E.parse_actions(FX["ITC"]["actions"], "ITC", NOW - 3 * 365 * 86400)    # seen from 2023: 2024+ dates are upcoming
    assert any(e["upcoming"] for e in later) and not any(e["upcoming"] for e in ev)


def test_action_kind_rules():
    assert E.action_kind("Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share") == "split"
    assert E.action_kind("Buy Back of Shares") == "buyback"
    assert E.action_kind("Annual General Meeting/Dividend - Rs 6.50 Per Share") == "dividend"
    assert E.action_kind("Rights 1:15 @ Premium Rs 1247") == "rights" and E.action_kind("Something new") == "action"


# ------------------------------------------------------------------ NSE board meetings
def test_board_meetings_become_results_events_one_per_day():
    ev = E.parse_board_meetings(FX["RELIANCE"]["board_meetings"], "RELIANCE", NOW)
    days = [ist(e["t"]).date().isoformat() for e in ev]
    assert len(days) == len(set(days))                                  # intimation + purpose rows merged
    oct30 = next(e for e in ev if ist(e["t"]).date().isoformat() == "2026-10-30")
    assert oct30["kind"] == "earnings" and oct30["title"].startswith("Results") and oct30["url"].startswith("https://")
    assert not oct30["upcoming"]


# ------------------------------------------------------------------ NSE announcements
def test_announcements_drop_paperwork_and_keep_links():
    items = E.parse_announcements(FX["RELIANCE"]["announcements"])
    titles = " | ".join(x["title"] for x in items)
    assert "Trading Window" not in titles and "Newspaper" not in titles
    assert "no unpublished price sensitive information" not in titles.lower()
    assert any(x["title"].startswith("Outcome of Board Meeting") for x in items)
    assert all(x["source"] == "NSE filing" and x["url"].startswith("https://nsearchives.nseindia.in/") for x in items)
    assert all(len(x["title"]) <= 220 for x in items)
    assert not any(x["title"] == "Credit Rating: Credit Rating" for x in items)
    assert E.parse_announcements(FX["RELIANCE"]["announcements"], since=NOW) == []


# ------------------------------------------------------------------ Google News / Yahoo
def test_google_rss_parses_and_moves_publisher_to_source():
    items = E.parse_google_rss(FX["google_rss"])
    assert len(items) == 6
    first = items[0]
    assert first["source"] == "Kotak Neo" and not first["title"].endswith("Kotak Neo") and first["url"].startswith("https://news.google.com/")
    assert all(isinstance(x["t"], int) and x["t"] < NOW + 86400 for x in items)
    assert E.parse_google_rss("not xml") == []


def test_google_relevance_filter():
    assert E.relevant("Reliance Industries hits 18-month low", "RELIANCE", "Reliance Industries")
    assert E.relevant("TCS bags $1 bn deal", "TCS", "Tata Consultancy Services")
    assert E.relevant("Sun Pharma gets USFDA nod", "SUNPHARMA", "Sun Pharmaceutical Industries")
    assert not E.relevant("Nifty ends flat as banks drag", "TCS", "Tata Consultancy Services")
    assert E.short_name("Reliance Industries Limited") == "Reliance Industries" and E.short_name("ITC Ltd.") == "ITC"


def test_yahoo_keeps_only_items_linked_to_the_stock():
    items = E.parse_yahoo_news(FX["yahoo"], "INFY")
    assert [x["source"] for x in items] == ["PR Newswire"]


def test_dedupe_newest_first():
    a = {"t": 2, "title": "Reliance shares rise 2%"}
    b = {"t": 1, "title": "Reliance shares rise 2% "}
    c = {"t": 3, "title": "Other"}
    assert [x["t"] for x in E.dedupe([b, a, c])] == [3, 2]


def test_non_nse_symbols_return_empty_lists(monkeypatch):
    idx = {"NSE:99926000": {"key": "NSE:99926000", "exch": "NSE", "type": "INDEX", "symbol": "Nifty 50"}}
    monkeypatch.setattr(E.I, "get", lambda k: idx.get(k))
    r = E.build("NSE:99926000")
    assert r["news"] == [] and r["events"] == [] and r["sector"] is None and r["unsupported"]
    r = E.build("NO-SUCH:KEY")
    assert r["news"] == [] and r["events"] == [] and r["sector"] is None and r["unsupported"]


# ------------------------------------------------------------------ tags and sentiment
@pytest.mark.parametrize("title,tag,sent", [
    ("Reliance Q2 net profit rises 9.6% to Rs 18,165 crore", "results", "positive"),
    ("TCS Q3 profit falls 2%, revenue up 1%", "results", "negative"),
    ("HDFC Bank results beat estimates", "results", "positive"),
    ("Infosys Q1 misses estimates", "results", "negative"),
    ("L&T bags order worth Rs 5,000 crore from NHAI", "order", "positive"),
    ("Dividend - Rs 8 Per Share", "dividend", "positive"),
    ("Bonus 1:1", "bonus", "positive"),
    ("Stock split from Rs 10 to Rs 2", "split", "neutral"),
    ("CLSA downgrades Asian Paints to sell, cuts target", "rating", "negative"),
    ("Jefferies upgrades ITC; raises target price", "rating", "positive"),
    ("SEBI imposes penalty of Rs 25 lakh on company", "regulatory", "negative"),
    ("Company acquires 51% stake in startup", "deal", "neutral"),
    ("ITC CFO resigns", "other", "negative"),
    ("Promoter pledge rose to 12% of holding", "other", "negative"),
    ("Reliance Industries Promoters Buy Rs 194 Cr Worth Of Shares In Two Sessions", "other", "positive"),
    ("Auditor flags fraud at subsidiary", "other", "negative"),
    ("Company concludes investor meetings", "other", "neutral"),
])
def test_tag_and_sentiment(title, tag, sent):
    assert N.tag(title) == tag
    s, meaning = N.read(title)
    assert s == sent and meaning and len(meaning) < 240


def test_results_meaning_quotes_the_headline_number():
    _, m = N.read("Reliance Q2 net profit rises 9.6% to Rs 18,165 crore", "results")
    assert "9.6%" in m


def test_annotate_fills_fields_and_disclaimer_text():
    x = N.annotate({"title": "Order win worth Rs 900 crore"})
    assert x["tag"] == "order" and x["sentiment"] == "positive" and "Order win" in x["meaning"]
    assert N.DISCLAIMER == "Rule-based reading of the headline, not a prediction."
    assert set(N.TAGS) == {"results", "dividend", "bonus", "split", "order", "deal", "rating", "regulatory", "other"}


# ------------------------------------------------------------------ sectors
def sec(i):
    return next(s for s in N.SECTORS if s["id"] == i)


def test_sector_from_nse_industry_fields():
    pick = lambda **k: N.sector_for(k)["id"]
    assert pick(basic_industry="Refineries & Marketing", sector="Oil Gas & Consumable Fuels") == "oil_marketing"
    assert pick(basic_industry="Private Sector Bank", industry="Banks") == "banks"
    assert pick(basic_industry="Computers - Software & Consulting", industry="IT - Software") == "it"
    assert pick(basic_industry="Diversified FMCG") == "fmcg" and pick(basic_industry="Paints") == "paints"
    assert pick(basic_industry="Airline") == "aviation" and pick(basic_industry="Pharmaceuticals") == "pharma"
    assert pick(basic_industry="Passenger Cars & Utility Vehicles") == "auto" and pick(basic_industry="Iron & Steel") == "metals"
    assert pick(basic_industry="Something unheard of") == "market"


@pytest.mark.parametrize("sid,title,sent,word", [
    ("paints", "Crude oil prices surge 3% on OPEC cuts", "negative", "paint makers"),
    ("paints", "Brent crude slides below $70", "positive", "cheaper raw materials"),
    ("aviation", "Crude oil jumps as Middle East tension rises", "negative", "airline"),
    ("it", "Rupee falls to record low against dollar", "positive", "more rupees per dollar"),
    ("it", "Rupee strengthens past 92 on foreign inflows", "negative", "fewer rupees"),
    ("banks", "RBI cuts repo rate by 25 bps", "neutral", "mixed"),
    ("realty", "RBI cuts repo rate by 25 bps", "positive", "home loans"),
    ("fmcg", "FIIs sell Rs 3,000 crore in cash market", "negative", "Foreign investors selling"),
    ("oil_marketing", "Sensex soars on foreign fund inflows, lower crude oil prices", "neutral", "Crude oil down"),
])
def test_sector_effects(sid, title, sent, word):
    s, effect = N.sector_effect(title, sec(sid), "X")
    assert s == sent and word in effect


def test_unmatched_sector_headline_names_the_symbol():
    s, effect = N.sector_effect("Company holds annual day", sec("it"), "TCS")
    assert s == "neutral" and "TCS" in effect
