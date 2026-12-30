"""docs/engine.md, section 1: sensor coordinates to the plan."""

from __future__ import annotations

import pytest

from custom_components.presence_paths.engine.geometry import (
    Box,
    Pose,
    Sensor,
    Sighting,
    to_plan,
)

# A sensor at (1, 2); the sighting is 0.5 m to its right and 2 m ahead.
SIDE, AHEAD = 0.5, 2.0


@pytest.mark.parametrize(
    ("heading", "expected"),
    [
        (0, (3.0, 1.5)),  # looks right, its right is -y
        (90, (1.5, 4.0)),  # looks up, its right is +x
        (180, (-1.0, 2.5)),  # looks left, its right is +y
        (270, (0.5, 0.0)),  # looks down, its right is -x
    ],
)
def test_transform_per_heading(heading: float, expected: tuple[float, float]) -> None:
    pose = Pose(1.0, 2.0, heading)
    assert pose.to_plan(SIDE, AHEAD) == pytest.approx(expected)
    # Sideways and forward alone, so a swapped axis cannot hide.
    ex, ey = expected
    side = pose.to_plan(SIDE, 0.0)
    ahead = pose.to_plan(0.0, AHEAD)
    assert (side[0] + ahead[0] - 1.0, side[1] + ahead[1] - 2.0) == pytest.approx(
        (ex, ey)
    )


def test_transform_applies_correction() -> None:
    pose = Pose(1.0, 2.0, 90, dx=0.2, dy=-0.3)
    assert pose.to_plan(SIDE, AHEAD) == pytest.approx((1.7, 3.7))


def test_box_contains_and_distance() -> None:
    box = Box(0.0, 0.0, 2.0, 1.0)
    assert box.contains((1.0, 0.5))
    assert box.contains((2.0, 1.0))
    assert not box.contains((2.1, 0.5))
    assert box.distance((1.0, 0.5)) == 0.0
    assert box.distance((3.0, 0.5)) == pytest.approx(1.0)
    assert box.distance((5.0, 5.0)) == pytest.approx(5.0)


def test_ignore_box_drops_only_for_its_sensor() -> None:
    cables = Box(2.0, 2.0, 3.0, 3.0)
    sensors = {
        "a": Sensor(Pose(0.0, 0.0, 0), ignore=(cables,)),
        "b": Sensor(Pose(0.0, 0.0, 0)),
    }
    # Both sightings land on (2.5, 2.5).
    seen = [Sighting("a", -2.5, 2.5), Sighting("b", -2.5, 2.5)]
    placed = to_plan(seen, sensors)
    assert [s.sensor for s in placed] == ["b"]
    assert (placed[0].x, placed[0].y) == pytest.approx((2.5, 2.5))


def test_outside_the_floor_is_dropped() -> None:
    sensors = {"a": Sensor(Pose(0.0, 0.0, 0))}
    floor = Box(0.0, -2.0, 4.0, 2.0)
    placed = to_plan([Sighting("a", 0.0, 3.0), Sighting("a", 0.0, 5.0)], sensors, floor)
    assert [(s.x, s.y) for s in placed] == [pytest.approx((3.0, 0.0))]


def test_sensor_without_pose_is_dropped() -> None:
    assert to_plan([Sighting("unknown", 0.0, 1.0)], {}) == []
