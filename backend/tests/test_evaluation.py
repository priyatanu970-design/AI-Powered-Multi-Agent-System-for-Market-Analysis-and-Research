"""Module 10: evaluation functions, endpoints, link checker, request logging and access control. No network."""

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.evaluation import links as link_mod
from app.evaluation.citations import correctness, coverage, parse_number, resolution, source_completeness, table_rows, uncited_interpretations
from app.evaluation.completion import agent_success, completion_summary, retry_summary, task_outcome
from app.evaluation.cost import report_resources, verify_api_cost
from app.evaluation.timing import percentile, report_seconds, stats, timing_summary
from app.main import app, create_app
from app.market_data.usage import map_with_context, metering
from app.market_data.yfinance_provider import _TTLCache
from app.models import AgentResult, LinkCheck, ResearchTask
from tests.conftest import csrf, login, register

T0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)


# ============================================================================================== fixtures
def rec(task_id=1, status="Completed", report_status="Complete", mode="full", seconds=10.0, steps=None, has_report=True):
    return {"task_id": task_id, "ticker": "ACME", "mode": mode, "status": status, "report_status": report_status,
            "outcome": task_outcome(status, report_status, has_report), "created_at": T0 + timedelta(minutes=task_id),
            "started_at": T0 + timedelta(minutes=task_id), "completed_at": T0 + timedelta(minutes=task_id, seconds=seconds),
            "steps": steps or [], "outputs": {}, "report": None, "markdown": None, "resource_usage": None}


def step(name, status="completed", attempts=1, ms=100, agent=None):
    return {"step": name, "agent": agent or name, "status": status, "attempts": attempts, "duration_ms": ms}


REPORT = {
    "sections": [
        {"id": "overview", "blocks": [
            {"label": "fact", "heading": "Price snapshot", "citations": ["S1"],
             "text": "| Company | Last close | Date |\n|---|---|---|\n| ACME | 101.50 USD | 2026-12-01 |"},
            {"label": "calculated", "heading": None, "citations": ["S1"],
             "text": "Period return over the analysis period (1 Year) is calculated from the first and last close.\n\n"
                     "| Company | Period return | 52-week high / low |\n|---|---|---|\n| ACME | +1.5% (2026-11-27 to 2026-12-01) | n/a |"},
        ]},
        {"id": "fundamental", "blocks": [
            {"label": "calculated", "heading": "Ratios by fiscal year", "citations": ["S2"],
             "text": "Ratios computed.\n\n| Metric | FY 2025-12-31 |\n|---|---|\n| Gross margin | 40.0% |\n| Operating margin | 20.0% |\n"
                     "| Net margin | 10.0% |\n| ROE | 25.0% |\n| Debt-to-equity | 0.50x |"},
            {"label": "interpretation", "heading": None, "citations": [], "text": "Looks fine."},
            {"label": "fact", "heading": "Uncited", "citations": [], "text": "A fact without a source."},
        ]},
        {"id": "news", "blocks": [
            {"label": "fact", "heading": "Recent news", "citations": ["S3", "S9"],
             "text": "- [2026-11-30] ACME wins - Wire (https://example.com/a) [S3]"},
        ]},
    ],
    "executive_summary": [{"topic": "Trend", "label": "calculated", "text": "x", "citations": ["S1"]}],
    "sources": [
        {"id": "S1", "source_type": "price_history", "url": "https://example.com/p", "retrieved_at": "2026-12-01T10:00:00Z"},
        {"id": "S2", "source_type": "financial_statements", "url": "https://example.com/f", "retrieved_at": "2026-12-01T10:00:00Z"},
        {"id": "S3", "source_type": "news", "url": "https://example.com/a", "retrieved_at": "2026-12-01T10:00:00Z", "published_at": None},
        {"id": "S4", "source_type": "model_card", "url": None, "retrieved_at": "2026-12-01T10:00:00Z"},
    ],
}
OUTPUTS = {
    "market_data": {"ticker": "ACME", "bars": [
        {"date": "2026-11-27", "close": 100.0}, {"date": "2026-11-28", "close": None}, {"date": "2026-11-30", "close": 99.0},
        {"date": "2026-12-01", "close": 101.5}]},
    "fundamental_analysis": {"metrics": {"years": [{"period_end": "2025-12-31", "revenue": 1000.0, "gross_profit": 400.0,
                                                    "operating_income": 200.0, "net_income": 100.0, "shareholders_equity": 400.0,
                                                    "total_debt": 200.0}]}},
}
STORED = [{"source_type": "news", "url": "https://example.com/a", "published_at": datetime(2026, 11, 30, 22, 0, tzinfo=timezone.utc)}]


