"""Limits of docs/engine.md, sections 2 and 3, seen through `Engine.step`.

Found by changing one constant at a time (issue #39): every case sits just
inside or just outside a limit. Both sensors look along `+x` from the origin,
so sensor and plan coordinates convert exactly and a distance of 1.0 m stays
1.0 m. Every scene is synthetic (tests/scenes.py).
"""

from __future__ import annotations

import pytest

from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Pose, Sensor

from .scenes import Scene, person, run_engine, stand, steps

POSES = {"a": Pose(0.0, 0.0, 0.0), "b": Pose(0.0, 0.0, 0.0)}


def _engine() -> Engine:
    return Engine(
        FloorConfig(sensors={sid: Sensor(pose) for sid, pose in POSES.items()})
    )


@pytest.mark.parametrize(
    ("apart", "people"),
    [(0.5, 1), (0.9, 1), (1.0, 2), (1.1, 2)],
)
def test_two_sensors_fuse_below_one_metre(apart: float, people: int) -> None:
    """The same person, seen `apart` metres apart by two sensors."""
    alex = person(stand((5.0, 5.0), 0, 0), sensors=("a", "b"))
    states = run_engine(
        _engine(), steps(Scene(alex), 0, POSES, bias={"b": (apart, 0.0)})
    )
    assert len(states[0].tracks) == people


@pytest.mark.parametrize(
    ("gap_s", "jump", "joins"),
    [
        # 1.0 m + 1.2 m/s * dt, dt at most 3 s: 2.2 m after 1 s, 4.6 m from 3 s.
        (1, 2.1, True),
        (1, 2.3, False),
        (3, 4.5, True),
        (3, 4.7, False),
        (5, 4.5, True),
        (5, 4.7, False),
    ],
)
def test_a_point_joins_a_track_within_the_speed_limit(
    gap_s: int, jump: float, joins: bool
) -> None:
    alex = person(stand((0.0, 0.0), 0, 0), stand((jump, 0.0), gap_s, gap_s))
    states = run_engine(_engine(), steps(Scene(alex), gap_s, POSES))
    [first] = states[0].tracks
    [again] = states[gap_s].tracks
    assert (again.id == first.id) is joins
    # Too far to continue it either.
    assert again.continues is None
