"""A small generator for synthetic scenes (tests/README.md).

Invented people stand, walk and vanish on an invented plan; a scene yields
one position per person and second. Nothing here comes from a real home.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass

from custom_components.presence_paths.engine.fusion import FusedPoint
from custom_components.presence_paths.engine.places import Place, PlaceState
from custom_components.presence_paths.engine.tracks import Tracker

Point = tuple[float, float]


@dataclass(frozen=True)
class Segment:
    """A person's position from `start` to `end`, both included."""

    start: float
    end: float
    path: tuple[Point, ...]

    def at(self, t: float) -> Point | None:
        if not self.start <= t <= self.end:
            return None
        if len(self.path) == 1 or self.end == self.start:
            return self.path[0] if len(self.path) == 1 else self.path[-1]
        walked = (t - self.start) / (self.end - self.start) * _length(self.path)
        for a, b in zip(self.path, self.path[1:], strict=False):
            leg = math.dist(a, b)
            if walked <= leg:
                f = walked / leg if leg else 0.0
                return (a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]))
            walked -= leg
        return self.path[-1]


def stand(at: Point, start: float, end: float) -> Segment:
    """Seen on one spot from `start` to `end`."""
    return Segment(start, end, (at,))


def walk(path: Sequence[Point], start: float, speed: float = 1.0) -> Segment:
    """Walk along `path` from `start` at `speed` m/s."""
    path = tuple(path)
    return Segment(start, start + _length(path) / speed, path)


@dataclass(frozen=True)
class Person:
    """Segments in time order; between them the person is not seen."""

    segments: tuple[Segment, ...]
    sensors: frozenset[str] = frozenset({"a"})

    def at(self, t: float) -> Point | None:
        for segment in self.segments:
            point = segment.at(t)
            if point is not None:
                return point
        return None


def person(*segments: Segment, sensors: Collection[str] = ("a",)) -> Person:
    return Person(tuple(segments), frozenset(sensors))


class Scene:
    """People on the plan, sampled once per second."""

    def __init__(self, *people: Person) -> None:
        self.people = people

    def points(self, t: float) -> list[FusedPoint]:
        points = []
        for p in self.people:
            at = p.at(t)
            if at is not None:
                points.append(FusedPoint(at[0], at[1], p.sensors))
        return points


def run(
    place: Place,
    scene: Scene,
    end: int,
    *,
    home: int | None | Callable[[int], int | None] = None,
    witness: Callable[[int], bool] = lambda _t: False,
    offline: Callable[[int], Collection[str]] = lambda _t: (),
) -> dict[int, PlaceState]:
    """Step `place` through the scene from 0 to `end`, one step per second."""
    tracker = Tracker()
    states = {}
    for t in range(end + 1):
        tracks = tracker.step(float(t), scene.points(t))
        h = home(t) if callable(home) else home
        states[t] = place.step(
            float(t), tracks, home=h, witness=witness(t), offline=offline(t)
        )
    return states


def _length(path: Sequence[Point]) -> float:
    return sum(math.dist(a, b) for a, b in zip(path, path[1:], strict=False))
