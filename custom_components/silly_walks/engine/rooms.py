"""Rooms of a floor (docs/engine.md, section 1, ADR-0008)."""

from __future__ import annotations

from dataclasses import dataclass

from .geometry import Box, Point


@dataclass(frozen=True)
class RoomConfig:
    """A room: one or more boxes on the plan (several make an L-shape)."""

    id: str
    boxes: tuple[Box, ...]

    def __post_init__(self) -> None:
        if not self.boxes:
            raise ValueError("a room needs at least one box")

    def distance(self, point: Point) -> float:
        """The smallest distance to one of the boxes, 0 inside, edges included."""
        return min(box.distance(point) for box in self.boxes)
