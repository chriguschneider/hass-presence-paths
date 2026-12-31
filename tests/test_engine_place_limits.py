"""Limits of docs/engine.md, section 4, that no other test pinned (issue #39).

Each case sits just inside or just outside one limit, so changing the limit
fails it. Every scene is synthetic (tests/scenes.py): an invented desk of
1 x 1 m and an invented bed of 2 x 2 m, both at the origin of the plan.
"""

from __future__ import annotations

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor
from custom_components.silly_walks.engine.places import Place, PlaceConfig, Reason

from .scenes import Scene, person, run, run_engine, stand, steps, walk

DESK = Box(0.0, 0.0, 1.0, 1.0)
BED = Box(0.0, 0.0, 2.0, 2.0)
EMPTY = {"count": 0, "since": 0.0, "last_seen": None, "reason": "emergency_exit"}


def _saved(count: int) -> dict:
    """A place restored as occupied, nobody seen yet."""
    return {"count": count, "since": 0.0, "last_seen": None, "reason": "path_out"}


def _desk(**kw) -> PlaceConfig:
    return PlaceConfig(**{"id": "desk", "box": DESK, "exit_after_s": 900, **kw})


def _bed(**kw) -> PlaceConfig:
    return PlaceConfig(
        **{"id": "bed", "box": BED, "exit_after_s": 8 * 3600, "capacity": 2, **kw}
    )


# Rule 1: seen.


@pytest.mark.parametrize(
    ("apart", "people"), [(0.9, 1), (1.1, 2)], ids=["inside-limit", "beyond-limit"]
)
def test_two_people_only_when_more_than_a_metre_apart(
    apart: float, people: int
) -> None:
    # Both are inside from the first second, so only rule 1 counts them.
    alex = person(stand((0.5, 1.0), 0, 20))
    sam = person(stand((0.5 + apart, 1.0), 0, 20))
    states = run(Place(_bed(), EMPTY), Scene(alex, sam), 20)
    assert states[20].count == people
    assert states[20].occupied


def test_two_people_at_a_place_for_one_count_one() -> None:
    alex = person(stand((0.1, 0.1), 0, 20))
    sam = person(stand((0.9, 0.9), 0, 20))
    states = run(Place(_desk(), EMPTY), Scene(alex, sam), 20)
    assert states[20].count == 1


def test_two_people_walking_into_a_place_for_one_count_one() -> None:
    alex = person(walk([(4.0, 0.1), (0.1, 0.1)], 0), stand((0.1, 0.1), 4, 30))
    sam = person(walk([(4.0, 0.9), (0.9, 0.9)], 0), stand((0.9, 0.9), 4, 30))
    states = run(Place(_desk(), EMPTY), Scene(alex, sam), 30)
    assert max(s.count for s in states.values()) == 1


def test_a_path_in_to_a_full_place_counts_nobody_more() -> None:
    # The desk is counted as taken; Sam walks in, so a path in has no room.
    sam = person(walk([(4.0, 0.5), (0.5, 0.5)], 0), stand((0.5, 0.5), 4, 30))
    states = run(Place(_desk(), _saved(1)), Scene(sam), 30)
    assert max(s.count for s in states.values()) == 1


# Rule 3: a change of count forgets the exit.


def test_a_change_of_count_forgets_the_exit() -> None:
    sam = person(stand((1.0, 1.0), 0, 40), walk([(1.0, 1.0), (8.0, 1.0)], 40))
    # Alex comes in while Sam's exit is not over, is counted at 56 and is not
    # seen after 57.
    alex = person(walk([(8.0, 4.0), (1.0, 0.5)], 40), stand((1.0, 0.5), 48, 57))
    states = run(Place(_bed(), EMPTY), Scene(sam, alex), 120)
    assert states[50].count == 1
    assert states[60].count == 2
    # Sam's exit is not kept: nothing empties the bed when 20 s have passed.
    assert all(states[t].count == 2 for t in range(60, 121))
    assert states[120].reason is Reason.HELD


def test_the_last_person_leaving_still_empties_the_place() -> None:
    sam = person(stand((1.0, 1.0), 0, 40), walk([(1.0, 1.0), (8.0, 1.0)], 40))
    states = run(Place(_bed(), EMPTY), Scene(sam), 120)
    assert states[120].count == 0
    assert states[120].reason is Reason.PATH_OUT


# Rule 4: elsewhere.


def test_elsewhere_never_goes_below_those_seen_inside_in_5_of_60_s() -> None:
    # Alex is seen inside from 0 to 15 and then not, Sam is away all the time.
    alex = person(stand((0.5, 0.5), 0, 15))
    sam = person(stand((6.0, 6.0), 0, 100))
    states = run(Place(_desk(), EMPTY), Scene(alex, sam), 100, home=1)
    # More than 20 s without a sighting, but 5 sightings in the last 60 s.
    assert states[40].count == 1
    assert states[70].count == 1
    assert states[70].occupied
    assert states[71].count == 0
    assert states[71].reason is Reason.ELSEWHERE


