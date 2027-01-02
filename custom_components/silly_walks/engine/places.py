"""Places that count who is inside (docs/engine.md, section 4; ADR-0004)."""

from __future__ import annotations

import math
from collections import deque
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from .geometry import Box
from .saved import is_time
from .tracks import CONTINUE_S, Track

NEAR_M = 0.6
FAR_M = 0.8
INSIDE_APART_M = 1.0
PATH_OUT_S = 3.0
PATH_GAP_S = 3.0
GAP_TOLERANCE_S = 0.1
QUIET_S = 20.0
EXIT_FORGET_S = 60.0
ELSEWHERE_S = 8
ELSEWHERE_WINDOW_S = 20.0
ELSEWHERE_APART_M = 2.5
INSIDE_FLOOR_S = 5
INSIDE_FLOOR_WINDOW_S = 60.0
NOBODY_HOME_S = 60.0
SEEN_S = 20.0
# Issue #37: a place that never had a state is empty after this long with at
# least one of its sensors available and none waiting, nobody inside and no
# witness, so a new place does not stay unknown for its whole emergency exit
# time.
NEW_PLACE_EMPTY_S = 600.0
# Issue #131: a place keeps its saved state when at least this share of the
# area of the saved box lies in the configured one. The counted people are
# somewhere in the old box, so this is the share of their spots still inside.
# A 1 x 1 m box corrected by 0.4 m in both directions keeps 36 %, and sensors
# disagree by 0.4 to 0.7 m (docs/upstream.md). In doubt the count stays: too
# long occupied ends with a path out or the emergency exit.
KEEP_SHARE = 1 / 3


class Reason(StrEnum):
    """Why a place is occupied or empty."""

    SEEN = "seen"
    HELD = "held"
    WITNESS = "witness"
    PATH_OUT = "path_out"
    ELSEWHERE = "elsewhere"
    NOBODY_HOME = "nobody_home"
    EMERGENCY_EXIT = "emergency_exit"
    UNKNOWN = "unknown"


_EMPTY_REASONS = frozenset(
    {Reason.PATH_OUT, Reason.ELSEWHERE, Reason.NOBODY_HOME, Reason.EMERGENCY_EXIT}
)


@dataclass(frozen=True, kw_only=True)
class PlaceConfig:
    """A place as the user configured it.

    `exit_after_s` has no default: there is no place without an emergency
    exit (ADR-0004). `sensors` are the ids of the sensors of the place; which
    of them cover it, `coverage.py` decides.
    """

    id: str
    box: Box
    exit_after_s: float
    capacity: int = 1
    enter_s: int = 5
    enter_window_s: int = 10
    release_delay_s: float = 0.0
    sensors: frozenset[str] = frozenset()
    room: str | None = None

    def __post_init__(self) -> None:
        if not self.exit_after_s > 0:
            raise ValueError("a place needs an emergency exit time (ADR-0004)")
        if self.capacity < 1:
            raise ValueError("capacity must be at least 1")
        if not 0 < self.enter_s <= self.enter_window_s:
            raise ValueError("enter_s must be between 1 and enter_window_s")
        if self.release_delay_s < 0:
            raise ValueError("release_delay_s must not be negative")


@dataclass(frozen=True)
class PlaceState:
    """What a place publishes after one step. None means unknown.

    `maybe` is true when the place is unknown and its own count is not 0:
    it was occupied when its last sensor failed, or its state was lost. It is
    false for a new place: drawing a box changes nothing about who is there.
    """

    count: int | None
    occupied: bool | None
    reason: Reason
    since: float
    last_seen: float | None
    maybe: bool = False


@dataclass
class _Side:
    inside: bool
    last_seen: float
    # Start of the current run: inside for a track that is out, away for one
    # that is in.
    run_since: float | None = None
    # Last sighting inside the box: too long ago, and a path in starts again.
    in_box_at: float | None = None
    # Started at the edge and was never seen inside nor counted: while a sensor
    # is missing it may be somebody passing by, so it is no path out.
    edge: bool = False
    # Started outside and was never counted: in a new place a visit.
    visitor: bool = False


@dataclass
class _Visit:
    """A visitor's track in a new place, until it is seen leaving."""

    in_box_at: float
    away_since: float | None = None


