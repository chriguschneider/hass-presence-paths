"""docs/engine.md, section 4: places that count who is inside.

Every scene is synthetic (tests/scenes.py): an invented desk of 1 x 1 m and
an invented bed of 2 x 2 m, both at the origin of the plan.
"""

from __future__ import annotations

import pytest

from custom_components.silly_walks.engine import Engine, known_places
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.fusion import FusedPoint
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor
from custom_components.silly_walks.engine.places import (
    NEW_PLACE_EMPTY_S,
    Place,
    PlaceConfig,
    Reason,
    kept,
)
from custom_components.silly_walks.engine.rooms import RoomConfig
from custom_components.silly_walks.engine.tracks import Tracker

from .scenes import Scene, person, run, stand, walk

DESK = Box(0.0, 0.0, 1.0, 1.0)
BED = Box(0.0, 0.0, 2.0, 2.0)
EMPTY = {"count": 0, "since": 0.0, "last_seen": None, "reason": "emergency_exit"}


def _desk(**kw) -> PlaceConfig:
    return PlaceConfig(**{"id": "desk", "box": DESK, "exit_after_s": 900, **kw})


def _bed(**kw) -> PlaceConfig:
    return PlaceConfig(
        **{"id": "bed", "box": BED, "exit_after_s": 8 * 3600, "capacity": 2, **kw}
    )


def _sit_at_desk(until: int = 35):
    """Alex walks in from the right and is seen sitting from 5 s to `until`."""
    return [
        walk([(5.5, 0.5), (0.5, 0.5)], 0),
        stand((0.5, 0.5), 5, until),
    ]


def test_sitting_unseen_is_held() -> None:
    alex = person(*_sit_at_desk(), stand((0.5, 0.5), 635, 645))
    states = run(Place(_desk(), EMPTY), Scene(alex), 645)
    assert all(states[t].occupied for t in range(10, 646))
    assert all(states[t].count == 1 for t in range(10, 646))
    assert states[54].reason is Reason.SEEN
    assert all(states[t].reason is Reason.HELD for t in range(55, 635))
    assert states[640].reason is Reason.SEEN
    assert states[640].since == states[10].since
    assert states[100].last_seen == 35


def test_walking_past_is_never_occupied() -> None:
    alex = person(walk([(-3.0, 0.5), (4.0, 0.5)], 0))
    states = run(Place(_desk(), EMPTY), Scene(alex), 20)
    assert not any(s.occupied for s in states.values())


def test_staying_next_to_a_place_is_not_a_path_in() -> None:
    """Through the box, a minute right beside it, and back through the box."""
    alex = person(
        walk([(4.0, 0.5), (0.5, 0.5), (0.5, 1.7)], 0),
        stand((0.5, 1.7), 5, 65),
        walk([(0.5, 1.7), (0.5, 0.5), (4.0, 0.5)], 65),
    )
    states = run(Place(_desk(), EMPTY), Scene(alex), 80)
    assert not any(s.occupied for s in states.values())


def test_a_short_step_out_of_the_box_does_not_restart_a_path_in() -> None:
    """Counted from the first second inside, not from the return."""
    alex = person(
        walk([(4.0, 0.5), (0.9, 0.5)], 0),
        stand((0.9, 0.5), 4, 5),
        stand((1.3, 0.5), 6, 8),
        stand((0.9, 0.5), 9, 20),
    )
    states = run(Place(_desk(enter_window_s=5), EMPTY), Scene(alex), 20)
    assert not states[8].occupied
    assert states[9].occupied


def test_path_out_empties_after_twenty_seconds() -> None:
    alex = person(
        *_sit_at_desk(),
        walk([(0.5, 0.5), (8.0, 0.5)], 35),
        stand((8.0, 0.5), 43, 100),
    )
    states = run(Place(_desk(), EMPTY), Scene(alex), 100)
    assert states[54].occupied
    assert states[55].occupied is False
    assert states[55].count == 0
    assert states[55].reason is Reason.PATH_OUT
    assert all(not states[t].occupied for t in range(55, 101))


def test_standing_up_at_the_edge_is_a_path_out() -> None:
    alex = person(*_sit_at_desk(), walk([(1.4, 0.5), (8.0, 0.5)], 100))
    states = run(Place(_desk(), EMPTY), Scene(alex), 110)
    assert all(states[t].occupied for t in range(10, 104))
    assert states[104].occupied is False
    assert states[104].reason is Reason.PATH_OUT


def _two_in_bed():
    alex = person(walk([(0.4, 8.0), (0.4, 1.0)], 0), stand((0.4, 1.0), 7, 40))
    sam_in = [walk([(1.6, 8.0), (1.6, 1.0)], 0), stand((1.6, 1.0), 7, 40)]
    return alex, sam_in


