"""Completion: how many research tasks produced a report, by routing type, how each agent fared, and what retries did."""

from __future__ import annotations

from collections import Counter
from typing import Any

OUTCOMES = ("Completed", "Partial", "Failed", "Running")
ROUTINGS = ("full", "focus", "comparison")
AGENT_STATUSES = ("completed", "completed_with_gaps", "unavailable", "failed", "not_needed")
OK_STATUSES = {"completed", "completed_with_gaps"}
NOT_RUN = {"not_needed", "skipped", "pending", "running", "retrying"}  # the step did not (or not yet) finish an attempt


def task_outcome(status: str | None, report_status: str | None, has_report: bool = True) -> str:
    """Completed = a complete report; Partial = a report with sections missing; Failed = no report; Running = not finished."""
    if status in ("Pending", "Processing"):
        return "Running"
    if status == "Completed" and has_report:
        return "Partial" if report_status == "Partial" else "Completed"
    return "Failed"


def _rate(num: int, den: int) -> float | None:
    return round(num / den, 4) if den else None


def _counts(records: list[dict[str, Any]]) -> dict[str, Any]:
    c = Counter(r["outcome"] for r in records)
    finished = c["Completed"] + c["Partial"] + c["Failed"]
    return {
        "total": len(records), **{k.lower(): c[k] for k in OUTCOMES}, "finished": finished,
        "completion_rate": _rate(c["Completed"] + c["Partial"], finished),  # share of finished tasks that produced a report
        "complete_rate": _rate(c["Completed"], finished),  # share with every requested section
    }


def completion_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    by_routing = {}
    for mode in ROUTINGS + ("unknown",):
        rows = [r for r in records if (r.get("mode") or "unknown") == mode]
        if rows or mode != "unknown":
            by_routing[mode] = _counts(rows)
    return {**_counts(records), "by_routing": by_routing}


def agent_success(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Per agent: how its steps ended. success_rate = completed (with or without gaps) / steps that ran."""
    per: dict[str, Counter] = {}
    for r in records:
        for s in r.get("steps", []):
            per.setdefault(s.get("agent") or s["step"], Counter())[s.get("status") or "pending"] += 1
    out = []
    for agent, c in per.items():
        ran = sum(n for st, n in c.items() if st not in NOT_RUN)
        ok = c["completed"] + c["completed_with_gaps"]
        out.append({"agent": agent, **{st: c[st] for st in AGENT_STATUSES}, "skipped": c["skipped"],
                    "ran": ran, "success_rate": _rate(ok, ran)})
    return sorted(out, key=lambda a: a["agent"])


def retry_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Retries used (attempts after the first) and how many retried steps ended with a result (recovered)."""
    retried = recovered = used = 0
    examples = []
    for r in records:
        for s in r.get("steps", []):
            extra = max(0, (s.get("attempts") or 0) - 1)
            if not extra:
                continue
            used += extra
            retried += 1
            ok = s.get("status") in OK_STATUSES
            recovered += ok
            if len(examples) < 20:
                examples.append({"task_id": r["task_id"], "ticker": r["ticker"], "step": s["step"], "attempts": s["attempts"],
                                 "final_status": s.get("status"), "recovered": ok})
    return {"retries_used": used, "steps_retried": retried, "recovered": recovered, "not_recovered": retried - recovered,
            "recovery_rate": _rate(recovered, retried), "examples": examples}