# ============================================================================================== completion
def test_task_outcome_and_completion_by_routing():
    assert task_outcome("Completed", "Complete") == "Completed"
    assert task_outcome("Completed", "Partial") == "Partial"
    assert task_outcome("Completed", "Complete", has_report=False) == "Failed"
    assert task_outcome("Failed", None) == "Failed"
    assert task_outcome("Processing", None) == "Running"
    recs = [rec(1), rec(2, report_status="Partial", mode="focus"), rec(3, status="Failed", report_status=None, mode="comparison"),
            rec(4, status="Processing", report_status=None)]
    s = completion_summary(recs)
    assert (s["completed"], s["partial"], s["failed"], s["running"], s["finished"]) == (1, 1, 1, 1, 3)
    assert s["completion_rate"] == round(2 / 3, 4) and s["complete_rate"] == round(1 / 3, 4)
    assert s["by_routing"]["focus"]["partial"] == 1 and s["by_routing"]["comparison"]["completion_rate"] == 0.0
    assert "unknown" not in s["by_routing"]


def test_agent_success_and_retries():
    recs = [rec(1, steps=[step("news", "completed", attempts=2), step("risk", "unavailable", attempts=3), step("technical", "not_needed", ms=None)]),
            rec(2, steps=[step("news", "completed_with_gaps"), step("risk", "completed")])]
    agents = {a["agent"]: a for a in agent_success(recs)}
    assert agents["news"]["ran"] == 2 and agents["news"]["success_rate"] == 1.0
    assert agents["risk"]["unavailable"] == 1 and agents["risk"]["success_rate"] == 0.5
    assert agents["technical"]["not_needed"] == 1 and agents["technical"]["ran"] == 0 and agents["technical"]["success_rate"] is None
    r = retry_summary(recs)
    assert (r["retries_used"], r["steps_retried"], r["recovered"], r["not_recovered"], r["recovery_rate"]) == (3, 2, 1, 1, 0.5)


# ============================================================================================== timing
def test_percentiles_and_stats():
    assert percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9) == pytest.approx(9.1)  # numpy's linear method
    assert percentile([], 0.5) is None
    s = stats([4.0, 1.0, 3.0, 2.0])
    assert s == {"count": 4, "mean": 2.5, "median": 2.5, "p90": 3.7, "max": 4.0}
    assert stats([])["median"] is None


def test_timing_summary_per_report_and_agent():
    recs = [rec(1, seconds=10, steps=[step("news", ms=100), step("risk", ms=900)]),
            rec(2, seconds=20, steps=[step("news", ms=300), step("risk", ms=700), step("technical", "not_needed", ms=50)]),
            rec(3, status="Processing", report_status=None)]
    assert report_seconds(recs[0]) == 10 and report_seconds(recs[2]) is None
    t = timing_summary(recs)
    assert t["per_report_seconds"]["count"] == 2 and t["per_report_seconds"]["median"] == 15
    agents = {a["agent"]: a for a in t["per_agent_ms"]}
    assert agents["news"]["median"] == 200 and "technical" not in agents  # not-needed steps do not count
    assert t["slowest_agent"]["agent"] == "risk" and t["slowest_agent"]["median_ms"] == 800
    assert [p["task_id"] for p in t["trend"]] == [1, 2]


