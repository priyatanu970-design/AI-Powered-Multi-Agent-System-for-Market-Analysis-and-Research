"""Citation quality of one report: coverage, resolution, source completeness, and a correctness spot check.

- COVERAGE: share of fact / calculated blocks (sections and executive summary) with at least one citation.
- RESOLUTION: share of cited ids that exist in the report's Sources list.
- SOURCE COMPLETENESS: share of external sources with a URL and a retrieved time (and a published date for news).
  Internal sources (model files, the run log) have no URL by design and are counted separately.
- CORRECTNESS: values shown in the report are re-derived from the stored data and compared, with a stated tolerance:
  last close, period return (stored daily bars), five ratios per fiscal year (stored statement line items) and news
  dates (stored source rows). A value that cannot be re-derived is counted as "not checkable", never as a match.
"""

from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Any

FACT_LABELS = {"fact", "calculated"}
NEWS_TYPES = {"news", "press_release", "third_party_release"}
INTERNAL_TYPES = {"model_card", "run_log"}
PRICE_TOL = 0.006  # shown with 2 decimals
PCT_TOL = 0.00051  # shown with 1 decimal in percent (0.05 percentage points, plus float slack)
X_TOL = 0.0051  # ratios shown as 0.11x
RATIOS = (  # report row label, stored key, how it is re-derived from the line items, display kind
    ("Gross margin", "gross_margin", ("gross_profit", "revenue"), "pct"),
    ("Operating margin", "operating_margin", ("operating_income", "revenue"), "pct"),
    ("Net margin", "net_margin", ("net_income", "revenue"), "pct"),
    ("ROE", "roe", ("net_income", "shareholders_equity"), "pct"),
    ("Debt-to-equity", "debt_to_equity", ("total_debt", "shareholders_equity"), "x"),
)
_NEWS_LINE = re.compile(r"^- \[(\d{4}-\d{2}-\d{2})\][^\n]*?\((https?://[^)\s]+)\)", re.M)


def _rate(num: int, den: int) -> float | None:
    return round(num / den, 4) if den else None


# ---------------------------------------------------------------------------------------------- blocks and ids
def iter_blocks(report: dict[str, Any]) -> list[dict[str, Any]]:
    """Every labelled block: the section blocks and the executive summary's key findings."""
    out = []
    for s in report.get("sections") or []:
        for b in s.get("blocks") or []:
            out.append({"section": s.get("id"), "heading": b.get("heading"), "label": b.get("label"), "text": b.get("text") or "",
                        "citations": list(b.get("citations") or [])})
    for k in report.get("executive_summary") or []:
        out.append({"section": "executive_summary", "heading": k.get("topic"), "label": k.get("label"), "text": k.get("text") or "",
                    "citations": list(k.get("citations") or [])})
    return out


def coverage(report: dict[str, Any]) -> dict[str, Any]:
    blocks = [b for b in iter_blocks(report) if b["label"] in FACT_LABELS]
    uncited = [{"section": b["section"], "heading": b["heading"], "label": b["label"]} for b in blocks if not b["citations"]]
    return {"blocks": len(blocks), "cited": len(blocks) - len(uncited), "rate": _rate(len(blocks) - len(uncited), len(blocks)),
            "uncited": uncited}


def resolution(report: dict[str, Any]) -> dict[str, Any]:
    ids = {s.get("id") for s in report.get("sources") or []}
    cited = [c for b in iter_blocks(report) for c in b["citations"]]
    bad = sorted({c for c in cited if c not in ids})
    ok = sum(1 for c in cited if c in ids)
    return {"citations": len(cited), "resolved": ok, "rate": _rate(ok, len(cited)), "unresolved_ids": bad}


def source_completeness(report: dict[str, Any]) -> dict[str, Any]:
    external, incomplete, internal = 0, [], 0
    for s in report.get("sources") or []:
        if s.get("source_type") in INTERNAL_TYPES:
            internal += 1
            continue
        external += 1
        missing = [f for f, ok in (("url", s.get("url")), ("retrieved_at", s.get("retrieved_at")),
                                   ("published_at", s.get("published_at") if s.get("source_type") in NEWS_TYPES else True)) if not ok]
        if missing:
            incomplete.append({"id": s.get("id"), "source_type": s.get("source_type"), "missing": missing})
    return {"external_sources": external, "complete": external - len(incomplete), "rate": _rate(external - len(incomplete), external),
            "internal_sources": internal, "incomplete": incomplete}


