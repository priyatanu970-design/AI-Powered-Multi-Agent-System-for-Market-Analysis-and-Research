"""Cost: the external API cost is verified to be zero, and the resources each report used are measured.

"0 in API costs" is only claimed when every check passes: no LLM key is configured, the market data provider needs no
key or paid plan, no other *_api_key setting is set, and no stored agent output says it was written by an LLM.
If any check fails, the cost is reported as not verified (None), never as 0.
"""

from __future__ import annotations

from typing import Any

from app.evaluation.timing import stats

FREE_PROVIDERS = {
    "yfinance": "Yahoo Finance through the open-source yfinance package: no API key, no paid plan",
    "dataset": "the offline NIFTY 50 dataset bundled with the project",
}


def _generated_by(value: Any) -> list[str]:
    """Every `generated_by` value anywhere in a stored output."""
    found: list[str] = []
    if isinstance(value, dict):
        for k, v in value.items():
            if k == "generated_by" and isinstance(v, str):
                found.append(v)
            else:
                found += _generated_by(v)
    elif isinstance(value, list):
        for v in value:
            found += _generated_by(v)
    return found


def verify_api_cost(settings: Any, records: list[dict[str, Any]]) -> dict[str, Any]:
    key_fields = [name for name in type(settings).model_fields if name.endswith("api_key")]
    set_keys = [name for name in key_fields if getattr(settings, name, None)]
    llm_outputs = sorted({g for r in records for out in (r.get("outputs") or {}).values() for g in _generated_by(out)
                          if g.lower().startswith(("gemini", "openai", "gpt", "claude", "llm"))})
    provider = getattr(settings, "market_data_provider", None)
    checks = [
        {"check": "No LLM is configured", "ok": not getattr(settings, "llm_enabled", False),
         "detail": "GEMINI_API_KEY is empty, so every agent uses its rule-based path" if not getattr(settings, "llm_enabled", False)
         else "An LLM key is set: LLM calls may cost money"},
        {"check": "No API key of any kind is set", "ok": not set_keys,
         "detail": f"checked settings: {', '.join(key_fields) or 'none'}" + (f"; set: {', '.join(set_keys)}" if set_keys else "")},
        {"check": "The market data provider is free", "ok": provider in FREE_PROVIDERS,
         "detail": FREE_PROVIDERS.get(provider, f"unknown provider {provider!r}")},
        {"check": "No stored agent output was written by an LLM", "ok": not llm_outputs,
         "detail": f"scanned the stored outputs of {len(records)} task(s)" + (f"; found: {', '.join(llm_outputs)}" if llm_outputs else "")},
    ]
    verified = all(c["ok"] for c in checks)
    return {"verified": verified, "api_cost_usd": 0.0 if verified else None, "api_cost_inr": 0.0 if verified else None,
            "checks": checks}


def report_resources(rec: dict[str, Any]) -> dict[str, Any]:
    usage = rec.get("resource_usage") or None
    formats = ((rec.get("report") or {}).get("completeness") or {}).get("formats") or {}
    md = rec.get("markdown")
    durations = [s["duration_ms"] for s in rec.get("steps", []) if s.get("duration_ms") is not None]
    return {
        "external_requests": usage.get("external_requests") if usage else None,  # None: task ran before measuring existed
        "cache_hits": usage.get("cache_hits") if usage else None,
        "by_kind": usage.get("by_kind") if usage else None,
        "provider": usage.get("provider") if usage else None,
        "compute_seconds": round(sum(durations) / 1000, 2) if durations else None,
        "markdown_bytes": len(md.encode("utf-8")) if md else None,
        "pdf_bytes": formats.get("pdf_bytes") if formats.get("pdf_ok") else None,
        "xlsx_bytes": formats.get("xlsx_bytes") if formats.get("xlsx_ok") else None,
    }


def resource_summary(records: list[dict[str, Any]]) -> dict[str, Any]:
    rows = [report_resources(r) for r in records if r["outcome"] != "Running"]
    pick = lambda k: [x[k] for x in rows if x[k] is not None]  # noqa: E731
    return {
        "measured_tasks": len(pick("external_requests")),
        "tasks": len(rows),
        "external_requests": stats(pick("external_requests"), 1),
        "compute_seconds": stats(pick("compute_seconds"), 2),
        "markdown_bytes": stats(pick("markdown_bytes"), 0),
        "pdf_bytes": stats(pick("pdf_bytes"), 0),
        "xlsx_bytes": stats(pick("xlsx_bytes"), 0),
    }
