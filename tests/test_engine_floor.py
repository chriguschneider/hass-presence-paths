"""docs/engine.md, section 5, and the whole engine in one step.

Every scene is synthetic (tests/scenes.py): an invented floor of 10 x 6 m
with a desk, a bed for two and a sensor in each lower corner.
"""

from __future__ import annotations

import json
import time

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import (
    FloorConfig,
    FloorReason,
    FloorState,
)
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor
from custom_components.silly_walks.engine.places import PlaceConfig

from .scenes import Periodic, Scene, person, run_engine, stand, steps, walk

POSES = {"a": Pose(0.0, 0.0, 45.0), "b": Pose(10.0, 0.0, 135.0)}
DESK = PlaceConfig(id="desk", box=Box(1.0, 4.0, 2.0, 5.0), exit_after_s=900)
BED = PlaceConfig(
    id="bed",
    box=Box(6.0, 3.0, 8.0, 5.0),
    exit_after_s=8 * 3600,
    capacity=2,
    release_delay_s=30,
)
CONFIG = FloorConfig(
    box=Box(0.0, 0.0, 10.0, 6.0),
    sensors={sid: Sensor(pose) for sid, pose in POSES.items()},
    places=(DESK, BED),
)
EMPTY = {"count": 0, "since": 0.0, "last_seen": None, "reason": "emergency_exit"}
DOOR = (5.0, 0.5)
HALL = (4.0, 2.0)
AT_DESK = (1.5, 4.5)
IN_BED = (7.0, 4.0)


def _engine() -> Engine:
    """Both places known to be empty, so the floor is never unknown at start."""
    return Engine(CONFIG, {"places": {"desk": EMPTY, "bed": EMPTY}})


def _run(scene: Scene, end: int, **kw):
    return run_engine(_engine(), steps(scene, end, POSES, **kw))


def _seen_once():
    """Alex comes in, is seen for 20 s in the hall and lies down unseen."""
    return person(walk([DOOR, HALL], 0), stand(HALL, 2, 20), sensors=("a", "b"))


THREE_H = 3 * 3600


def test_closed_door_holds_until_it_opens() -> None:
    states = run_engine(
        _engine(),
        steps(
            Scene(_seen_once()),
            THREE_H + 10,
            POSES,
            door_closed=lambda t: t < THREE_H,
        ),
    )
    floor = {t: s.floor for t, s in states.items()}
    assert floor[1].occupied is False
    assert all(floor[t].occupied for t in range(2, THREE_H))
    assert floor[THREE_H - 1].reason is FloorReason.DOOR
    assert floor[THREE_H - 1].count == 1
    # The last sighting is long ago: empty as soon as the door opens.
    assert floor[THREE_H].occupied is False
    assert floor[THREE_H].reason is FloorReason.TIMEOUT
    assert floor[THREE_H].count == 0


def test_opened_door_empties_five_minutes_after_the_last_sighting() -> None:
    states = _run(Scene(_seen_once()), 400, door_closed=lambda t: t < 130)
    floor = {t: s.floor for t, s in states.items()}
    assert floor[130].reason is FloorReason.RECENT
    assert floor[319].occupied
    assert floor[320].occupied is False


def test_door_closed_after_someone_left_does_not_hold() -> None:
    # Alex leaves through the open door and closes it from outside.
    states = _run(Scene(_seen_once()), 400, door_closed=lambda t: t >= 25)
    assert states[319].floor.occupied
    assert states[320].floor.occupied is False


@pytest.mark.parametrize("door", [None, False])
def test_without_a_closed_door_empty_five_minutes_after_the_last_sighting(
    door: bool | None,
) -> None:
    states = _run(Scene(_seen_once()), 400, door_closed=lambda _t: door)
    floor = {t: s.floor for t, s in states.items()}
    assert floor[20].reason is FloorReason.SEEN
    assert floor[100].reason is FloorReason.RECENT
    assert floor[319].occupied
    assert floor[320].occupied is False
    assert floor[320].reason is FloorReason.TIMEOUT
    assert floor[320].last_seen == 20


