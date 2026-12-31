"""Sensor coordinates to the floor plan (docs/engine.md, section 1)."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass

Point = tuple[float, float]

# A sighting this close to a room its sensor sees still counts (metres).
ROOM_MARGIN_M = 0.5


@dataclass(frozen=True)
class Pose:
    """Where a sensor sits on the plan and where it looks.

    `heading` is in degrees, counter-clockwise from the plan's +x axis.
    `dx`, `dy` is the correction measured by standing on known spots.
    """

    x: float
    y: float
    heading: float
    dx: float = 0.0
    dy: float = 0.0

    def to_plan(self, sx: float, sy: float) -> Point:
        """Map a sighting (`sx` sideways, right positive; `sy` forward)."""
        h = math.radians(self.heading)
        fx, fy = math.cos(h), math.sin(h)
        rx, ry = math.sin(h), -math.cos(h)
        return (
            self.x + self.dx + sx * rx + sy * fx,
            self.y + self.dy + sx * ry + sy * fy,
        )


@dataclass(frozen=True)
class Box:
    """An axis-aligned rectangle on the plan, edges included."""

    x_min: float
    y_min: float
    x_max: float
    y_max: float

    def contains(self, point: Point) -> bool:
        x, y = point
        return self.x_min <= x <= self.x_max and self.y_min <= y <= self.y_max

    def distance(self, point: Point) -> float:
        """Distance to the nearest edge, 0 inside."""
        x, y = point
        ox = max(self.x_min - x, 0.0, x - self.x_max)
        oy = max(self.y_min - y, 0.0, y - self.y_max)
        return math.hypot(ox, oy)


@dataclass(frozen=True)
class Sighting:
    """One person seen by one sensor.

    The same type carries sensor coordinates (from the source) and plan
    coordinates (after `to_plan`); the function that produced it says which.
    """

    sensor: str
    x: float
    y: float


@dataclass(frozen=True)
class Sensor:
    """A sensor's pose and the boxes on the plan whose sightings it drops."""

    pose: Pose
    ignore: tuple[Box, ...] = ()
    # Ids of the rooms the sensor sees. Empty means everywhere.
    rooms: frozenset[str] = frozenset()


def _in_seen_room(
    point: Point, seen: frozenset[str], rooms: Mapping[str, Callable[[Point], float]]
) -> bool:
    """The room rule for a sensor with rooms (docs/engine.md, section 1)."""
    distances = {room_id: distance(point) for room_id, distance in rooms.items()}
    seen_distances = [d for room_id, d in distances.items() if room_id in seen]
    if any(d == 0.0 for d in seen_distances):
        return True
    if any(d == 0.0 for d in distances.values()):
        return False
    return any(d <= ROOM_MARGIN_M for d in seen_distances)


def to_plan(
    sightings: Iterable[Sighting],
    sensors: Mapping[str, Sensor],
    floor: Box | None = None,
    rooms: Mapping[str, Callable[[Point], float]] | None = None,
) -> list[Sighting]:
    """Sightings in plan coordinates, without the dropped ones.

    A sighting is dropped outside `floor` (if set), by the room rule (only for
    a sensor with rooms; `rooms` maps a room id to its distance function), inside
    an ignore box of the sensor that saw it, or when its sensor has no pose.
    """
    placed: list[Sighting] = []
    for sighting in sightings:
        sensor = sensors.get(sighting.sensor)
        if sensor is None:
            continue
        point = sensor.pose.to_plan(sighting.x, sighting.y)
        if floor is not None and not floor.contains(point):
            continue
        if sensor.rooms and not _in_seen_room(point, sensor.rooms, rooms or {}):
            continue
        if any(box.contains(point) for box in sensor.ignore):
            continue
        placed.append(Sighting(sighting.sensor, point[0], point[1]))
    return placed