def test_one_of_two_leaves_the_bed_and_comes_back() -> None:
    alex, sam_in = _two_in_bed()
    sam = person(
        *sam_in,
        walk([(2.3, 1.0), (8.0, 1.0)], 200),
        stand((8.0, 1.0), 206, 220),
        walk([(8.0, 1.0), (1.6, 1.0)], 220),
        stand((1.6, 1.0), 227, 240),
    )
    states = run(Place(_bed(), EMPTY), Scene(alex, sam), 300)
    assert states[20].count == 2
    assert states[203].count == 2
    assert states[204].count == 1
    assert all(states[t].occupied for t in range(10, 301))
    assert states[210].reason is Reason.HELD
    assert states[235].count == 2
    assert states[300].count == 2


def _lying_in_bed() -> list:
    return [walk([(1.0, 8.0), (1.0, 1.0)], 0), stand((1.0, 1.0), 7, 40)]


@pytest.mark.parametrize("home", [2, None])
def test_elsewhere(home: int | None) -> None:
    alex = person(*_lying_in_bed(), stand((6.0, 6.0), 200, 230))
    sam = person(walk([(8.0, 5.0), (-4.0, 5.0)], 100), stand((6.0, 1.0), 200, 230))
    states = run(Place(_bed(capacity=1), EMPTY), Scene(alex, sam), 230, home=home)
    # Sam alone walking past does not free the bed.
    assert all(states[t].occupied for t in range(10, 200))
    if home is None:
        assert states[230].occupied
        assert states[230].reason is Reason.HELD
    else:
        assert states[206].occupied
        assert states[207].occupied is False
        assert states[207].reason is Reason.ELSEWHERE


def test_witness_holds_past_the_exit_time_and_a_path_out() -> None:
    alex = person(*_sit_at_desk(), walk([(1.4, 0.5), (8.0, 0.5)], 600))
    states = run(
        Place(_desk(exit_after_s=300), EMPTY),
        Scene(alex),
        1100,
        witness=lambda t: t < 700,
    )
    assert all(states[t].occupied for t in range(10, 998))
    assert states[400].reason is Reason.WITNESS
    assert states[650].reason is Reason.WITNESS
    assert states[800].reason is Reason.HELD
    # The witness was last on at 699.
    assert states[998].occupied
    assert states[999].occupied is False
    assert states[999].reason is Reason.EMERGENCY_EXIT


def test_witness_never_makes_an_empty_place_occupied() -> None:
    states = run(Place(_desk(), EMPTY), Scene(), 100, witness=lambda _t: True)
    assert not any(s.occupied for s in states.values())


def test_emergency_exit() -> None:
    alex = person(*_sit_at_desk())
    states = run(Place(_desk(exit_after_s=300), EMPTY), Scene(alex), 400)
    assert states[334].occupied
    assert states[335].occupied is False
    assert states[335].reason is Reason.EMERGENCY_EXIT


def test_nobody_home_never_empties_while_someone_is_seen() -> None:
    # A child without a phone: the phones say nobody is home.
    alex = person(*_sit_at_desk())
    states = run(Place(_desk(), EMPTY), Scene(alex), 120, home=0)
    assert all(states[t].occupied for t in range(10, 95))
    assert states[95].occupied is False
    assert states[95].reason is Reason.NOBODY_HOME


@pytest.mark.parametrize("after", [(), ("b",)], ids=["both-back", "one-back"])
def test_all_sensors_offline_make_the_place_unknown(after: tuple[str, ...]) -> None:
    alex = person(*_sit_at_desk())
    states = run(
        Place(_desk(exit_after_s=300, sensors=frozenset({"a", "b"})), EMPTY),
        Scene(alex),
        500,
        offline=lambda t: {"a", "b"} if 100 <= t <= 150 else (after if t > 150 else ()),
    )
    assert states[99].count == 1
    for t in range(100, 151):
        assert states[t].occupied is None
        assert states[t].count is None
        assert states[t].reason is Reason.UNKNOWN
        assert states[t].maybe
    assert states[151].occupied
    assert states[151].count == 1
    # The emergency exit time starts again at 151, not at the last sighting.
    assert states[450].occupied
    assert states[451].reason is Reason.EMERGENCY_EXIT


def test_another_sensor_seeing_someone_inside_keeps_it_occupied() -> None:
    alex = person(*_sit_at_desk(until=200), sensors=("b",))
    states = run(
        Place(_desk(sensors=frozenset({"a", "b"})), EMPTY),
        Scene(alex),
        200,
        offline=lambda t: {"a"} if t >= 100 else (),
    )
    assert all(states[t].occupied for t in range(10, 201))
    assert states[150].reason is Reason.SEEN
    # The last sighting goes on while one of the sensors is offline.
    assert states[150].last_seen == 150
    assert states[200].last_seen == 200


