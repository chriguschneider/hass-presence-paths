"""Which sensors cover a place (issue #79, ADR-0004 amendment of 2026-12-31).

Alex sits at the desk of the study. Sensors `a` and `b` both see the study;
which of them sees Alex is set per person in the scene. Every scene is
synthetic (tests/scenes.py).
"""

from __future__ import annotations

import json
import math
from dataclasses import replace

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine import coverage as coverage_mod
from custom_components.silly_walks.engine.coverage import (
    COVER_FULL_S,
    COVER_MIN_S,
    Coverage,
)
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor, Sighting
from custom_components.silly_walks.engine.places import PlaceConfig, Reason
from custom_components.silly_walks.engine.rooms import RoomConfig

from .scenes import Scene, person, run_engine, stand, steps, walk

POSES = {"a": Pose(0.0, 0.0, 0.0), "b": Pose(0.0, 0.0, 0.0)}
STUDY = RoomConfig("study", (Box(0.0, 0.0, 6.0, 5.0),), frozenset({"a", "b"}))
DESK_BOX = Box(4.0, 3.0, 5.0, 4.0)
DESK = PlaceConfig(id="desk", box=DESK_BOX, exit_after_s=900.0, enter_s=5, room="study")
AT_DESK = (4.5, 3.5)
BEFORE_FAIL = 700


def _config(
    *,
    desk: PlaceConfig = DESK,
    sensors: dict[str, Sensor] | None = None,
    study: RoomConfig = STUDY,
) -> FloorConfig:
    if sensors is None:
        sensors = {
            sid: Sensor(pose, rooms=frozenset({"study"})) for sid, pose in POSES.items()
        }
    return FloorConfig(sensors=sensors, places=(desk,), rooms=(study,))


def _alex(seen_by: tuple[str, ...], until: int = BEFORE_FAIL - 1):
    return person(stand(AT_DESK, 0, until), sensors=seen_by)


def _offline_from(sensor: str, start: int, end: int | None = None):
    def offline(t: int) -> tuple[str, ...]:
        return (sensor,) if start <= t and (end is None or t < end) else ()

    return offline


def test_the_only_sensor_that_sees_the_desk_fails() -> None:
    """After 600 s only `a` covers: the desk is unknown, not empty."""
    engine = Engine(_config())
    scene = Scene(_alex(("a",)))
    back = 2000
    states = run_engine(
        engine,
        steps(scene, back + 5, POSES, offline=_offline_from("a", BEFORE_FAIL, back)),
    )
    assert engine.covering("desk") == frozenset({"a"})
    assert states[BEFORE_FAIL - 1].places["desk"].occupied is True
    # Also after the emergency exit time of 900 s.
    for t in (BEFORE_FAIL + 30, BEFORE_FAIL + 1000, back - 1):
        desk = states[t].places["desk"]
        assert desk.occupied is None
        assert desk.reason is Reason.UNKNOWN
        assert desk.maybe is True
        # The floor's own 5 min hold first, then unknown.
        assert states[t].floor.occupied is not False
        if t > BEFORE_FAIL + 300:
            assert states[t].floor.occupied is None
    # Back: the old count.
    desk = states[back].places["desk"]
    assert (desk.count, desk.occupied, desk.reason) == (1, True, Reason.HELD)


def test_the_other_sensor_fails_and_the_desk_goes_on() -> None:
    engine = Engine(_config())
    scene = Scene(_alex(("a",), until=BEFORE_FAIL + 100))
    states = run_engine(
        engine,
        steps(scene, BEFORE_FAIL + 100, POSES, offline=_offline_from("b", BEFORE_FAIL)),
    )
    desk = states[BEFORE_FAIL + 100].places["desk"]
    assert (desk.occupied, desk.reason) == (True, Reason.SEEN)
    assert engine.covering("desk") == frozenset({"a"})


def test_both_see_the_desk_well_and_one_fails() -> None:
    """With `b` left the desk goes on, and empties by its exit time."""
    engine = Engine(_config())
    scene = Scene(_alex(("a", "b")))
    end = BEFORE_FAIL + 1000
    states = run_engine(
        engine, steps(scene, end, POSES, offline=_offline_from("a", BEFORE_FAIL))
    )
    assert engine.covering("desk") == frozenset({"a", "b"})
    assert states[BEFORE_FAIL + 10].places["desk"].occupied is True
    desk = states[end].places["desk"]
    assert (desk.occupied, desk.reason) == (False, Reason.EMERGENCY_EXIT)


