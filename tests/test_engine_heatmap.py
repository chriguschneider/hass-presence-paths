"""The heat map collector (docs/engine.md, "Heat map")."""

from __future__ import annotations

import json
from typing import Any

import pytest

from custom_components.silly_walks.engine import heatmap
from custom_components.silly_walks.engine.geometry import Pose
from custom_components.silly_walks.engine.heatmap import HeatMap
from custom_components.silly_walks.engine.tracks import Track
from tests.scenes import Scene, person, stand, tracks_of, walk

POSES = {"a": Pose(0.0, 0.0, 0.0), "b": Pose(5.0, 0.0, 90.0, 0.1, -0.1)}


def collect(scene: Scene, end: int, poses=POSES) -> HeatMap:
    heat = HeatMap(poses)
    for t, tracks in enumerate(tracks_of(scene, end)):
        heat.step(float(t), tracks)
    return heat


def cells(heat: HeatMap) -> dict[tuple[int, int], tuple[int, int]]:
    return {(ix, iy): (s, w) for ix, iy, s, w in heat.view()["cells"]}


def test_sitting_only_stays() -> None:
    heat = collect(Scene(person(stand((1.05, 2.05), 0, 9))), 9)
    assert cells(heat) == {(10, 20): (10, 0)}


def test_walking_through_counts_every_cell_once() -> None:
    # 2 m/s from x=0.05 to 6.05 on one row, seen at t=0..3.
    heat = collect(Scene(person(walk([(0.05, 0.05), (6.05, 0.05)], 0, 2.0))), 3)
    got = cells(heat)
    assert set(got) == {(ix, 0) for ix in range(61)}
    assert got[(0, 0)] == (1, 1)  # stood there in the first step
    assert all(w == 1 for w in (v[1] for v in got.values()))
    assert all(s == 0 for k, (s, _w) in got.items() if k != (0, 0))


def test_there_and_back_is_two_walks() -> None:
    scene = Scene(
        person(
            walk([(0.05, 0.05), (6.05, 0.05)], 0, 2.0),
            stand((6.05, 0.05), 4, 9),
            walk([(6.05, 0.05), (0.05, 0.05)], 10, 2.0),
        )
    )
    got = cells(collect(scene, 13))
    assert set(got) == {(ix, 0) for ix in range(61)}
    assert all(w == 2 for _s, w in got.values())


def test_two_people() -> None:
    scene = Scene(
        person(walk([(0.05, 0.05), (4.05, 0.05)], 0, 2.0)),
        person(stand((1.05, 5.05), 0, 4)),
    )
    got = cells(collect(scene, 4))
    assert got[(10, 50)] == (5, 0)
    assert got[(20, 0)][1] == 1
    assert all(y in (0, 50) for _x, y in got)


@pytest.mark.parametrize("missed", [{2}, {2, 3}])
def test_a_walk_goes_on_over_a_short_gap(missed: set[int]) -> None:
    # 1 m/s; the sensor skips a step, which happens all the time.
    scene = Scene(person(walk([(0.05, 0.05), (8.05, 0.05)], 0, 1.0)))
    heat = HeatMap(POSES)
    for t, tracks in enumerate(tracks_of(scene, 8)):
        heat.step(float(t), [] if t in missed else tracks)
    got = cells(heat)
    assert [got.get((ix, 0), (0, 0))[1] for ix in range(1, 81)] == [1] * 80


def test_jump_after_a_gap_draws_no_line() -> None:
    scene = Scene(person(stand((0.05, 0.05), 0, 2), stand((8.05, 0.05), 6, 8)))
    got = cells(collect(scene, 8))
    assert set(got) == {(0, 0), (80, 0)}
    assert got[(0, 0)] == (3, 0)
    assert got[(80, 0)] == (3, 0)


def test_negative_coordinates() -> None:
    heat = collect(Scene(person(stand((-0.05, -0.15), 0, 2))), 2)
    assert cells(heat) == {(-1, -2): (3, 0)}
    heat = collect(Scene(person(walk([(-0.55, -0.05), (-4.55, -0.05)], 0, 2.0))), 2)
    got = cells(heat)
    assert (-6, -1) in got and (-46, -1) in got and (-20, -1) in got


