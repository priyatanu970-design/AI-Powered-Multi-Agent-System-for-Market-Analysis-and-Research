"""Runs one research task end to end and records every step in the database.

Since Module 7 the Supervisor Agent (app.supervisor, a LangGraph graph) manages the process: it understands the request,
plans the steps (market data, technical, fundamental, news, risk, report), assigns each to its specialised agent and tracks
progress in the task_steps table. This function keeps its name and signature, so the router and older callers are unchanged.
"""

import logging
from datetime import datetime, timezone

from app import database
from app.agents.llm import StructuredLLM, get_llm
from app.market_data.base import MarketDataProvider
from app.market_data.provider import get_market_data_provider
from app.market_data.usage import RequestMeter, metering
from app.models import ResearchTask, TaskStatus
from app.supervisor.graph import Supervisor

log = logging.getLogger(__name__)
_USE_DEFAULT = object()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _store_usage(db, task_id: int, meter: RequestMeter, add: bool = False) -> None:
    """Save the measured external requests on the task (a manual retry adds to the first run's numbers)."""
    try:
        db.rollback()  # drop anything half-written by a crash; the Supervisor commits as it goes
        task = db.get(ResearchTask, task_id)
        if task is None:
            return
        usage = meter.as_dict()
        old = task.resource_usage or {}
        if add and old:
            kinds = dict(old.get("by_kind") or {})
            for k, v in usage["by_kind"].items():
                kinds[k] = kinds.get(k, 0) + v
            usage = {"external_requests": (old.get("external_requests") or 0) + usage["external_requests"],
                     "cache_hits": (old.get("cache_hits") or 0) + usage["cache_hits"],
                     "by_kind": dict(sorted(kinds.items())), "provider": usage["provider"] or old.get("provider"),
                     "runs": (old.get("runs") or 1) + 1}
        else:
            usage["runs"] = 1
        task.resource_usage = usage
        db.commit()
    except Exception:  # measuring must never break a research task
        log.exception("Could not store resource usage for task %s", task_id)
        db.rollback()


def run_research_task(
    task_id: int,
    provider: MarketDataProvider | None = None,
    llm: StructuredLLM | None | object = _USE_DEFAULT,
) -> None:
    provider = provider or get_market_data_provider()
    llm = get_llm() if llm is _USE_DEFAULT else llm
    db = database.new_session()
    try:
        with metering(getattr(provider, "name", None)) as meter:
            try:
                Supervisor(db, provider, llm).run(task_id)
            finally:
                _store_usage(db, task_id, meter)
    except Exception as exc:  # a Supervisor bug must not leave the task stuck in Processing
        log.exception("Research task %s failed", task_id)
        db.rollback()
        task = db.get(ResearchTask, task_id)
        if task is not None:
            task.status = TaskStatus.FAILED
            task.error_message = f"Unexpected error: {exc}"
            task.completed_at = _now()
            db.commit()
    finally:
        db.close()


def rerun_research_step(task_id: int, step: str, provider: MarketDataProvider | None = None, llm: StructuredLLM | None | object = _USE_DEFAULT) -> None:
    """Manual retry of one failed / unavailable step; the report is rebuilt afterwards."""
    provider = provider or get_market_data_provider()
    llm = get_llm() if llm is _USE_DEFAULT else llm
    db = database.new_session()
    try:
        with metering(getattr(provider, "name", None)) as meter:
            try:
                Supervisor(db, provider, llm).rerun(task_id, step)
            finally:
                _store_usage(db, task_id, meter, add=True)
    except Exception as exc:
        log.exception("Retry of %s for task %s failed", step, task_id)
        db.rollback()
        task = db.get(ResearchTask, task_id)
        if task is not None:
            task.status = TaskStatus.FAILED
            task.error_message = f"Unexpected error during retry: {exc}"
            task.completed_at = _now()
            db.commit()
    finally:
        db.close()