def test_before_600_s_both_cover() -> None:
    engine = Engine(_config())
    fail = COVER_MIN_S - 100
    scene = Scene(_alex(("a",), until=fail - 1))
    states = run_engine(
        engine, steps(scene, fail + 30, POSES, offline=_offline_from("a", fail))
    )
    assert engine.covering("desk") == frozenset({"a", "b"})
    desk = states[fail + 30].places["desk"]
    assert (desk.occupied, desk.reason) == (True, Reason.HELD)


def _cover(sensors=("a", "b")) -> Coverage:
    return Coverage(DESK_BOX, frozenset(sensors), "setup")


def _count(cover: Coverage, seen_by, n: int = 1, missing=()) -> None:
    sightings = [Sighting(sid, *AT_DESK) for sid in seen_by]
    for _ in range(n):
        cover.count(sightings, missing)


@pytest.mark.parametrize(("share", "covers"), [(40, False), (50, True)])
def test_a_share_of_5_percent_covers(share: int, covers: bool) -> None:
    cover = _cover()
    _count(cover, ("a", "b"), share)
    _count(cover, ("a",), 1000 - share)
    assert cover.total == 1000
    assert ("b" in cover.covering()) is covers


def test_an_edge_of_the_box_counts_and_outside_does_not() -> None:
    cover = _cover()
    cover.count([Sighting("a", 4.0, 3.0), Sighting("b", 3.9, 3.0)], ())
    assert cover.sums == {"a": 1}


def test_no_sensor_of_the_place_is_counted_while_one_is_missing() -> None:
    """A is offline for hours while B sees Alex now and then."""
    cover = _cover()
    _count(cover, ("a",), 1000)
    before = cover.snapshot()
    for _ in range(6):
        _count(cover, ("b",), 600, missing=("a",))
        _count(cover, (), 600, missing=("a",))
    assert cover.snapshot() == before
    assert cover.covering() == frozenset({"a"})
    # A missing sensor of another place does not stop it.
    _count(cover, ("b",), 10, missing=("x",))
    assert cover.sums["b"] == 10


def test_halving_keeps_the_shares() -> None:
    cover = _cover()
    for i in range(COVER_FULL_S):
        cover.count(
            [Sighting("a", *AT_DESK)]
            + ([Sighting("b", *AT_DESK)] if i % 10 == 0 else []),
            (),
        )
    assert cover.total == COVER_FULL_S / 2
    assert cover.sums["b"] / cover.total == pytest.approx(0.1)
    assert cover.sums["a"] == cover.total


def test_a_blocked_view_drops_out_and_a_new_one_comes_in() -> None:
    cover = _cover(("a", "b", "c"))
    _count(cover, ("a", "b"), COVER_FULL_S - 1)
    assert cover.covering() == frozenset({"a", "b"})
    # The view of b is blocked, c begins to see the desk.
    _count(cover, ("a", "c"), 3 * COVER_FULL_S)
    assert cover.covering() == frozenset({"a", "c"})


def test_none_with_a_share_means_all() -> None:
    # Only restored values can be this odd: a total without any sum.
    cover = Coverage(
        DESK_BOX, frozenset({"a", "b"}), "s", {"total": 900, "sums": {}, "setup": "s"}
    )
    assert cover.total == 900
    assert cover.covering() == frozenset({"a", "b"})


def _trained(config: FloorConfig | None = None) -> Engine:
    engine = Engine(config or _config())
    run_engine(engine, steps(Scene(_alex(("a",))), BEFORE_FAIL - 1, POSES))
    return engine


def test_a_restart_keeps_the_sums() -> None:
    engine = _trained()
    snapshot = json.loads(json.dumps(engine.snapshot()))
    again = Engine(_config(), snapshot)
    assert again.covering("desk") == frozenset({"a"})
    assert (
        again.snapshot()["places"]["desk"]["cover"]
        == snapshot["places"]["desk"]["cover"]
    )
    # The sums go on.
    scene = Scene(_alex(("a",), until=BEFORE_FAIL + 10))
    run_engine(again, steps(scene, BEFORE_FAIL + 10, POSES, start=BEFORE_FAIL))
    total = again.snapshot()["places"]["desk"]["cover"]["total"]
    assert total == snapshot["places"]["desk"]["cover"]["total"] + 11


def _turned() -> dict[str, Sensor]:
    return {
        "a": Sensor(Pose(0.0, 0.0, 10.0), rooms=frozenset({"study"})),
        "b": Sensor(POSES["b"], rooms=frozenset({"study"})),
    }