def _ghost(*starts: int, for_s: int = 5):
    """A reflection that looks like a person for a few seconds."""
    return person(*(stand(HALL, t, t + for_s - 1) for t in starts), sensors=("a",))


@pytest.mark.parametrize("door", [None, False, True])
def test_a_reflection_does_not_hold_an_empty_floor(door: bool | None) -> None:
    states = _run(Scene(_ghost(100, for_s=10)), 400, door_closed=lambda _t: door)
    occupied = [t for t, s in states.items() if s.floor.occupied]
    # Occupied from the third sighting until the window has passed, no hold.
    assert occupied == list(range(102, 127))
    assert states[127].floor.reason is FloorReason.TIMEOUT


def test_reflections_do_not_extend_the_hold_after_someone_left() -> None:
    # Alex was last seen at 20; without the rule each ghost adds 5 min.
    scene = Scene(_seen_once(), _ghost(*range(60, 1200, 110)))
    states = _run(scene, 1300)
    assert states[319].floor.occupied
    assert states[320].floor.occupied is False
    assert sum(1 for t, s in states.items() if t > 330 and s.floor.occupied) <= 8 * 22


def test_reflections_do_not_postpone_an_empty_house() -> None:
    scene = Scene(_seen_once(), _ghost(*range(100, 600, 110)))
    states = _run(scene, 700, home=lambda _t: 0, door_closed=lambda _t: True)
    assert states[619].floor.reason is FloorReason.DOOR
    assert states[620].floor.occupied is False
    assert states[620].floor.reason is FloorReason.NOBODY_HOME


def test_an_occupied_place_keeps_the_floor_occupied() -> None:
    alex = person(walk([DOOR, AT_DESK], 0), stand(AT_DESK, 6, 40))
    states = _run(Scene(alex), 1000)
    floor = {t: s.floor for t, s in states.items()}
    assert all(floor[t].occupied for t in range(2, 40 + 900))
    assert floor[500].reason is FloorReason.PLACE
    assert floor[500].count == 1
    # The desk's emergency exit, long after the floor's own 5 min.
    assert states[940].places["desk"].occupied is False
    assert floor[940].occupied is False


def test_nobody_home_empties_a_closed_floor_but_not_while_someone_is_seen() -> None:
    alex = person(walk([DOOR, HALL], 0), stand(HALL, 2, 1000), sensors=("a", "b"))
    states = _run(Scene(alex), 1700, home=lambda _t: 0, door_closed=lambda _t: True)
    floor = {t: s.floor for t, s in states.items()}
    assert all(floor[t].occupied for t in range(2, 1600))
    assert floor[1000].reason is FloorReason.SEEN
    assert floor[1599].reason is FloorReason.DOOR
    assert floor[1600].occupied is False
    assert floor[1600].reason is FloorReason.NOBODY_HOME


def test_emergency_exit_of_the_floor() -> None:
    config = FloorConfig(
        box=CONFIG.box, sensors=CONFIG.sensors, places=(), exit_after_s=3600
    )
    states = run_engine(
        Engine(config),
        steps(Scene(_seen_once()), 3700, POSES, door_closed=lambda _t: True),
    )
    assert states[3619].floor.occupied
    assert states[3620].floor.occupied is False
    assert states[3620].floor.reason is FloorReason.EMERGENCY_EXIT


def test_all_sensors_offline_make_an_empty_floor_unknown() -> None:
    states = _run(
        Scene(_seen_once()), 500, offline=lambda t: {"a", "b"} if t >= 200 else ()
    )
    floor = {t: s.floor for t, s in states.items()}
    # Occupied stays occupied, empty becomes unknown.
    assert floor[250].occupied
    assert floor[320].occupied is None
    assert floor[320].count is None
    assert floor[320].reason is FloorReason.UNKNOWN