# ============================================================================================== cost
def test_api_cost_verified_only_when_every_check_passes():
    clean = Settings(gemini_api_key="", market_data_provider="yfinance")
    v = verify_api_cost(clean, [rec()])
    assert v["verified"] and v["api_cost_usd"] == 0.0 and v["api_cost_inr"] == 0.0
    keyed = verify_api_cost(Settings(gemini_api_key="abc", market_data_provider="yfinance"), [rec()])
    assert not keyed["verified"] and keyed["api_cost_usd"] is None  # never "0" unless verified
    llm_rec = {**rec(), "outputs": {"fundamental_analysis": {"interpretation": {}, "generated_by": "gemini:gemini-2.5-flash"}}}
    assert not verify_api_cost(clean, [llm_rec])["verified"]
    assert not verify_api_cost(Settings(gemini_api_key="", market_data_provider="paidvendor"), [rec()])["verified"]


def test_report_resources_reads_measured_usage_and_file_sizes():
    r = {**rec(steps=[step("news", ms=1500), step("risk", ms=500)]), "markdown": "héllo",
         "resource_usage": {"external_requests": 7, "cache_hits": 2, "by_kind": {"history": 7}, "provider": "Yahoo"},
         "report": {"completeness": {"formats": {"pdf_bytes": 1000, "pdf_ok": True, "xlsx_bytes": 900, "xlsx_ok": False}}}}
    res = report_resources(r)
    assert res["external_requests"] == 7 and res["compute_seconds"] == 2.0 and res["markdown_bytes"] == 6
    assert res["pdf_bytes"] == 1000 and res["xlsx_bytes"] is None  # a failed file has no size
    assert report_resources(rec())["external_requests"] is None  # not measured is not 0


def test_request_meter_counts_cache_misses_per_task_and_follows_threads():
    cache = _TTLCache(60)
    with metering("Yahoo") as m:
        cache.get_or_set(("history", "A"), lambda: 1)
        cache.get_or_set(("history", "A"), lambda: 1)  # hit
        cache.get_or_set(("financials", "A"), lambda: 2, calls=3)
        with ThreadPoolExecutor(max_workers=2) as pool:
            map_with_context(pool, lambda k: cache.get_or_set(("info", k), lambda: k), ["X", "Y"])
    assert m.as_dict() == {"external_requests": 6, "cache_hits": 1, "by_kind": {"financials": 3, "history": 1, "info": 2},
                           "provider": "Yahoo"}
    cache.get_or_set(("history", "B"), lambda: 1)  # outside a task: nobody is counted
    assert m.external == 6


# ============================================================================================== citations
def test_coverage_resolution_completeness_and_uncited():
    c = coverage(REPORT)
    assert (c["blocks"], c["cited"]) == (6, 5) and c["uncited"][0]["heading"] == "Uncited"
    r = resolution(REPORT)
    assert r["citations"] == 6 and r["unresolved_ids"] == ["S9"] and r["rate"] == round(5 / 6, 4)
    sc = source_completeness(REPORT)
    assert (sc["external_sources"], sc["complete"], sc["internal_sources"]) == (3, 2, 1)
    assert sc["incomplete"] == [{"id": "S3", "source_type": "news", "missing": ["published_at"]}]
    assert uncited_interpretations(REPORT)["without_citation"] == 1


def test_parsing_helpers():
    assert parse_number("2,533.00 INR") == 2533.0 and parse_number("-23.5% (x)") == pytest.approx(-0.235)
    assert parse_number("0.11x") == 0.11 and parse_number("n/a") is None
    assert table_rows("| a | b |\n|---|---|\n| 1 | 2 |") == [["a", "b"], ["1", "2"]]


def test_correctness_matches_when_values_agree():
    c = correctness(REPORT, OUTPUTS, STORED, "ACME")
    assert c["mismatches"] == 0 and c["rate"] == 1.0
    assert c["by_kind"]["ratio"]["checks"] == 5 and c["by_kind"]["last_close"]["matches"] == 1
    assert c["by_kind"]["period_return"]["checks"] == 1 and c["by_kind"]["news_date"]["checks"] == 1


