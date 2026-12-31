"""A small generator for synthetic scenes (tests/README.md).

Invented people stand, walk and vanish on an invented plan; a scene yields
one position per person and second. Nothing here comes from a real home.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass

from custom_components.silly_walks.engine import (
    Engine,
    EngineState,
    Step,
    replay,
)
from custom_components.silly_walks.engine.fusion import FusedPoint
from custom_components.silly_walks.engine.geometry import Pose, Sighting
from custom_components.silly_walks.engine.places import Place, PlaceState
from custom_components.silly_walks.engine.tracks import Track, Tracker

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
    waiting: Callable[[int], Collection[str]] = lambda _t: (),
) -> dict[int, PlaceState]:
    """Step `place` through the scene from 0 to `end`, one step per second."""
    tracker = Tracker()
    states = {}
    for t in range(end + 1):
        tracks = tracker.step(float(t), scene.points(t))
        h = home(t) if callable(home) else home
        states[t] = place.step(
            float(t),
            tracks,
            home=h,
            witness=witness(t),
            offline=offline(t),
            waiting=waiting(t),
        )
    return states


def tracks_of(scene: Scene, end: int) -> list[list[Track]]:
    """The tracks of every step from 0 to `end`, one step per second."""
    tracker = Tracker()
    return [tracker.step(float(t), scene.points(t)) for t in range(end + 1)]


@dataclass(frozen=True)
class Periodic:
    """A person who repeats the same `period` s day after day."""

    person: Person
    period: float

    @property
    def sensors(self) -> frozenset[str]:
        return self.person.sensors

    def at(self, t: float) -> Point | None:
        return self.person.at(t % self.period)


def to_sensor(pose: Pose, point: Point) -> Point:
    """The inverse of `Pose.to_plan`: where `pose` reports a plan point."""
    h = math.radians(pose.heading)
    px, py = point[0] - pose.x - pose.dx, point[1] - pose.y - pose.dy
    return (
        px * math.sin(h) - py * math.cos(h),
        px * math.cos(h) + py * math.sin(h),
    )


def steps(
    scene: Scene,
    end: int,
    poses: Mapping[str, Pose],
    *,
    bias: Mapping[str, Point] | None = None,
    start: int = 0,
    home: Callable[[int], int | None] = lambda _t: None,
    witnesses: Callable[[int], Collection[str]] = lambda _t: (),
    offline: Callable[[int], Collection[str]] = lambda _t: (),
    door_closed: Callable[[int], bool | None] = lambda _t: None,
    waiting: Callable[[int], Collection[str]] = lambda _t: (),
) -> Iterator[Step]:
    """Engine steps from `start` to `end`, one per second.

    Every sensor that sees a person reports them shifted by its `bias`, so
    two sensors can disagree about the same person as real ones do.
    """
    bias = bias or {}
    for t in range(start, end + 1):
        sightings = []
        for p in scene.people:
            at = p.at(t)
            if at is None:
                continue
            for sensor in sorted(p.sensors):
                bx, by = bias.get(sensor, (0.0, 0.0))
                sx, sy = to_sensor(poses[sensor], (at[0] + bx, at[1] + by))
                sightings.append(Sighting(sensor, sx, sy))
        yield Step(
            float(t),
            tuple(sightings),
            home=home(t),
            witnesses=frozenset(witnesses(t)),
            offline=frozenset(offline(t)),
            door_closed=door_closed(t),
            waiting=frozenset(waiting(t)),
        )


def run_engine(engine: Engine, step_list: Iterable[Step]) -> dict[int, EngineState]:
    """Replay steps and key the states by their second."""
    step_list = list(step_list)
    return {
        int(s.now): state
        for s, state in zip(step_list, replay(engine, step_list), strict=True)
    }


def _length(path: Sequence[Point]) -> float:
    return sum(math.dist(a, b) for a, b in zip(path, path[1:], strict=False))
