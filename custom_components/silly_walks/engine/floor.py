"""The whole floor and its door contact (docs/engine.md, section 5)."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any

from .geometry import Box, Sensor
from .places import PlaceConfig, PlaceState
from .rooms import RoomConfig
from .saved import is_time
from .seen import HOLD_S, Seen
from .tracks import Track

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
        for place in self.places:
            if place.room is not None and place.room not in room_ids:
                raise ValueError(f"place {place.id} names a room that does not exist")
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
        self._seen = Seen()
        # The floor's own decision, before "unknown" is laid over it.
        self._active = False
        # Someone was seen steadily while the door was closed, and it has not opened.
        self._door_hold = False
        self._empty_reason = FloorReason.TIMEOUT
        self._occupied: bool | None = None
        self._since: float | None = None
        if snapshot is not None:
            self._restore(snapshot)

    def snapshot(self) -> dict[str, Any]:
        """The floor's hold to restore after a restart. Never a position."""
        return {
            "active": self._active,
            "door_hold": self._door_hold,
            **self._seen.snapshot(),
            "since": self._since,
            "reason": self._empty_reason.value,
        }

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        active = snapshot.get("active")
        door_hold = snapshot.get("door_hold")
        since = snapshot.get("since")
        try:
            reason = FloorReason(snapshot.get("reason"))
        except ValueError:
            return
        if reason not in _EMPTY_REASONS:
            return
        if not isinstance(active, bool) or not isinstance(door_hold, bool):
            return
        if not Seen.valid(snapshot) or not is_time(since):
            return
        self._active = active
        self._door_hold = door_hold
        self._seen.restore(snapshot)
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
        steady = self._seen.step(now, tracks, all_offline, self._active)
        seen = self._seen.seen
        quiet = self._seen.quiet(now)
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
            if ended is not None and (
                not all_offline or ended is FloorReason.NOBODY_HOME
            ):
                self._door_hold = False

        recent = (
            self._active and ended is None and quiet is not None and quiet < cfg.hold_s
        )
        if seen:
            reason = FloorReason.SEEN
        elif any(p.occupied for p in places):
            reason = FloorReason.PLACE
        elif self._door_hold and ended is None:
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
            all_offline or set(cfg.sensors) & waiting or any(p.maybe for p in places)
        ):
            return self._state(now, None, None, FloorReason.UNKNOWN)
        if not self._active:
            return self._state(now, 0, False, reason)
        count = sum(p.count or 0 for p in places)
        if home is not None:
            count = min(count, home)
        # Whoever makes the floor occupied is at least one person.
        count = max(count, self._seen.count(now), 1)
        return self._state(now, count, True, reason)

    def _state(
        self, now: float, count: int | None, occupied: bool | None, reason: FloorReason
    ) -> FloorState:
        if self._since is None or occupied != self._occupied:
            self._occupied = occupied
            self._since = now
        return FloorState(count, occupied, reason, self._since, self._seen.last_seen)