def test_offline_sensor_of_another_place_changes_nothing() -> None:
    alex = person(*_sit_at_desk())
    states = run(
        Place(_desk(sensors=frozenset({"a"})), EMPTY),
        Scene(alex),
        100,
        offline=lambda _t: {"c"},
    )
    assert states[100].occupied


def test_restored_empty_is_unknown_until_the_sensor_connects() -> None:
    states = run(
        Place(_desk(sensors=frozenset({"a", "b"})), EMPTY),
        Scene(),
        20,
        waiting=lambda t: {"a"} if t < 10 else (),
    )
    for t in range(10):
        assert states[t].occupied is None
        assert states[t].reason is Reason.UNKNOWN
    # The restored state applies as soon as the sensor is there.
    assert states[10].occupied is False
    assert states[10].count == 0
    assert states[10].reason is Reason.EMERGENCY_EXIT


def test_restored_occupied_stays_occupied_while_waiting() -> None:
    held = {"count": 1, "since": 0.0, "last_seen": 0.0, "reason": "path_out"}
    states = run(
        Place(_desk(sensors=frozenset({"a"})), held),
        Scene(),
        60,
        waiting=lambda _t: {"a"},
    )
    assert all(states[t].occupied for t in range(61))
    assert states[60].reason is Reason.HELD


def test_another_sensor_seeing_someone_inside_while_waiting() -> None:
    alex = person(stand((0.5, 0.5), 5, 30), sensors=("b",))
    states = run(
        Place(_desk(sensors=frozenset({"a", "b"})), EMPTY),
        Scene(alex),
        30,
        waiting=lambda _t: {"a"},
    )
    assert states[4].occupied is None
    assert states[5].occupied
    assert states[5].reason is Reason.SEEN
    assert states[5].last_seen == 5


def test_waiting_sensor_of_another_place_changes_nothing() -> None:
    states = run(
        Place(_desk(sensors=frozenset({"a"})), EMPTY),
        Scene(),
        3,
        waiting=lambda _t: {"c"},
    )
    assert states[0].occupied is False


def test_without_saved_state_unknown_until_seen() -> None:
    alex = person(walk([(5.5, 0.5), (0.5, 0.5)], 50), stand((0.5, 0.5), 55, 80))
    states = run(Place(_desk()), Scene(alex), 80)
    assert all(states[t].reason is Reason.UNKNOWN for t in range(59))
    assert states[59].occupied
    assert states[59].count == 1


def test_without_saved_state_unknown_until_exit_time() -> None:
    states = run(Place(_desk(exit_after_s=300)), Scene(), 300)
    assert all(states[t].occupied is None for t in range(300))
    assert states[300].occupied is False
    assert states[300].reason is Reason.EMERGENCY_EXIT


def test_saved_state_is_restored_without_positions() -> None:
    first = Place(_bed())
    alex, sam_in = _two_in_bed()
    run(first, Scene(alex, person(*sam_in)), 100)
    saved = first.snapshot()
    assert set(saved) == {"count", "since", "last_seen", "reason", "box"}
    assert saved["count"] == 2
    # The configured box, not a position.
    assert saved["box"] == [0.0, 0.0, 2.0, 2.0]

    state = Place(_bed(), saved).step(5000.0, [])
    assert state.count == 2
    assert state.occupied
    assert state.reason is Reason.HELD
    assert state.since == saved["since"]
    assert state.last_seen == 40


SAVED = {"count": 1, "since": 0.0, "last_seen": None, "reason": "path_out"}


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("count", "two"),
        ("count", True),
        ("count", -1),
        ("since", "0"),
        ("since", True),
        ("last_seen", "0"),
        ("last_seen", True),
        ("reason", "seen"),
        ("reason", "nonsense"),
    ],
)
def test_broken_saved_state_is_unknown(field: str, bad: object) -> None:
    # The same state with every field valid is restored.
    assert Place(_bed(), SAVED).step(0.0, []).reason is Reason.HELD
    state = Place(_bed(), {**SAVED, field: bad}).step(0.0, [])
    assert state.reason is Reason.UNKNOWN
    assert state.occupied is None


def _leave_bed(back: bool):
    segments = [
        *_lying_in_bed(),
        walk([(1.0, 1.0), (8.0, 1.0)], 40),
        stand((8.0, 1.0), 47, 70 if back else 200),
    ]
    if back:
        # Back in bed 15 s after the place was empty inside the engine.
        segments += [walk([(8.0, 1.0), (1.0, 1.0)], 70), stand((1.0, 1.0), 77, 200)]
    return person(*segments)


