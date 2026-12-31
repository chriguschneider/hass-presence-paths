"""Who was seen in an area, shared by the floor and its rooms (docs/engine.md)."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping
from typing import Any

from .places import INSIDE_APART_M, apart_count, held
from .tracks import Track

SEEN_N = 3
SEEN_WINDOW_S = 20.0
# Tracks come and go every few seconds while people move, so a number of people
# counts only when it was seen in this many steps of SEEN_WINDOW_S.
COUNT_S = 8
# Reflections show up as a person for a few seconds. Only someone who was seen in
# this many steps of SEEN_WINDOW_S keeps an area occupied after the last sighting.
STEADY_S = 15
HOLD_S = 5 * 60.0


def is_time(value: Any) -> bool:
    """A time of a snapshot: a number or None, never a bool."""
    return value is None or (
        isinstance(value, (int, float)) and not isinstance(value, bool)
    )


class Seen:
    """The sightings of one area: the floor or a room.

    Keeps the steps with somebody in the last SEEN_WINDOW_S, the number of
    people per step, the last sighting and the last steady one. It also
    remembers when the first sensor was back after all were offline, so a hold
    that ran out meanwhile starts again from there.
    """

    def __init__(self) -> None:
        self._seen_hist: deque[float] = deque()
        self._count_hist: deque[tuple[float, int]] = deque()
        self.last_seen: float | None = None
        # The last sighting of someone seen steadily: the holds run from here.
        self.last_steady: float | None = None
        # All sensors were offline in the last step.
        self._offline = False
        # When the first sensor was back after all were offline.
        self._back_at: float | None = None

    def step(
        self, now: float, tracks: list[Track], all_offline: bool, active: bool
    ) -> bool:
        """Add the tracks of one step; true when someone is seen steadily.

        `active` is whether the area was occupied before this step.
        """
        if self._offline and not all_offline and active:
            self._back_at = now
        self._offline = all_offline

        if tracks:
            self._seen_hist.append(now)
            self.last_seen = now
        while self._seen_hist and self._seen_hist[0] <= now - SEEN_WINDOW_S:
            self._seen_hist.popleft()
        self._count_hist.append((now, apart_count(tracks, INSIDE_APART_M)))
        while self._count_hist and self._count_hist[0][0] <= now - SEEN_WINDOW_S:
            self._count_hist.popleft()
        steady = bool(tracks) and len(self._seen_hist) >= STEADY_S
        if steady:
            self.last_steady = now
        return steady

    @property
    def seen(self) -> bool:
        """Somebody was seen in SEEN_N of the last SEEN_WINDOW_S."""
        return len(self._seen_hist) >= SEEN_N

    def quiet(self, now: float) -> float | None:
        """Time since the last steady sighting, or since the first sensor was back."""
        if self.last_steady is None:
            return None
        quiet = now - self.last_steady
        if self._back_at is not None:
            quiet = min(quiet, now - self._back_at)
        return quiet

    def count(self, now: float) -> int:
        """The number of people seen in COUNT_S of the last SEEN_WINDOW_S."""
        return held(self._count_hist, now, SEEN_WINDOW_S, COUNT_S)

    def forget(self) -> None:
        """Drop the sightings and the last steady one; the last sighting stays."""
        self._seen_hist.clear()
        self._count_hist.clear()
        self.last_steady = None
        self._back_at = None

    def snapshot(self) -> dict[str, Any]:
        return {"last_seen": self.last_seen, "last_steady": self.last_steady}

    @staticmethod
    def valid(snapshot: Mapping[str, Any]) -> bool:
        return is_time(snapshot.get("last_seen")) and is_time(
            snapshot.get("last_steady")
        )

    def restore(self, snapshot: Mapping[str, Any]) -> None:
        """Take over a snapshot that `valid` accepted."""
        self.last_seen = snapshot.get("last_seen")
        self.last_steady = snapshot.get("last_steady")
