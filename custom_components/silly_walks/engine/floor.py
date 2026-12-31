"""The whole floor and its door contact (docs/engine.md, section 5)."""

from __future__ import annotations

from collections import deque
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from .geometry import Box, Sensor
from .places import INSIDE_APART_M, PlaceConfig, PlaceState, apart_count, held
from .rooms import RoomConfig
from .tracks import Track

SEEN_N = 3
SEEN_WINDOW_S = 20.0
# Tracks come and go every few seconds while people move, so a number of people
# counts only when it was seen in this many steps of SEEN_WINDOW_S.
COUNT_S = 8
# Reflections show up as a person for a few seconds. Only someone who was seen in
# this many steps of SEEN_WINDOW_S keeps the floor occupied after the last sighting.
STEADY_S = 15
HOLD_S = 5 * 60.0
NOBODY_HOME_S = 10 * 60.0
EXIT_AFTER_S = 12 * 3600.0


class FloorReason(StrEnum):
    """Why the floor is occupied or empty."""

    SEEN = "seen"
    PLACE = "place"
    DOOR = "door"
    RECENT = "recent"
    TIMEOUT = "timeout"
    NOBODY_HOME = "nobody_home"
    EMERGENCY_EXIT = "emergency_exit"
    UNKNOWN = "unknown"


_EMPTY_REASONS = frozenset(
    {FloorReason.TIMEOUT, FloorReason.NOBODY_HOME, FloorReason.EMERGENCY_EXIT}
)


@dataclass(frozen=True, kw_only=True)
class FloorConfig:
    """A floor as the user configured it.

    `box` drops sightings outside it, if set. `hold_s` is how long the floor
    stays occupied after someone was last seen steadily without a closed door,
    `exit_after_s` the emergency exit time with a closed door.
    """

    box: Box | None = None
    sensors: Mapping[str, Sensor] = field(default_factory=dict)
    places: tuple[PlaceConfig, ...] = ()
    rooms: tuple[RoomConfig, ...] = ()
    hold_s: float = HOLD_S
    exit_after_s: float = EXIT_AFTER_S

    def __post_init__(self) -> None:
        if not self.hold_s > 0:
            raise ValueError("hold_s must be positive")
        if not self.exit_after_s > 0:
            raise ValueError("a floor needs an emergency exit time (ADR-0004)")
        ids = [p.id for p in self.places]
        if len(set(ids)) != len(ids):
            raise ValueError("place ids must be unique")
        room_ids = {r.id for r in self.rooms}
        if len(room_ids) != len(self.rooms):
            raise ValueError("room ids must be unique")
        for sensor_id, sensor in self.sensors.items():
            if not sensor.rooms <= room_ids:
                raise ValueError(f"sensor {sensor_id} names a room that does not exist")


@dataclass(frozen=True)
class FloorState:
    """What the floor publishes after one step. None means unknown."""

    count: int | None
    occupied: bool | None
    reason: FloorReason
    since: float | None
    last_seen: float | None