def _more_rooms() -> dict[str, Sensor]:
    return {
        "a": Sensor(POSES["a"]),
        "b": Sensor(POSES["b"], rooms=frozenset({"study"})),
    }


def _ignore() -> dict[str, Sensor]:
    return {
        "a": Sensor(POSES["a"], (Box(0.0, 0.0, 0.5, 0.5),), frozenset({"study"})),
        "b": Sensor(POSES["b"], rooms=frozenset({"study"})),
    }


@pytest.mark.parametrize(
    ("changed", "kept"),
    [
        (_config(desk=replace(DESK, box=Box(4.0, 3.0, 5.5, 4.0))), False),
        (_config(sensors=_turned()), False),
        (_config(sensors=_more_rooms()), False),
        (_config(sensors=_ignore()), False),
        (_config(study=replace(STUDY, boxes=(Box(0.0, 0.0, 7.0, 5.0),))), False),
        (_config(desk=replace(DESK, exit_after_s=1800.0, capacity=2)), True),
        (_config(study=replace(STUDY, hold_s=600.0)), True),
    ],
    ids=["box", "turned", "rooms", "ignore", "room", "exit-time", "room-hold"],
)
def test_a_changed_setup_starts_again(changed: FloorConfig, kept: bool) -> None:
    snapshot = _trained().snapshot()
    again = Engine(changed, snapshot)
    total = again.snapshot()["places"]["desk"]["cover"]["total"]
    assert (total > 0) is kept
    assert again.covering("desk") == (
        frozenset({"a"}) if kept else frozenset({"a", "b"})
    )


@pytest.mark.parametrize(
    "cover",
    [
        None,
        "broken",
        {"total": "x", "sums": {}, "setup": None},
        {"total": 700, "sums": {"a": -1}},
        {"total": 700, "sums": {"a": 800}},
        {"total": 700, "sums": {"z": 700}},
        {"total": math.inf, "sums": {}},
    ],
)
def test_a_missing_or_broken_cover_starts_again(cover) -> None:
    snapshot = _trained().snapshot()
    desk = snapshot["places"]["desk"]
    if cover is None:
        del desk["cover"]
    else:
        if isinstance(cover, dict):
            cover = {"setup": desk["cover"]["setup"], **cover}
        desk["cover"] = cover
    again = Engine(_config(), snapshot)
    assert again.snapshot()["places"]["desk"]["cover"]["total"] == 0
    assert again.covering("desk") == frozenset({"a", "b"})
    # The rest of the place is restored all the same.
    assert again.snapshot()["places"]["desk"]["count"] == 1


def test_the_snapshot_holds_no_coordinate_and_no_time() -> None:
    cover = _trained().snapshot()["places"]["desk"]["cover"]
    assert set(cover) == {"total", "sums", "setup"}
    assert set(cover["sums"]) == {"a"}
    assert len(cover["setup"]) == 64
    int(cover["setup"], 16)


def _busy_scene() -> Scene:
    alex = person(
        stand(AT_DESK, 0, 700),
        walk([AT_DESK, (1.0, 1.0)], 701),
        stand((1.0, 1.0), 706, 900),
        walk([(1.0, 1.0), AT_DESK], 901),
        stand(AT_DESK, 906, 1500),
        sensors=("a",),
    )
    sam = person(stand((2.0, 4.0), 300, 1200), sensors=("a", "b"))
    return Scene(alex, sam)


@pytest.mark.parametrize(
    ("sensors", "offline"),
    [
        (("a",), lambda t: ("a",) if 1000 <= t < 1100 else ()),
        (("a", "b"), lambda _t: ()),
    ],
    ids=["one-sensor", "no-outage"],
)
def test_the_same_states_as_before(monkeypatch, sensors, offline) -> None:
    """With one sensor, or without outages, the sums change nothing."""
    config = _config(
        sensors={
            sid: Sensor(POSES[sid], rooms=frozenset({"study"})) for sid in sensors
        },
        study=replace(STUDY, sensors=frozenset(sensors)),
    )
    scene = _busy_scene()
    scene = Scene(
        *(replace(p, sensors=p.sensors & frozenset(sensors)) for p in scene.people)
    )

    def published(engine: Engine):
        return [
            (s.floor, s.places, s.rooms)
            for s in run_engine(
                engine, steps(scene, 1800, POSES, offline=offline)
            ).values()
        ]

    now = published(Engine(config))
    monkeypatch.setattr(coverage_mod, "COVER_MIN_S", math.inf)
    assert published(Engine(config)) == now
