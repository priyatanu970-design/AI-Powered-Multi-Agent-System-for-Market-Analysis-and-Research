"""EvaluationSummary for the current user, or for one of their tasks. Computed on request from stored rows; only the
link check results are stored (link_checks). Every query is filtered on the signed-in user's id."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.evaluation import links as link_mod
from app.evaluation.citations import citation_summary
from app.evaluation.completion import agent_success, completion_summary, retry_summary, task_outcome
from app.evaluation.cost import report_resources, resource_summary, verify_api_cost
from app.evaluation.timing import report_seconds, timing_summary
from app.models import ResearchTask, SourceDocument

MAX_TASKS = 100  # the newest 100 tasks are evaluated
MAX_MISMATCHES = 100


class EvaluationSummary(BaseModel):
    scope: str  # "user" | "task"
    empty: bool
    generated_at: str
    tasks_evaluated: int
    task_limit: int
    completion: dict[str, Any]
    agents: list[dict[str, Any]]
    retries: dict[str, Any]
    timing: dict[str, Any]
    cost: dict[str, Any]
    resources: dict[str, Any]
    citations: dict[str, Any]
    mismatches: list[dict[str, Any]]
    links: dict[str, Any]
    reports: list[dict[str, Any]]
    task: dict[str, Any] | None = None  # the full evaluation of one task (scope "task")


# ---------------------------------------------------------------------------------------------- records
def _record(t: ResearchTask) -> dict[str, Any]:
    req = t.request
    outputs = {a.agent_name: a.output_json for a in t.agent_results if a.output_json}
    report = outputs.get("report_agent") if t.report is not None else None
    report_status = (req.report_status if req else None) or (report or {}).get("report_status")
    return {
        "task_id": t.task_id, "ticker": t.ticker, "market": t.market, "company_name": t.company_name, "status": t.status,
        "report_status": report_status, "outcome": task_outcome(t.status, report_status, t.report is not None),
        "mode": ((req.plan or {}).get("mode") if req else None), "request_text": req.request_text if req else None,
        "created_at": t.created_at, "started_at": t.started_at, "completed_at": t.completed_at,
        "steps": [{"step": s.step, "agent": s.agent, "status": s.status, "attempts": s.attempts, "duration_ms": s.duration_ms,
                   "required": s.required} for s in t.steps],
        "outputs": outputs, "report": report, "markdown": t.report.report_content if t.report else None,
        "sources": [{"source_type": s.source_type, "url": s.source_url, "published_at": s.published_at, "retrieved_at": s.retrieved_at}
                    for s in t.source_documents],
        "resource_usage": t.resource_usage,
    }


def load_records(db: Session, user_id: int, task_id: int | None = None, limit: int = MAX_TASKS) -> list[dict[str, Any]]:
    stmt = (select(ResearchTask).where(ResearchTask.user_id == user_id)
            .options(selectinload(ResearchTask.steps), selectinload(ResearchTask.agent_results), selectinload(ResearchTask.source_documents),
                     selectinload(ResearchTask.report), selectinload(ResearchTask.request))
            .order_by(ResearchTask.created_at.desc(), ResearchTask.task_id.desc()))
    if task_id is not None:
        stmt = stmt.where(ResearchTask.task_id == task_id)
    return [_record(t) for t in db.scalars(stmt.limit(limit)).all()]


def evaluate_task(rec: dict[str, Any]) -> dict[str, Any]:
    report = rec["report"]
    cit = citation_summary(report, rec["outputs"], rec["sources"], rec["ticker"]) if report else None
    secs = report_seconds(rec)
    comp = (report or {}).get("completeness") or {}
    return {
        "task_id": rec["task_id"], "ticker": rec["ticker"], "market": rec["market"], "company_name": rec["company_name"],
        "mode": rec["mode"], "outcome": rec["outcome"], "status": rec["status"], "request_text": rec["request_text"],
        "created_at": rec["created_at"].isoformat() if rec["created_at"] else None,
        "seconds": round(secs, 2) if secs is not None else None,
        "sources": len(report["sources"]) if report else len(rec["sources"]),
        "sections": {"present": comp.get("present", []), "not_requested": comp.get("not_requested", []),
                     "unavailable": comp.get("unavailable", [])} if report else None,
        "resources": report_resources(rec),
        "citations": cit,
        "steps": rec["steps"],
    }


def _compact(ev: dict[str, Any]) -> dict[str, Any]:
    c = ev["citations"]
    return {**{k: ev[k] for k in ("task_id", "ticker", "market", "company_name", "mode", "outcome", "created_at", "seconds", "sources")},
            "external_requests": ev["resources"]["external_requests"],
            "coverage": c["coverage"]["rate"] if c else None, "resolution": c["resolution"]["rate"] if c else None,
            "source_completeness": c["source_completeness"]["rate"] if c else None,
            "correctness": c["correctness"]["rate"] if c else None, "checks": c["correctness"]["checks"] if c else 0,
            "mismatches": c["correctness"]["mismatches"] if c else 0,
            "uncited_interpretations": c["uncited_interpretations"]["without_citation"] if c else None}


def _pooled(evals: list[dict[str, Any]]) -> dict[str, Any]:
    cs = [e["citations"] for e in evals if e["citations"]]
    tot = lambda part, num, den: (sum(c[part][num] for c in cs), sum(c[part][den] for c in cs))  # noqa: E731
    out = {"reports": len(cs)}
    for part, num, den in (("coverage", "cited", "blocks"), ("resolution", "resolved", "citations"),
                           ("source_completeness", "complete", "external_sources"), ("correctness", "matches", "checks")):
        n, d = tot(part, num, den)
        out[part] = {num: n, den: d, "rate": round(n / d, 4) if d else None}
    out["correctness"]["by_kind"] = {}
    for c in cs:
        for k, v in c["correctness"]["by_kind"].items():
            agg = out["correctness"]["by_kind"].setdefault(k, {"checks": 0, "matches": 0})
            agg["checks"] += v["checks"]
            agg["matches"] += v["matches"]
    out["correctness"]["not_checkable"] = sum(len(c["correctness"]["not_checkable"]) for c in cs)
    out["uncited_interpretations"] = sum(c["uncited_interpretations"]["without_citation"] for c in cs)
    out["interpretations"] = sum(c["uncited_interpretations"]["interpretations"] for c in cs)
    return out


def _mismatches(evals: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for e in evals:
        for m in (e["citations"] or {}).get("correctness", {}).get("mismatch_items", []):
            out.append({"task_id": e["task_id"], "ticker": e["ticker"], **m})
    return out[:MAX_MISMATCHES]


# ---------------------------------------------------------------------------------------------- links
def user_links(db: Session, user_id: int, task_id: int | None = None) -> list[str]:
    """The user's source links (newest first, unique, web links only), capped at the link-check limit."""
    stmt = (select(SourceDocument.source_url).join(ResearchTask, SourceDocument.task_id == ResearchTask.task_id)
            .where(ResearchTask.user_id == user_id, SourceDocument.source_url.is_not(None))
            .order_by(SourceDocument.retrieved_at.desc(), SourceDocument.source_id.desc()))
    if task_id is not None:
        stmt = stmt.where(SourceDocument.task_id == task_id)
    seen: dict[str, None] = {}
    for (url,) in db.execute(stmt):
        if url and url.lower().startswith(("http://", "https://")):
            seen.setdefault(url, None)
    return list(seen)


