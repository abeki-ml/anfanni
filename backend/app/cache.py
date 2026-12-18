"""A tiny in-memory cache with an expiry time (a "TTL cache").

Think of a sticky note on the fridge: instead of walking to the shop (the database) every time you need to know if there
is milk, you look at the note, and throw the note away after a few seconds so it never gets very out of date.

Used for things that are read on almost every request but change rarely:
  * who is an admin, and whether a learner has saved a profile (`profiles`),
  * the list of learning tracks, which only changes when the content is re-seeded (`catalogue`).

It lives inside one server process. If the site ever runs as several processes each has its own notes, which is fine
because every note expires by itself within seconds.
"""

import threading
import time
from collections.abc import Hashable
from typing import Any

_MISSING = object()


class TTLCache:
    def __init__(self, ttl_seconds: float, max_items: int = 2000) -> None:
        self.ttl = ttl_seconds
        self.max_items = max_items
        self._items: dict[Hashable, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def get(self, key: Hashable, default: Any = None) -> Any:
        with self._lock:
            entry = self._items.get(key)
            if entry is None:
                return default
            expires_at, value = entry
            if expires_at < time.monotonic():
                del self._items[key]
                return default
            return value

    def set(self, key: Hashable, value: Any) -> None:
        with self._lock:
            if len(self._items) >= self.max_items and key not in self._items:
                # Full: drop everything that has expired, and if that is not enough, the oldest note.
                now = time.monotonic()
                for stale in [k for k, (expires_at, _) in self._items.items() if expires_at < now]:
                    del self._items[stale]
                if len(self._items) >= self.max_items:
                    del self._items[min(self._items, key=lambda k: self._items[k][0])]
            self._items[key] = (time.monotonic() + self.ttl, value)

    def delete(self, key: Hashable) -> None:
        with self._lock:
            self._items.pop(key, None)

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


# user id -> {"role": "learner" | "admin"}. Only people who HAVE a profile are stored (a missing profile is never cached,
# so a new learner who just saved their profile is recognised at once). Short, because an admin whose role is taken
# away (with the command line, which runs in another process) must lose access within seconds.
profiles = TTLCache(ttl_seconds=30)

# Things that only change when the lesson files are re-seeded.
catalogue = TTLCache(ttl_seconds=60, max_items=50)

# "Have we already closed the opportunities whose deadline passed?" Every public page used to check that on every visit.
# Deadlines are whole days, so once every 30 seconds is plenty (and an admin change makes it run again at once).
sweeps = TTLCache(ttl_seconds=30, max_items=1)


def clear_all() -> None:
    """Forget everything (used by the tests, and after anything that changes a profile or the content in this process)."""
    profiles.clear()
    catalogue.clear()
    sweeps.clear()