def uncited_interpretations(report: dict[str, Any]) -> dict[str, Any]:
    blocks = [b for b in iter_blocks(report) if b["label"] == "interpretation"]
    bad = [{"section": b["section"], "heading": b["heading"]} for b in blocks if not b["citations"]]
    return {"interpretations": len(blocks), "without_citation": len(bad), "items": bad}


# ---------------------------------------------------------------------------------------------- parsing helpers
def table_rows(text: str) -> list[list[str]]:
    """Rows of the markdown tables in a block (separator rows dropped)."""
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not (line.startswith("|") and line.endswith("|")):
            continue
        cells = [c.strip() for c in line[1:-1].split("|")]
        if all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
            continue
        rows.append(cells)
    return rows


def parse_number(text: str | None) -> float | None:
    """'2,533.00 INR' -> 2533.0; '-23.5% (...)' -> -0.235; '0.11x' -> 0.11; 'n/a' -> None. Suffixes K/M/B/T are not parsed."""
    if not text:
        return None
    m = re.match(r"^\s*([+-]?[\d,]*\.?\d+)\s*(%|x)?", text.replace("\u2212", "-"))
    if not m:
        return None
    v = float(m.group(1).replace(",", ""))
    return v / 100 if m.group(2) == "%" else v


def _block(report: dict[str, Any], section: str, heading: str | None = None, starts: str | None = None) -> dict | None:
    for b in iter_blocks(report):
        if b["section"] != section:
            continue
        if heading is not None and b["heading"] == heading:
            return b
        if starts is not None and b["text"].startswith(starts):
            return b
    return None


def _valid_bars(output: dict[str, Any] | None) -> list[dict[str, Any]]:
    bars = (output or {}).get("bars") or []
    good = [b for b in bars if isinstance(b.get("close"), (int, float)) and math.isfinite(b["close"]) and b["close"] > 0]
    return sorted(good, key=lambda b: b["date"])


def _check(kind: str, label: str, shown: Any, derived: Any, tol: float | None, basis: str, source: list[str] | None = None,
           ok: bool | None = None) -> dict[str, Any]:
    if ok is None:
        ok = shown is not None and derived is not None and abs(shown - derived) <= tol
    return {"kind": kind, "label": label, "shown": shown, "derived": derived, "tolerance": tol, "ok": bool(ok), "basis": basis,
            "citations": source or []}


def _utc_day(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return value[:10]
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).date().isoformat()