class Place:
    """Counts the people in one place, step by step."""

    def __init__(
        self,
        config: PlaceConfig,
        snapshot: Mapping[str, Any] | None = None,
        *,
        new: bool = False,
    ) -> None:
        """`new` is a place that never had a state (docs/engine.md, "Unknown")."""
        self.config = config
        self._count: int | None = None
        self._empty_reason = Reason.EMERGENCY_EXIT
        self._since: float | None = None
        self._occupied: bool | None = None
        self._last_seen: float | None = None
        self._sides: dict[int, _Side] = {}
        self._inside_hist: deque[tuple[float, int]] = deque()
        self._away_hist: deque[tuple[float, int]] = deque()
        # Last sighting inside, or when counting started (again): the quiet
        # times of rules 3 to 6 run from here.
        self._quiet_from: float | None = None
        # The emergency exit time does not run before this; None while it is held.
        self._exit_from: float | None = None
        self._witness_at: float | None = None
        self._exit: tuple[float, int | None] | None = None
        self._empty_at: float | None = None
        self._held_count = 0
        self._offline = False
        self._published = False
        self._new = new
        # Start of the quiet time that empties a new place.
        self._new_from: float | None = None
        self._visits: dict[int, _Visit] = {}
        self._covering = config.sensors
        if snapshot is not None:
            self._restore(snapshot)

    def snapshot(self) -> dict[str, Any]:
        """Count, since and last sighting to restore after a restart.

        Never a position (ADR-0002). `box` is the configured box the count
        belongs to, not where somebody was (ADR-0004, amendment for issue #131).
        """
        box = self.config.box
        snapshot: dict[str, Any] = {
            "count": self._count,
            "since": self._since,
            "last_seen": self._last_seen,
            "reason": self._empty_reason.value,
            "box": [box.x_min, box.y_min, box.x_max, box.y_max],
        }
        if self._is_new():
            # A restart in its first minutes must not make it a known place.
            snapshot["new"] = True
        return snapshot

    def _is_new(self) -> bool:
        return self._new and self._count is None

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        if snapshot.get("new") is True and snapshot.get("count") is None:
            self._new = True
            return
        if not kept(snapshot, self.config.box):
            # Moved to another spot: a new place (docs/engine.md, "Unknown").
            self._new = True
            return
        count = snapshot.get("count")
        since = snapshot.get("since")
        last_seen = snapshot.get("last_seen")
        try:
            reason = Reason(snapshot.get("reason"))
        except ValueError:
            return
        if not isinstance(count, int) or isinstance(count, bool) or count < 0:
            return
        if reason not in _EMPTY_REASONS:
            return
        if not (is_time(since) and is_time(last_seen)):
            return
        self._count = min(count, self.config.capacity)
        self._held_count = self._count
        self._empty_reason = reason
        self._since = since
        self._last_seen = last_seen
        self._occupied = self._count > 0
        self._published = since is not None

    def step(
        self,
        now: float,
        tracks: Iterable[Track],
        home: int | None = None,
        witness: bool = False,
        offline: Collection[str] = (),
        waiting: Collection[str] = (),
        covering: Collection[str] | None = None,
    ) -> PlaceState:
        """Update with the tracks of one step and return what is published.

        `home` is the number of people at home, None when unknown. `offline`
        are the ids of the sensors that count as offline now, `waiting` those
        that have not connected since the start (a sensor in both is offline).
        `covering` are the sensors that cover the place now (`coverage.py`),
        by default all of its own. Counting stops only while all covering
        sensors are offline; while one is waiting the place is not published
        as empty.
        """
        sensors = self.config.sensors if covering is None else frozenset(covering)
        self._covering = sensors
        offline = frozenset(offline)
        waiting = frozenset(waiting) - offline
        if offline:
            # Only a sensor that is still there can see somebody.
            tracks = [t for t in tracks if t.sensors - offline]
        else:
            tracks = list(tracks)
        if self._quiet_from is None:
            self._quiet_from = now
        if witness:
            self._witness_at = now

        if sensors and sensors <= offline:
            self._offline = True
            self._new_from = None
            self._visits.clear()
            return self._publish_offline(now, tracks, offline, witness)
        if self._offline:
            # Counting goes on with the old count, the quiet times start again.
            self._offline = False
            self._quiet_from = now
        if self._count is None and sensors & waiting:
            # Issue #233: a sensor that has not connected yet may be the one
            # that sees somebody, so the exit time waits for it.
            self._exit_from = None
        elif self._exit_from is None:
            self._exit_from = now
            self._new_from = None

        box = self.config.box
        inside = self._seen_inside(now, tracks, offline)
        away = [t for t in tracks if box.distance((t.x, t.y)) > FAR_M]
        if inside:
            self._quiet_from = now
        self._record(now, apart_count(inside, INSIDE_APART_M), _elsewhere(away))

        self._update_sides(now, tracks, missing=bool(sensors & (offline | waiting)))
        self._seen(now, inside)
        self._finish_exit(now, witness)
        self._elsewhere_rule(now, home, witness)
        if home == 0 and now - self._quiet_from >= NOBODY_HOME_S:
            self._set_count(now, 0, Reason.NOBODY_HOME)
        if (
            not witness
            and self._exit_from is not None
            and now - max(self._quiet_since(), self._exit_from)
            >= self.config.exit_after_s
        ):
            self._set_count(now, 0, Reason.EMERGENCY_EXIT)
        self._new_place_rule(now, tracks, inside, witness, waiting)
        return self._publish(now, tracks, witness, waiting)

    def _seen_inside(
        self, now: float, tracks: list[Track], offline: frozenset[str]
    ) -> list[Track]:
        """The tracks inside the box that a sensor still online sees.

        Sets the last sighting, also while counting stops for an offline sensor.
        """
        box = self.config.box
        inside = [t for t in tracks if t.sensors - offline and box.contains((t.x, t.y))]
        if inside:
            self._last_seen = now
        return inside

    def _record(self, now: float, n_inside: int, m_away: int) -> None:
        self._inside_hist.append((now, n_inside))
        keep = max(INSIDE_FLOOR_WINDOW_S, self.config.enter_window_s)
        while self._inside_hist and self._inside_hist[0][0] <= now - keep:
            self._inside_hist.popleft()
        self._away_hist.append((now, m_away))
        while self._away_hist and self._away_hist[0][0] <= now - ELSEWHERE_WINDOW_S:
            self._away_hist.popleft()

    def _update_sides(self, now: float, tracks: list[Track], missing: bool) -> None:
        """Rules 2 (path in) and 3 (path out) per track.

        `missing`: a sensor of the place is offline or waiting.
        """
        cfg = self.config
        self._sides = {
            tid: s for tid, s in self._sides.items() if now - s.last_seen <= CONTINUE_S
        }
        for track in tracks:
            d = cfg.box.distance((track.x, track.y))
            side = self._sides.get(track.id)
            if side is None:
                # A continued track keeps its id, so it finds its old side.
                side = _Side(
                    inside=d <= NEAR_M,
                    last_seen=now,
                    edge=0 < d <= NEAR_M,
                    visitor=d > NEAR_M,
                )
                self._sides[track.id] = side
            # Issue #268: a track that was not there for longer than a gap
            # starts its path in anew. Steps are not exactly 1 s apart, so 3.05 s
            # is no gap. A track already inside keeps its side.
            if not side.inside and now - side.last_seen > PATH_GAP_S + GAP_TOLERANCE_S:
                side.run_since = None
                side.in_box_at = None
            side.last_seen = now
            if d == 0:
                side.edge = False
            if side.inside:
                if d == 0:
                    side.run_since = None
                elif d > FAR_M:
                    if side.run_since is None:
                        side.run_since = now
                    if now - side.run_since >= PATH_OUT_S:
                        side.inside, side.run_since = False, None
                        if not (side.edge and missing):
                            self._path_out(now)
            elif d > FAR_M or (
                d > 0
                and side.in_box_at is not None
                and now - side.in_box_at > PATH_GAP_S
            ):
                side.run_since = None
            elif d == 0:
                side.in_box_at = now
                if side.run_since is None:
                    side.run_since = now
                if now - side.run_since >= cfg.enter_s:
                    side.inside, side.run_since, side.edge = True, None, False
                    side.visitor = False
                    self._set_count(
                        now, min(cfg.capacity, (self._count or 0) + 1), None
                    )

    def _path_out(self, now: float) -> None:
        if self._count is not None and self._count > 1:
            self._set_count(now, self._count - 1, None)
        elif self._count != 0:
            self._exit = (now, self._count)

    def _seen(self, now: float, inside: list[Track]) -> None:
        """Rule 1: k people seen inside in enter_s of enter_window_s."""
        cfg = self.config
        k = min(
            cfg.capacity,
            held(self._inside_hist, now, cfg.enter_window_s, cfg.enter_s),
        )
        if k > 0 and (self._count is None or self._count < k):
            self._set_count(now, k, None)
            # They are counted now; a path in must not count them again.
            for track in inside:
                side = self._sides[track.id]
                side.inside, side.run_since, side.edge = True, None, False
                side.visitor = False

    def _finish_exit(self, now: float, witness: bool) -> None:
        """Rule 3 for the last person."""
        if self._exit is None:
            return
        at, _count = self._exit
        if not witness and now - self._quiet_from >= QUIET_S:
            self._set_count(now, 0, Reason.PATH_OUT)
        elif now - at >= EXIT_FORGET_S:
            self._exit = None

    def _elsewhere_rule(self, now: float, home: int | None, witness: bool) -> None:
        """Rule 4: at most `home - m` people can be inside."""
        if home is None or witness or self._count == 0:
            return
        m = held(self._away_hist, now, ELSEWHERE_WINDOW_S, ELSEWHERE_S)
        if m == 0:
            return
        limit = max(
            home - m,
            held(self._inside_hist, now, INSIDE_FLOOR_WINDOW_S, INSIDE_FLOOR_S),
            0,
        )
        if limit == 0 and now - self._quiet_from < QUIET_S:
            limit = 1
        if limit == 0 or (self._count is not None and limit < self._count):
            self._set_count(now, limit, Reason.ELSEWHERE)

    def _new_place_rule(
        self,
        now: float,
        tracks: list[Track],
        inside: list[Track],
        witness: bool,
        waiting: frozenset[str],
    ) -> None:
        """A new place is empty after a quiet time with no sensor waiting.

        Somebody who came from outside and is seen leaving does not start the
        quiet time again (ADR-0004, amendment of 2027-01-01). While all its
        sensors are offline, `step` starts the quiet time again.
        """
        if not self._is_new():
            self._visits.clear()
            return
        if self._new_from is None:
            self._new_from = now
        stays = False
        for track in inside:
            if self._sides[track.id].visitor:
                self._visits[track.id] = _Visit(in_box_at=now)
            else:
                stays = True
        if stays or witness or self._covering & waiting:
            self._new_from = now
        self._end_visits(now, tracks)
        quiet = min(NEW_PLACE_EMPTY_S, self.config.exit_after_s)
        if now - self._new_from >= quiet and not self._visits:
            self._set_count(now, 0, Reason.EMERGENCY_EXIT)

    def _end_visits(self, now: float, tracks: list[Track]) -> None:
        """A visit seen leaving leaves no trace; one that was lost may stay."""
        assert self._new_from is not None
        box = self.config.box
        seen = {t.id: t for t in tracks}
        for tid, visit in list(self._visits.items()):
            track = seen.get(tid)
            if track is None:
                if tid not in self._sides:
                    # Forgotten without being seen leaving: somebody may lie
                    # there whom the sensors lost.
                    self._new_from = max(self._new_from, visit.in_box_at)
                    del self._visits[tid]
                continue
            d = box.distance((track.x, track.y))
            if d == 0:
                visit.away_since = None
            elif d > FAR_M:
                if visit.away_since is None:
                    visit.away_since = now
                if now - visit.away_since >= PATH_OUT_S:
                    del self._visits[tid]

    def _quiet_since(self) -> float:
        assert self._quiet_from is not None
        if self._witness_at is None:
            return self._quiet_from
        return max(self._quiet_from, self._witness_at)

    def _set_count(self, now: float, count: int, reason: Reason | None) -> None:
        if count == self._count:
            return
        if count == 0:
            assert reason is not None
            self._empty_reason = reason
            if self._count:
                self._held_count = self._count
                self._empty_at = now
        else:
            self._empty_at = None
        self._count = count
        self._exit = None

    def _occupied_reason(self, now: float, witness: bool) -> Reason:
        if self._last_seen is not None and now - self._last_seen < SEEN_S:
            return Reason.SEEN
        return Reason.WITNESS if witness else Reason.HELD

    def _publish(
        self,
        now: float,
        tracks: list[Track],
        witness: bool,
        waiting: frozenset[str],
    ) -> PlaceState:
        count = self._count
        if count is None:
            return self._state(now, None, None, Reason.UNKNOWN)
        if count == 0:
            delay = self.config.release_delay_s
            if self._empty_at is not None and now - self._empty_at < delay:
                return self._state(
                    now, self._held_count, True, self._occupied_reason(now, witness)
                )
            if self._covering & waiting:
                # A sensor that has not answered yet may see someone inside.
                return self._publish_offline(now, tracks, waiting, witness)
            return self._state(now, 0, False, self._empty_reason)
        return self._state(now, count, True, self._occupied_reason(now, witness))

    def _publish_offline(
        self, now: float, tracks: list[Track], offline: frozenset[str], witness: bool
    ) -> PlaceState:
        seen = self._seen_inside(now, tracks, offline)
        count = self._count or 0
        if seen:
            n = min(
                self.config.capacity,
                max(count, apart_count(seen, INSIDE_APART_M)),
            )
            return self._state(now, n, True, Reason.SEEN)
        if witness and count > 0:
            return self._state(now, count, True, Reason.WITNESS)
        return self._state(now, None, None, Reason.UNKNOWN)

    def _state(
        self, now: float, count: int | None, occupied: bool | None, reason: Reason
    ) -> PlaceState:
        if not self._published or occupied != self._occupied:
            self._published = True
            self._occupied = occupied
            self._since = now
        assert self._since is not None
        maybe = occupied is None and self._count != 0 and not self._is_new()
        return PlaceState(count, occupied, reason, self._since, self._last_seen, maybe)