def test_correctness_catches_a_deliberately_wrong_cited_value():
    import copy
    bad = copy.deepcopy(REPORT)
    bad["sections"][0]["blocks"][0]["text"] = bad["sections"][0]["blocks"][0]["text"].replace("101.50", "111.50")
    bad["sections"][1]["blocks"][0]["text"] = bad["sections"][1]["blocks"][0]["text"].replace("| Net margin | 10.0% |", "| Net margin | 12.0% |")
    bad["sections"][2]["blocks"][0]["text"] = bad["sections"][2]["blocks"][0]["text"].replace("2026-11-30", "2026-11-29")
    c = correctness(bad, OUTPUTS, STORED, "ACME")
    wrong = {m["label"]: m for m in c["mismatch_items"]}
    assert c["mismatches"] == 3
    assert wrong["ACME last close"]["shown"] == 111.5 and wrong["ACME last close"]["derived"] == 101.5
    assert wrong["Net margin FY 2025-12-31"]["shown"] == pytest.approx(0.12) and wrong["Net margin FY 2025-12-31"]["derived"] == 0.1
    assert any(k.startswith("news date") for k in wrong)


# ============================================================================================== link checker
def _transport(calls: list):
    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, str(request.url)))
        url = str(request.url)
        if "timeout" in url:
            raise httpx.ReadTimeout("slow", request=request)
        if url.endswith("/ok"):
            return httpx.Response(200)
        if url.endswith("/old"):
            return httpx.Response(301, headers={"Location": "https://site.test/new"})
        if url.endswith("/new"):
            return httpx.Response(200)
        if url.endswith("/nohead"):
            return httpx.Response(405) if request.method == "HEAD" else httpx.Response(200)
        if url.endswith("/busy"):
            return httpx.Response(429)
        if url.endswith("/bots-not-welcome"):
            return httpx.Response(403)
        return httpx.Response(404)
    return httpx.MockTransport(handler)


def test_link_checker_outcomes_and_cache(db_session):
    calls: list = []
    urls = ["https://site.test/ok", "https://site.test/old", "https://site.test/gone", "https://site.test/timeout",
            "https://site.test/nohead", "https://site.test/busy", "https://site.test/bots-not-welcome", "ftp://site.test/file"]
    res = {r["url"]: r for r in link_mod.check_links(db_session, urls, transport=_transport(calls))}
    assert res["https://site.test/ok"]["outcome"] == "reachable"
    assert res["https://site.test/old"]["outcome"] == "redirected" and res["https://site.test/old"]["final_url"] == "https://site.test/new"
    assert res["https://site.test/gone"]["outcome"] == "broken" and res["https://site.test/gone"]["status_code"] == 404
    assert res["https://site.test/timeout"]["outcome"] == "broken" and "timed out" in res["https://site.test/timeout"]["detail"]
    assert res["https://site.test/nohead"]["outcome"] == "reachable" and res["https://site.test/nohead"]["method"] == "GET"
    assert res["https://site.test/busy"]["outcome"] == "skipped"
    assert res["https://site.test/bots-not-welcome"]["outcome"] == "skipped" and "refuses automated" in res["https://site.test/bots-not-welcome"]["detail"]
    assert res["ftp://site.test/file"]["outcome"] == "skipped"
    assert db_session.query(LinkCheck).count() == 8
    n = len(calls)
    again = link_mod.check_links(db_session, urls, transport=_transport(calls))
    assert len(calls) == n and all(r["cached"] for r in again)  # served from the 24 h cache
    health = link_mod.link_health(again, len(urls))
    assert (health["reachable"], health["redirected"], health["broken"], health["skipped"]) == (2, 1, 2, 3)
    assert health["healthy_rate"] == 0.6 and health["checked_at"]