# ---------------------------------------------------------------------------------------------- correctness
def correctness(report: dict[str, Any], outputs: dict[str, Any], stored_sources: list[dict[str, Any]], ticker: str) -> dict[str, Any]:
    """Re-derive cited values from the stored data. outputs = agent_name -> stored output_json; stored_sources = the task's
    source rows ({source_type, url, published_at})."""
    checks: list[dict[str, Any]] = []
    not_checkable: list[str] = []

    def bars_for(t: str) -> list[dict[str, Any]]:
        primary = outputs.get("market_data")
        if primary and (primary.get("ticker") or "").upper() == t.upper():
            return _valid_bars(primary)
        return _valid_bars(outputs.get(f"market_data:{t.upper()}"))

    # 1) last close and its date (overview "Price snapshot" table)
    snap = _block(report, "overview", heading="Price snapshot")
    for row in table_rows(snap["text"])[1:] if snap else []:
        if len(row) < 3:
            continue
        t, shown = row[0], parse_number(row[1])
        bars = bars_for(t)
        if shown is None or not bars:
            not_checkable.append(f"last close of {t}")
            continue
        checks.append(_check("last_close", f"{t} last close", shown, round(bars[-1]["close"], 6), PRICE_TOL,
                             "last valid close in the stored daily bars", snap["citations"]))
        checks.append(_check("last_close_date", f"{t} last close date", row[2], bars[-1]["date"], None,
                             "date of that bar", snap["citations"], ok=row[2] == bars[-1]["date"]))
    # 2) period return (overview, calculated table)
    calc = _block(report, "overview", starts="Period return over the analysis period")
    for row in table_rows(calc["text"])[1:] if calc else []:
        if len(row) < 2:
            continue
        t, shown = row[0], parse_number(row[1])
        bars = bars_for(t)
        if shown is None or len(bars) < 2:
            not_checkable.append(f"period return of {t}")
            continue
        derived = bars[-1]["close"] / bars[0]["close"] - 1
        checks.append(_check("period_return", f"{t} period return", shown, round(derived, 6), PCT_TOL,
                             "last / first valid close in the stored daily bars - 1", calc["citations"]))
    # 3) ratios by fiscal year, re-derived from the stored statement line items
    ratios = _block(report, "fundamental", heading="Ratios by fiscal year")
    years = {y.get("period_end"): y for y in (((outputs.get("fundamental_analysis") or {}).get("metrics") or {}).get("years") or [])}
    if ratios:
        rows = table_rows(ratios["text"])
        header = rows[0] if rows else []
        by_label = {r[0]: r for r in rows[1:]}
        for col, name in enumerate(header[1:], start=1):
            fy = name.removeprefix("FY ").strip()
            y = years.get(fy)
            for label, key, (num_key, den_key), kind in RATIOS:
                row = by_label.get(label)
                if not row or col >= len(row):
                    continue
                shown = parse_number(row[col])
                if y is None:  # that fiscal year is not in the stored statements
                    if shown is not None:
                        not_checkable.append(f"{label} FY {fy}")
                    continue
                num, den = y.get(num_key), y.get(den_key)
                derived = num / den if num is not None and den is not None and den > 0 else None
                if shown is None and derived is None:
                    continue  # n/a in the report and not derivable: nothing to compare
                # a value on one side only is a mismatch
                checks.append(_check("ratio", f"{label} FY {fy}", shown, round(derived, 6) if derived is not None else None,
                                     PCT_TOL if kind == "pct" else X_TOL,
                                     f"{num_key} / {den_key} from the stored statement line items", ratios["citations"]))
    # 4) news dates: each news line's [date] against the stored source row with the same link
    stored = {s.get("url") or s.get("source_url"): (s, "published date of the stored news source row (UTC)")
              for s in stored_sources if s.get("source_type") in NEWS_TYPES}
    news_out = outputs.get("news_analysis") or {}
    for key in ("items", "also_mentions", "announcements"):  # items not stored as source rows (e.g. 'also mentions')
        for it in news_out.get(key) or []:
            if isinstance(it, dict) and it.get("url") and it["url"] not in stored:
                stored[it["url"]] = (it, "published date in the stored News Agent result (UTC)")
    seen: set[str] = set()
    for b in iter_blocks(report):
        if b["section"] != "news" or b["label"] != "fact":
            continue
        for day, url in _NEWS_LINE.findall(b["text"]):
            if url in seen:
                continue
            seen.add(url)
            src, basis = stored.get(url, (None, ""))
            derived = _utc_day(src.get("published_at")) if src else None
            if derived is None:
                not_checkable.append(f"news date for {url}")
                continue
            checks.append(_check("news_date", f"news date ({url[:80]})", day, derived, None, basis, b["citations"], ok=day == derived))
    ok = sum(c["ok"] for c in checks)
    return {"checks": len(checks), "matches": ok, "mismatches": len(checks) - ok, "rate": _rate(ok, len(checks)),
            "by_kind": {k: {"checks": sum(1 for c in checks if c["kind"] == k), "matches": sum(1 for c in checks if c["kind"] == k and c["ok"])}
                        for k in sorted({c["kind"] for c in checks})},
            "mismatch_items": [c for c in checks if not c["ok"]], "not_checkable": not_checkable, "items": checks}


def citation_summary(report: dict[str, Any], outputs: dict[str, Any], stored_sources: list[dict[str, Any]], ticker: str) -> dict[str, Any]:
    return {"coverage": coverage(report), "resolution": resolution(report), "source_completeness": source_completeness(report),
            "uncited_interpretations": uncited_interpretations(report),
            "correctness": correctness(report, outputs, stored_sources, ticker)}