def kept(snapshot: Mapping[str, Any], box: Box) -> bool:
    """Whether a saved place keeps its state in the configured `box`.

    True when at least KEEP_SHARE of the area of the saved box lies in `box`;
    a saved box without area must lie in `box`. A snapshot without a box, from
    v0.1.0-beta.1, or with a broken one keeps its state.
    """
    saved = _saved_box(snapshot.get("box"))
    if saved is None:
        return True
    area = (saved.x_max - saved.x_min) * (saved.y_max - saved.y_min)
    if area == 0:
        return box.contains((saved.x_min, saved.y_min)) and box.contains(
            (saved.x_max, saved.y_max)
        )
    dx = min(saved.x_max, box.x_max) - max(saved.x_min, box.x_min)
    dy = min(saved.y_max, box.y_max) - max(saved.y_min, box.y_min)
    return max(dx, 0.0) * max(dy, 0.0) >= KEEP_SHARE * area


def _saved_box(value: Any) -> Box | None:
    """The box of a snapshot: four finite numbers, not turned round."""
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        return None
    if not all(
        isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
        for v in value
    ):
        return None
    x_min, y_min, x_max, y_max = (float(v) for v in value)
    if x_min > x_max or y_min > y_max:
        return None
    return Box(x_min, y_min, x_max, y_max)


def held(hist: deque[tuple[float, int]], now: float, window: float, n: int) -> int:
    """The largest value reached in at least `n` steps of the last `window` s."""
    values = sorted((v for t, v in hist if t > now - window), reverse=True)
    return values[n - 1] if len(values) >= n else 0


def apart_count(tracks: list[Track], apart_m: float) -> int:
    """People of one step, counting two only when more than `apart_m` apart."""
    picked: list[Track] = []
    for track in sorted(tracks, key=lambda t: (t.x, t.y, t.id)):
        if all(math.hypot(track.x - p.x, track.y - p.y) > apart_m for p in picked):
            picked.append(track)
    return len(picked)


def _elsewhere(away: list[Track]) -> int:
    """`m` of rule 4 for one step: 0, 1, or 2 for two people far apart."""
    for i, a in enumerate(away):
        for b in away[i + 1 :]:
            if math.hypot(a.x - b.x, a.y - b.y) > ELSEWHERE_APART_M:
                return 2
    return 1 if away else 0