class Floor:
    """Occupancy of the whole floor, step by step."""

    def __init__(
        self, config: FloorConfig, snapshot: Mapping[str, Any] | None = None
    ) -> None:
        self.config = config
        self._seen_hist: deque[float] = deque()
        self._count_hist: deque[tuple[float, int]] = deque()
        self._last_seen: float | None = None
        # The last sighting of someone seen steadily: the holds run from here.
        self._last_steady: float | None = None
        # The floor's own decision, before "unknown" is laid over it.
        self._active = False
        # Someone was seen steadily while the door was closed, and it has not opened.
        self._door_hold = False
        self._empty_reason = FloorReason.TIMEOUT
        self._occupied: bool | None = None
        self._since: float | None = None
        # All sensors were offline in the last step.
        self._offline = False
        # When the first sensor was back after all were offline: the holds
        # start again from here.
        self._back_at: float | None = None
        if snapshot is not None:
            self._restore(snapshot)

    def snapshot(self) -> dict[str, Any]:
        """The floor's hold to restore after a restart. Never a position."""
        return {
            "active": self._active,
            "door_hold": self._door_hold,
            "last_seen": self._last_seen,
            "last_steady": self._last_steady,
            "since": self._since,
            "reason": self._empty_reason.value,
        }

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        active = snapshot.get("active")
        door_hold = snapshot.get("door_hold")
        last_seen = snapshot.get("last_seen")
        last_steady = snapshot.get("last_steady")
        since = snapshot.get("since")
        try:
            reason = FloorReason(snapshot.get("reason"))
        except ValueError:
            return
        if reason not in _EMPTY_REASONS:
            return
        if not isinstance(active, bool) or not isinstance(door_hold, bool):
            return
        for value in (last_seen, last_steady, since):
            if value is not None and (
                not isinstance(value, (int, float)) or isinstance(value, bool)
            ):
                return
        self._active = active
        self._door_hold = door_hold
        self._last_seen = last_seen
        self._last_steady = last_steady
        self._since = since
        self._empty_reason = reason
        self._occupied = active if since is not None else None

    def step(
        self,
        now: float,
        tracks: Iterable[Track],
        places: Iterable[PlaceState],
        home: int | None = None,
        offline: Collection[str] = (),
        door_closed: bool | None = None,
        waiting: Collection[str] = (),
    ) -> FloorState:
        """Update with the tracks and place states of one step.

        `door_closed` is None when there is no door contact or its state is
        unknown; both act like an open door. `waiting` are the sensors that
        have not connected since the start (a sensor in both is offline);
        they keep the floor from being published as empty. With all sensors
        offline it is unknown, and a hold that runs out meanwhile starts
        again when the first sensor is back.
        """
        cfg = self.config
        tracks = list(tracks)
        places = list(places)
        offline = frozenset(offline)
        waiting = frozenset(waiting) - offline
        all_offline = bool(cfg.sensors) and set(cfg.sensors) <= offline
        if self._offline and not all_offline and self._active:
            self._back_at = now
        self._offline = all_offline

        if tracks:
            self._seen_hist.append(now)
            self._last_seen = now
        while self._seen_hist and self._seen_hist[0] <= now - SEEN_WINDOW_S:
            self._seen_hist.popleft()
        self._count_hist.append((now, apart_count(tracks, INSIDE_APART_M)))
        while self._count_hist[0][0] <= now - SEEN_WINDOW_S:
            self._count_hist.popleft()
        seen = len(self._seen_hist) >= SEEN_N
        steady = bool(tracks) and len(self._seen_hist) >= STEADY_S
        if steady:
            self._last_steady = now

        quiet = None if self._last_steady is None else now - self._last_steady
        if quiet is not None and self._back_at is not None:
            quiet = min(quiet, now - self._back_at)
        ended: FloorReason | None = None
        if door_closed is not True:
            # An opened door ends the hold; the timer keeps running.
            self._door_hold = False
        elif steady:
            self._door_hold = True
        if self._door_hold and quiet is not None:
            if home == 0 and quiet >= NOBODY_HOME_S:
                ended = FloorReason.NOBODY_HOME
            elif quiet >= cfg.exit_after_s:
                ended = FloorReason.EMERGENCY_EXIT
            if ended is not None:
                self._door_hold = False

        recent = (
            self._active and ended is None and quiet is not None and quiet < cfg.hold_s
        )
        if seen:
            reason = FloorReason.SEEN
        elif any(p.occupied for p in places):
            reason = FloorReason.PLACE
        elif self._door_hold:
            reason = FloorReason.DOOR
        elif recent:
            reason = FloorReason.RECENT
        elif self._active and all_offline and ended is not FloorReason.NOBODY_HOME:
            # The hold ran out while nobody could see: not forgotten.
            return self._state(now, None, None, FloorReason.UNKNOWN)
        else:
            if self._active:
                self._empty_reason = ended or FloorReason.TIMEOUT
            reason = self._empty_reason
        self._active = reason not in _EMPTY_REASONS

        if not self._active and (
            all_offline
            or set(cfg.sensors) & waiting
            or any(p.maybe for p in places)
        ):
            return self._state(now, None, None, FloorReason.UNKNOWN)
        if not self._active:
            return self._state(now, 0, False, reason)
        count = sum(p.count or 0 for p in places)
        if home is not None:
            count = min(count, home)
        # Whoever makes the floor occupied is at least one person.
        n_seen = held(self._count_hist, now, SEEN_WINDOW_S, COUNT_S)
        count = max(count, n_seen, 1)
        return self._state(now, count, True, reason)

    def _state(
        self, now: float, count: int | None, occupied: bool | None, reason: FloorReason
    ) -> FloorState:
        if self._since is None or occupied != self._occupied:
            self._occupied = occupied
            self._since = now
        return FloorState(count, occupied, reason, self._since, self._last_seen)
