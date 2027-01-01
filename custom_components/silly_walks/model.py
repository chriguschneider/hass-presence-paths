"""A floor's config entry and its subentries as the engine's `FloorConfig`.

Nothing is dropped silently: a subentry that cannot be used is reported with
its name, and a place that no sensor covers stays in the config as unknown
(ADR-0004).

Which room a place lies in, which sensors see a room and which cover a place
are worked out at each load from the stored rooms (ADR-0008). No subentry is
rewritten for it, so a floor stored before rooms existed works unchanged.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from dataclasses import MISSING, dataclass, field, fields, replace
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry

from .const import (
    CONF_BOX,
    CONF_BOXES,
    CONF_CAPACITY,
    CONF_DX,
    CONF_DY,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_KIND,
    CONF_RELEASE_DELAY_S,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    PLACE_KIND_DEFAULTS,
    PLACE_TIMES,
    SUBENTRY_PLACE,
    SUBENTRY_ROOM,
    SUBENTRY_SENSOR,
)
from .engine.floor import FloorConfig
from .engine.geometry import ROOM_MARGIN_M, Box, Pose, Sensor
from .engine.places import PlaceConfig
from .engine.rooms import RoomConfig


@dataclass(frozen=True)
class Invalid:
    """A subentry that could not be used, and why."""

    subentry_id: str
    name: str
    error: str


@dataclass(frozen=True)
class Room:
    """A named area of the floor with one or more boxes (ADR-0008)."""

    id: str
    name: str
    boxes: tuple[Box, ...]


@dataclass(frozen=True)
class FloorModel:
    """Everything the engine and the coordinator need from one entry.

    Sensor, place and room ids are subentry ids, so renaming keeps them.
    `offline` are sensor ids that places refer to but that are not on the
    floor: the caller reports them offline in every step, which keeps those
    places unknown. `without_sensor` names the places that no sensor covers,
    `not_seen` those of them that a sensor would cover but for a part beyond
    its rooms, `rooms_without_sensor` the rooms that no sensor sees, and
    `outside_rooms` the covered places of a floor with rooms that lie in none
    of them. `witnesses` lists the witness entities of each place.
    """

    config: FloorConfig
    names: Mapping[str, str] = field(default_factory=dict)
    witnesses: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    offline: frozenset[str] = frozenset()
    without_sensor: Mapping[str, str] = field(default_factory=dict)
    invalid: tuple[Invalid, ...] = ()
    rooms: tuple[Room, ...] = ()
    rooms_without_sensor: Mapping[str, str] = field(default_factory=dict)
    outside_rooms: Mapping[str, str] = field(default_factory=dict)
    not_seen: Mapping[str, str] = field(default_factory=dict)


def to_box(raw: Mapping[str, Any]) -> Box:
    """A box as stored by the config flow."""
    return Box(
        float(raw[CONF_X_FROM]),
        float(raw[CONF_Y_FROM]),
        float(raw[CONF_X_TO]),
        float(raw[CONF_Y_TO]),
    )


def _area(box: Box) -> float:
    return max(box.x_max - box.x_min, 0.0) * max(box.y_max - box.y_min, 0.0)


def _covered(box: Box, boxes: Iterable[Box]) -> float:
    """The area of `box` that `boxes` cover together, overlaps counted once."""
    parts = [
        Box(
            max(box.x_min, b.x_min),
            max(box.y_min, b.y_min),
            min(box.x_max, b.x_max),
            min(box.y_max, b.y_max),
        )
        for b in boxes
    ]
    parts = [p for p in parts if _area(p) > 0]
    xs = sorted({x for p in parts for x in (p.x_min, p.x_max)})
    area = 0.0
    for x0, x1 in zip(xs, xs[1:], strict=False):
        spans = sorted(
            (p.y_min, p.y_max) for p in parts if p.x_min <= x0 and p.x_max >= x1
        )
        length = 0.0
        top = -math.inf
        for y0, y1 in spans:
            if y1 > top:
                length += y1 - max(y0, top)
                top = y1
        area += (x1 - x0) * length
    return area


# Areas closer than this count as equal (square metres): float noise.
_AREA_EPSILON = 1e-9


def is_inside(box: Box, room: Room | RoomConfig) -> bool:
    """Whether the room's boxes together cover the whole `box`.

    A place across the two boxes of an L-shaped room is inside.
    """
    area = _area(box)
    if area == 0:
        centre = ((box.x_min + box.x_max) / 2, (box.y_min + box.y_max) / 2)
        return any(b.contains(centre) for b in room.boxes)
    return _covered(box, room.boxes) >= area - _AREA_EPSILON


def room_of[R: (Room, RoomConfig)](box: Box, rooms: Iterable[R]) -> R | None:
    """The room that covers most of `box`, the first one when two cover the
    same; None when no room overlaps it (ADR-0008)."""
    best: R | None = None
    best_area = 0.0
    for room in rooms:
        area = _covered(box, room.boxes)
        if area > best_area + _AREA_EPSILON:
            best, best_area = room, area
    return best


# Distances closer than this count as equal (metres): float noise.
_DISTANCE_EPSILON = 1e-9


def _cuts(low: float, high: float, edges: Iterable[float]) -> list[tuple[float, float]]:
    """`low`..`high` cut at every edge that lies strictly inside it."""
    if high <= low:
        return [(low, high)]
    points = sorted({low, high, *(e for e in edges if low < e < high)})
    return list(zip(points, points[1:], strict=False))


def _parts_in_no_room(box: Box, rooms: Iterable[Room | RoomConfig]) -> list[Box]:
    """The pieces of `box` that lie in no room.

    The box is cut at every edge of every room box and at those edges moved
    out by `ROOM_MARGIN_M`, so each piece lies wholly in a room or in none,
    and wholly within the margin of a room box or not.
    """
    room_boxes = [b for room in rooms for b in room.boxes]
    xs: list[float] = []
    ys: list[float] = []
    for b in room_boxes:
        xs += [b.x_min, b.x_max, b.x_min - ROOM_MARGIN_M, b.x_max + ROOM_MARGIN_M]
        ys += [b.y_min, b.y_max, b.y_min - ROOM_MARGIN_M, b.y_max + ROOM_MARGIN_M]
    parts = []
    for x0, x1 in _cuts(box.x_min, box.x_max, xs):
        for y0, y1 in _cuts(box.y_min, box.y_max, ys):
            centre = ((x0 + x1) / 2, (y0 + y1) / 2)
            if not any(b.contains(centre) for b in room_boxes):
                parts.append(Box(x0, y0, x1, y1))
    return parts


def _near(part: Box, boxes: Iterable[Box]) -> bool:
    """Whether one of `boxes` has every corner of `part` within the margin.

    The distance to a box is convex, so the corners are enough.
    """
    corners = [
        (part.x_min, part.y_min),
        (part.x_min, part.y_max),
        (part.x_max, part.y_min),
        (part.x_max, part.y_max),
    ]
    return any(
        all(b.distance(c) <= ROOM_MARGIN_M + _DISTANCE_EPSILON for c in corners)
        for b in boxes
    )


def _near_named_rooms(
    sensor: Sensor, box: Box, rooms: Iterable[Room | RoomConfig]
) -> bool:
    """Whether every part of `box` in no room is within the margin of a room
    `sensor` names: beyond it the room rule drops its sightings."""
    rooms = tuple(rooms)
    named = [b for room in rooms if room.id in sensor.rooms for b in room.boxes]
    return all(_near(part, named) for part in _parts_in_no_room(box, rooms))


def may_see(sensor: Sensor, box: Box, rooms: Iterable[Room | RoomConfig]) -> bool:
    """Whether `sensor` may see a place with `box` (ADR-0008, amendment of
    2027-01-01).

    A sensor without rooms may see every place. One with rooms may see a place
    in a room only if it names that room, and only if every part of the box
    that lies in no room is at most `ROOM_MARGIN_M` from a room it names. A
    part in another room does not matter: the larger part decides.
    """
    if not sensor.rooms:
        return True
    rooms = tuple(rooms)
    room = room_of(box, rooms)
    if room is not None and room.id not in sensor.rooms:
        return False
    return _near_named_rooms(sensor, box, rooms)


_ENGINE_DEFAULTS: dict[str, Any] = {
    f.name: f.default
    for f in fields(PlaceConfig)
    if f.name in (CONF_CAPACITY, *PLACE_TIMES) and f.default is not MISSING
}


def kind_defaults(kind: str) -> dict[str, Any]:
    """The capacity and times a place of this kind starts with."""
    return {**_ENGINE_DEFAULTS, **PLACE_KIND_DEFAULTS[kind]}


def place_values(data: Mapping[str, Any]) -> dict[str, Any]:
    """The effective values of a stored place.

    A place stores its kind and only the times that differ from the kind's
    defaults. One stored without a kind keeps exactly what it stored.
    """
    kind = data.get(CONF_KIND)
    if kind not in PLACE_KIND_DEFAULTS:
        return dict(data)
    defaults = {key: kind_defaults(kind)[key] for key in PLACE_TIMES}
    return {**defaults, **data}


def place_data(kind: str, values: Mapping[str, Any]) -> dict[str, Any]:
    """What is stored for a place of `kind` with these effective values."""
    defaults = kind_defaults(kind)
    return {
        CONF_KIND: kind,
        **{
            key: value
            for key, value in values.items()
            if key not in PLACE_TIMES or value != defaults[key]
        },
    }


def _sensor_rooms(value: Any, room_ids: Iterable[str]) -> frozenset[str]:
    """The rooms a sensor names. Ids of rooms that are gone or cannot be read
    are left out; nothing left means the sensor sees everywhere."""
    if not isinstance(value, list | tuple):
        return frozenset()
    return frozenset(v for v in value if isinstance(v, str)) & frozenset(room_ids)


def _stored_sensors(value: Any) -> frozenset[str] | None:
    """The sensors a place stored, None when it stored none."""
    if value is None:
        return None
    if not isinstance(value, list | tuple) or not all(
        isinstance(v, str) for v in value
    ):
        raise TypeError(f"{CONF_SENSORS} is not a list of ids")
    return frozenset(value) or None


def _sensor(data: Mapping[str, Any], room_ids: Iterable[str]) -> Sensor:
    pose = Pose(
        float(data[CONF_X]),
        float(data[CONF_Y]),
        float(data[CONF_HEADING]),
        float(data.get(CONF_DX, 0.0)),
        float(data.get(CONF_DY, 0.0)),
    )
    return Sensor(
        pose,
        tuple(to_box(box) for box in data.get(CONF_IGNORE) or ()),
        rooms=_sensor_rooms(data.get(CONF_ROOMS), room_ids),
    )


def _place(subentry: ConfigSubentry) -> PlaceConfig:
    data = place_values(subentry.data)
    return PlaceConfig(
        id=subentry.subentry_id,
        box=to_box(data[CONF_BOX]),
        exit_after_s=float(data[CONF_EXIT_AFTER_S]),
        capacity=int(data[CONF_CAPACITY]),
        enter_s=int(data[CONF_ENTER_S]),
        enter_window_s=int(data[CONF_ENTER_WINDOW_S]),
        release_delay_s=float(data[CONF_RELEASE_DELAY_S]),
    )


def _room(subentry: ConfigSubentry) -> Room:
    boxes = tuple(to_box(box) for box in subentry.data[CONF_BOXES])
    if not boxes:
        raise ValueError("no box")
    return Room(subentry.subentry_id, subentry.title, boxes)


def _error(err: Exception) -> str:
    if isinstance(err, KeyError):
        return f"missing {err.args[0]}"
    return str(err) or type(err).__name__


def build(entry: ConfigEntry) -> FloorModel:
    """Turn `entry` and its subentries into a `FloorModel`."""
    invalid: list[Invalid] = []
    sensor_subentries: list[ConfigSubentry] = []
    place_subentries: list[ConfigSubentry] = []
    rooms: list[Room] = []
    for subentry in entry.subentries.values():
        if subentry.subentry_type == SUBENTRY_SENSOR:
            sensor_subentries.append(subentry)
        elif subentry.subentry_type == SUBENTRY_PLACE:
            place_subentries.append(subentry)
        elif subentry.subentry_type == SUBENTRY_ROOM:
            try:
                rooms.append(_room(subentry))
            except (KeyError, TypeError, ValueError) as err:
                invalid.append(
                    Invalid(subentry.subentry_id, subentry.title, _error(err))
                )

    room_ids = [room.id for room in rooms]
    sensors: dict[str, Sensor] = {}
    for subentry in sensor_subentries:
        try:
            sensors[subentry.subentry_id] = _sensor(subentry.data, room_ids)
        except (KeyError, TypeError, ValueError) as err:
            invalid.append(Invalid(subentry.subentry_id, subentry.title, _error(err)))

    # The sensors that see a room: those that name it; if none does, those
    # without rooms, which see everywhere; if there are none either, nobody.
    free = frozenset(sid for sid, sensor in sensors.items() if not sensor.rooms)
    named_by = {
        room_id: frozenset(sid for sid, s in sensors.items() if room_id in s.rooms)
        for room_id in room_ids
    }
    room_sensors = {room_id: named_by[room_id] or free for room_id in room_ids}

    places: list[PlaceConfig] = []
    names: dict[str, str] = {}
    witnesses: dict[str, tuple[str, ...]] = {}
    offline: set[str] = set()
    without_sensor: dict[str, str] = {}
    outside_rooms: dict[str, str] = {}
    not_seen: dict[str, str] = {}
    for subentry in place_subentries:
        try:
            place = _place(subentry)
            stored = _stored_sensors(subentry.data.get(CONF_SENSORS))
            place_witnesses = tuple(subentry.data.get(CONF_WITNESSES) or ())
        except (KeyError, TypeError, ValueError) as err:
            invalid.append(Invalid(subentry.subentry_id, subentry.title, _error(err)))
            continue
        room = room_of(place.box, rooms)
        room_id = room.id if room is not None else None
        # The candidates, first match (ADR-0008).
        if room_id is not None and named_by[room_id]:
            candidates = named_by[room_id]
        elif stored is not None:
            candidates = stored
        elif room_id is not None:
            candidates = room_sensors[room_id]
        else:
            candidates = frozenset(sensors)
        present = candidates & sensors.keys()
        # Of these only the sensors that may see the place cover it. No other
        # sensor steps in: nobody said that it sees the place (ADR-0008,
        # amendment of 2027-01-01).
        covering = frozenset(
            sid for sid in present if may_see(sensors[sid], place.box, rooms)
        )
        if not covering:
            if stored is not None and not present:
                # Only removed sensors: the caller reports them offline.
                covering = stored
            else:
                # An empty set would mean every sensor of the floor: the
                # place's own id stands for a sensor that never comes and is
                # offline. A sensor that exists is never reported offline.
                covering = frozenset({place.id})
            offline |= covering
            without_sensor[place.id] = subentry.title
            # A candidate that would see the place but for a part beyond
            # its rooms: drawing the room or moving the place helps.
            if rooms and any(
                room_id is None or room_id in sensors[sid].rooms for sid in present
            ):
                not_seen[place.id] = subentry.title
        elif rooms and room_id is None:
            outside_rooms[place.id] = subentry.title
        places.append(replace(place, sensors=covering, room=room_id))
        names[place.id] = subentry.title
        witnesses[place.id] = place_witnesses

    floor_box = entry.data.get(CONF_FLOOR_BOX)
    config = FloorConfig(
        box=to_box(floor_box) if floor_box else None,
        sensors=sensors,
        places=tuple(places),
        rooms=tuple(
            RoomConfig(room.id, room.boxes, sensors=room_sensors[room.id])
            for room in rooms
        ),
    )
    return FloorModel(
        config=config,
        names=names,
        witnesses=witnesses,
        offline=frozenset(offline),
        without_sensor=without_sensor,
        invalid=tuple(invalid),
        rooms=tuple(rooms),
        rooms_without_sensor={
            room.id: room.name for room in rooms if not room_sensors[room.id]
        },
        outside_rooms=outside_rooms,
        not_seen=not_seen,
    )