def test_walk_line_has_no_gaps_on_a_diagonal() -> None:
    track = lambda x, y: [Track(1, x, y, frozenset({"a"}))]  # noqa: E731
    heat = HeatMap(POSES)
    heat.step(0.0, track(0.05, 0.05))
    heat.step(1.0, track(1.55, 1.05))
    got = cells(heat)
    ordered = sorted(got)
    assert ordered[0] == (0, 0) and ordered[-1] == (15, 10)
    # Every cell touches another one by an edge.
    for ix, iy in ordered[1:]:
        assert {(ix - 1, iy), (ix, iy - 1)} & set(got)
    assert all(w == 1 for _s, w in (v for k, v in got.items() if k != (0, 0)))


def test_seen_by_counts_to_five_with_its_seconds() -> None:
    # view() gives every cell from 1 s on, with its seconds; the card decides
    # from how many a block is seen.
    scene = Scene(person(stand((1.05, 1.05), 0, 3), sensors=("a", "b")))
    heat = collect(scene, 3)
    assert heat.view()["coverage"] == {"a": [[10, 10, 4]], "b": [[10, 10, 4]]}
    heat = collect(Scene(person(stand((1.05, 1.05), 0, 9), sensors=("a",))), 9)
    assert heat.view()["coverage"] == {"a": [[10, 10, 5]]}
    assert heat.snapshot()["seen"]["a"]["cells"] == {"10,10": 5}


def seen(heat: HeatMap, sensor: str) -> dict[tuple[int, int], int]:
    return {(ix, iy): n for ix, iy, n in heat.view()["coverage"].get(sensor, [])}


def line_steps(sensors_at=lambda t: ("a",), missed=()) -> HeatMap:
    """1 m/s from x=0.05 to 4.05 on one row, one step per second."""
    heat = HeatMap(POSES)
    for t in range(5):
        if t in missed:
            continue
        heat.step(float(t), [Track(1, 0.05 + t, 0.05, frozenset(sensors_at(t)))])
    return heat


def test_seen_by_counts_the_line_between_two_sightings() -> None:
    assert seen(line_steps(), "a") == {(ix, 0): 1 for ix in range(41)}


def test_seen_by_draws_no_line_over_a_missed_second() -> None:
    got = seen(line_steps(missed={2}), "a")
    assert set(got) == {(ix, 0) for ix in range(11)} | {(ix, 0) for ix in range(30, 41)}
    assert all(n == 1 for n in got.values())


def test_seen_by_line_only_for_the_sensor_that_saw_both() -> None:
    # "b" skips the second at t=2; the track goes on with "a".
    heat = line_steps(sensors_at=lambda t: ("a",) if t == 2 else ("a", "b"))
    assert seen(heat, "a") == {(ix, 0): 1 for ix in range(41)}
    assert set(seen(heat, "b")) == (
        {(ix, 0) for ix in range(11)} | {(ix, 0) for ix in range(30, 41)}
    )


def test_seen_by_a_line_needs_consecutive_steps() -> None:
    heat = HeatMap(POSES)
    heat.step(0.0, [Track(1, 0.05, 0.05, frozenset({"a"}))])
    heat.step(2.0, [Track(1, 0.55, 0.05, frozenset({"a"}))])
    assert seen(heat, "a") == {(0, 0): 1, (5, 0): 1}


def test_seen_by_standing_still_counts_one_cell() -> None:
    heat = collect(Scene(person(stand((1.05, 1.05), 0, 2), sensors=("a",))), 2)
    assert seen(heat, "a") == {(10, 10): 3}


def test_stored_snapshot_comes_back_unchanged() -> None:
    # Whatever its seconds are, a stored snapshot is restored as it was.
    snapshot = {
        "cells": {"10,10": [7, 0], "11,10": [0, 2]},
        "seen": {
            "a": {
                "pose": [0.0, 0.0, 0.0, 0.0, 0.0],
                "cells": {"10,10": 5, "11,10": 2},
            }
        },
    }
    heat = HeatMap(POSES, snapshot)
    assert heat.snapshot() == snapshot
    assert heat.view()["coverage"] == {"a": [[10, 10, 5], [11, 10, 2]]}


def test_unknown_sensor_is_ignored() -> None:
    heat = collect(Scene(person(stand((1.05, 1.05), 0, 2), sensors=("zzz",))), 2)
    assert heat.view()["coverage"] == {}


def busy() -> HeatMap:
    scene = Scene(
        person(
            walk([(0.05, 0.05), (4.05, 0.05)], 0, 2.0),
            stand((4.05, 0.05), 3, 12),
            sensors=("a", "b"),
        )
    )
    return collect(scene, 12)


