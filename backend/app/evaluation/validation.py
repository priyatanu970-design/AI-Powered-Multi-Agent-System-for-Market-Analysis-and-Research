"""Calculation accuracy card: reads the result files the notebooks wrote (nothing is recomputed or estimated here).

- data/processed/risk_validation_results.xlsx (notebook 05): app risk maths vs an independent pandas version,
  scenario band calibration, VaR breach rates.
- data/processed/model_results.xlsx (notebooks 03 and 04): trend and sentiment model accuracies.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

DATA_DIR = Path(__file__).resolve().parents[3] / "data" / "processed"
RISK_FILE = "risk_validation_results.xlsx"
MODEL_FILE = "model_results.xlsx"
_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_lock = threading.Lock()


def _sheet(wb, name: str) -> list[dict[str, Any]]:
    if name not in wb.sheetnames:
        return []
    rows = list(wb[name].iter_rows(values_only=True))
    if not rows:
        return []
    head = [str(h) for h in rows[0]]
    return [dict(zip(head, r)) for r in rows[1:] if any(v is not None for v in r)]


def _risk(path: Path) -> dict[str, Any]:
    wb = load_workbook(path, read_only=True, data_only=True)
    try:
        calc = _sheet(wb, "Calculation check")
        calib = _sheet(wb, "Scenario calibration")
        breach = _sheet(wb, "VaR breach rates")
    finally:
        wb.close()
    overall = next((r for r in breach if str(r.get("symbol", "")).upper().startswith("ALL")), None)
    per_stock = [r["breach rate %"] for r in breach if r is not overall and r.get("breach rate %") is not None]
    diffs = [r["max abs difference"] for r in calc if r.get("max abs difference") is not None]
    return {
        "calculation_check": [{"measure": r["measure"], "max_abs_difference": r["max abs difference"], "worst_stock": r["worst stock"],
                               "stocks_checked": r["stocks checked"]} for r in calc],
        "max_abs_difference": max(diffs) if diffs else None,
        "measures_checked": len(calc),
        "stocks_checked": max((r.get("stocks checked") or 0 for r in calc), default=0),
        "scenario_calibration": [{"horizon": r["measure"], "test_points": r["test points"], "inside_band": r["inside 10-90% band"],
                                  "below_bear": r["below bear (ideal 10%)"], "above_bull": r["above bull (ideal 10%)"],
                                  "ideal_inside": 0.8, "ideal_tail": 0.1} for r in calib],
        "var_breach": {"overall_pct": overall["breach rate %"] if overall else None, "ideal_pct": 5.0, "stocks": len(per_stock),
                       "min_pct": min(per_stock) if per_stock else None, "max_pct": max(per_stock) if per_stock else None},
        "notebook": "notebooks/05_risk_validation.ipynb",
    }


def _models(path: Path) -> dict[str, Any]:
    wb = load_workbook(path, read_only=True, data_only=True)
    try:
        trend = _sheet(wb, "03_trend_model")
        sent = _sheet(wb, "04_news_sentiment")
    finally:
        wb.close()
    return {
        "trend": {"notebook": "notebooks/03_trend_model.ipynb",
                  "models": [{"model": r["model"], "test_accuracy": r["test_accuracy"], "test_macro_f1": r["test_macro_f1"]} for r in trend]},
        "sentiment": {"notebook": "notebooks/04_news_sentiment.ipynb",
                      "models": [{"model": r["model"], "test_accuracy": r["test_accuracy"], "test_macro_f1": r["test_macro_f1"]} for r in sent]},
    }


def _cached(name: str, reader) -> dict[str, Any]:
    path = DATA_DIR / name
    if not path.exists():
        return {"available": False, "file": f"data/processed/{name}", "reason": "file not found: run the notebook to create it"}
    mtime = path.stat().st_mtime
    with _lock:
        hit = _cache.get(name)
        if hit and hit[0] == mtime:
            return hit[1]
    try:
        value = {"available": True, "file": f"data/processed/{name}", **reader(path)}
    except Exception as exc:  # a damaged or changed file is reported, not hidden
        value = {"available": False, "file": f"data/processed/{name}", "reason": f"could not read the file ({type(exc).__name__}: {exc})"}
    with _lock:
        _cache[name] = (mtime, value)
    return value


def calculation_accuracy() -> dict[str, Any]:
    return {"risk": _cached(RISK_FILE, _risk), "models": _cached(MODEL_FILE, _models)}
