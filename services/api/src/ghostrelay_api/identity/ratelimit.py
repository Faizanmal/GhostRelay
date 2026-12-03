"""Per-client-IP sliding-window limits for anonymous auth endpoints (threat model T-S1, credential stuffing).

Per-account lockout (`auth.login`) stops guessing one account. This limiter stops one client from trying
many accounts: it counts failed logins and signup attempts per IP and answers 429 once a window is full.

Scope and trade-offs:
- State is in process memory, so limits are per API process and reset on restart. A multi-process hub
  should move this to Redis (already in the stack); see docs/blockers.md.
- Behind the web proxy every browser shares the proxy's IP unless `trust_proxy_headers` is set and the
  proxy forwards the client address. Defaults are therefore generous enough for normal shared use.
- Times come from the app clock so tests can advance them.
"""

from __future__ import annotations

import threading
from collections import deque
from datetime import datetime, timedelta

MAX_TRACKED_KEYS = 10_000


class SlidingWindowLimiter:
    def __init__(self, limit: int, window: timedelta) -> None:
        self._limit = limit
        self._window = window
        self._hits: dict[str, deque[datetime]] = {}
        self._lock = threading.Lock()

    def _prune(self, key: str, now: datetime) -> deque[datetime]:
        hits = self._hits.get(key)
        if hits is None:
            if len(self._hits) >= MAX_TRACKED_KEYS:
                # Bounded memory: drop keys whose newest hit is outside the window, else the oldest key.
                cutoff = now - self._window
                stale = [k for k, v in self._hits.items() if not v or v[-1] <= cutoff]
                for k in stale or [next(iter(self._hits))]:
                    del self._hits[k]
            hits = self._hits[key] = deque()
        cutoff = now - self._window
        while hits and hits[0] <= cutoff:
            hits.popleft()
        return hits

    def blocked(self, key: str, now: datetime) -> int | None:
        """Seconds until the next attempt is allowed, or None if the key is under the limit."""
        with self._lock:
            hits = self._prune(key, now)
            if len(hits) < self._limit:
                return None
            return max(1, int((hits[0] + self._window - now).total_seconds()) + 1)

    def hit(self, key: str, now: datetime) -> None:
        with self._lock:
            self._prune(key, now).append(now)


class AuthLimits:
    """The two limiters the auth routes use; one instance per app."""

    def __init__(self, *, failed_logins: int, signups: int, window_seconds: int) -> None:
        window = timedelta(seconds=window_seconds)
        self.failed_logins = SlidingWindowLimiter(failed_logins, window)
        self.signups = SlidingWindowLimiter(signups, window)