def test_release_delay_hides_a_short_absence() -> None:
    place = Place(_bed(release_delay_s=30), EMPTY)
    states = run(place, Scene(_leave_bed(back=True)), 200)
    assert all(states[t].occupied for t in range(10, 201))
    assert states[65].count == 1


def test_release_delay_publishes_empty_late() -> None:
    states = run(
        Place(_bed(release_delay_s=30), EMPTY), Scene(_leave_bed(back=False)), 200
    )
    # Last sighting inside at 41, empty in the engine at 61, published at 91.
    assert states[90].occupied
    assert states[91].occupied is False
    assert states[91].reason is Reason.PATH_OUT


def test_a_place_needs_an_emergency_exit_time() -> None:
    with pytest.raises(TypeError):
        PlaceConfig(id="desk", box=DESK)  # type: ignore[call-arg]
    with pytest.raises(ValueError):
        PlaceConfig(id="desk", box=DESK, exit_after_s=0)


# Issue #37: a place that never had a state.
NEW = int(NEW_PLACE_EMPTY_S)


def test_a_new_place_is_empty_after_ten_quiet_minutes() -> None:
    states = run(Place(_bed(), new=True), Scene(), NEW)
    assert all(states[t].occupied is None for t in range(NEW))
    assert states[NEW].occupied is False
    assert states[NEW].reason is Reason.EMERGENCY_EXIT


def test_a_lost_state_still_waits_for_the_exit_time() -> None:
    states = run(Place(_bed()), Scene(), NEW + 10)
    assert states[NEW + 10].occupied is None


def test_a_new_place_with_a_shorter_exit_time_uses_it() -> None:
    states = run(Place(_desk(exit_after_s=300), new=True), Scene(), 300)
    assert states[299].occupied is None
    assert states[300].occupied is False


@pytest.mark.parametrize(
    "interruption",
    [
        {"witness": lambda t: t == 100},
        {"offline": lambda t: {"a"} if t == 100 else ()},
        {"waiting": lambda t: {"a"} if t <= 100 else ()},
    ],
    ids=["witness", "offline", "waiting"],
)
def test_the_ten_minutes_need_sensors_online_and_no_witness(interruption) -> None:
    place = Place(_bed(sensors=frozenset({"a"})), new=True)
    states = run(place, Scene(), 101 + NEW, **interruption)
    # The ten minutes start again after the interruption at 100 s.
    assert states[99 + NEW].occupied is None
    assert states[101 + NEW].occupied is False


def test_someone_seen_in_a_new_place_counts_as_always() -> None:
    alex = person(*_sit_at_desk(until=35))
    states = run(Place(_desk(), new=True), Scene(alex), 40)
    assert states[40].occupied
    assert states[40].count == 1


def test_a_new_place_stays_new_across_a_restart() -> None:
    first = Place(_bed(), new=True)
    run(first, Scene(), 100)
    saved = first.snapshot()
    assert saved["new"] is True
    places = (_bed(), _desk())
    assert known_places({"places": {"bed": saved, "desk": EMPTY}}, places) == {"desk"}

    again = Place(_bed(), saved)
    states = run(again, Scene(), NEW)
    assert states[NEW].occupied is False
    assert "new" not in again.snapshot()


def test_the_engine_knows_which_places_are_new() -> None:
    config = FloorConfig(
        box=None,
        sensors={},
        places=(_desk(exit_after_s=8 * 3600), _bed()),
    )
    # Neither saved nor known: the bed is new, the desk had a state once.
    engine = Engine(config, None, known={"desk"})
    for t in range(NEW + 1):
        state = engine.step(float(t), [])
    assert state.places["bed"].occupied is False
    assert state.places["desk"].occupied is None


# ADR-0004, amendment of 2027-01-01 (issue #110): a new place does not make its
# room and floor unknown, and passers-by do not start its quiet time again.
A = frozenset({"a"})


