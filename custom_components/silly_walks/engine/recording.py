"""The JSON lines of a recording (issue #14, ADR-0006).

The first line holds the format, the floor's configuration and the engine's
snapshot; every further line holds one step's input and the changes it made.
Pure functions, shared by the integration (writing) and `scripts/replay.py`
(reading), so both always agree on the format.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from . import EngineState, Step
from .floor import FloorConfig
from .geometry import Box, Pose, Sensor, Sighting
from .places import PlaceConfig
from .rooms import RoomConfig
from .seen import HOLD_S

# Format 2 is a floor with rooms (ADR-0006, amendment 2027-01-01). A floor
# without rooms keeps writing format 1, byte for byte as before, so an older
# `scripts/replay.py` still reads it.
FORMAT = 2
# Reading does not depend on the number: files with format 1 and rooms were
# written before format 2 existed, and read the same way.
FORMATS = frozenset({1, 2})

Published = dict[str, Any]


def format_of(config: FloorConfig) -> int:
    """The format a recording of `config` is written with."""
    return 2 if config.rooms else 1


def readable(value: Any) -> bool:
    """Whether a header's ``format`` is one this engine reads."""
    # `True == 1` and `1.0 == 1` in Python; only an integer is a format.
    return type(value) is int and value in FORMATS


def box_to_json(box: Box) -> list[float]:
    return [box.x_min, box.y_min, box.x_max, box.y_max]


def box_from_json(raw: Any) -> Box:
    x_min, y_min, x_max, y_max = raw
    return Box(float(x_min), float(y_min), float(x_max), float(y_max))


def config_to_json(config: FloorConfig) -> dict[str, Any]:
    """The floor as the engine sees it: ids and numbers, no host, no name."""
    sensors: dict[str, Any] = {}
    for sensor_id, sensor in config.sensors.items():
        entry: dict[str, Any] = {
            "x": sensor.pose.x,
            "y": sensor.pose.y,
            "heading": sensor.pose.heading,
            "dx": sensor.pose.dx,
            "dy": sensor.pose.dy,
            "ignore": [box_to_json(box) for box in sensor.ignore],
        }
        # Only a floor with rooms writes the keys, so older files stay as they were.
        if config.rooms:
            entry["rooms"] = sorted(sensor.rooms)
        sensors[sensor_id] = entry
    places: list[dict[str, Any]] = []
    for place in config.places:
        entry = {
            "id": place.id,
            "box": box_to_json(place.box),
            "exit_after_s": place.exit_after_s,
            "capacity": place.capacity,
            "enter_s": place.enter_s,
            "enter_window_s": place.enter_window_s,
            "release_delay_s": place.release_delay_s,
            "sensors": sorted(place.sensors),
        }
        if config.rooms:
            entry["room"] = place.room
        places.append(entry)
    out: dict[str, Any] = {
        "box": None if config.box is None else box_to_json(config.box),
        "sensors": sensors,
        "places": places,
        "hold_s": config.hold_s,
        "exit_after_s": config.exit_after_s,
    }
    if config.rooms:
        out["rooms"] = [
            {
                "id": room.id,
                "boxes": [box_to_json(b) for b in room.boxes],
                "sensors": sorted(room.sensors),
                "hold_s": room.hold_s,
            }
            for room in config.rooms
        ]
    return out


def config_from_json(raw: Mapping[str, Any]) -> FloorConfig:
    """The inverse of `config_to_json`."""
    return FloorConfig(
        box=None if raw.get("box") is None else box_from_json(raw["box"]),
        sensors={
            sensor_id: Sensor(
                Pose(
                    float(s["x"]),
                    float(s["y"]),
                    float(s["heading"]),
                    float(s["dx"]),
                    float(s["dy"]),
                ),
                tuple(box_from_json(box) for box in s["ignore"]),
                frozenset(s.get("rooms") or ()),
            )
            for sensor_id, s in raw["sensors"].items()
        },
        places=tuple(
            PlaceConfig(
                id=p["id"],
                box=box_from_json(p["box"]),
                exit_after_s=float(p["exit_after_s"]),
                capacity=int(p["capacity"]),
                enter_s=int(p["enter_s"]),
                enter_window_s=int(p["enter_window_s"]),
                release_delay_s=float(p["release_delay_s"]),
                sensors=frozenset(p["sensors"]),
                room=p.get("room"),
            )
            for p in raw["places"]
        ),
        rooms=tuple(
            RoomConfig(
                r["id"],
                tuple(box_from_json(b) for b in r["boxes"]),
                frozenset(r.get("sensors") or ()),
                float(r.get("hold_s", HOLD_S)),
            )
            for r in raw.get("rooms") or ()
        ),
        hold_s=float(raw["hold_s"]),
        exit_after_s=float(raw["exit_after_s"]),
    )


def step_to_json(step: Step) -> dict[str, Any]:
    """One step's input. Sightings stay in sensor coordinates.

    ``waiting`` is only written while a sensor has not connected yet, which
    is the first seconds after a start; a line without it means none.
    """
    line: dict[str, Any] = {
        "t": step.now,
        "sightings": [[s.sensor, s.x, s.y] for s in step.sightings],
        "home": step.home,
        "witnesses": sorted(step.witnesses),
        "offline": sorted(step.offline),
        "door": step.door_closed,
    }
    if step.waiting:
        line["waiting"] = sorted(step.waiting)
    if step.held:
        line["held"] = sorted(step.held)
    return line


def step_from_json(raw: Mapping[str, Any]) -> Step:
    """The inverse of `step_to_json`; other keys of the line are ignored."""
    return Step(
        float(raw["t"]),
        tuple(
            Sighting(str(sensor), float(x), float(y))
            for sensor, x, y in raw["sightings"]
        ),
        home=raw.get("home"),
        witnesses=frozenset(raw.get("witnesses") or ()),
        offline=frozenset(raw.get("offline") or ()),
        door_closed=raw.get("door"),
        waiting=frozenset(raw.get("waiting") or ()),
        held=frozenset(raw.get("held") or ()),
    )


def published(state: EngineState) -> Published:
    """What a recording compares: count, occupied and reason of each part.

    `since` and `last_seen` are left out: they follow from the steps.
    """

    def part(value: Any) -> dict[str, Any]:
        return {
            "count": value.count,
            "occupied": value.occupied,
            "reason": value.reason.value,
        }

    out: Published = {
        "floor": part(state.floor),
        "places": {pid: part(place) for pid, place in state.places.items()},
    }
    if state.rooms:
        out["rooms"] = {rid: part(room) for rid, room in state.rooms.items()}
    return out


def changes(before: Published | None, after: Published) -> Published:
    """The parts of `after` that differ from `before`; empty when none does."""
    before = before or {"floor": None, "places": {}}
    diff: Published = {}
    if after["floor"] != before["floor"]:
        diff["floor"] = after["floor"]
    for key in ("places", "rooms"):
        old = before.get(key) or {}
        part = {
            pid: value
            for pid, value in (after.get(key) or {}).items()
            if old.get(pid) != value
        }
        if part:
            diff[key] = part
    return diff
