"""Fusion, tracking and place logic in pure Python (ADR-0003).

No Home Assistant imports and no clock: the caller passes the time in, so a
recording replays exactly like the live stream.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Iterator, Mapping
from dataclasses import dataclass, field, replace
from typing import Any

from .coverage import Coverage, setup_hash
from .floor import Floor, FloorConfig, FloorState
from .fusion import fuse
from .geometry import Sighting, to_plan
from .places import Place, PlaceConfig, PlaceState, kept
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
    # The room of each track of this step, by track id; a track in no room is
    # not in it. For the card only: no rule reads it (docs/engine.md, 7).
    track_rooms: Mapping[int, str] = field(default_factory=dict)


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
    held: frozenset[str] = frozenset()


class Engine:
    """Geometry, fusion, tracks, places and floor in one step (docs/engine.md).

    A place without `sensors` is looked at by every sensor of the floor. Of
    these, those that really see it cover it (`coverage.py`). When one fails
    the others go on; only with no covering one available is it unknown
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
        in `snapshot` nor in `known` is new, and so is one whose saved box is
        elsewhere (docs/engine.md, "Unknown").
        """
        self.config = config
        saved = snapshot if isinstance(snapshot, Mapping) else {}
        saved_places = saved.get("places")
        if not isinstance(saved_places, Mapping):
            saved_places = {}
        all_sensors = frozenset(config.sensors)
        self._tracker = Tracker()
        self._places: dict[str, Place] = {}
        self._cover: dict[str, Coverage] = {}
        room_boxes = {room.id: room.boxes for room in config.rooms}
        for place in config.places:
            if not place.sensors:
                place = replace(place, sensors=all_sensors)
            saved_place = saved_places.get(place.id)
            if not isinstance(saved_place, Mapping):
                saved_place = None
            own = {
                sid: config.sensors[sid]
                for sid in place.sensors
                if sid in config.sensors
            }
            setup = setup_hash(place.box, own, room_boxes.get(place.room, ()))
            self._cover[place.id] = Coverage(
                place.box,
                place.sensors,
                setup,
                saved_place.get("cover") if saved_place is not None else None,
            )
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
        held: Collection[str] = (),
    ) -> EngineState:
        """Run one step. `held` are the ids of rooms a signal holds.

        `sightings` are in sensor coordinates, `witnesses` the ids of the
        places whose witness is on, `offline` the ids of the sensors that
        count as offline now, `waiting` those that have not connected since
        the start. `door_closed` is None without a door contact or while its
        state is unknown.
        """
        cfg = self.config
        rooms = {room.id: room.distance for room in cfg.rooms}
        on_plan = to_plan(sightings, cfg.sensors, cfg.box, rooms)
        offline = frozenset(offline)
        # A sensor that is offline is not waiting any more.
        waiting = frozenset(waiting) - offline
        missing = offline | waiting
        for cover in self._cover.values():
            cover.count(on_plan, missing)
        points = fuse(on_plan)
        tracks = tuple(self._tracker.step(now, points))
        places = {
            pid: place.step(
                now,
                tracks,
                home=home,
                witness=pid in witnesses,
                offline=offline,
                waiting=waiting,
                covering=self._cover[pid].covering(),
            )
            for pid, place in self._places.items()
        }
        in_room: dict[str, list[PlaceState]] = {}
        for place_cfg in cfg.places:
            if place_cfg.room is not None:
                in_room.setdefault(place_cfg.room, []).append(places[place_cfg.id])
        room_states = self._rooms.step(
            now, tracks, in_room, home=home, offline=offline, waiting=waiting, held=held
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
        return EngineState(
            floor, places, tracks, room_states, dict(self._rooms.track_rooms)
        )

    def covering(self, place_id: str) -> frozenset[str]:
        """The ids of the sensors that cover a place now (`coverage.py`)."""
        return self._cover[place_id].covering()

    def snapshot(self) -> dict[str, Any]:
        """Plain JSON types to restore after a restart. Never a position.

        The `box` of a place is its configuration, the box its count belongs
        to, not where somebody was. The key `rooms` is there only when the
        floor has rooms.
        """
        out: dict[str, Any] = {
            "floor": self._floor.snapshot(),
            "places": {
                pid: {**p.snapshot(), "cover": self._cover[pid].snapshot()}
                for pid, p in self._places.items()
            },
        }
        if self.config.rooms:
            out["rooms"] = self._rooms.snapshot()
        return out


def known_places(snapshot: Any, places: Iterable[PlaceConfig]) -> frozenset[str]:
    """The ids of the places that had a state in an engine snapshot.

    A place still marked new there never had one. A configured place (of
    `places`) that was moved to another spot since is new as well (`kept`),
    or it would stay unknown for its whole emergency exit time.
    """
    if not isinstance(snapshot, Mapping):
        return frozenset()
    saved = snapshot.get("places")
    if not isinstance(saved, Mapping):
        return frozenset()
    boxes = {place.id: place.box for place in places}
    return frozenset(
        pid
        for pid, place in saved.items()
        if not (
            isinstance(place, Mapping)
            and (
                place.get("new") is True
                or (pid in boxes and not kept(place, boxes[pid]))
            )
        )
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
            held=step.held,
        )
