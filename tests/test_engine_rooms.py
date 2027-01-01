"""docs/engine.md, section 7: rooms that are occupied or empty (ADR-0008).

Every scene is synthetic: an invented flat with a study, a hall and a bedroom
side by side, each 4 x 4 m. The study is seen by sensors `s1` and `s2`, the
hall by `h`, the bedroom by `b`. Alex and Sam are invented people; their
tracks are given directly, one position per second.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Collection, Mapping
from dataclasses import replace

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor, Sighting
from custom_components.silly_walks.engine.places import (
    PlaceConfig,
    PlaceState,
    Reason,
)
from custom_components.silly_walks.engine.rooms import (
    RoomConfig,
    RoomReason,
    Rooms,
    RoomState,
)
from custom_components.silly_walks.engine.signals import HOLD_CAP_S
from custom_components.silly_walks.engine.tracks import Track

STUDY = RoomConfig("study", (Box(0.0, 0.0, 4.0, 4.0),), frozenset({"s1", "s2"}))
HALL = RoomConfig("hall", (Box(4.0, 0.0, 8.0, 4.0),), frozenset({"h"}))
BEDROOM = RoomConfig("bedroom", (Box(8.0, 0.0, 12.0, 4.0),), frozenset({"b"}))
ROOMS = (STUDY, HALL, BEDROOM)

IN_STUDY = (2.0, 2.0)
IN_HALL = (6.0, 2.0)
IN_BEDROOM = (10.0, 2.0)

Pos = tuple[float, float]
Person = Callable[[int], Pos | None]
States = dict[int, dict[str, RoomState]]

ALEX, SAM = 1, 2


def path(*legs: tuple[Pos, int, int]) -> Person:
    """Positions per second: `(pos, start, end)` means at `pos` for start <= t < end."""

    def at(t: int) -> Pos | None:
        for pos, start, end in legs:
            if start <= t < end:
                return pos
        return None

    return at


def bed(occupied_from: int, occupied_until: int = 10**9) -> Callable[[int], dict]:
    def at(t: int) -> dict[str, list[PlaceState]]:
        if occupied_from <= t < occupied_until:
            state = PlaceState(1, True, Reason.HELD, occupied_from, None)
        else:
            state = PlaceState(0, False, Reason.PATH_OUT, 0.0, None)
        return {"bedroom": [state]}

    return at


def run(
    end: int,
    people: Mapping[int, Person],
    *,
    start: int = 0,
    rooms: Rooms | None = None,
    places: Callable[[int], Mapping[str, list[PlaceState]]] = lambda t: {},
    offline: Callable[[int], Collection[str]] = lambda t: (),
    waiting: Callable[[int], Collection[str]] = lambda t: (),
    home: int | None = None,
    held: Callable[[int], Collection[str]] = lambda t: (),
) -> States:
    rooms = rooms if rooms is not None else Rooms(ROOMS)
    out: States = {}
    for t in range(start, end):
        tracks = []
        for tid, person in people.items():
            pos = person(t)
            if pos is not None:
                tracks.append(Track(tid, pos[0], pos[1], frozenset({"s1"})))
        out[t] = rooms.step(
            float(t), tracks, places(t), home, offline(t), waiting(t), held(t)
        )
    return out


def room(states: States, room_id: str) -> dict[int, RoomState]:
    return {t: s[room_id] for t, s in states.items()}


def test_walking_through_in_two_seconds_is_not_occupied() -> None:
    study = room(run(100, {ALEX: path((IN_STUDY, 10, 12))}), "study")
    assert all(s.occupied is False for s in study.values())
    assert study[99].reason is RoomReason.TIMEOUT
    assert study[99].last_seen == 11.0


def test_someone_lost_is_held_five_minutes_after_the_last_steady_sighting() -> None:
    study = room(run(400, {ALEX: path((IN_STUDY, 0, 30))}), "study")
    assert study[2].occupied is True
    assert study[29].reason is RoomReason.SEEN
    assert study[60].reason is RoomReason.RECENT
    assert all(study[t].occupied for t in range(2, 29 + 300))
    assert study[329].occupied is False
    assert study[329].reason is RoomReason.TIMEOUT
    assert study[329].count == 0


def test_a_path_into_another_room_empties_it_three_seconds_later() -> None:
    states = run(100, {ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 100))})
    study, hall = room(states, "study"), room(states, "hall")
    assert study[32].occupied is True
    assert study[33].occupied is False
    assert study[33].reason is RoomReason.PATH_OUT
    assert study[33].since == 33.0
    assert hall[33].occupied is True
    # Back in the study later, the study is occupied again at once.
    states = run(
        100,
        {ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 50), (IN_STUDY, 50, 100))},
    )
    assert room(states, "study")[52].reason is RoomReason.SEEN


def test_somebody_else_still_seen_keeps_the_room_and_its_hold() -> None:
    states = run(
        500,
        {
            ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 100)),
            # Sam stays and then sits still, unseen.
            SAM: path(((1.0, 1.0), 0, 40)),
        },
    )
    study = room(states, "study")
    assert all(study[t].occupied for t in range(2, 39 + 300))
    assert study[60].reason is RoomReason.RECENT
    assert study[339].reason is RoomReason.TIMEOUT


def test_a_place_holds_the_room_against_a_path_out() -> None:
    hour = 3600
    states = run(
        hour + 100,
        {
            ALEX: path((IN_BEDROOM, 0, 30)),
            SAM: path(((9.0, 1.0), 0, 1000), (IN_HALL, 1000, 1100)),
        },
        places=bed(20),
    )
    bedroom = room(states, "bedroom")
    assert all(bedroom[t].occupied for t in range(2, hour + 100))
    assert bedroom[1005].reason is RoomReason.PLACE
    assert bedroom[hour].reason is RoomReason.PLACE
    assert bedroom[hour].count == 1


def test_when_the_place_empties_after_a_path_out_the_room_is_empty() -> None:
    states = run(
        200,
        {ALEX: path((IN_BEDROOM, 0, 50), (IN_HALL, 50, 200))},
        places=bed(10, 100),
    )
    bedroom = room(states, "bedroom")
    assert bedroom[99].reason is RoomReason.PLACE
    assert bedroom[100].occupied is False
    assert bedroom[100].reason is RoomReason.PATH_OUT


def test_place_ending_with_emergency_exit_after_path_out_gives_timeout() -> None:
    def emergency_bed(
        start: int, stop: int
    ) -> Callable[[int], dict[str, list[PlaceState]]]:
        return lambda t: (
            {
                "bedroom": [
                    PlaceState(
                        1 if start <= t < stop else 0,
                        start <= t < stop,
                        Reason.HELD if start <= t < stop else Reason.EMERGENCY_EXIT,
                        float(t),
                        None,
                    )
                ]
            }
            if t >= start
            else {}
        )

    states = run(
        200,
        {ALEX: path((IN_BEDROOM, 0, 50), (IN_HALL, 50, 200))},
        places=emergency_bed(10, 100),
    )
    bedroom = room(states, "bedroom")
    assert bedroom[99].reason is RoomReason.PLACE
    assert bedroom[100].occupied is False
    assert bedroom[100].reason is RoomReason.TIMEOUT


def test_seen_again_after_path_out_resets_reason_to_timeout() -> None:
    states = run(
        300,
        {ALEX: path((IN_BEDROOM, 0, 50), (IN_HALL, 50, 80), (IN_BEDROOM, 80, 90))},
        places=bed(10, 85),
    )
    bedroom = room(states, "bedroom")
    assert bedroom[85].reason is RoomReason.SEEN
    assert bedroom[299].occupied is False
    empty_t = next(t for t in range(90, 300) if bedroom[t].occupied is False)
    assert bedroom[empty_t].reason is RoomReason.TIMEOUT


def _bed_and_desk(
    bed_reason: Reason, desk_reason: Reason
) -> Callable[[int], dict[str, list[PlaceState]]]:
    """The bed is empty since 5 s, the desk is occupied from 10 to 100 s."""
    bed_empty = PlaceState(0, False, bed_reason, 5.0, None)

    def at(t: int) -> dict[str, list[PlaceState]]:
        if 10 <= t < 100:
            desk = PlaceState(1, True, Reason.HELD, 10.0, None)
        else:
            desk = PlaceState(0, False, desk_reason, 100.0 if t >= 100 else 0.0, None)
        return {"bedroom": [bed_empty, desk]}

    return at


@pytest.mark.parametrize(
    ("bed_reason", "desk_reason", "reason"),
    [
        (Reason.PATH_OUT, Reason.EMERGENCY_EXIT, RoomReason.TIMEOUT),
        (Reason.EMERGENCY_EXIT, Reason.PATH_OUT, RoomReason.PATH_OUT),
    ],
)
def test_only_the_place_that_emptied_last_gives_the_reason(
    bed_reason: Reason, desk_reason: Reason, reason: RoomReason
) -> None:
    states = run(
        200,
        {ALEX: path((IN_BEDROOM, 0, 50), (IN_HALL, 50, 200))},
        places=_bed_and_desk(bed_reason, desk_reason),
    )
    bedroom = room(states, "bedroom")
    assert bedroom[99].reason is RoomReason.PLACE
    assert bedroom[100].occupied is False
    assert bedroom[100].reason is reason


def test_a_restart_between_the_path_and_the_empty_place_keeps_the_reason() -> None:
    people = {ALEX: path((IN_BEDROOM, 0, 50), (IN_HALL, 50, 200))}
    rooms = Rooms(ROOMS)
    before = run(80, people, rooms=rooms, places=bed(10, 100))
    assert before[79]["bedroom"].reason is RoomReason.PLACE
    snapshot = json.loads(json.dumps(rooms.snapshot()))
    assert snapshot["bedroom"]["left_by_path"] is True

    after = Rooms(ROOMS, snapshot)
    bedroom = room(
        run(200, people, start=80, rooms=after, places=bed(10, 100)), "bedroom"
    )
    assert bedroom[99].reason is RoomReason.PLACE
    assert bedroom[100].reason is RoomReason.PATH_OUT
    assert "left_by_path" not in after.snapshot()["bedroom"]

    # Only exactly true counts.
    snapshot["bedroom"]["left_by_path"] = "yes"
    broken = Rooms(ROOMS, snapshot)
    states = run(200, people, start=80, rooms=broken, places=bed(10, 100))
    assert states[100]["bedroom"].reason is RoomReason.TIMEOUT


def test_a_reflection_of_a_few_seconds_holds_nothing() -> None:
    study = room(run(100, {ALEX: path((IN_STUDY, 10, 15))}), "study")
    # Seen while it is there, as the floor; but no hold afterwards.
    assert study[14].reason is RoomReason.SEEN
    assert study[32].occupied is False
    assert all(study[t].occupied is False for t in range(32, 100))


def test_crossing_the_edge_by_a_little_does_not_change_the_room() -> None:
    # Alex stands at the edge between study and hall, 0.2 m in the hall for
    # half a minute, and back.
    alex = path(((3.9, 2.0), 0, 30), ((4.2, 2.0), 30, 60), ((3.9, 2.0), 60, 90))
    states = run(90, {ALEX: alex})
    study, hall = room(states, "study"), room(states, "hall")
    assert all(s.occupied is False for s in hall.values())
    assert all(study[t].reason is RoomReason.SEEN for t in range(2, 90))
    # Further than 0.3 m it is in the hall.
    states = run(90, {ALEX: path(((3.9, 2.0), 0, 30), ((4.4, 2.0), 30, 90))})
    assert room(states, "hall")[40].occupied is True
    assert room(states, "study")[40].reason is RoomReason.PATH_OUT


def test_a_track_outside_every_room_is_in_none() -> None:
    states = run(30, {ALEX: path(((2.0, 4.6), 0, 30))})
    assert all(s.occupied is False for t in states for s in states[t].values())
    # Within the margin it is in the nearest room.
    states = run(30, {ALEX: path(((2.0, 4.4), 0, 30))})
    assert room(states, "study")[10].occupied is True


def test_one_of_two_sensors_offline_the_other_goes_on() -> None:
    states = run(
        500,
        {ALEX: path((IN_STUDY, 100, 130), (IN_HALL, 130, 500))},
        offline=lambda t: {"s2"},
    )
    study = room(states, "study")
    assert study[50].occupied is False
    assert study[110].occupied is True
    # The missing sensor may be the only one that sees who stayed: the path
    # into the hall does not end the hold, time does.
    assert study[200].reason is RoomReason.RECENT
    assert all(study[t].occupied for t in range(102, 129 + 300))
    assert study[429].occupied is False
    assert study[429].reason is RoomReason.TIMEOUT


@pytest.mark.parametrize(
    ("offline", "waiting", "places", "rooms"),
    [
        ({"s1", "s2"}, (), {}, ROOMS),
        ({"s1"}, {"s2"}, {}, ROOMS),
        ((), {"s1"}, {}, ROOMS),
        (
            (),
            (),
            {"study": [PlaceState(None, None, Reason.UNKNOWN, 0.0, None, True)]},
            ROOMS,
        ),
        ((), (), {}, (RoomConfig("study", STUDY.boxes),)),
    ],
    ids=["both_offline", "one_offline_one_waiting", "waiting", "maybe", "no_sensor"],
)
def test_an_empty_room_is_unknown(offline, waiting, places, rooms) -> None:
    states = run(
        60,
        {},
        rooms=Rooms(rooms),
        offline=lambda t: offline,
        waiting=lambda t: waiting,
        places=lambda t: places,
    )
    study = room(states, "study")
    assert study[59].occupied is None
    assert study[59].count is None
    assert study[59].reason is RoomReason.UNKNOWN


@pytest.mark.parametrize("rooms", [ROOMS, (RoomConfig("study", STUDY.boxes),)])
def test_somebody_seen_or_a_place_occupied_is_not_unknown(rooms) -> None:
    occupied = {"study": [PlaceState(1, True, Reason.HELD, 0.0, None)]}
    states = run(
        60,
        {},
        rooms=Rooms(rooms),
        offline=lambda t: {"s1", "s2"},
        places=lambda t: occupied,
    )
    assert room(states, "study")[59].reason is RoomReason.PLACE
    states = run(
        60,
        {ALEX: path((IN_STUDY, 0, 60))},
        rooms=Rooms(rooms),
        waiting=lambda t: {"s1"},
    )
    assert room(states, "study")[59].reason is RoomReason.SEEN


def test_a_room_seen_only_by_other_sensors_stays_known() -> None:
    states = run(60, {}, offline=lambda t: {"h"}, waiting=lambda t: {"b"})
    study = room(states, "study")
    assert study[59].occupied is False
    assert study[59].reason is RoomReason.TIMEOUT
    assert room(states, "hall")[59].occupied is None
    assert room(states, "bedroom")[59].occupied is None


def test_somebody_seen_only_by_the_failed_sensor_holds_the_room() -> None:
    # Sam is seen only by s2, which fails at t=60; Alex walks into the hall.
    states = run(
        500,
        {
            ALEX: path((IN_STUDY, 0, 70), (IN_HALL, 70, 500)),
            SAM: path(((1.0, 1.0), 0, 60)),
        },
        offline=lambda t: {"s2"} if t >= 60 else (),
    )
    study = room(states, "study")
    assert all(study[t].occupied for t in range(2, 69 + 300))
    assert study[369].occupied is False
    assert study[369].reason is RoomReason.TIMEOUT


def test_the_only_sensor_offline_for_ten_minutes() -> None:
    rooms = Rooms((RoomConfig("study", STUDY.boxes, frozenset({"s1"})),))
    states = run(
        1000,
        {ALEX: path((IN_STUDY, 0, 30))},
        rooms=rooms,
        offline=lambda t: {"s1"} if 30 <= t < 630 else (),
    )
    study = room(states, "study")
    assert study[100].reason is RoomReason.RECENT
    # The hold runs out while nobody can see: unknown, not empty.
    assert study[328].occupied is True
    assert study[329].occupied is None
    assert study[629].occupied is None
    # The first sensor back starts the 5 min again.
    assert study[630].reason is RoomReason.RECENT
    assert study[929].occupied is True
    assert study[930].occupied is False
    assert study[930].reason is RoomReason.TIMEOUT
    assert all(study[t].occupied is not False for t in range(2, 930))


def test_two_rooms_can_count_the_same_person_for_a_moment() -> None:
    states = run(60, {ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 60))})
    # Numbers of rooms are not added up: on the way, Alex is still held in the
    # study and already seen in the hall.
    assert states[32]["study"].count == 1
    assert states[32]["hall"].count == 1
    assert states[33]["study"].count == 0


def test_count_is_the_places_at_most_home_or_the_people_seen() -> None:
    two_in_bed = {"bedroom": [PlaceState(2, True, Reason.HELD, 0.0, None)]}
    states = run(30, {}, places=lambda t: two_in_bed)
    assert room(states, "bedroom")[29].count == 2
    states = run(30, {}, places=lambda t: two_in_bed, home=1)
    assert room(states, "bedroom")[29].count == 1
    states = run(
        30,
        {ALEX: path(((9.0, 1.0), 0, 30)), SAM: path(((11.0, 3.0), 0, 30))},
        places=lambda t: two_in_bed,
        home=1,
    )
    assert room(states, "bedroom")[29].count == 2


def test_the_snapshot_goes_on_after_a_restart() -> None:
    rooms = Rooms(ROOMS)
    run(100, {ALEX: path((IN_STUDY, 0, 30))}, rooms=rooms)
    snapshot = json.loads(json.dumps(rooms.snapshot()))
    after = Rooms(ROOMS, snapshot)
    study = room(run(400, {}, start=100, rooms=after), "study")
    assert study[100].reason is RoomReason.RECENT
    assert study[100].since == 2.0
    assert study[328].occupied is True
    assert study[329].reason is RoomReason.TIMEOUT


def _held_study(t: int) -> set[str]:
    return {"study"}


def test_held_keeps_a_room_after_hold_s_and_ends_at_the_cap() -> None:
    end = int(HOLD_CAP_S) + 100
    study = room(
        run(end, {ALEX: path((IN_STUDY, 0, 30))}, held=_held_study), "study"
    )
    last = 29.0
    assert study[60].reason is RoomReason.RECENT
    assert study[400].occupied is True
    assert study[400].reason is RoomReason.WITNESS
    assert study[int(last + HOLD_CAP_S) - 1].occupied is True
    assert study[int(last + HOLD_CAP_S)].occupied is False
    assert study[int(last + HOLD_CAP_S)].reason is RoomReason.TIMEOUT


def test_held_never_starts_a_room() -> None:
    states = run(400, {}, held=_held_study)
    assert all(s["study"].occupied is False for s in states.values())
    # A reflection of a few seconds is no occupancy to hold either.
    states = run(400, {ALEX: path((IN_STUDY, 10, 12))}, held=_held_study)
    assert all(s["study"].occupied is False for s in states.values())


def test_held_ends_with_a_path_out() -> None:
    states = run(
        600,
        {ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 600))},
        held=_held_study,
    )
    study = room(states, "study")
    assert study[32].occupied is True
    assert study[33].occupied is False
    assert study[33].reason is RoomReason.PATH_OUT


def test_held_and_all_sensors_offline_stays_occupied_within_the_cap() -> None:
    rooms = Rooms((RoomConfig("study", STUDY.boxes, frozenset({"s1"})),))
    states = run(
        1000,
        {ALEX: path((IN_STUDY, 0, 30))},
        rooms=rooms,
        offline=lambda t: {"s1"},
        held=_held_study,
    )
    study = room(states, "study")
    assert study[329].occupied is True
    assert study[329].reason is RoomReason.WITNESS
    assert study[999].occupied is True


def test_held_after_the_cap_offline_is_unknown() -> None:
    rooms = Rooms((RoomConfig("study", STUDY.boxes, frozenset({"s1"})),))
    end = int(HOLD_CAP_S) + 100
    states = run(
        end,
        {ALEX: path((IN_STUDY, 0, 30))},
        rooms=rooms,
        offline=lambda t: {"s1"} if t >= 30 else (),
        held=_held_study,
    )
    assert room(states, "study")[end - 1].occupied is None


def test_held_goes_on_after_a_restart() -> None:
    rooms = Rooms(ROOMS)
    run(100, {ALEX: path((IN_STUDY, 0, 30))}, rooms=rooms, held=_held_study)
    snapshot = json.loads(json.dumps(rooms.snapshot()))
    after = Rooms(ROOMS, snapshot)
    study = room(run(600, {}, start=100, rooms=after, held=_held_study), "study")
    assert study[500].reason is RoomReason.WITNESS
    assert study[500].occupied is True


def test_the_snapshot_holds_no_position_and_no_track() -> None:
    rooms = Rooms(ROOMS)
    run(
        100,
        {
            ALEX: path((IN_STUDY, 0, 30), (IN_HALL, 30, 100)),
            SAM: path((IN_BEDROOM, 0, 100)),
        },
        rooms=rooms,
    )
    snapshot = rooms.snapshot()
    assert set(snapshot) == {"study", "hall", "bedroom"}
    # Only flags, times of the step clock and a reason: nothing else to hide
    # a position or a track id in.
    for value in snapshot.values():
        assert set(value) == {"active", "last_seen", "last_steady", "since", "reason"}
        assert isinstance(value["active"], bool)
        assert isinstance(value["reason"], str)


@pytest.mark.parametrize(
    ("field", "bad"),
    [
        ("active", "yes"),
        ("last_seen", "noon"),
        ("last_steady", True),
        ("since", [1]),
        ("reason", "seen"),
        ("reason", "nonsense"),
    ],
)
def test_a_broken_part_of_the_snapshot_is_ignored(field: str, bad: object) -> None:
    rooms = Rooms(ROOMS)
    run(100, {ALEX: path((IN_STUDY, 0, 30)), SAM: path((IN_HALL, 0, 30))}, rooms=rooms)
    snapshot = rooms.snapshot()
    snapshot["study"][field] = bad
    after = run(101, {}, start=100, rooms=Rooms(ROOMS, snapshot))[100]
    assert after["study"].occupied is False
    assert after["hall"].reason is RoomReason.RECENT


@pytest.mark.parametrize("snapshot", [None, {}, {"study": "broken"}, ["study"]])
def test_a_room_without_a_snapshot_starts_empty(snapshot) -> None:
    states = run(1, {}, rooms=Rooms(ROOMS, snapshot))
    assert states[0]["study"].occupied is False
    assert states[0]["study"].reason is RoomReason.TIMEOUT


def test_a_room_has_its_own_hold() -> None:
    short = RoomConfig("study", STUDY.boxes, STUDY.sensors, hold_s=60.0)
    study = room(
        run(200, {ALEX: path((IN_STUDY, 0, 30))}, rooms=Rooms((short,))), "study"
    )
    assert study[88].occupied is True
    assert study[89].reason is RoomReason.TIMEOUT
    with pytest.raises(ValueError):
        RoomConfig("study", STUDY.boxes, hold_s=0)


# The engine's step, snapshot and config (issue #77).

# Heading 90 makes sensor coordinates the plan's own.
SENSOR = Sensor(Pose(0.0, 0.0, 90.0))
DESK = PlaceConfig(id="desk", box=Box(1.0, 1.0, 3.0, 3.0), exit_after_s=900.0)


def test_rooms_no_sensor_names_change_nothing_for_the_floor() -> None:
    plain = FloorConfig(sensors={"s1": SENSOR}, places=(DESK,))
    with_rooms = FloorConfig(
        sensors={"s1": SENSOR}, places=(DESK,), rooms=(STUDY, HALL)
    )
    a, b = Engine(plain), Engine(with_rooms)
    for t in range(120):
        sightings = (Sighting("s1", *IN_STUDY),) if t < 40 else ()
        one, two = a.step(float(t), sightings), b.step(float(t), sightings)
        assert (one.floor, one.places, one.tracks) == (
            two.floor,
            two.places,
            two.tracks,
        )
        assert one.rooms == {}
        assert set(two.rooms) == {"study", "hall"}


def test_a_floor_without_rooms_snapshots_as_before() -> None:
    engine = Engine(FloorConfig(sensors={"s1": SENSOR}, places=(DESK,)))
    for t in range(5):
        engine.step(float(t), (Sighting("s1", *IN_STUDY),))
    assert set(engine.snapshot()) == {"floor", "places"}


def test_a_place_in_a_room_feeds_the_room_and_a_restart_goes_on() -> None:
    cfg = FloorConfig(
        sensors={"s1": Sensor(Pose(0.0, 0.0, 90.0), (), frozenset({"study"}))},
        places=(replace(DESK, room="study"),),
        rooms=(STUDY,),
    )
    engine = Engine(cfg)
    last = None
    for t in range(30):
        last = engine.step(float(t), (Sighting("s1", *IN_STUDY),))
    assert last is not None
    assert last.rooms["study"].occupied is True
    snapshot = json.loads(json.dumps(engine.snapshot()))
    assert "study" in snapshot["rooms"]
    after = Engine(cfg, snapshot).step(30.0, ())
    assert after.rooms["study"].occupied is True
    assert after.rooms["study"].since == last.rooms["study"].since


def _study_with_desk() -> FloorConfig:
    return FloorConfig(
        sensors={"s1": Sensor(Pose(0.0, 0.0, 90.0), (), frozenset({"study"}))},
        places=(replace(DESK, room="study"),),
        rooms=(STUDY,),
    )


def test_a_new_place_leaves_an_empty_room_empty() -> None:
    """ADR-0004, amendment of 2027-01-01 (issue #110)."""
    engine = Engine(_study_with_desk())
    for t in range(60):
        state = engine.step(float(t), ())
        assert state.places["desk"].occupied is None
        assert state.places["desk"].maybe is False
        assert state.rooms["study"].occupied is False
        assert state.floor.occupied is False
    for t in range(60, 70):
        state = engine.step(float(t), (Sighting("s1", *IN_STUDY),))
    assert state.rooms["study"].occupied is True
    assert state.floor.occupied is True


def test_a_place_whose_state_was_lost_still_makes_its_room_unknown() -> None:
    engine = Engine(_study_with_desk(), known={"desk"})
    state = engine.step(0.0, ())
    assert state.places["desk"].maybe is True
    assert state.rooms["study"].occupied is None
    assert state.floor.occupied is None


def test_a_saved_room_that_no_longer_exists_is_ignored() -> None:
    cfg = FloorConfig(rooms=(STUDY,))
    snapshot = {"rooms": {"gone": {"active": True}, "study": "broken"}}
    assert set(Engine(cfg, snapshot).step(0.0, ()).rooms) == {"study"}


def test_a_place_naming_a_missing_room_is_refused() -> None:
    with pytest.raises(ValueError, match="room"):
        FloorConfig(places=(replace(DESK, room="nowhere"),), rooms=(STUDY,))
    with pytest.raises(ValueError, match="room"):
        FloorConfig(places=(replace(DESK, room="study"),))


# The room of each track, for the card (issue #127).


def _track_rooms(rooms: Rooms, now: float, *positions: Pos) -> dict[int, str]:
    tracks = [Track(i, x, y, frozenset({"s1"})) for i, (x, y) in enumerate(positions)]
    rooms.step(now, tracks, {})
    return rooms.track_rooms


def test_the_room_of_each_track() -> None:
    rooms = Rooms(ROOMS)
    assert _track_rooms(
        rooms,
        0.0,
        IN_STUDY,
        # 0.4 m left of the study, within ROOM_MARGIN_M.
        (-0.4, 2.0),
        # 0.4 m right of the bedroom.
        (12.4, 2.0),
        # Far from every room.
        (20.0, 2.0),
    ) == {0: "study", 1: "study", 2: "bedroom"}


def test_a_track_on_the_edge_keeps_its_room() -> None:
    rooms = Rooms(ROOMS)
    assert _track_rooms(rooms, 0.0, IN_STUDY) == {0: "study"}
    # Inside the hall, but only 0.2 m from the study: still the study.
    assert _track_rooms(rooms, 1.0, (4.2, 2.0)) == {0: "study"}
    # 0.4 m from the study, more than ROOM_KEEP_M: now the hall.
    assert _track_rooms(rooms, 2.0, (4.4, 2.0)) == {0: "hall"}
    # A new track at the same spot goes to the nearest room.
    assert _track_rooms(Rooms(ROOMS), 0.0, (4.2, 2.0)) == {0: "hall"}
    # A step without tracks has no rooms of tracks.
    assert _track_rooms(rooms, 3.0) == {}


def test_engine_state_has_the_room_of_each_track() -> None:
    engine = Engine(FloorConfig(sensors={"s1": SENSOR}, rooms=ROOMS))
    state = engine.step(0.0, (Sighting("s1", *IN_STUDY), Sighting("s1", 20.0, 2.0)))
    by_x = {round(t.x, 2): state.track_rooms.get(t.id) for t in state.tracks}
    assert by_x == {2.0: "study", 20.0: None}
    assert set(state.track_rooms) <= {t.id for t in state.tracks}


def test_a_floor_without_rooms_has_no_room_of_a_track() -> None:
    engine = Engine(FloorConfig(sensors={"s1": SENSOR}, places=(DESK,)))
    state = engine.step(0.0, (Sighting("s1", *IN_STUDY),))
    assert state.tracks
    assert state.track_rooms == {}


def test_the_room_of_a_track_is_in_no_snapshot_and_no_recording() -> None:
    from custom_components.silly_walks.engine.recording import published

    cfg = FloorConfig(sensors={"s1": SENSOR}, places=(DESK,), rooms=ROOMS)
    engine = Engine(cfg)
    state = engine.step(0.0, (Sighting("s1", *IN_STUDY),))
    assert state.track_rooms
    assert set(published(state)) == {"floor", "places", "rooms"}
    assert "track_rooms" not in json.dumps(published(state))
    snapshot = engine.snapshot()
    assert set(snapshot) == {"floor", "places", "rooms"}
    assert "track" not in json.dumps(snapshot)
