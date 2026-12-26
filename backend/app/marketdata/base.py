"""Shared market-data primitives: errors, TTL cache, time helpers."""
from __future__ import annotations

import threading
import time
from datetime import datetime, timezone
from typing import Any


class ProviderError(Exception):
    def __init__(self, message: str, provider: str = "", status_code: int | None = None):
        super().__init__(message)
        self.provider = provider
        self.status_code = status_code


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso_now() -> str:
    return utcnow().isoformat()


def iso_from_ts(ts: float | int) -> str:
    return datetime.fromtimestamp(float(ts), tz=timezone.utc).isoformat()


class TTLCache:
    """Small thread-safe in-process TTL cache.

    A single-process cache is intentional for the default SQLite deployment.
    For multi-worker deployments set REDIS_URL; the interface is the same.
    """

    def __init__(self) -> None:
        self._data: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: str) -> Any | None:
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                return None
            expires, value = entry
            if expires < time.monotonic():
                self._data.pop(key, None)
                return None
            return value

    def set(self, key: str, value: Any, ttl: float) -> None:
        with self._lock:
            self._data[key] = (time.monotonic() + ttl, value)

    def delete_prefix(self, prefix: str) -> None:
        with self._lock:
            for key in [k for k in self._data if k.startswith(prefix)]:
                self._data.pop(key, None)

    def stats(self) -> dict:
        with self._lock:
            now = time.monotonic()
            live = sum(1 for expires, _ in self._data.values() if expires >= now)
            return {"entries": len(self._data), "live": live}