def test_one_of_two_sensors_offline_leaves_an_empty_floor_empty() -> None:
    states = _run(Scene(), 100, offline=lambda t: {"b"} if t >= 50 else ())
    assert all(states[t].floor.occupied is False for t in range(101))
    assert states[100].floor.reason is FloorReason.TIMEOUT
    assert states[100].places["bed"].occupied is False


@pytest.mark.parametrize(("bed_count", "occupied"), [(1, None), (0, False)])
def test_a_place_whose_only_sensor_failed(bed_count: int, occupied) -> None:
    """Unknown floor only when the place may hold somebody."""
    bed = PlaceConfig(
        id="bed", box=BED.box, exit_after_s=BED.exit_after_s, sensors=frozenset("b")
    )
    config = FloorConfig(box=CONFIG.box, sensors=CONFIG.sensors, places=(DESK, bed))
    saved = {**EMPTY, "count": bed_count, "reason": "path_out"}
    engine = Engine(config, {"places": {"desk": EMPTY, "bed": saved}})
    states = run_engine(engine, steps(Scene(), 10, POSES, offline=lambda _t: {"b"}))
    assert states[10].places["bed"].occupied is None
    assert states[10].places["bed"].maybe is bool(bed_count)
    assert states[10].floor.occupied is occupied


def test_a_hold_that_runs_out_while_all_sensors_are_offline_starts_again() -> None:
    def offline(t: int) -> set[str]:
        if 100 <= t <= 700:
            return {"a", "b"}
        return {"b"} if t > 700 else set()

    states = _run(Scene(_seen_once()), 1100, offline=offline)
    floor = {t: s.floor for t, s in states.items()}
    assert floor[319].occupied
    assert floor[319].reason is FloorReason.RECENT
    for t in range(320, 701):
        assert floor[t].occupied is None
        assert floor[t].reason is FloorReason.UNKNOWN
    # The first sensor is back: the 5 min start again.
    assert floor[701].occupied
    assert floor[701].reason is FloorReason.RECENT
    assert floor[1000].occupied
    assert floor[1001].occupied is False
    assert floor[1001].reason is FloorReason.TIMEOUT


def test_nobody_home_ends_a_hold_while_all_sensors_are_offline() -> None:
    states = _run(
        Scene(_seen_once()),
        1100,
        home=lambda _t: 0,
        door_closed=lambda _t: True,
        offline=lambda t: {"a", "b"} if 100 <= t <= 1000 else (),
    )
    floor = {t: s.floor for t, s in states.items()}
    assert floor[619].reason is FloorReason.DOOR
    assert floor[620].occupied is None
    assert floor[1001].occupied is False
    assert floor[1001].reason is FloorReason.NOBODY_HOME


def test_a_door_hold_that_runs_out_while_all_sensors_are_offline_starts_again() -> None:
    config = FloorConfig(
        box=CONFIG.box, sensors=CONFIG.sensors, places=(), exit_after_s=3600
    )

    def offline(t: int) -> set[str]:
        if 100 <= t <= 4000:
            return {"a", "b"}
        return {"b"} if t > 4000 else set()

    states = run_engine(
        Engine(config),
        steps(
            Scene(_seen_once()),
            7700,
            POSES,
            door_closed=lambda _t: True,
            offline=offline,
        ),
    )
    floor = {t: s.floor for t, s in states.items()}
    assert floor[3619].occupied
    assert floor[3619].reason is FloorReason.DOOR
    assert floor[3620].occupied is None
    assert floor[3620].reason is FloorReason.UNKNOWN
    assert floor[4000].occupied is None
    # One sensor is back: the door hold starts again, not just the 5 min.
    assert floor[4001].occupied
    assert floor[4001].reason is FloorReason.DOOR
    assert floor[4500].occupied
    assert floor[4500].reason is FloorReason.DOOR
    assert floor[7600].occupied
    assert floor[7600].reason is FloorReason.DOOR
    assert floor[7601].occupied is False
    assert floor[7601].reason is FloorReason.EMERGENCY_EXIT


