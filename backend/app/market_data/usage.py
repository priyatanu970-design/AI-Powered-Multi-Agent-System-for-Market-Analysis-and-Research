"""A lightweight counter of external data requests, per research task.

The Yahoo provider calls `count_external(kind, n)` every time it really goes to Yahoo (a cache miss); cache hits are
counted separately. The research runner opens a `RequestMeter` around one task, so every agent of that task (also those
running in worker threads, see `submit_with_context`) adds to the same meter, and the totals are stored on the task.
Local providers (the offline dataset, the test fake) never call it, so they count 0 external requests.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import Executor
from contextlib import contextmanager
from contextvars import ContextVar, copy_context
from typing import Any, TypeVar

T = TypeVar("T")
_meter: ContextVar["RequestMeter | None"] = ContextVar("stockit_request_meter", default=None)


class RequestMeter:
    def __init__(self, provider: str | None = None):
        self.provider = provider
        self.external = 0
        self.cache_hits = 0
        self.by_kind: dict[str, int] = {}
        self._lock = threading.Lock()

    def add(self, kind: str, n: int = 1) -> None:
        with self._lock:
            self.external += n
            self.by_kind[kind] = self.by_kind.get(kind, 0) + n

    def hit(self) -> None:
        with self._lock:
            self.cache_hits += 1

    def as_dict(self) -> dict[str, Any]:
        with self._lock:
            return {"external_requests": self.external, "cache_hits": self.cache_hits,
                    "by_kind": dict(sorted(self.by_kind.items())), "provider": self.provider}


def count_external(kind: str, n: int = 1) -> None:
    m = _meter.get()
    if m is not None:
        m.add(kind, n)


def count_cache_hit() -> None:
    m = _meter.get()
    if m is not None:
        m.hit()


@contextmanager
def metering(provider: str | None = None) -> Iterator[RequestMeter]:
    meter = RequestMeter(provider)
    token = _meter.set(meter)
    try:
        yield meter
    finally:
        _meter.reset(token)


def map_with_context(pool: Executor, fn: Callable[[Any], T], items: Iterable[Any]) -> list[T]:
    """Like pool.map, but each call runs in a copy of the caller's context, so the task's meter follows into the thread."""
    futures = [pool.submit(copy_context().run, fn, item) for item in items]
    return [f.result() for f in futures]
