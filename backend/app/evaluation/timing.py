"""Response time: per report (task started -> completed) and per agent (task_steps.duration_ms)."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any

from app.evaluation.completion import NOT_RUN

TREND_TASKS = 30


def percentile(values: list[float], q: float) -> float | None:
    """Linear interpolation between closest ranks (the numpy default), q in 0..1."""
    xs = sorted(v for v in values if v is not None and not math.isnan(v))
    if not xs:
        return None
    pos = (len(xs) - 1) * q
    lo, hi = math.floor(pos), math.ceil(pos)
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo)


def stats(values: list[float], digits: int = 3) -> dict[str, Any]:
    xs = [v for v in values if v is not None]
    if not xs:
        return {"count": 0, "mean": None, "median": None, "p90": None, "max": None}
    r = lambda v: round(v, digits)  # noqa: E731
    return {"count": len(xs), "mean": r(sum(xs) / len(xs)), "median": r(percentile(xs, 0.5)), "p90": r(percentile(xs, 0.9)),
            "max": r(max(xs))}


def report_seconds(rec: dict[str, Any]) -> float | None:
    """Seconds from the start of the task (or its creation, for older tasks) to its completion; None while running."""
    end: datetime | None = rec.get("completed_at")
    start: datetime | None = rec.get("started_at") or rec.get("created_at")
    if rec.get("outcome") == "Running" or not end or not start:
        return None
    return max(0.0, (end - start).total_seconds())


def step_durations(records: list[dict[str, Any]]) -> dict[str, list[float]]:
    per: dict[str, list[float]] = {}
    for r in records:
        for s in r.get("steps", []):
            if s.get("duration_ms") is None or s.get("status") in NOT_RUN:
                continue
            per.setdefault(s.get("agent") or s["step"], []).append(float(s["duration_ms"]))
    return per


def timing_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    secs = [(r, report_seconds(r)) for r in records]
    per_agent = [{"agent": a, **stats(v, 1)} for a, v in step_durations(records).items()]
    per_agent.sort(key=lambda a: a["agent"])
    slowest = max(per_agent, key=lambda a: a["median"] or 0, default=None)
    finished = sorted(((r, s) for r, s in secs if s is not None), key=lambda x: x[0]["created_at"])[-TREND_TASKS:]
    return {
        "per_report_seconds": stats([s for _, s in secs if s is not None], 2),
        "per_agent_ms": per_agent,
        "slowest_agent": {"agent": slowest["agent"], "median_ms": slowest["median"], "p90_ms": slowest["p90"]} if slowest else None,
        "trend": [{"task_id": r["task_id"], "ticker": r["ticker"], "mode": r.get("mode"), "created_at": r["created_at"].isoformat(),
                   "seconds": round(s, 2), "outcome": r["outcome"]} for r, s in finished],
    }
