"""docs/engine.md, section 3: points to paths."""

from __future__ import annotations

import ast
from pathlib import Path

from custom_components.presence_paths.engine.fusion import FusedPoint
from custom_components.presence_paths.engine.tracks import Tracker

ENGINE = Path(__file__).resolve().parent.parent / (
    "custom_components/presence_paths/engine"
)


def _p(x: float, y: float, *sensors: str) -> FusedPoint:
    return FusedPoint(x, y, frozenset(sensors or ("a",)))


def test_two_people_crossing_keep_their_ids() -> None:
    tracker = Tracker()
    ids: list[tuple[int, int]] = []
    for t in range(11):
        # Alex walks right on y=0, Sam walks left on y=1.5, 1 m/s each.
        alex = _p(-5.0 + t, 0.0)
        sam = _p(5.0 - t, 1.5)
        tracks = tracker.step(float(t), [alex, sam])
        by_pos = {(round(tr.x, 3), round(tr.y, 3)): tr.id for tr in tracks}
        ids.append((by_pos[(alex.x, alex.y)], by_pos[(sam.x, sam.y)]))
    assert len(set(ids)) == 1
    assert ids[0][0] != ids[0][1]


def test_gap_of_five_seconds_keeps_the_track() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    [again] = tracker.step(5.0, [_p(0.5, 0.0)])
    assert again.id == first.id
    assert again.continues is None


def test_gap_of_seven_seconds_continues_the_old_track() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    [again] = tracker.step(7.0, [_p(0.5, 0.0)])
    assert again.continues == first.id
    assert again.id == first.id
    # The continuation is a live track from now on.
    [later] = tracker.step(8.0, [_p(0.8, 0.0)])
    assert later.id == first.id


def test_no_continuation_after_more_than_eight_seconds() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    [again] = tracker.step(9.0, [_p(0.5, 0.0)])
    assert again.continues is None
    assert again.id != first.id


def test_continuation_at_eight_seconds() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    [again] = tracker.step(8.0, [_p(0.5, 0.0)])
    assert again.continues == first.id


def test_no_continuation_from_one_and_a_half_metres() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    [again] = tracker.step(7.0, [_p(1.5, 0.0)])
    assert again.continues is None
    assert again.id != first.id


def test_no_continuation_from_a_track_seen_in_the_same_step() -> None:
    tracker = Tracker()
    [first] = tracker.step(0.0, [_p(0.0, 0.0)])
    tracks = tracker.step(1.0, [_p(0.2, 0.0), _p(1.2, 0.0)])
    # The old track takes the near point, so the far one cannot continue it.
    assert [t.continues for t in tracks] == [None, None]
    assert tracks[0].id == first.id
    assert tracks[1].id != first.id


def test_nearest_old_track_is_continued() -> None:
    tracker = Tracker()
    near, far = tracker.step(0.0, [_p(0.0, 0.0), _p(2.0, 0.0)])
    [again] = tracker.step(7.0, [_p(0.6, 0.0)])
    assert again.continues == near.id


def test_track_reports_its_sensors() -> None:
    tracker = Tracker()
    [track] = tracker.step(0.0, [_p(0.0, 0.0, "a", "b")])
    assert track.sensors == {"a", "b"}


def test_no_clock_in_the_engine() -> None:
    for path in sorted(ENGINE.rglob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [node.module or ""]
            else:
                continue
            for name in names:
                assert name.split(".")[0] not in {"time", "datetime"}, path.name
