"""Sightings of one step to points (docs/engine.md, section 2)."""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass

from .geometry import Sighting

FUSE_M = 1.0


@dataclass(frozen=True)
class FusedPoint:
    """One person on the plan and the sensors that saw them."""

    x: float
    y: float
    sensors: frozenset[str]


def fuse(sightings: Iterable[Sighting], fuse_m: float = FUSE_M) -> list[FusedPoint]:
    """Merge sightings of different sensors less than `fuse_m` apart.

    Each sighting is compared with the current mean of a group, and joins the
    nearest group that has no sighting of its sensor yet.
    """
    groups: list[list[Sighting]] = []
    for sighting in sorted(sightings, key=lambda s: (s.sensor, s.x, s.y)):
        best: list[Sighting] | None = None
        best_d = fuse_m
        for group in groups:
            if any(member.sensor == sighting.sensor for member in group):
                continue
            mx, my = _mean(group)
            d = math.hypot(sighting.x - mx, sighting.y - my)
            if d < best_d:
                best, best_d = group, d
        if best is None:
            groups.append([sighting])
        else:
            best.append(sighting)
    points = []
    for group in groups:
        mx, my = _mean(group)
        points.append(FusedPoint(mx, my, frozenset(s.sensor for s in group)))
    return points


def _mean(group: list[Sighting]) -> tuple[float, float]:
    n = len(group)
    return sum(s.x for s in group) / n, sum(s.y for s in group) / n