def _crossings(end: int, offset: int = 0) -> list:
    """Sam crosses the bed from left to right every 60 s, 3 s in the box.

    At 1 m/s Sam is in the box (x 0 to 2) from `60 k + offset` on.
    """
    return [
        walk([(-5.0, 1.0), (7.0, 1.0)], start)
        for k in range(end // 60 + 1)
        if (start := 60 * k + offset - 5) >= 0
    ]


def test_a_new_place_is_never_maybe() -> None:
    states = run(Place(_bed(), new=True), Scene(), NEW)
    assert not any(s.maybe for s in states.values())


@pytest.mark.parametrize(
    ("offset", "empty_at"),
    # Nobody in the box at 600 s; or Sam is in it then and seen leaving at
    # 602 s, away for 3 s from 603 s.
    [(30, NEW), (NEW % 60 - 1, NEW + 5)],
    ids=["between", "during_a_visit"],
)
def test_a_new_place_in_a_passage_is_empty_after_ten_minutes(
    offset: int, empty_at: int
) -> None:
    sam = person(*_crossings(NEW + 60, offset))
    states = run(Place(_bed(), new=True), Scene(sam), NEW + 60)
    assert all(states[t].occupied is None for t in range(empty_at))
    assert states[empty_at].occupied is False
    assert states[empty_at].reason is Reason.EMERGENCY_EXIT
    assert all(states[t].occupied is False for t in range(empty_at, NEW + 61))


def test_somebody_who_came_in_and_was_lost_starts_the_quiet_time_again() -> None:
    # Alex walks in from the right, is in the box from 3 s, lies down and is
    # lost after 5 s: three seconds inside, not counted.
    alex = person(walk([(5.0, 1.0), (1.0, 1.0)], 0), stand((1.0, 1.0), 4, 5))
    states = run(Place(_bed(), new=True), Scene(alex), NEW + 10)
    assert states[NEW].occupied is None
    assert states[NEW + 4].occupied is None
    assert states[NEW + 5].occupied is False


def _sleeper_seen_now_and_then(end: int) -> list:
    """Alex lies in bed from the start, seen for one second every 180 s.

    Always at 30 s past the minute, far from a crossing of `_crossings(.., 10)`:
    met in the box, the tracker could not tell the two apart.
    """
    return [stand((1.0, 0.4), t, t) for t in range(30, end, 180)]


def test_a_sleeper_seen_now_and_then_keeps_a_new_place_unknown() -> None:
    alex = person(*_sleeper_seen_now_and_then(3600))
    states = run(Place(_bed(), new=True), Scene(alex), 3600)
    assert all(states[t].occupied is None for t in range(3601))


def test_a_sleeper_and_passers_by_keep_a_new_place_unknown() -> None:
    alex = person(*_sleeper_seen_now_and_then(3600))
    sam = person(*_crossings(3600, 10))
    states = run(Place(_bed(), new=True), Scene(alex, sam), 3600)
    assert all(states[t].occupied is None for t in range(3601))


def test_all_sensors_failing_during_a_visit_start_the_ten_minutes_again() -> None:
    # Sam walks into the box at 300 s and is there while the sensor is
    # offline from 302 to 330 s; Sam is gone when it is back.
    sam = person(walk([(5.0, 1.0), (1.0, 1.0)], 297), stand((1.0, 1.0), 302, 320))
    states = run(
        Place(_bed(sensors=A), new=True),
        Scene(sam),
        NEW + 340,
        offline=lambda t: A if 302 <= t <= 330 else (),
    )
    assert states[NEW + 330].occupied is None
    assert states[NEW + 331].occupied is False


def test_a_visitor_who_stays_is_counted_as_ever() -> None:
    alex = person(walk([(5.0, 1.0), (1.0, 1.0)], 0), stand((1.0, 1.0), 4, 30))
    states = run(Place(_bed(), new=True), Scene(alex), 30)
    assert states[30].occupied
    assert states[30].count == 1


# ADR-0004, amendment of 2026-12-31 (issue #74): when a sensor fails, the
# others go on.
BOTH = frozenset({"a", "b"})


def _published(states) -> list:
    return [(s.count, s.occupied, s.reason) for s in states.values()]


def test_a_bed_is_counted_by_the_sensor_that_is_left() -> None:
    alex = person(
        walk([(1.0, 8.0), (1.0, 1.0)], 0),
        stand((1.0, 1.0), 7, 40),
        walk([(1.0, 1.0), (8.0, 1.0)], 40),
        stand((8.0, 1.0), 47, 200),
        sensors=("b",),
    )
    states = run(
        Place(_bed(sensors=BOTH), EMPTY), Scene(alex), 200, offline=lambda _t: {"a"}
    )
    assert states[5].occupied is False
    assert states[20].occupied
    assert states[20].count == 1
    assert states[20].reason is Reason.SEEN
    assert states[200].occupied is False
    assert states[200].reason is Reason.PATH_OUT


def _sleeper_and_passer_by():
    """Alex lies in bed, seen only by "a"; Sam appears at its edge and leaves."""
    alex = person(*_lying_in_bed())
    sam = person(
        walk([(2.3, 1.0), (8.0, 1.0)], 200), stand((8.0, 1.0), 206, 300), sensors=("b",)
    )
    return Scene(alex, sam)


def test_a_passer_by_does_not_free_a_bed_while_its_sensor_is_offline() -> None:
    states = run(
        Place(_bed(sensors=BOTH), EMPTY),
        _sleeper_and_passer_by(),
        300,
        offline=lambda t: {"a"} if t >= 100 else (),
    )
    assert all(states[t].count == 1 for t in range(20, 301))
    assert states[300].reason is Reason.HELD


def test_a_passer_by_frees_the_bed_with_both_sensors_online_as_before() -> None:
    states = run(Place(_bed(sensors=BOTH), EMPTY), _sleeper_and_passer_by(), 300)
    assert states[200].count == 1
    assert states[300].occupied is False
    assert states[300].reason is Reason.PATH_OUT


@pytest.mark.parametrize("missing", ["offline", "waiting"])
def test_while_a_sensor_is_missing_only_a_track_seen_inside_leaves(
    missing: str,
) -> None:
    saved = {"count": 2, "since": 0.0, "last_seen": None, "reason": "path_out"}
    sam = person(walk([(2.3, 1.0), (8.0, 1.0)], 0), sensors=("b",))
    alex = person(
        stand((1.0, 1.0), 30, 50), walk([(1.0, 1.0), (8.0, 1.0)], 50), sensors=("b",)
    )
    states = run(
        Place(_bed(sensors=BOTH), saved),
        Scene(sam, alex),
        80,
        **{missing: lambda _t: {"a"}},
    )
    # Sam started at the edge and was never inside: nobody left.
    assert states[29].count == 2
    # Alex was seen inside: one person left.
    assert states[51].count == 2
    assert states[80].count == 1
    assert states[80].occupied


def _quiet_scenes():
    """Scenes whose result hangs on a quiet time since the last sighting."""
    desk = _desk(exit_after_s=300, sensors=BOTH)
    bed = _bed(capacity=1, sensors=BOTH)
    elsewhere = Scene(
        person(*_lying_in_bed(), stand((6.0, 6.0), 200, 230)),
        person(walk([(8.0, 5.0), (-4.0, 5.0)], 100), stand((6.0, 1.0), 200, 230)),
    )
    return {
        "emergency_exit": (desk, Scene(person(*_sit_at_desk())), {}, 335),
        "nobody_home": (desk, Scene(person(*_sit_at_desk())), {"home": 0}, 95),
        "elsewhere": (bed, elsewhere, {"home": 2}, 207),
    }


@pytest.mark.parametrize(
    "outage",
    [
        lambda t: {"b"} if t >= 50 else (),
        # Drops out for a minute every two minutes.
        lambda t: {"b"} if (t // 60) % 2 else (),
    ],
    ids=["fails", "flaps"],
)
@pytest.mark.parametrize("rule", ["emergency_exit", "nobody_home", "elsewhere"])
def test_a_failed_sensor_does_not_cut_a_quiet_time_short(rule: str, outage) -> None:
    config, scene, kw, empty_at = _quiet_scenes()[rule]
    end = empty_at + 10
    online = run(Place(config, EMPTY), scene, end, **kw)
    failed = run(Place(config, EMPTY), scene, end, offline=outage, **kw)
    assert _published(failed) == _published(online)
    assert failed[empty_at - 1].occupied
    assert failed[empty_at].occupied is False
    assert failed[empty_at].reason is Reason(rule)


@pytest.mark.parametrize("both", [False, True], ids=["offline", "offline-and-waiting"])
def test_after_a_start_nothing_is_empty_until_the_other_sensor_is_offline(
    both: bool,
) -> None:
    # "a" is connected, "b" never answers and counts as offline after 90 s.
    states = run(
        Place(_desk(sensors=BOTH), EMPTY),
        Scene(),
        100,
        waiting=lambda t: {"b"} if t < 90 or both else (),
        offline=lambda t: {"b"} if t >= 90 else (),
    )
    assert all(states[t].occupied is None for t in range(90))
    assert not any(states[t].maybe for t in range(90))
    assert states[90].occupied is False
    assert states[90].reason is Reason.EMERGENCY_EXIT


def test_a_lost_state_may_hold_somebody() -> None:
    state = Place(_bed()).step(0.0, [])
    assert state.occupied is None
    assert state.maybe


def test_a_new_place_needs_one_sensor_and_none_waiting() -> None:
    states = run(
        Place(_bed(sensors=BOTH), new=True),
        Scene(),
        NEW + 1,
        offline=lambda _t: {"a"},
    )
    assert states[NEW - 1].occupied is None
    assert states[NEW].occupied is False


@pytest.mark.parametrize("new", [True, False], ids=["new", "lost_state"])
def test_a_short_exit_time_counts_from_first_connect_while_unknown(new: bool) -> None:
    """Issue #233: exit_after_s <= 90 must not empty a place at first connect."""
    states = run(
        Place(_desk(exit_after_s=60, sensors=A), new=new),
        Scene(),
        135,
        waiting=lambda t: A if t < 70 else (),
    )
    assert all(states[t].occupied is None for t in range(130))
    assert states[70].reason is Reason.UNKNOWN
    assert states[130].occupied is False
    assert states[130].reason is Reason.EMERGENCY_EXIT


def test_seen_while_waiting_does_not_restart_exit_time_at_connect() -> None:
    alex = person(stand((0.5, 0.5), 10, 20), sensors=("b",))
    states = run(
        Place(_desk(exit_after_s=60, sensors=BOTH), new=True),
        Scene(alex),
        90,
        waiting=lambda t: {"a"} if t < 70 else (),
    )
    assert states[15].occupied is True
    assert states[70].occupied is True
    assert states[79].occupied is True
    assert states[80].occupied is False
    assert states[80].reason is Reason.EMERGENCY_EXIT


def test_waiting_sensor_that_goes_offline_counts_from_return() -> None:
    states = run(
        Place(_desk(exit_after_s=60, sensors=A), new=True),
        Scene(),
        185,
        waiting=lambda t: A if t < 90 else (),
        offline=lambda t: A if 90 <= t < 120 else (),
    )
    assert all(states[t].occupied is None for t in range(180))
    assert states[180].occupied is False
    assert states[180].reason is Reason.EMERGENCY_EXIT


# Issue #131: a place moved to another spot is new, a small correction keeps
# its state. The saved box is the desk of 1 x 1 m (or the bed of 2 x 2 m).


@pytest.mark.parametrize(
    ("saved", "configured", "keeps"),
    [
        ([0, 0, 1, 1], DESK, True),
        # 0.6 x 0.6 of 1 x 1 m is left: 36 %.
        ([0, 0, 1, 1], Box(0.4, 0.4, 1.4, 1.4), True),
        ([0, 0, 1, 1], Box(-1.0, -1.0, 3.0, 3.0), True),
        # A third of 3 x 1 m is left, and a little less.
        ([0, 0, 3, 1], DESK, True),
        ([0, 0, 3, 1], Box(0.0, 0.0, 0.9, 1.0), False),
        ([0, 0, 1, 1], Box(5.0, 5.0, 6.0, 6.0), False),
        ([0, 0, 1, 1], Box(1.0, 0.0, 2.0, 1.0), False),
        # Without area: kept only when the configured box contains it.
        ([0, 0.5, 1, 0.5], DESK, True),
        ([0, 0.5, 2, 0.5], DESK, False),
        ([0.5, 0.5, 0.5, 0.5], DESK, True),
    ],
    ids=[
        "same",
        "moved_by_0.4_m",
        "larger",
        "smaller_a_third_left",
        "smaller_less_left",
        "moved_away",
        "touching_at_an_edge",
        "line_inside",
        "line_sticking_out",
        "point_inside",
    ],
)
def test_which_saved_box_keeps_its_state(
    saved: list[float], configured: Box, keeps: bool
) -> None:
    assert kept({"box": saved}, configured) is keeps


OCCUPIED = {"count": 1, "since": 0.0, "last_seen": None, "reason": "path_out"}
ELSEWHERE_BOX = Box(5.0, 5.0, 7.0, 7.0)


@pytest.mark.parametrize(
    "box",
    [
        None,
        "0 0 2 2",
        [0, 0, 2],
        [0, 0, 2, 2, 2],
        [0, 0, 2, "2"],
        [0, 0, 2, True],
        [0, 0, 2, None],
        [0, 0, 2, float("nan")],
        [0, 0, 2, float("inf")],
        [2, 0, 0, 2],
        [0, 2, 2, 0],
    ],
    ids=[
        "none",
        "text",
        "three",
        "five",
        "text_number",
        "bool",
        "null",
        "nan",
        "inf",
        "x_turned_round",
        "y_turned_round",
    ],
)
def test_a_missing_or_broken_box_keeps_the_state(box: object) -> None:
    # Read as a box, each would be far from the configured one.
    saved = {**OCCUPIED, "box": box} if box is not None else OCCUPIED
    state = Place(_bed(box=ELSEWHERE_BOX), saved).step(1.0, [])
    assert state.occupied is True
    assert state.count == 1
    assert state.reason is Reason.HELD


def _bed_in_bedroom(box: Box) -> FloorConfig:
    return FloorConfig(
        sensors={"s1": Sensor(Pose(0.0, 0.0, 90.0), (), frozenset({"bedroom"}))},
        places=(_bed(box=box, room="bedroom", sensors=frozenset({"s1"})),),
        rooms=(RoomConfig("bedroom", (Box(-1.0, -1.0, 9.0, 9.0),), frozenset({"s1"})),),
    )


def test_an_occupied_bed_moved_a_little_stays_occupied() -> None:
    saved = {"places": {"bed": {**OCCUPIED, "count": 2, "box": [0, 0, 2, 2]}}}
    engine = Engine(_bed_in_bedroom(Box(0.4, 0.4, 2.4, 2.4)), saved)
    state = engine.step(1.0, [])
    assert state.places["bed"].occupied is True
    assert state.places["bed"].count == 2


def test_an_occupied_bed_moved_away_is_new() -> None:
    saved = {"places": {"bed": {**OCCUPIED, "box": [0, 0, 2, 2]}}}
    engine = Engine(_bed_in_bedroom(ELSEWHERE_BOX), saved)
    for t in range(NEW):
        state = engine.step(float(t), [])
        assert state.places["bed"].occupied is None
        assert state.places["bed"].maybe is False
        assert state.rooms["bedroom"].occupied is False
        assert state.floor.occupied is False
    state = engine.step(float(NEW), [])
    assert state.places["bed"].occupied is False
    assert state.places["bed"].reason is Reason.EMERGENCY_EXIT
    assert "new" not in engine.snapshot()["places"]["bed"]


def test_an_empty_bed_moved_onto_a_sleeper_is_never_empty_at_once() -> None:
    alex = person(*_sleeper_seen_now_and_then(3600))
    moved = {**EMPTY, "box": [5, 5, 7, 7]}
    states = run(Place(_bed(), moved), Scene(alex), 3600)
    assert all(states[t].occupied is None for t in range(3601))
    # Kept where it was, the same bed is empty at once.
    stayed = {**EMPTY, "box": [0, 0, 2, 2]}
    assert Place(_bed(), stayed).step(0.0, []).occupied is False


def test_a_new_place_that_was_moved_stays_new() -> None:
    saved = {"new": True, "count": None, "box": [5, 5, 7, 7], "reason": "path_out"}
    place = Place(_bed(), saved)
    assert place.snapshot()["new"] is True


def test_a_snapshot_too_old_knows_the_place_that_stayed() -> None:
    config = FloorConfig(
        box=None,
        sensors={},
        places=(_desk(exit_after_s=8 * 3600), _bed(box=ELSEWHERE_BOX)),
    )
    raw = {
        "places": {
            "desk": {**OCCUPIED, "box": [0, 0, 1, 1]},
            "bed": {**OCCUPIED, "box": [0, 0, 2, 2]},
        }
    }
    known = known_places(raw, config.places)
    assert known == {"desk"}
    # Without its configuration a saved place is known, as before.
    assert known_places(raw, ()) == {"desk", "bed"}
    engine = Engine(config, None, known)
    for t in range(NEW + 1):
        state = engine.step(float(t), [])
    assert state.places["bed"].occupied is False
    assert state.places["desk"].occupied is None
    assert state.places["desk"].maybe is True


def _seen_at(times: list[float], at=(0.5, 0.5)):
    """Step a desk with Alex on one spot at exactly these times.

    Returns the place, the tracker and the last state.
    """
    place, tracker, state = Place(_desk(), EMPTY), Tracker(), None
    for t in times:
        tracks = tracker.step(t, [FusedPoint(at[0], at[1], frozenset({"a"}))])
        state = place.step(t, tracks, home=None, witness=False, offline=(), waiting=())
    return place, tracker, state


def _second_by_second(start: float, end: float) -> list[float]:
    return [start + i for i in range(int(end - start) + 1)]


def test_a_gap_of_more_than_three_seconds_restarts_the_path_in() -> None:
    """2 s and 2 s in the box, 5 s apart: less than enter_s, nobody is in."""
    *_, state = _seen_at([*_second_by_second(0, 1), *_second_by_second(6, 7)])
    assert not state.occupied


def test_a_path_in_counts_again_after_a_gap() -> None:
    *_, state = _seen_at([0.0, 1.0, *_second_by_second(7, 13)])
    assert state.occupied


@pytest.mark.parametrize("gap", [1.0, 2.0, 3.0, 3.05])
def test_a_gap_up_to_three_seconds_changes_nothing(gap: float) -> None:
    """Three seconds, and a late step of 3.05, are no gap."""
    *_, state = _seen_at([0.0, 1.0, 2.0, 2.0 + gap, 3.0 + gap, 4.0 + gap])
    assert state.occupied


def test_a_track_inside_keeps_its_side_across_a_gap() -> None:
    place, tracker, state = _seen_at(_second_by_second(0, 8))
    assert state.count == 1
    # Unseen for 5 s, then seen away for 3 s: the path out works as before.
    for t in _second_by_second(14, 45):
        tracks = tracker.step(t, [FusedPoint(5.0, 0.5, frozenset({"a"}))])
        state = place.step(t, tracks, home=None, witness=False, offline=(), waiting=())
    assert state.reason is Reason.PATH_OUT
    assert state.count == 0
