"""docs/engine.md, section 1: sensor coordinates to the plan."""

from __future__ import annotations

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import (
    Box,
    Pose,
    Sensor,
    Sighting,
    to_plan,
)
from custom_components.silly_walks.engine.rooms import RoomConfig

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


# Heading 90 at the origin: sensor coordinates are plan coordinates.
STUDY = RoomConfig("study", (Box(0.0, 0.0, 4.0, 4.0),))
HALL = RoomConfig("hall", (Box(4.0, 0.0, 8.0, 4.0),))
ROOMS = {r.id: r.distance for r in (STUDY, HALL)}


def _counts(sensor: Sensor, x: float, y: float = 2.0, **kwargs: object) -> bool:
    placed = to_plan([Sighting("a", x, y)], {"a": sensor}, rooms=ROOMS, **kwargs)  # type: ignore[arg-type]
    return bool(placed)


def _sees(*rooms: str, ignore: tuple[Box, ...] = ()) -> Sensor:
    return Sensor(Pose(0.0, 0.0, 90), ignore, frozenset(rooms))


def test_room_distance_over_boxes() -> None:
    ell = RoomConfig("ell", (Box(0.0, 0.0, 4.0, 1.0), Box(0.0, 1.0, 1.0, 4.0)))
    assert ell.distance((0.5, 3.0)) == 0.0
    assert ell.distance((4.0, 1.0)) == 0.0
    assert ell.distance((3.0, 3.0)) == pytest.approx(2.0)
    with pytest.raises(ValueError):
        RoomConfig("none", ())


def test_seen_room_counts_and_other_room_drops() -> None:
    sensor = _sees("study")
    assert _counts(sensor, 2.0)
    assert not _counts(sensor, 6.0)
    # Only 0.1 m behind the shared edge is still the other room.
    assert not _counts(sensor, 4.1)
    # On the shared edge it is in the seen room.
    assert _counts(sensor, 4.0)


def test_margin_outside_all_rooms() -> None:
    sensor = _sees("study")
    assert _counts(sensor, 2.0, 4.5)
    assert not _counts(sensor, 2.0, 4.6)


def test_sensor_seeing_both_rooms() -> None:
    sensor = _sees("study", "hall")
    assert _counts(sensor, 2.0)
    assert _counts(sensor, 6.0)
    assert not _counts(sensor, 2.0, 4.6)


def test_overlap_counts_for_seen_room() -> None:
    overlap = RoomConfig("over", (Box(3.0, 0.0, 5.0, 4.0),))
    rooms = {r.id: r.distance for r in (STUDY, overlap)}
    placed = to_plan([Sighting("a", 3.5, 2.0)], {"a": _sees("study")}, rooms=rooms)
    assert len(placed) == 1


def test_l_shaped_room() -> None:
    ell = RoomConfig("ell", (Box(0.0, 0.0, 4.0, 1.0), Box(0.0, 1.0, 1.0, 4.0)))
    rooms = {"ell": ell.distance}
    sensor = _sees("ell")
    assert to_plan([Sighting("a", 0.5, 3.0)], {"a": sensor}, rooms=rooms)
    # The notch of the L is outside every room, 2 m from it.
    assert not to_plan([Sighting("a", 3.0, 3.0)], {"a": sensor}, rooms=rooms)


def test_ignore_box_inside_a_seen_room_still_drops() -> None:
    sensor = _sees("study", ignore=(Box(1.0, 1.0, 2.0, 2.0),))
    assert not _counts(sensor, 1.5, 1.5)
    assert _counts(sensor, 3.0, 3.0)


def test_sensor_without_rooms_is_not_filtered() -> None:
    plain = Sensor(Pose(0.0, 0.0, 90))
    seen = [Sighting("a", 6.0, 2.0), Sighting("a", 20.0, 20.0)]
    assert to_plan(seen, {"a": plain}, rooms=ROOMS) == to_plan(seen, {"a": plain})
    assert len(to_plan(seen, {"a": plain}, rooms=ROOMS)) == 2


def test_floor_validates_rooms() -> None:
    sensors = {"a": _sees("study")}
    with pytest.raises(ValueError, match="does not exist"):
        FloorConfig(sensors=sensors, rooms=(HALL,))
    with pytest.raises(ValueError, match="unique"):
        FloorConfig(rooms=(STUDY, STUDY))
    FloorConfig(sensors=sensors, rooms=(STUDY, HALL))


def test_engine_filters_by_room() -> None:
    config = FloorConfig(sensors={"a": _sees("study")}, rooms=(STUDY, HALL))
    engine = Engine(config)
    state = engine.step(1000.0, [Sighting("a", 6.0, 2.0)])
    assert state.floor.last_seen is None
    state = engine.step(1001.0, [Sighting("a", 2.0, 2.0)])
    assert state.floor.last_seen == 1001.0