def test_snapshot_restores_to_the_same_view() -> None:
    heat = busy()
    snapshot = json.loads(json.dumps(heat.snapshot()))
    assert HeatMap(POSES, snapshot).view() == heat.view()
    assert HeatMap(POSES, snapshot).snapshot() == heat.snapshot()
    assert heat.view()["coverage"]["a"]


def test_snapshot_has_only_counts() -> None:
    snapshot = busy().snapshot()
    assert set(snapshot) == {"cells", "seen"}
    assert set(snapshot["seen"]) == {"a", "b"}
    for entry in snapshot["seen"].values():
        assert set(entry) == {"pose", "cells"}
        assert len(entry["pose"]) == 5
        assert all(isinstance(n, int) and 1 <= n <= 5 for n in entry["cells"].values())
    for key, value in snapshot["cells"].items():
        assert len(key.split(",")) == 2
        assert len(value) == 2 and all(isinstance(v, int) for v in value)
    # Sorted keys: the order of the visits does not show.
    assert list(snapshot["cells"]) == sorted(
        snapshot["cells"], key=lambda k: tuple(map(int, k.split(",")))
    )


def test_changed_pose_drops_only_that_sensor() -> None:
    heat = busy()
    snapshot = heat.snapshot()
    moved = {**POSES, "a": Pose(0.0, 0.5, 0.0)}
    restored = HeatMap(moved, snapshot)
    assert set(restored.snapshot()["seen"]) == {"b"}
    assert restored.view()["cells"] == heat.view()["cells"]
    assert restored.view()["coverage"]["b"] == heat.view()["coverage"]["b"]


def test_gone_sensor_is_dropped() -> None:
    snapshot = busy().snapshot()
    restored = HeatMap({"a": POSES["a"]}, snapshot)
    assert set(restored.snapshot()["seen"]) == {"a"}


def test_pose_change_while_running_restarts_that_sensor() -> None:
    poses = dict(POSES)
    heat = HeatMap(poses)
    track = [Track(1, 1.05, 1.05, frozenset({"a"}))]
    for t in range(6):
        heat.step(float(t), track)
    assert heat.view()["coverage"]["a"]
    poses["a"] = Pose(1.0, 1.0, 0.0)
    heat.step(6.0, track)
    assert heat.snapshot()["seen"]["a"]["cells"] == {"10,10": 1}


BROKEN: list[Any] = [
    None,
    "text",
    [],
    42,
    {},
    {"cells": None, "seen": None},
    {"cells": [1, 2], "seen": [3]},
    {
        "cells": {
            "x": [1, 1],
            "1,2": [1],
            "3,4": ["a", 1],
            "5,6": [-1, 0],
            "7,8": [True, 1],
        }
    },
    {"seen": {"a": None, "b": {"pose": "x", "cells": {}}}},
    {"seen": {"a": {"pose": [0, 0, 0, 0], "cells": {"1,1": 5}}}},
    {"seen": {"a": {"pose": [0.0, 0.0, 0.0, 0.0, 0.0], "cells": "x"}}},
]


@pytest.mark.parametrize("snapshot", BROKEN)
def test_broken_snapshot_is_ignored(snapshot: Any) -> None:
    heat = HeatMap(POSES, snapshot)
    assert heat.view()["cells"] == []
    assert heat.view()["coverage"].get("b") in (None, [])


def test_broken_part_leaves_the_rest() -> None:
    snapshot = {
        "cells": {"1,2": [3, 4], "bad": [1, 1], "5,6": "x"},
        "seen": {
            "a": {
                "pose": [0.0, 0.0, 0.0, 0.0, 0.0],
                "cells": {"1,1": 9, "2,2": "x", "3,3": 2},
            },
            "b": "broken",
        },
    }
    heat = HeatMap(POSES, snapshot)
    assert heat.view()["cells"] == [[1, 2, 3, 4]]
    assert heat.snapshot()["seen"] == {
        "a": {
            "pose": [0.0, 0.0, 0.0, 0.0, 0.0],
            "cells": {"1,1": 5, "3,3": 2},
        }
    }


def test_cell_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(heatmap, "MAX_CELLS", 2)
    heat = HeatMap(POSES)
    for t, x in enumerate((0.05, 0.15, 0.25, 0.05)):
        heat.step(float(t), [Track(1, x, 0.05, frozenset())])
    assert cells(heat) == {(0, 0): (2, 0), (1, 0): (1, 0)}


