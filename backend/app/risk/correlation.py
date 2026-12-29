"""Correlation of daily returns between a stock and its peers (the risk section's correlation heatmap).

Each pair uses the trading days both stocks have (no filling in): Pearson correlation of simple daily returns, computed only when at
least MIN_DAYS returns overlap. A stock whose prices could not be fetched is listed with the reason, never estimated.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence

from app.risk.volatility import simple_returns

MIN_DAYS = 20
MAX_STOCKS = 6


def pearson(a: Sequence[float], b: Sequence[float]) -> float | None:
    n = min(len(a), len(b))
    if n < MIN_DAYS:
        return None
    ma, mb = sum(a) / n, sum(b) / n
    cov = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    va = sum((x - ma) ** 2 for x in a)
    vb = sum((y - mb) ** 2 for y in b)
    if va <= 0 or vb <= 0:
        return None
    return cov / math.sqrt(va * vb)


def _returns_by_date(dates: Sequence[str], closes: Sequence[float]) -> dict[str, float]:
    """Daily return keyed by the day it ends on (needs the previous trading day's close)."""
    rets = {}
    for i in range(1, len(closes)):
        if closes[i - 1] and closes[i - 1] > 0 and closes[i] is not None:
            rets[dates[i]] = closes[i] / closes[i - 1] - 1
    return rets


def correlation_matrix(series: dict[str, tuple[list[str], list[float]]]) -> dict:
    """series: label -> (dates, closes), oldest first. Returns labels, matrix (None where too few shared days) and overlap counts."""
    labels = list(series)
    rets = {k: _returns_by_date(*series[k]) for k in labels}
    matrix: list[list[float | None]] = []
    days: list[list[int]] = []
    for a in labels:
        row, drow = [], []
        for b in labels:
            common = sorted(set(rets[a]) & set(rets[b]))
            drow.append(len(common))
            if a == b:
                row.append(1.0 if len(common) >= MIN_DAYS else None)
                continue
            r = pearson([rets[a][d] for d in common], [rets[b][d] for d in common])
            row.append(None if r is None else round(r, 4))
        matrix.append(row)
        days.append(drow)
    all_common = set.intersection(*(set(r) for r in rets.values())) if rets else set()
    return {"labels": labels, "matrix": matrix, "overlap_days": days,
            "common_start": min(all_common) if all_common else None, "common_end": max(all_common) if all_common else None,
            "min_days": MIN_DAYS}


def fetch_correlations(items: list[tuple[str, str]], fetch: Callable[[str, str], tuple[list[str], list[float]]]) -> dict:
    """items: (ticker, market) pairs, the first being the stock of interest. fetch returns validated (dates, closes)."""
    series: dict[str, tuple[list[str], list[float]]] = {}
    unavailable = []
    for ticker, market in items[:MAX_STOCKS]:
        key = ticker
        if key in series:
            continue
        try:
            dates, closes = fetch(ticker, market)
            if len(closes) < MIN_DAYS + 1:
                raise ValueError(f"only {len(closes)} daily closes")
            series[key] = (dates, closes)
        except Exception as exc:  # a missing peer is listed, the rest still correlate
            unavailable.append({"ticker": ticker, "market": market, "reason": str(exc) or type(exc).__name__})
    out = correlation_matrix(series) if len(series) >= 2 else {"labels": list(series), "matrix": [], "overlap_days": [],
                                                                 "common_start": None, "common_end": None, "min_days": MIN_DAYS}
    out["unavailable"] = unavailable
    out["method"] = "Pearson correlation of simple daily returns on the trading days each pair shares"
    out["daily_returns"] = {k: len(simple_returns(v[1])) for k, v in series.items()}
    return out
