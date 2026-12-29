"""Optional live check of source links: does each cited URL still answer?

Runs only when the user asks (POST /api/evaluation/links/check), never during report generation. HEAD first, GET when
the site refuses HEAD; 5 s timeout per link; at most 50 links per run; 8 at a time. Results are cached for 24 hours in
the link_checks table, so a repeated run only asks the sites again for links whose result has expired.

Outcomes: reachable (2xx), redirected (ended on 2xx after a redirect), broken (404 / 410 / other 4xx / 5xx / timeout /
connection error), skipped (not a web link, or the site refused the automated check: 401 / 403 / 429 say nothing about
whether the page still exists; it may well open in a browser).
"""

from __future__ import annotations

import asyncio
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import LinkCheck

TIMEOUT_SECONDS = 5.0
MAX_LINKS = 50
CONCURRENCY = 8
CACHE_HOURS = 24
RATE_LIMIT_SECONDS = 600  # one live check per user per 10 minutes
OUTCOMES = ("reachable", "redirected", "broken", "skipped")
USER_AGENT = "StockIT-link-check/1.0 (+source link verification)"
_HEAD_REFUSED = {400, 403, 404, 405, 406, 501}  # some sites answer HEAD wrongly; GET decides

_last_run: dict[int, float] = {}
_lock = threading.Lock()


class RateLimited(Exception):
    def __init__(self, retry_after: int):
        super().__init__(f"A link check already ran in the last {RATE_LIMIT_SECONDS // 60} minutes; try again in {retry_after} s.")
        self.retry_after = retry_after


def claim_slot(user_id: int, now: float | None = None) -> None:
    """Rate limit: raises RateLimited when this user started a check less than 10 minutes ago."""
    now = time.monotonic() if now is None else now
    with _lock:
        last = _last_run.get(user_id)
        if last is not None and now - last < RATE_LIMIT_SECONDS:
            raise RateLimited(int(RATE_LIMIT_SECONDS - (now - last)) + 1)
        _last_run[user_id] = now


def reset_rate_limits() -> None:
    with _lock:
        _last_run.clear()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def classify(status: int, redirected: bool) -> tuple[str, str]:
    if 200 <= status < 300:
        return ("redirected", f"HTTP {status} after a redirect") if redirected else ("reachable", f"HTTP {status}")
    if status == 429:
        return "skipped", "HTTP 429: the site rate-limited the check (says nothing about the link)"
    if status in (401, 403):
        return "skipped", f"HTTP {status}: the site refuses automated checks (the page may still open in a browser)"
    return "broken", f"HTTP {status}"


async def _check_one(client: httpx.AsyncClient, url: str) -> dict[str, Any]:
    if not url.lower().startswith(("http://", "https://")):
        return {"url": url, "outcome": "skipped", "status_code": None, "final_url": None, "detail": "not a web link", "method": None}
    method, resp = "HEAD", None
    try:
        resp = await client.head(url)
        if resp.status_code in _HEAD_REFUSED or resp.status_code >= 500:
            method = "GET"
            async with client.stream("GET", url) as r:  # the body is not downloaded
                resp = r
    except httpx.TimeoutException:
        return {"url": url, "outcome": "broken", "status_code": None, "final_url": None,
                "detail": f"timed out after {TIMEOUT_SECONDS:g} s", "method": method}
    except httpx.HTTPError as exc:
        if method == "HEAD":  # some servers drop HEAD connections: one GET before calling it broken
            try:
                method = "GET"
                async with client.stream("GET", url) as r:
                    resp = r
            except httpx.TimeoutException:
                return {"url": url, "outcome": "broken", "status_code": None, "final_url": None,
                        "detail": f"timed out after {TIMEOUT_SECONDS:g} s", "method": method}
            except httpx.HTTPError as exc2:
                return {"url": url, "outcome": "broken", "status_code": None, "final_url": None,
                        "detail": f"connection failed ({type(exc2).__name__})", "method": method}
        else:
            return {"url": url, "outcome": "broken", "status_code": None, "final_url": None,
                    "detail": f"connection failed ({type(exc).__name__})", "method": method}
    final = str(resp.url)
    redirected = bool(resp.history) and final != url
    outcome, detail = classify(resp.status_code, redirected)
    return {"url": url, "outcome": outcome, "status_code": resp.status_code, "final_url": final if redirected else None,
            "detail": detail, "method": method}


async def _check_all(urls: list[str], transport: httpx.AsyncBaseTransport | None = None) -> list[dict[str, Any]]:
    sem = asyncio.Semaphore(CONCURRENCY)
    async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, follow_redirects=True, transport=transport,
                                 headers={"User-Agent": USER_AGENT}) as client:
        async def guarded(u: str) -> dict[str, Any]:
            async with sem:
                return await _check_one(client, u)
        return await asyncio.gather(*(guarded(u) for u in urls))


def _row_dict(row: LinkCheck, cached: bool) -> dict[str, Any]:
    return {"url": row.url, "outcome": row.outcome, "status_code": row.status_code, "final_url": row.final_url, "detail": row.detail,
            "method": row.method, "checked_at": row.checked_at.isoformat() if row.checked_at else None, "cached": cached}


def cached_results(db: Session, urls: list[str], max_age_hours: float | None = None) -> dict[str, LinkCheck]:
    if not urls:
        return {}
    rows = db.scalars(select(LinkCheck).where(LinkCheck.url.in_(urls))).all()
    if max_age_hours is not None:
        cutoff = _now() - timedelta(hours=max_age_hours)
        rows = [r for r in rows if r.checked_at and r.checked_at >= cutoff]
    return {r.url: r for r in rows}


def check_links(db: Session, urls: list[str], transport: httpx.AsyncBaseTransport | None = None) -> list[dict[str, Any]]:
    """Check up to MAX_LINKS unique URLs, reusing results younger than 24 h; stores fresh results."""
    unique = list(dict.fromkeys(u for u in urls if u))[:MAX_LINKS]
    fresh = cached_results(db, unique, CACHE_HOURS)
    todo = [u for u in unique if u not in fresh]
    results = asyncio.run(_check_all(todo, transport)) if todo else []
    now = _now()
    existing = cached_results(db, todo)  # expired rows are updated in place (url is unique)
    for r in results:
        row = existing.get(r["url"]) or LinkCheck(url=r["url"])
        row.outcome, row.status_code, row.final_url = r["outcome"], r["status_code"], (r["final_url"] or None)
        row.detail, row.method, row.checked_at = (r["detail"] or "")[:255], r["method"], now
        if row.final_url:
            row.final_url = row.final_url[:2048]
        db.add(row)
        existing[r["url"]] = row
    db.commit()
    by_url = {**{u: _row_dict(r, True) for u, r in fresh.items()}, **{u: _row_dict(existing[u], False) for u in todo}}
    return [by_url[u] for u in unique]


def link_health(results: list[dict[str, Any]], total_links: int) -> dict[str, Any]:
    counts = {o: sum(1 for r in results if r["outcome"] == o) for o in OUTCOMES}
    judged = counts["reachable"] + counts["redirected"] + counts["broken"]
    times = [r["checked_at"] for r in results if r.get("checked_at")]
    return {"links": total_links, "checked": len(results), "not_checked": max(0, total_links - len(results)), **counts,
            "healthy_rate": round((counts["reachable"] + counts["redirected"]) / judged, 4) if judged else None,
            "checked_at": max(times) if times else None, "oldest_checked_at": min(times) if times else None}
