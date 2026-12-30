"""docs/engine.md, section 2: sightings of one step to points."""

from __future__ import annotations

import itertools

import pytest

from custom_components.presence_paths.engine.fusion import fuse
from custom_components.presence_paths.engine.geometry import Sighting


def test_two_sensors_close_together_are_one_person_at_the_mean() -> None:
    points = fuse([Sighting("a", 1.0, 1.0), Sighting("b", 1.7, 1.0)])
    assert len(points) == 1
    assert (points[0].x, points[0].y) == pytest.approx((1.35, 1.0))
    assert points[0].sensors == {"a", "b"}


def test_two_sensors_far_apart_are_two_people() -> None:
    points = fuse([Sighting("a", 1.0, 1.0), Sighting("b", 2.1, 1.0)])
    assert len(points) == 2
    assert {p.sensors for p in points} == {frozenset("a"), frozenset("b")}


def test_same_sensor_is_never_merged() -> None:
    points = fuse([Sighting("a", 1.0, 1.0), Sighting("a", 1.3, 1.0)])
    assert len(points) == 2


def test_order_of_arrival_does_not_matter() -> None:
    sightings = [
        Sighting("a", 0.0, 0.0),
        Sighting("a", 1.2, 0.0),
        Sighting("b", 0.6, 0.0),
        Sighting("b", 3.0, 0.0),
        Sighting("c", 0.9, 0.1),
    ]
    results = {
        frozenset(fuse(list(order))) for order in itertools.permutations(sightings)
    }
    assert len(results) == 1