def test_link_checker_rechecks_expired_results(db_session):
    calls: list = []
    link_mod.check_links(db_session, ["https://site.test/ok"], transport=_transport(calls))
    row = db_session.query(LinkCheck).one()
    row.checked_at = datetime.now(timezone.utc) - timedelta(hours=25)
    db_session.commit()
    res = link_mod.check_links(db_session, ["https://site.test/ok"], transport=_transport(calls))
    assert len(calls) == 2 and res[0]["cached"] is False and db_session.query(LinkCheck).count() == 1


def test_link_check_endpoint_rate_limited(auth_client, monkeypatch):
    calls: list = []
    real = link_mod.check_links
    monkeypatch.setattr(link_mod, "check_links", lambda db, urls: real(db, urls, transport=_transport(calls)))
    r = auth_client.post("/api/evaluation/links/check", headers=csrf(auth_client))
    assert r.status_code == 200 and r.json()["links"] == 0
    r2 = auth_client.post("/api/evaluation/links/check", headers=csrf(auth_client))
    assert r2.status_code == 429 and int(r2.headers["Retry-After"]) > 0
    with pytest.raises(link_mod.RateLimited):
        link_mod.claim_slot(99, now=1000.0) or link_mod.claim_slot(99, now=1000.0 + 599)
    link_mod.claim_slot(99, now=1000.0 + 601)  # ten minutes later it is allowed again


# ============================================================================================== endpoints on real runs
def run(client, **body):
    r = client.post("/api/research", json={"ticker": "ACME", "market": "NASDAQ", **body}, headers=csrf(client))
    assert r.status_code == 202, r.text
    return r.json()["task_id"]


def test_summary_empty_state(auth_client):
    s = auth_client.get("/api/evaluation/summary").json()
    assert s["empty"] is True and s["tasks_evaluated"] == 0 and s["reports"] == []
    assert s["cost"]["verified"] is True  # the test settings have no key and no LLM output exists


def test_summary_and_task_evaluation_on_a_real_run(auth_client, db_session):
    tid = run(auth_client)
    s = auth_client.get("/api/evaluation/summary").json()
    assert s["tasks_evaluated"] == 1 and s["completion"]["completed"] == 1
    assert s["citations"]["coverage"]["rate"] == 1.0 and s["citations"]["resolution"]["rate"] == 1.0
    assert s["citations"]["correctness"]["checks"] > 5 and s["citations"]["correctness"]["rate"] == 1.0
    assert s["reports"][0]["task_id"] == tid and s["reports"][0]["external_requests"] == 0  # the fake provider is local
    task = db_session.get(ResearchTask, tid)
    assert task.resource_usage["external_requests"] == 0 and task.resource_usage["provider"] == "Fake provider"
    t = auth_client.get(f"/api/evaluation/tasks/{tid}").json()
    assert t["scope"] == "task" and t["task"]["task_id"] == tid and t["task"]["citations"]["correctness"]["items"]
    # tamper with the stored report: the evaluation must catch the wrong cited value
    row = db_session.query(AgentResult).filter_by(task_id=tid, agent_name="report_agent").one()
    out = dict(row.output_json)
    sections = [dict(s) for s in out["sections"]]
    ov = next(s for s in sections if s["id"] == "overview")
    blocks = [dict(b) for b in ov["blocks"]]
    snap = next(b for b in blocks if b.get("heading") == "Price snapshot")
    first_row = table_rows(snap["text"])[1]
    snap["text"] = snap["text"].replace(first_row[1], "1.00 USD", 1)
    ov["blocks"] = blocks
    out["sections"] = sections
    row.output_json = out
    db_session.commit()
    bad = auth_client.get(f"/api/evaluation/tasks/{tid}").json()
    mm = bad["mismatches"]
    assert len(mm) == 1 and mm[0]["kind"] == "last_close" and mm[0]["shown"] == 1.0 and mm[0]["derived"] != 1.0


