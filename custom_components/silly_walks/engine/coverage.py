"""Which sensors really see a place (docs/engine.md, "Unknown"; ADR-0004).

Per place the engine counts the steps in which any of its sensors saw
somebody in the box, and per sensor the steps in which that one did. A sensor
covers the place when it saw it in at least `COVER_SHARE` of those steps.
Seconds only: no time and no position is kept.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Collection, Iterable, Mapping
from typing import Any

from .geometry import Box, Sensor, Sighting

# ADR-0004, amendment of 2026-12-31: every sensor of the place covers it until
# people were seen there this long.
COVER_MIN_S = 600
# The share of those seconds in which a sensor must have seen the place.
COVER_SHARE = 0.05
# All sums of a place are halved when its total reaches this, so old values
# fade with use, not with time.
COVER_FULL_S = 72_000


def _box(box: Box) -> list[float]:
    return [box.x_min, box.y_min, box.x_max, box.y_max]


def setup_hash(
    box: Box,
    sensors: Mapping[str, Sensor],
    room_boxes: Iterable[Box] = (),
) -> str:
    """A SHA-256 of what the sums depend on.

    `sensors` are the sensors of the place by id, `room_boxes` the boxes of
    its room. No name: renaming a place or a sensor keeps its sums.
    """
    data = {
        "box": _box(box),
        "sensors": {
            sensor_id: {
                "pose": [
                    sensor.pose.x,
                    sensor.pose.y,
                    sensor.pose.heading,
                    sensor.pose.dx,
                    sensor.pose.dy,
                ],
                "ignore": [_box(b) for b in sensor.ignore],
                "rooms": sorted(sensor.rooms),
            }
            for sensor_id, sensor in sorted(sensors.items())
        },
        "room": [_box(b) for b in room_boxes],
    }
    text = json.dumps(data, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def _number(value: Any) -> bool:
    return (
        isinstance(value, int | float)
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value >= 0
    )


class Coverage:
    """The sums of one place."""

    def __init__(
        self,
        box: Box,
        sensors: frozenset[str],
        setup: str,
        snapshot: Any = None,
    ) -> None:
        self.box = box
        self.sensors = sensors
        self.setup = setup
        self.total: float = 0
        self.sums: dict[str, float] = {}
        if isinstance(snapshot, Mapping):
            self._restore(snapshot)

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        """Sums of the same setup; anything else starts again from nothing."""
        total, sums = snapshot.get("total"), snapshot.get("sums")
        if snapshot.get("setup") != self.setup or not _number(total):
            return
        if not isinstance(sums, Mapping):
            return
        restored: dict[str, float] = {}
        for sensor_id, value in sums.items():
            if sensor_id not in self.sensors or not _number(value) or value > total:
                return
            restored[sensor_id] = value
        self.total, self.sums = total, restored

    def count(self, sightings: Iterable[Sighting], missing: Collection[str]) -> None:
        """Count one step. `sightings` are on the plan, after the room rule.

        Nothing is counted while a sensor of the place is `missing`, or the
        sums would forget exactly the one that failed.
        """
        if any(sensor_id in self.sensors for sensor_id in missing):
            return
        seeing = {
            s.sensor
            for s in sightings
            if s.sensor in self.sensors and self.box.contains((s.x, s.y))
        }
        if not seeing:
            return
        self.total += 1
        for sensor_id in seeing:
            self.sums[sensor_id] = self.sums.get(sensor_id, 0) + 1
        if self.total >= COVER_FULL_S:
            self.total /= 2
            self.sums = {sid: value / 2 for sid, value in self.sums.items()}

    def covering(self) -> frozenset[str]:
        """The sensors that cover the place now."""
        if self.total < COVER_MIN_S:
            return self.sensors
        covering = frozenset(
            sensor_id
            for sensor_id, value in self.sums.items()
            if value >= COVER_SHARE * self.total
        )
        return covering or self.sensors

    def snapshot(self) -> dict[str, Any]:
        """`total`, the sums per sensor id and `setup`. No time, no position."""
        return {
            "total": self.total,
            "sums": dict(sorted(self.sums.items())),
            "setup": self.setup,
        }