# --- A moved sensor (ADR-0007, amendment of 2027-01-01) -----------------------

AWAY = {**POSES, "a": Pose(0.0, 0.5, 0.0)}


def restored(poses: dict[str, Pose]) -> HeatMap:
    return HeatMap(poses, busy().snapshot())


def test_nothing_moved_with_the_same_poses() -> None:
    assert busy().moved is False
    heat = restored(POSES)
    assert heat.moved is False
    assert "moved" not in heat.snapshot()


@pytest.mark.parametrize(
    "pose",
    [
        Pose(0.5, 0.0, 0.0),  # position
        Pose(0.0, -0.5, 0.0),
        Pose(0.0, 0.0, 10.0),  # direction
        Pose(0.0, 0.0, 0.0, 0.05, 0.0),  # correction
        Pose(0.0, 0.0, 0.0, 0.0, -0.05),
    ],
)
def test_a_changed_pose_sets_moved(pose: Pose) -> None:
    heat = restored({**POSES, "a": pose})
    assert heat.moved is True
    assert heat.snapshot()["moved"] is True
    # The cells of that sensor are still dropped, the rest stays.
    assert set(heat.snapshot()["seen"]) == {"b"}
    assert heat.view()["cells"] == busy().view()["cells"]


def test_added_removed_or_unseen_sensors_do_not_set_it() -> None:
    assert restored({**POSES, "c": Pose(9.0, 9.0, 45.0)}).moved is False
    assert restored({"a": POSES["a"]}).moved is False
    assert restored({}).moved is False
    # "b" saw nobody yet: it has no stored pose to differ from.
    only_a = collect(Scene(person(stand((1.05, 1.05), 0, 2), sensors=("a",))), 2)
    assert set(only_a.snapshot()["seen"]) == {"a"}
    moved_b = {**POSES, "b": Pose(1.0, 1.0, 0.0)}
    assert HeatMap(moved_b, only_a.snapshot()).moved is False


def test_moved_while_running() -> None:
    poses = dict(POSES)
    heat = HeatMap(poses)
    track = [Track(1, 1.05, 1.05, frozenset({"a"}))]
    heat.step(0.0, track)
    assert heat.moved is False
    poses["a"] = Pose(1.0, 1.0, 0.0)
    heat.step(1.0, track)
    assert heat.moved is True
    assert heat.snapshot()["moved"] is True


def test_moved_away_and_back_stays_moved() -> None:
    away = restored(AWAY)
    # While away, "a" collects again at its new pose.
    for t in range(3):
        away.step(float(t), [Track(1, 1.05, 1.05, frozenset({"a"}))])
    assert HeatMap(POSES, json.loads(json.dumps(away.snapshot()))).moved is True
    # Also when nothing of it was stored at the new pose.
    assert HeatMap(POSES, restored(AWAY).snapshot()).moved is True


def test_a_new_map_is_not_moved() -> None:
    assert restored(AWAY).moved is True
    assert HeatMap(AWAY).moved is False


@pytest.mark.parametrize("value", [False, None, "true", 1, 1.0, [True], {"a": True}])
def test_a_moved_that_is_not_exactly_true_is_false(value: Any) -> None:
    heat = HeatMap(POSES, {**busy().snapshot(), "moved": value})
    assert heat.moved is False
    assert "moved" not in heat.snapshot()


def test_moved_round_trip() -> None:
    snapshot = restored(AWAY).snapshot()
    assert set(snapshot) == {"cells", "seen", "moved"}
    text = json.loads(json.dumps(snapshot))
    assert HeatMap(AWAY, text).snapshot() == snapshot


@pytest.mark.parametrize(
    "entry",
    [
        None,
        "broken",
        {},
        {"pose": "x", "cells": {"1,1": 5}},
        {"pose": [1.0, 2.0, 3.0, 4.0], "cells": {"1,1": 5}},
        {"pose": [1.0, 2.0, 3.0, 4.0, "x"], "cells": {"1,1": 5}},
        {"pose": [1.0, 2.0, 3.0, 4.0, float("nan")], "cells": {"1,1": 5}},
        {"pose": [True, 0, 0, 0, 0], "cells": {"1,1": 5}},
    ],
)
def test_a_broken_entry_is_no_moved_sensor(entry: Any) -> None:
    heat = HeatMap(POSES, {"cells": {}, "seen": {"a": entry}})
    assert heat.moved is False
    assert heat.snapshot()["seen"] == {}