def test_demo_fault_runs_show_retries_and_partial(auth_client, monkeypatch):
    monkeypatch.setenv("DEMO_FAULTS_ENABLED", "true")
    get_settings.cache_clear()
    run(auth_client, simulate={"news": "fail_once"})
    run(auth_client, simulate={"news": "fail_always"})
    s = auth_client.get("/api/evaluation/summary").json()
    assert s["retries"]["steps_retried"] == 2 and s["retries"]["recovered"] == 1
    news = next(a for a in s["agents"] if a["agent"] == "news_analysis")
    assert news["completed"] == 1 and news["unavailable"] == 1
    assert s["completion"]["completed"] + s["completion"]["partial"] == 2
    get_settings.cache_clear()


def test_calculation_accuracy_reads_the_notebook_files(auth_client):
    c = auth_client.get("/api/evaluation/calculations").json()
    if not c["risk"]["available"]:
        pytest.skip("data/processed/risk_validation_results.xlsx not present")
    assert c["risk"]["max_abs_difference"] < 1e-9 and c["risk"]["measures_checked"] >= 5
    assert 4.0 < c["risk"]["var_breach"]["overall_pct"] < 7.0
    assert c["models"]["trend"]["models"] and c["models"]["sentiment"]["models"]


# ============================================================================================== access control
def test_evaluation_endpoints_need_sign_in(client):
    assert client.get("/api/evaluation/summary").status_code == 401
    assert client.get("/api/evaluation/tasks/1").status_code == 401
    assert client.get("/api/evaluation/calculations").status_code == 401
    assert client.post("/api/evaluation/links/check").status_code == 401


PUBLIC = {("POST", "/api/auth/register"), ("POST", "/api/auth/login"), ("POST", "/api/auth/logout"), ("GET", "/api/health")}


def test_every_api_route_except_auth_and_health_requires_sign_in(client):
    """Walks every operation in the OpenAPI schema (so a new route is covered automatically)."""
    checked = 0
    for path, ops in app.openapi()["paths"].items():
        if not path.startswith("/api"):
            continue
        for method in ops:
            method = method.upper()
            if (method, path) in PUBLIC:
                continue
            url = re.sub(r"\{(\w+)\}", lambda m: {"ticker": "ACME", "step": "news"}.get(m.group(1), "1"), path)
            r = client.request(method, url)
            assert r.status_code == 401, f"{method} {path} answered {r.status_code} without sign-in"
            checked += 1
    assert checked >= 30


def two_users(client):
    assert register(client).status_code == 201 and login(client).status_code == 200
    tid = run(client)
    client.cookies.clear()
    assert register(client, email="bob@example.com", name="Bob Jones").status_code == 201
    assert login(client, email="bob@example.com").status_code == 200
    return tid


def test_users_never_read_another_users_tasks_sources_reports_or_evaluation(client):
    tid = two_users(client)  # alice's task; bob is signed in now
    h = csrf(client)
    for method, path in [("GET", f"/api/research/{tid}"), ("GET", f"/api/research/{tid}/steps"),
                         ("GET", f"/api/research/{tid}/report.md"), ("GET", f"/api/research/{tid}/report.pdf"),
                         ("GET", f"/api/research/{tid}/report.xlsx"), ("POST", f"/api/research/{tid}/rerun"),
                         ("POST", f"/api/research/{tid}/steps/news/retry"), ("DELETE", f"/api/research/{tid}"),
                         ("GET", f"/api/evaluation/tasks/{tid}")]:
        r = client.request(method, path, headers=h)
        assert r.status_code in (403, 404), f"{method} {path} answered {r.status_code} for another user"
    r = client.post("/api/evaluation/links/check", json={"task_id": tid}, headers=h)
    assert r.status_code == 404
    assert client.get("/api/research").json() == []
    assert client.get("/api/sources").json() == []
    s = client.get("/api/evaluation/summary").json()
    assert s["tasks_evaluated"] == 0 and s["links"]["links"] == 0
    assert all(x["task_id"] != tid for x in client.get("/api/research/history").json().get("items", []))