@pytest.mark.parametrize("home_from", [0, 3800], ids=["from_start", "after_exit_time"])
def test_nobody_home_ends_a_door_hold_longer_than_exit_time_while_offline(
    home_from: int,
) -> None:
    config = FloorConfig(
        box=CONFIG.box, sensors=CONFIG.sensors, places=(), exit_after_s=3600
    )

    def offline(t: int) -> set[str]:
        if 100 <= t <= 4000:
            return {"a", "b"}
        return {"b"} if t > 4000 else set()

    states = run_engine(
        Engine(config),
        steps(
            Scene(_seen_once()),
            4100,
            POSES,
            home=lambda t: 0 if t >= home_from else None,
            door_closed=lambda _t: True,
            offline=offline,
        ),
    )
    floor = {t: s.floor for t, s in states.items()}
    assert floor[4000].occupied is None
    assert floor[4001].occupied is False
    assert floor[4001].reason is FloorReason.NOBODY_HOME


def test_a_sensor_not_connected_yet_makes_an_empty_floor_unknown() -> None:
    # Restored empty floor and places, sensor "b" answers at 30 s.
    states = _run(Scene(), 40, waiting=lambda t: {"b"} if t < 30 else ())
    for t in range(30):
        assert states[t].floor.occupied is None
        assert states[t].floor.reason is FloorReason.UNKNOWN
        assert states[t].places["desk"].occupied is None
    assert states[30].floor.occupied is False
    assert states[30].places["desk"].occupied is False
    assert states[30].places["bed"].occupied is False


def test_a_sensor_not_connected_yet_keeps_an_occupied_floor() -> None:
    held = {**EMPTY, "count": 1, "reason": "path_out"}
    engine = Engine(CONFIG, {"places": {"desk": held, "bed": EMPTY}})
    states = run_engine(engine, steps(Scene(), 30, POSES, waiting=lambda _t: {"a"}))
    assert all(states[t].floor.occupied for t in range(31))
    assert states[30].floor.reason is FloorReason.PLACE


def test_an_unknown_place_makes_an_empty_floor_unknown() -> None:
    # The saved state was lost: the bed is unknown until its exit time.
    engine = Engine(CONFIG, known={"desk", "bed"})
    states = run_engine(engine, steps(Scene(), 10, POSES))
    assert states[10].places["bed"].occupied is None
    assert states[10].floor.occupied is None


def test_a_new_place_leaves_an_empty_floor_empty() -> None:
    """ADR-0004, amendment of 2027-01-01 (issue #110)."""
    states = run_engine(Engine(CONFIG), steps(Scene(), 700, POSES))
    assert all(states[t].places["bed"].occupied is None for t in range(600))
    assert not any(states[t].places["bed"].maybe for t in range(701))
    assert all(states[t].floor.occupied is False for t in range(701))
    assert states[700].places["bed"].occupied is False


def test_somebody_coming_makes_the_floor_with_a_new_place_occupied() -> None:
    alex = person(walk([DOOR, HALL], 30), stand(HALL, 33, 60), sensors=("a", "b"))
    states = run_engine(Engine(CONFIG), steps(Scene(alex), 60, POSES))
    assert all(states[t].floor.occupied is False for t in range(30))
    assert states[40].floor.occupied
    assert states[40].places["bed"].occupied is None


def _bed_and_desk(home, witnesses=lambda _t: ()):
    sam = person(walk([DOOR, IN_BED], 0), stand(IN_BED, 5, 40))
    alex = person(walk([DOOR, AT_DESK], 60), stand(AT_DESK, 66, 300))
    return _run(Scene(alex, sam), 300, home=home, witnesses=witnesses)


def test_count_one_in_bed_unseen_and_one_seen_at_the_desk() -> None:
    states = _bed_and_desk(home=lambda _t: None)
    assert states[200].places["bed"].count == 1
    assert states[200].places["desk"].count == 1
    assert len(states[200].tracks) == 1
    assert states[200].floor.count == 2