def links_view(db: Session, user_id: int, task_id: int | None = None) -> dict[str, Any]:
    urls = user_links(db, user_id, task_id)
    scope = urls[:link_mod.MAX_LINKS]
    cached = link_mod.cached_results(db, scope)  # any age; each result says when it was checked
    results = [link_mod._row_dict(cached[u], True) for u in scope if u in cached]
    return {**link_mod.link_health(results, len(scope)), "total_links": len(urls), "limit": link_mod.MAX_LINKS,
            "results": [r for r in results if r["outcome"] in ("broken", "skipped", "redirected")][:50]}


# ---------------------------------------------------------------------------------------------- summaries
def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def build_summary(db: Session, user_id: int, records: list[dict[str, Any]], scope: str, task_id: int | None = None) -> EvaluationSummary:
    evals = [evaluate_task(r) for r in records]
    return EvaluationSummary(
        scope=scope, empty=not records, generated_at=_now(), tasks_evaluated=len(records), task_limit=MAX_TASKS,
        completion=completion_summary(records), agents=agent_success(records), retries=retry_summary(records),
        timing=timing_summary(records), cost=verify_api_cost(get_settings(), records), resources=resource_summary(records),
        citations=_pooled(evals), mismatches=_mismatches(evals), links=links_view(db, user_id, task_id),
        reports=[_compact(e) for e in evals], task=evals[0] if scope == "task" and evals else None,
    )


def user_summary(db: Session, user_id: int) -> EvaluationSummary:
    return build_summary(db, user_id, load_records(db, user_id), "user")


def task_summary(db: Session, user_id: int, task_id: int) -> EvaluationSummary | None:
    recs = load_records(db, user_id, task_id=task_id, limit=1)
    return build_summary(db, user_id, recs, "task", task_id) if recs else None
