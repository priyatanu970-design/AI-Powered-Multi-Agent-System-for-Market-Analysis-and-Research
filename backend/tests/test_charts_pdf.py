"""Professional charts and PDFs: the cover page, matplotlib charts (and what happens when one fails), the simple-summary PDF,
and the chart data endpoints (correlation heatmap, watchlist sector heatmap, VaR returns, peer market cap)."""

import re

import pytest

from app.workflow import pdf_charts
from tests.conftest import csrf, login, register
from tests.test_report_agent import run

fitz = pytest.importorskip("fitz")  # pymupdf reads the PDFs back


def pdf_text(content: bytes) -> tuple[str, "fitz.Document"]:
    doc = fitz.open(stream=content, filetype="pdf")
    return " ".join(" ".join(p.get_text() for p in doc).split()), doc


def images_on(doc) -> int:
    return sum(len(p.get_images()) for p in doc)


# ------------------------------------------------------------------ full PDF: cover + charts
def test_full_pdf_starts_with_a_cover_page_and_contains_charts(auth_client):
    tid, _detail, rep = run(auth_client, {"request_text": "Full analysis of ACME"})
    r = auth_client.get(f"/api/research/{tid}/report.pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    flat, doc = pdf_text(r.content)
    cover = " ".join(doc[0].get_text().split())
    assert "StockIT" in cover and "Acme Corp" in cover and "ACME" in cover
    for label in ("ROUTING", "REPORT DATE", "STATUS", "RISK LEVEL", "RELIABILITY"):
        assert label in cover, label
    assert "Full analysis" in cover and "Complete" in cover
    assert "KEY NUMBERS FROM THE EXECUTIVE SUMMARY" in cover
    assert rep["generated_at"][:10] in cover
    first_topic = (rep["executive_summary"][0].get("topic") or "").strip()
    if first_topic:
        assert first_topic in cover
    assert "[S" not in cover  # citation ids are stripped from the cover's key numbers
    assert "## " not in flat and "Executive summary" in " ".join(doc[1].get_text().split())  # the report body starts on page 2
    # price, sentiment, drawdown, radar and scenario charts are embedded as images
    assert images_on(doc) >= 4
    assert "Chart not available" not in flat


def test_pdf_is_still_generated_when_a_chart_fails(auth_client, monkeypatch):
    tid, _detail, _rep = run(auth_client, {"request_text": "Full analysis of ACME"})

    def boom(*_a, **_k):
        raise RuntimeError("simulated plotting failure")

    monkeypatch.setattr(pdf_charts, "drawdown_chart", boom)
    monkeypatch.setattr(pdf_charts, "radar_chart", boom)
    r = auth_client.get(f"/api/research/{tid}/report.pdf")
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    flat, doc = pdf_text(r.content)
    assert flat.count("Chart not available") == 2 and "simulated plotting failure" in flat
    assert images_on(doc) >= 2  # the charts that worked are still there
    assert "Prepared by: Risk analysis agent" in flat  # the rest of the report is intact


def test_comparison_pdf_has_the_rebased_chart_and_prepared_by_lines(auth_client):
    tid, _detail, _rep = run(auth_client, {"request_text": "ACME vs PEER1"})
    flat, doc = pdf_text(auth_client.get(f"/api/research/{tid}/report.pdf").content)
    assert "Performance rebased to 100" in flat and images_on(doc) >= 1
    assert "Prepared by: Comparison agent" in flat
    assert "not assessed" in " ".join(doc[0].get_text().split())  # no risk step ran for a comparison


def test_chart_builder_skips_sections_that_did_not_run():
    charts = pdf_charts.build_charts({"market_data": None, "technical": None, "news": None, "risk": None}, "full")
    assert charts == []
    # a comparison without price series keeps its chart slot, with the reason instead of an image
    (c,) = pdf_charts.build_charts({}, "comparison")
    assert c.png is None and c.note == "fewer than two companies have a price series"


# ------------------------------------------------------------------ simple PDF
def test_simple_pdf_has_the_summary_and_no_content_hashes(auth_client):
    tid, detail, rep = run(auth_client, {"request_text": "Full analysis of ACME"})
    full = auth_client.get(f"/api/research/{tid}/report.pdf").content
    r = auth_client.get(f"/api/research/{tid}/report.pdf", params={"variant": "simple"})
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert "_simple_summary.pdf" in r.headers["content-disposition"]
    flat, doc = pdf_text(r.content)
    assert "Simple summary" in flat and "IN SHORT" in flat
    summary = " ".join((rep.get("summary") or detail["report"]["summary"]).split())
    words = [w for w in summary.replace("[", " ").split() if not w.startswith("S") or not w.rstrip("],.").lstrip("S").isdigit()][:8]
    assert " ".join(words)[:40] in flat
    hashes = re.compile(r"sha256\s*[0-9a-f]{8}|content hash", re.I)
    assert not hashes.search(flat)
    assert hashes.search(pdf_text(full)[0])  # the full report keeps them
    assert "Prepared by:" in flat and doc.page_count < fitz.open(stream=full, filetype="pdf").page_count
    assert auth_client.get(f"/api/research/{tid}/report.pdf", params={"variant": "nope"}).status_code == 422


def test_report_pdf_needs_ownership(auth_client, client):
    tid, _detail, _rep = run(auth_client, {"request_text": "ACME news"})
    auth_client.post("/api/auth/logout", headers=csrf(auth_client))
    assert client.get(f"/api/research/{tid}/report.pdf", params={"variant": "simple"}).status_code == 401
    register(client, email="bob@example.com", name="Bob Jones")
    login(client, email="bob@example.com")
    assert client.get(f"/api/research/{tid}/report.pdf", params={"variant": "simple"}).status_code == 404


# ------------------------------------------------------------------ chart data endpoints
def test_correlation_endpoint(auth_client):
    r = auth_client.get("/api/market/correlation", params={"tickers": "ACME,PEER1", "market": "NASDAQ", "period": "1Y"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["labels"] == ["ACME", "PEER1"]
    m = body["matrix"]
    assert m[0][0] == pytest.approx(1.0) and m[1][1] == pytest.approx(1.0) and m[0][1] == m[1][0]
    assert -1 <= m[0][1] <= 1 and body["overlap_days"][0][1] >= body["min_days"] == 20
    # a peer without prices is listed with a reason, never filled in
    r = auth_client.get("/api/market/correlation", params={"tickers": "ACME,PEER1,NOPE", "market": "NASDAQ"}).json()
    assert [u["ticker"] for u in r["unavailable"]] == ["NOPE"] and r["unavailable"][0]["reason"]
    assert auth_client.get("/api/market/correlation", params={"tickers": "ACME", "market": "NASDAQ"}).status_code == 422
    assert auth_client.get("/api/market/correlation", params={"tickers": "ACME,bad ticker!", "market": "NASDAQ"}).status_code == 422


def test_chart_endpoints_need_auth(client):
    assert client.get("/api/market/correlation", params={"tickers": "ACME,PEER1", "market": "NASDAQ"}).status_code == 401
    assert client.get("/api/watchlist/sectors").status_code == 401


def test_watchlist_sectors_are_user_scoped(client, auth_client):
    h = csrf(auth_client)
    auth_client.post("/api/watchlist", json={"ticker": "ACME", "market": "NASDAQ"}, headers=h)
    auth_client.post("/api/watchlist", json={"ticker": "RELIANCE.NS", "market": "NSE"}, headers=h)
    s = auth_client.get("/api/watchlist/sectors").json()
    assert s["count"] == 2
    by = {x["ticker"]: x for x in s["stocks"]}
    assert by["ACME"]["sector"] == "Technology" and by["RELIANCE"]["sector"] == "Energy"
    assert isinstance(by["ACME"]["day_change"], float) and by["ACME"]["last_close"] > 0 and by["ACME"]["reason"] is None
    assert by["RELIANCE"]["currency"] == "INR"

    auth_client.post("/api/auth/logout", headers=csrf(auth_client))
    register(client, email="bob@example.com", name="Bob Jones")
    login(client, email="bob@example.com")
    assert client.get("/api/watchlist/sectors").json() == {"stocks": [], "count": 0}


def test_risk_keeps_the_daily_returns_behind_the_var_histogram(auth_client):
    tid, detail, _rep = run(auth_client, {"request_text": "ACME risk"})
    risk = next(a["output_json"] for a in detail["agent_results"] if a["agent_name"] == "risk_analysis")
    v = risk["volatility"]
    assert v["var_returns"] and len(v["var_returns"]) == len(v["var_dates"])
    # the 5% one-day VaR is the 5th percentile of these same returns (rounded to 6 places when stored)
    from app.risk.volatility import percentile

    assert percentile(v["var_returns"], 5) == pytest.approx(v["var_95_1d"], abs=1e-5)
    assert v["var_dates"] == sorted(v["var_dates"])


def test_peer_snapshots_carry_market_cap_for_the_bubble_chart(provider):
    from app.fundamentals.analysis import compute_fundamental_metrics, peer_snapshot
    from app.market_data.markets import Market

    m = compute_fundamental_metrics(provider.get_profile("PEER1", Market.NASDAQ), provider.get_financials("PEER1", Market.NASDAQ))
    snap = peer_snapshot(m)
    assert snap.market_cap == m.valuation.market_cap and snap.market_cap and snap.market_cap > 0
    assert snap.currency == m.valuation.price_currency and snap.currency