def test_elsewhere_empties_only_20_s_after_the_last_sighting_inside() -> None:
    # Alex is seen inside for 3 s, too short for the floor of rule 4. Sam is
    # away from the start: 8 of 20 s are over at 7 s.
    alex = person(stand((0.5, 0.5), 5, 7))
    sam = person(stand((6.0, 6.0), 0, 100))
    states = run(Place(_desk(), _saved(1)), Scene(alex, sam), 40, home=1)
    assert all(states[t].count == 1 for t in range(0, 27))
    assert states[26].occupied
    assert states[27].count == 0
    assert states[27].reason is Reason.ELSEWHERE


@pytest.mark.parametrize(
    ("apart", "count"), [(2.4, 1), (2.6, 0)], ids=["two-close", "two-apart"]
)
def test_two_away_count_as_two_only_beyond_2_5_m(apart: float, count: int) -> None:
    # Two people are home and seen away from a bed that was counted as full:
    # two far apart are both away from it, two close together may be one.
    alex = person(stand((6.0, 6.0), 0, 40))
    sam = person(stand((6.0 + apart, 6.0), 0, 40))
    states = run(Place(_bed(), _saved(2)), Scene(alex, sam), 40, home=2)
    assert states[40].count == count
    assert states[40].occupied is bool(count)
    if not count:
        assert states[40].reason is Reason.ELSEWHERE


@pytest.mark.parametrize(
    ("distance", "count"), [(0.7, 1), (0.9, 0)], ids=["near", "away"]
)
def test_away_is_beyond_0_8_m(distance: float, count: int) -> None:
    alex = person(stand((1.0 + distance, 0.5), 0, 40))
    states = run(Place(_desk(), _saved(1)), Scene(alex), 40, home=1)
    assert states[40].count == count


# Unknown.


def _offline_desk() -> PlaceConfig:
    return _desk(sensors=frozenset({"a", "b"}))


def test_a_witness_holds_an_occupied_place_while_all_sensors_are_offline() -> None:
    states = run(
        Place(_offline_desk(), _saved(1)),
        Scene(),
        30,
        offline=lambda _t: {"a", "b"},
        witness=lambda t: 10 <= t < 20,
    )
    assert states[9].occupied is None
    assert states[9].reason is Reason.UNKNOWN
    for t in range(10, 20):
        assert states[t].occupied
        assert states[t].count == 1
        assert states[t].reason is Reason.WITNESS
    assert states[20].occupied is None


def test_a_witness_does_not_occupy_an_empty_place_while_all_sensors_are_offline() -> (
    None
):
    states = run(
        Place(_offline_desk(), EMPTY),
        Scene(),
        30,
        offline=lambda _t: {"a", "b"},
        witness=lambda _t: True,
    )
    assert all(s.occupied is None for s in states.values())
    assert all(s.reason is Reason.UNKNOWN for s in states.values())
    # It was empty when its sensors failed: nobody may be in it.
    assert not any(s.maybe for s in states.values())


def test_two_seen_by_the_other_sensor_count_two_while_one_is_waiting() -> None:
    alex = person(stand((0.4, 1.0), 0, 20), sensors=("b",))
    sam = person(stand((1.6, 1.0), 0, 20), sensors=("b",))
    place = Place(_bed(sensors=frozenset({"a", "b"})), EMPTY)
    states = run(place, Scene(alex, sam), 20, waiting=lambda _t: {"a"})
    assert states[0].count == 2
    assert states[0].reason is Reason.SEEN


def test_one_seen_by_the_other_sensor_keeps_the_old_count() -> None:
    alex = person(stand((0.4, 1.0), 0, 20), sensors=("b",))
    place = Place(_bed(sensors=frozenset({"a", "b"})), _saved(2))
    states = run(place, Scene(alex), 20, offline=lambda _t: {"a"})
    assert states[10].count == 2


def test_a_place_without_sensors_is_covered_by_all() -> None:
    poses = {"a": Pose(0.0, 0.0, 0.0), "b": Pose(10.0, 0.0, 180.0)}
    config = FloorConfig(
        sensors={sid: Sensor(pose) for sid, pose in poses.items()},
        places=(_desk(),),
    )
    for offline, occupied in [((), False), (("b",), False), (("a", "b"), None)]:
        engine = Engine(config, {"places": {"desk": EMPTY}})
        states = run_engine(
            engine, steps(Scene(), 3, poses, offline=lambda _t, o=offline: o)
        )
        assert states[3].places["desk"].occupied is occupied


# The release delay.


def test_release_delay_keeps_the_old_count() -> None:
    both = [stand((0.4, 1.0), 0, 40), stand((1.6, 1.0), 0, 40)]
    states = run(
        Place(_bed(release_delay_s=30, exit_after_s=300), EMPTY),
        Scene(*(person(s) for s in both)),
        400,
    )
    # Last sighting at 40; empty in the engine at 340, published at 370.
    assert states[339].count == 2
    assert states[340].count == 2
    assert states[369].count == 2
    assert states[369].occupied
    assert states[370].count == 0
    assert states[370].occupied is False