def test_count_is_at_most_home() -> None:
    # The witness keeps the bed counted although Alex is seen elsewhere.
    states = _bed_and_desk(home=lambda _t: 1, witnesses=lambda _t: {"bed"})
    assert states[200].places["bed"].count == 1
    assert states[200].places["desk"].count == 1
    assert states[200].floor.count == 1


def test_two_seen_at_once_count_two_even_with_home_one() -> None:
    alex = person(stand(HALL, 0, 30))
    sam = person(stand((8.0, 1.0), 0, 30))
    states = _run(Scene(alex, sam), 30, home=lambda _t: 1)
    assert states[10].floor.count == 2


def test_count_is_steady_while_tracks_come_and_go() -> None:
    # Sam walks around and is seen for 5 s, then not for 1 s, and so on.
    alex = person(stand(HALL, 0, 120))
    sam = person(*(stand((8.0, 1.0), t, t + 5) for t in range(20, 80, 6)))
    states = _run(Scene(alex, sam), 120, home=lambda _t: None)
    counts = [states[t].floor.count for t in range(10, 119)]
    assert set(counts) == {1, 2}
    assert sum(a != b for a, b in zip(counts, counts[1:], strict=False)) == 2


def test_a_short_second_track_is_not_a_second_person() -> None:
    alex = person(stand(HALL, 0, 60))
    ghost = person(stand((8.0, 1.0), 30, 35))
    states = _run(Scene(alex, ghost), 60, home=lambda _t: None)
    assert {states[t].floor.count for t in range(10, 59)} == {1}


def test_two_tracks_of_one_person_count_once() -> None:
    alex = person(stand(HALL, 0, 30))
    echo = person(stand((HALL[0] + 0.9, HALL[1]), 0, 30))
    states = _run(Scene(alex, echo), 30, home=lambda _t: None)
    assert states[25].floor.count == 1


BIAS = {"a": (0.3, 0.0), "b": (-0.3, 0.0)}


def _evening():
    """Sam goes to bed, Alex works at the desk, then leaves the house."""
    sam = person(walk([DOOR, IN_BED], 10), stand(IN_BED, 15, 60), sensors=("a", "b"))
    alex = person(
        walk([DOOR, AT_DESK], 0),
        stand(AT_DESK, 6, 120),
        stand(AT_DESK, 600, 620),
        walk([AT_DESK, DOOR], 620),
        sensors=("a", "b"),
    )
    return Scene(alex, sam)


def _evening_steps(start: int = 0, end: int = 1200):
    return steps(
        _evening(),
        end,
        POSES,
        bias=BIAS,
        start=start,
        home=lambda t: 2 if t < 700 else 1,
        door_closed=lambda t: not 625 <= t < 640,
    )


def test_two_sensors_that_disagree_and_two_people() -> None:
    states = run_engine(_engine(), _evening_steps())

    def counts(t):
        s = states[t]
        return (s.places["desk"].count, s.places["bed"].count, s.floor.count)

    # Two sensors 0.6 m apart are one person each.
    assert len(states[30].tracks) == 2
    assert counts(30) == (1, 1, 2)
    assert counts(300) == (1, 1, 2)
    assert states[300].places["bed"].reason.value == "held"
    assert states[300].floor.reason is FloorReason.PLACE
    assert counts(610) == (1, 1, 2)
    assert counts(700) == (0, 1, 1)
    assert states[700].places["desk"].reason.value == "path_out"
    assert counts(1200) == (0, 1, 1)
    assert states[1200].floor.occupied


def test_replay_is_deterministic() -> None:
    first = run_engine(_engine(), _evening_steps())
    second = run_engine(_engine(), _evening_steps())
    assert first == second


