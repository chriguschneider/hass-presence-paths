"""Points to paths (docs/engine.md, section 3)."""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from .fusion import FusedPoint

JOIN_M = 1.0
JOIN_SPEED_M_S = 1.2
JOIN_DT_MAX_S = 3.0
END_S = 6.0
CONTINUE_S = 8.0
CONTINUE_M = 1.5


@dataclass(frozen=True)
class Track:
    """A track as seen in one step.

    `continues` is the id of the track this one took over, or None. A track
    that continues another carries its id, so `id == continues` then.
    """

    id: int
    x: float
    y: float
    sensors: frozenset[str]
    continues: int | None = None


@dataclass
class _State:
    id: int
    x: float
    y: float
    last_seen: float
    continues: int | None


class Tracker:
    """Links the points of consecutive steps to tracks."""

    def __init__(self) -> None:
        # Live tracks and ended ones that may still be continued, by id.
        self._tracks: dict[int, _State] = {}
        self._next_id = 1

    def step(self, now: float, points: Iterable[FusedPoint]) -> list[Track]:
        """Update with the points of one step, return the tracks seen in it."""
        points = list(points)
        self._tracks = {
            tid: t
            for tid, t in self._tracks.items()
            if now - t.last_seen <= CONTINUE_S
        }
        live = [t for t in self._tracks.values() if now - t.last_seen <= END_S]

        joined = _closest_pairs(points, live, _join_limit(now))
        seen: dict[int, _State] = {}
        for pi, state in joined.items():
            point = points[pi]
            state.x, state.y, state.last_seen = point.x, point.y, now
            seen[pi] = state

        rest = [i for i in range(len(points)) if i not in seen]
        candidates = [
            t for t in self._tracks.values() if t.last_seen != now
        ]
        continued = _closest_pairs(
            [points[i] for i in rest], candidates, lambda _t, d: d < CONTINUE_M
        )
        for ri, pi in enumerate(rest):
            point = points[pi]
            old = continued.get(ri)
            if old is None:
                state = _State(self._next_id, point.x, point.y, now, None)
                self._next_id += 1
            else:
                state = _State(old.id, point.x, point.y, now, old.id)
            self._tracks[state.id] = state
            seen[pi] = state

        return [
            Track(s.id, s.x, s.y, points[pi].sensors, s.continues)
            for pi, s in sorted(seen.items())
        ]


def _join_limit(now: float):
    def ok(track: _State, d: float) -> bool:
        dt = min(now - track.last_seen, JOIN_DT_MAX_S)
        return d <= JOIN_M + JOIN_SPEED_M_S * dt

    return ok


def _closest_pairs(
    points: Sequence[FusedPoint], tracks: Sequence[_State], ok
) -> dict[int, _State]:
    """Pair points with tracks, closest first, each used once."""
    pairs = []
    for pi, point in enumerate(points):
        for track in tracks:
            d = math.hypot(point.x - track.x, point.y - track.y)
            if ok(track, d):
                pairs.append((d, pi, track.id, track))
    pairs.sort(key=lambda p: p[:3])
    matched: dict[int, _State] = {}
    used: set[int] = set()
    for _d, pi, tid, track in pairs:
        if pi in matched or tid in used:
            continue
        matched[pi] = track
        used.add(tid)
    return matched