# ============================================================================================== logging, health, config
def test_request_log_has_request_id_and_never_secrets(client, caplog):
    caplog.set_level(logging.DEBUG)
    password = "Sup3rSecretPass!"
    assert register(client, email="carol@example.com", password=password, name="Carol Lee").status_code == 201
    r = login(client, email="carol@example.com", password=password)
    token, csrf_token = client.cookies.get("access_token"), client.cookies.get("csrf_token")
    me = client.get("/api/auth/me?token=query-secret-123", headers={"X-Request-ID": "trace-abc_1"})
    assert me.headers["X-Request-ID"] == "trace-abc_1"
    bad = client.get("/api/health", headers={"X-Request-ID": "bad id with spaces <script>"})
    assert bad.headers["X-Request-ID"] != "bad id with spaces <script>" and len(bad.headers["X-Request-ID"]) == 32
    client.get("/api/evaluation/summary", headers={"Authorization": f"Bearer {token}"})
    # everything the server side logged (the test client's own httpx lines are not server logs)
    text = "\n".join(f"{r.name} {r.getMessage()}" for r in caplog.records if not r.name.startswith("httpx"))
    lines = [rec.getMessage() for rec in caplog.records if rec.name == "stockit.request"]
    assert any(line.startswith("GET /api/auth/me 200") and "request_id=trace-abc_1" in line and "user_id=" in line
               and "user_id=-" not in line for line in lines)
    assert any(line.startswith("POST /api/auth/login 200") for line in lines) and r.status_code == 200
    for secret in (password, token, csrf_token, "query-secret-123", get_settings().jwt_secret_key):
        assert secret and secret not in text


def test_supervisor_step_logs_include_task_and_step(auth_client, caplog):
    caplog.set_level(logging.INFO, logger="app.supervisor.graph")
    tid = run(auth_client)
    msgs = [r.getMessage() for r in caplog.records if r.name == "app.supervisor.graph"]
    assert any(m.startswith(f"task={tid} step=market_data") and "status=completed" in m for m in msgs)
    assert any(m.startswith(f"task={tid} step=report") for m in msgs)


def test_health_without_sign_in(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["db"] == "ok" and body["version"] == app.version
    assert "jwt" not in str(body).lower() and "secret" not in str(body).lower()


def test_jwt_secret_required_outside_development_and_test():
    default = "change-me-in-env"
    Settings(environment="development", jwt_secret_key=default).check_production_safety()  # fine locally
    Settings(environment="test", jwt_secret_key=default).check_production_safety()
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        Settings(environment="staging", jwt_secret_key=default).check_production_safety()
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        Settings(environment="production", cookie_secure=True, jwt_secret_key="short").check_production_safety()
    with pytest.raises(RuntimeError, match="COOKIE_SECURE"):
        Settings(environment="production", jwt_secret_key="x" * 40, cookie_secure=False).check_production_safety()
    Settings(environment="production", jwt_secret_key="x" * 40, cookie_secure=True).check_production_safety()


def test_cookies_httponly_samesite_and_secure_when_configured(client, monkeypatch):
    assert register(client).status_code == 201
    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    r = login(client)
    cookies = r.headers.get_list("set-cookie")
    access = next(c for c in cookies if c.startswith("access_token="))
    assert "HttpOnly" in access and "SameSite=lax" in access and "Secure" in access
    assert all("Secure" in c and "SameSite" in c for c in cookies)
    get_settings.cache_clear()


def test_cors_origins_come_from_the_environment(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.org, https://other.example.org")
    get_settings.cache_clear()
    try:
        c = TestClient(create_app())
        pre = {"Access-Control-Request-Method": "GET"}
        ok = c.options("/api/health", headers={"Origin": "https://app.example.org", **pre})
        assert ok.headers.get("access-control-allow-origin") == "https://app.example.org"
        assert "x-request-id" in ok.headers.get("access-control-allow-headers", "").lower() or ok.status_code == 200
        no = c.options("/api/health", headers={"Origin": "http://evil.test", **pre})
        assert no.headers.get("access-control-allow-origin") is None
    finally:
        get_settings.cache_clear()