def test_snapshot_goes_on_with_the_same_counts() -> None:
    whole = run_engine(_engine(), _evening_steps())

    engine = _engine()
    run_engine(engine, _evening_steps(end=300))
    saved = json.loads(json.dumps(engine.snapshot()))
    resumed = run_engine(Engine(CONFIG, saved), _evening_steps(start=301))

    end = whole[1200]
    assert resumed[1200].floor.count == end.floor.count
    assert resumed[1200].floor.occupied == end.floor.occupied
    for pid in ("desk", "bed"):
        assert resumed[1200].places[pid].count == end.places[pid].count


def test_snapshot_has_no_positions() -> None:
    engine = _engine()
    run_engine(engine, _evening_steps(end=100))
    saved = engine.snapshot()
    assert set(saved) == {"floor", "places"}
    assert set(saved["floor"]) == {
        "active",
        "door_hold",
        "last_seen",
        "last_steady",
        "since",
        "reason",
    }
    assert set(saved["places"]) == {"desk", "bed"}


FLOOR_SNAPSHOT = {
    "active": True,
    "door_hold": False,
    "last_seen": 0.0,
    "last_steady": 0.0,
    "since": 0.0,
    "reason": "timeout",
}


def _floor_with(snapshot: dict) -> FloorState:
    places = {"desk": EMPTY, "bed": EMPTY}
    return Engine(CONFIG, {"floor": snapshot, "places": places}).step(0.0, []).floor


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("active", "yes"),
        ("door_hold", 1),
        ("last_seen", "now"),
        ("last_steady", True),
        ("since", "0"),
        ("reason", "seen"),
    ],
)
def test_broken_floor_snapshot_is_ignored(field: str, bad: object) -> None:
    # The same snapshot with every field valid is restored: still held.
    assert _floor_with(FLOOR_SNAPSHOT).reason is FloorReason.RECENT
    state = _floor_with({**FLOOR_SNAPSHOT, field: bad})
    assert state.occupied is False
    assert state.reason is FloorReason.TIMEOUT


def test_without_a_floor_snapshot_the_floor_starts_empty() -> None:
    engine = Engine(CONFIG, {"places": {"desk": EMPTY, "bed": EMPTY}})
    state = engine.step(0.0, [])
    assert state.floor.occupied is False
    assert state.floor.reason is FloorReason.TIMEOUT


def test_places_that_are_not_a_mapping_are_ignored() -> None:
    # Unknown, never empty. Known places, or they would be new (issue #110).
    state = Engine(CONFIG, {"places": []}, known={"desk", "bed"}).step(0.0, [])
    assert state.floor.reason is FloorReason.UNKNOWN


def test_a_floor_needs_an_emergency_exit_time() -> None:
    with pytest.raises(ValueError):
        FloorConfig(exit_after_s=0)
    with pytest.raises(ValueError):
        FloorConfig(places=(DESK, DESK))


DAY = 24 * 3600


def _household():
    """Four people, each repeating one invented hour all day."""
    return Scene(
        Periodic(person(walk([DOOR, AT_DESK], 0), stand(AT_DESK, 6, 1500)), 3600),
        Periodic(person(walk([DOOR, IN_BED], 0), stand(IN_BED, 5, 300)), 3600),
        Periodic(
            person(
                walk([(9.0, 1.0), (1.0, 1.0), (9.0, 1.0)], 0, speed=0.5),
                stand((9.0, 1.0), 32, 600),
                sensors=("a", "b"),
            ),
            1200,
        ),
        Periodic(
            person(
                stand((3.0, 2.5), 0, 900),
                walk([(3.0, 2.5), (8.5, 5.5)], 900),
                sensors=("b",),
            ),
            1800,
        ),
    )


def test_a_day_with_four_people_replays_quickly() -> None:
    step_list = list(steps(_household(), DAY - 1, POSES, bias=BIAS))
    start = time.perf_counter()
    states = run_engine(_engine(), step_list)
    elapsed = time.perf_counter() - start
    print(f"24 h, four people: {elapsed:.1f} s")
    assert len(states) == DAY
    assert all(s.floor.count is None or s.floor.count <= 4 for s in states.values())
    assert elapsed < 60
