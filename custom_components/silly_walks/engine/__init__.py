"""Fusion, tracking and place logic in pure Python (ADR-0003).

No Home Assistant imports and no clock: the caller passes the time in, so a
recording replays exactly like the live stream.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from typing import Any

from .floor import Floor, FloorConfig, FloorState
from .fusion import fuse
from .geometry import Sighting, to_plan
from .places import Place, PlaceState
from .rooms import Rooms, RoomState
from .tracks import Track, Tracker

__all__ = ["Engine", "EngineState", "Step", "known_places", "replay"]


@dataclass(frozen=True)
class EngineState:
    """Everything one step decided: the floor, every place by id, the tracks."""

    floor: FloorState
    places: Mapping[str, PlaceState]
    tracks: tuple[Track, ...]
    rooms: Mapping[str, RoomState] = field(default_factory=dict)


@dataclass(frozen=True)
class Step:
    """The input of one step, as a recording keeps it."""

    now: float
    sightings: tuple[Sighting, ...] = ()
    home: int | None = None
    witnesses: frozenset[str] = frozenset()
    offline: frozenset[str] = frozenset()
    door_closed: bool | None = None
    waiting: frozenset[str] = frozenset()


class Engine:
    """Geometry, fusion, tracks, places and floor in one step (docs/engine.md).

    A place without `sensors` is covered by every sensor of the floor. When
    one fails the others go on; only with none available is it unknown
    (ADR-0004, amendment of 2026-12-31).
    """

    def __init__(
        self,
        config: FloorConfig,
        snapshot: Mapping[str, Any] | None = None,
        known: Collection[str] = (),
    ) -> None:
        """`known` are the ids of places that had a state before, also in a
        snapshot too old to restore (`known_places`). A place that is neither
        in `snapshot` nor in `known` is new (docs/engine.md, "Unknown").
        """
        self.config = config
        saved = snapshot if isinstance(snapshot, Mapping) else {}
        saved_places = saved.get("places")
        if not isinstance(saved_places, Mapping):
            saved_places = {}
        all_sensors = frozenset(config.sensors)
        self._tracker = Tracker()
        self._places: dict[str, Place] = {}
        for place in config.places:
            if not place.sensors:
                place = replace(place, sensors=all_sensors)
            saved_place = saved_places.get(place.id)
            if not isinstance(saved_place, Mapping):
                saved_place = None
            self._places[place.id] = Place(
                place,
                saved_place,
                new=saved_place is None and place.id not in known,
            )
        saved_rooms = saved.get("rooms")
        self._rooms = Rooms(
            config.rooms, saved_rooms if isinstance(saved_rooms, Mapping) else None
        )
        saved_floor = saved.get("floor")
        self._floor = Floor(
            config, saved_floor if isinstance(saved_floor, Mapping) else None
        )

    def step(
        self,
        now: float,
        sightings: Iterable[Sighting],
        *,
        home: int | None = None,
        witnesses: Collection[str] = (),
        offline: Collection[str] = (),
        door_closed: bool | None = None,
        waiting: Collection[str] = (),
    ) -> EngineState:
        """Run one step.

        `sightings` are in sensor coordinates, `witnesses` the ids of the
        places whose witness is on, `offline` the ids of the sensors that
        count as offline now, `waiting` those that have not connected since
        the start. `door_closed` is None without a door contact or while its
        state is unknown.
        """
        cfg = self.config
        rooms = {room.id: room.distance for room in cfg.rooms}
        points = fuse(to_plan(sightings, cfg.sensors, cfg.box, rooms))
        tracks = tuple(self._tracker.step(now, points))
        offline = frozenset(offline)
        # A sensor that is offline is not waiting any more.
        waiting = frozenset(waiting) - offline
        places = {
            pid: place.step(
                now,
                tracks,
                home=home,
                witness=pid in witnesses,
                offline=offline,
                waiting=waiting,
            )
            for pid, place in self._places.items()
        }
        in_room: dict[str, list[PlaceState]] = {}
        for place_cfg in cfg.places:
            if place_cfg.room is not None:
                in_room.setdefault(place_cfg.room, []).append(places[place_cfg.id])
        room_states = self._rooms.step(
            now, tracks, in_room, home=home, offline=offline, waiting=waiting
        )
        floor = self._floor.step(
            now,
            tracks,
            places.values(),
            home=home,
            offline=offline,
            door_closed=door_closed,
            waiting=waiting,
        )
        return EngineState(floor, places, tracks, room_states)

    def snapshot(self) -> dict[str, Any]:
        """Plain JSON types to restore after a restart. Never a position.

        The key `rooms` is there only when the floor has rooms.
        """
        out: dict[str, Any] = {
            "floor": self._floor.snapshot(),
            "places": {pid: p.snapshot() for pid, p in self._places.items()},
        }
        if self.config.rooms:
            out["rooms"] = self._rooms.snapshot()
        return out


def known_places(snapshot: Any) -> frozenset[str]:
    """The ids of the places that had a state in an engine snapshot.

    A place still marked new there never had one.
    """
    if not isinstance(snapshot, Mapping):
        return frozenset()
    places = snapshot.get("places")
    if not isinstance(places, Mapping):
        return frozenset()
    return frozenset(
        pid
        for pid, place in places.items()
        if not (isinstance(place, Mapping) and place.get("new") is True)
    )


def replay(engine: Engine, steps: Iterable[Step]) -> Iterator[EngineState]:
    """Feed recorded steps to `engine` and yield the state after each."""
    for step in steps:
        yield engine.step(
            step.now,
            step.sightings,
            home=step.home,
            witnesses=step.witnesses,
            offline=step.offline,
            door_closed=step.door_closed,
            waiting=step.waiting,
        )
