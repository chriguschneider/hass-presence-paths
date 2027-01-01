"""Heat map collected from the tracks (docs/engine.md, "Heat map", ADR-0007).

Per cell: how long somebody stayed, how often somebody walked through, which
sensors saw somebody. No other rule reads it. No time, no track id and no
order is kept in what `snapshot()` returns.

`moved` says that a sensor's stored pose differed from its configured one:
part of the map was collected with the old pose. Only a new map forgets it;
when the sensor was moved is not kept (ADR-0007, amendment of 2027-01-01).
"""

from __future__ import annotations

import math
from collections import deque
from collections.abc import Iterable, Mapping
from typing import Any

from .geometry import Pose
from .tracks import Track

CELL_M = 0.1
MAX_CELLS = 50_000
WALK_WINDOW_S = 3.0
WALK_DISTANCE_M = 1.0
WALK_END_S = 3.0
GAP_S = 3.0
SEEN_MAX_S = 5
# A sensor's line runs only between sightings of consecutive steps (1 s
# apart); the margin is for the timer's jitter, and a skipped step (2 s)
# stays without a line: a second in which the sensor saw nobody proves nothing.
SEEN_LINE_S = 1.5

Cell = tuple[int, int]
_PoseKey = tuple[float, float, float, float, float]


class _Walker:
    """What is remembered of one live track; never stored."""

    def __init__(self) -> None:
        self.history: deque[tuple[float, float, float]] = deque()
        self.last: Cell | None = None
        self.last_walk: float | None = None
        self.walked: set[Cell] = set()
        self.seen_by: dict[str, tuple[float, Cell]] = {}


class HeatMap:
    """Collects stay, walks and sensor coverage, one `step` per second."""

    def __init__(
        self,
        poses: Mapping[str, Pose],
        snapshot: Mapping[str, Any] | None = None,
    ) -> None:
        self._poses = poses
        self._cells: dict[Cell, list[int]] = {}
        self._seen: dict[str, tuple[_PoseKey, dict[Cell, int]]] = {}
        self._walkers: dict[int, _Walker] = {}
        self._moved = False
        if snapshot is not None:
            self._restore(snapshot)

    def step(self, now: float, tracks: Iterable[Track]) -> None:
        """Add the tracks of one step."""
        tracks = list(tracks)
        # A sensor often skips a second; the walk goes on over a short gap.
        self._walkers = {
            tid: walker
            for tid, walker in self._walkers.items()
            if now - walker.history[-1][0] <= GAP_S
        }

        for track in tracks:
            walker = self._walkers.setdefault(track.id, _Walker())
            cell = _cell(track.x, track.y)
            walker.history.append((now, track.x, track.y))
            while walker.history[0][0] < now - WALK_WINDOW_S:
                walker.history.popleft()
            _, ox, oy = walker.history[0]

            if math.hypot(track.x - ox, track.y - oy) >= WALK_DISTANCE_M:
                walker.last_walk = now
                line = [cell] if walker.last is None else _line(walker.last, cell)
                for c in line:
                    if c not in walker.walked:
                        walker.walked.add(c)
                        self._count(c, 1)
            else:
                self._count(cell, 0)
                last = walker.last_walk
                if last is not None and now - last >= WALK_END_S:
                    walker.walked.clear()
                    walker.last_walk = None
            walker.last = cell
            for sensor in track.sensors:
                before = walker.seen_by.get(sensor)
                if before is not None and now - before[0] <= SEEN_LINE_S:
                    # The first cell was counted in the step before.
                    seen = _line(before[1], cell)[1:] or [cell]
                else:
                    seen = [cell]
                walker.seen_by[sensor] = (now, cell)
                self._see(sensor, seen)

    @property
    def moved(self) -> bool:
        """Whether a sensor was moved since the map started."""
        return self._moved

    @property
    def cell_count(self) -> int:
        """How many cells hold a stay or a walk."""
        return len(self._cells)

    def snapshot(self) -> dict[str, Any]:
        """Plain JSON types, keys sorted so that no order is kept."""
        snapshot: dict[str, Any] = {
            "cells": {_key(c): list(v) for c, v in sorted(self._cells.items())},
            "seen": {
                sensor: {
                    "pose": list(pose),
                    "cells": {_key(c): n for c, n in sorted(cells.items())},
                }
                for sensor, (pose, cells) in sorted(self._seen.items())
            },
        }
        if self._moved:
            snapshot["moved"] = True
        return snapshot

    def view(self) -> dict[str, Any]:
        """What the card draws."""
        return {
            "cell_m": CELL_M,
            "cells": [
                [ix, iy, v[0], v[1]] for (ix, iy), v in sorted(self._cells.items())
            ],
            "coverage": {
                sensor: [[ix, iy, n] for (ix, iy), n in sorted(cells.items())]
                for sensor, (_pose, cells) in sorted(self._seen.items())
            },
        }

    def _count(self, cell: Cell, walks: int) -> None:
        entry = self._cells.get(cell)
        if entry is None:
            if len(self._cells) >= MAX_CELLS:
                return
            entry = self._cells[cell] = [0, 0]
        if walks:
            entry[1] += 1
        else:
            entry[0] += 1

    def _see(self, sensor: str, seen: Iterable[Cell]) -> None:
        pose = self._poses.get(sensor)
        if pose is None:
            return
        key = _pose_key(pose)
        stored = self._seen.get(sensor)
        if stored is not None and stored[0] != key:
            self._moved = True
        if stored is None or stored[0] != key:
            stored = self._seen[sensor] = (key, {})
        cells = stored[1]
        for cell in seen:
            n = cells.get(cell)
            if n is None:
                if len(cells) >= MAX_CELLS:
                    continue
                n = 0
            if n < SEEN_MAX_S:
                cells[cell] = n + 1

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        if not isinstance(snapshot, Mapping):
            return
        # Only exactly true: anything else is no flag.
        self._moved = snapshot.get("moved") is True
        cells = snapshot.get("cells")
        if isinstance(cells, Mapping):
            for key, value in cells.items():
                cell = _parse_key(key)
                if cell is None or len(self._cells) >= MAX_CELLS:
                    continue
                if (
                    isinstance(value, list | tuple)
                    and len(value) == 2
                    and all(_is_count(v) for v in value)
                ):
                    self._cells[cell] = [value[0], value[1]]
        seen = snapshot.get("seen")
        if isinstance(seen, Mapping):
            for sensor, entry in seen.items():
                restored = self._restore_sensor(sensor, entry)
                if restored is not None:
                    self._seen[sensor] = restored

    def _restore_sensor(
        self, sensor: Any, entry: Any
    ) -> tuple[_PoseKey, dict[Cell, int]] | None:
        pose = self._poses.get(sensor) if isinstance(sensor, str) else None
        if pose is None or not isinstance(entry, Mapping):
            return None
        stored = entry.get("pose")
        if (
            not isinstance(stored, list | tuple)
            or len(stored) != 5
            or not all(_is_number(v) for v in stored)
        ):
            # A broken entry says nothing about where the sensor was.
            return None
        if tuple(float(v) for v in stored) != _pose_key(pose):
            # Its cells belong to the old pose and are dropped; the stay and
            # the walks it helped to collect are not.
            self._moved = True
            return None
        raw = entry.get("cells")
        cells: dict[Cell, int] = {}
        if isinstance(raw, Mapping):
            for key, n in raw.items():
                cell = _parse_key(key)
                if cell is None or not _is_count(n) or len(cells) >= MAX_CELLS:
                    continue
                if n > 0:
                    cells[cell] = min(n, SEEN_MAX_S)
        return _pose_key(pose), cells


def _cell(x: float, y: float) -> Cell:
    return math.floor(x / CELL_M), math.floor(y / CELL_M)


def _pose_key(pose: Pose) -> _PoseKey:
    return (
        float(pose.x),
        float(pose.y),
        float(pose.heading),
        float(pose.dx),
        float(pose.dy),
    )


def _key(cell: Cell) -> str:
    return f"{cell[0]},{cell[1]}"


def _parse_key(key: Any) -> Cell | None:
    if not isinstance(key, str):
        return None
    ix, sep, iy = key.partition(",")
    if not sep:
        return None
    try:
        return int(ix), int(iy)
    except ValueError:
        return None


def _is_number(value: Any) -> bool:
    return (
        isinstance(value, int | float)
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _is_count(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def _line(a: Cell, b: Cell) -> list[Cell]:
    """Cells from `a` to `b`, each once, every one touching the last by an edge."""
    (x, y), (x1, y1) = a, b
    nx, ny = abs(x1 - x), abs(y1 - y)
    sx = 1 if x1 > x else -1
    sy = 1 if y1 > y else -1
    cells = [(x, y)]
    i = j = 0
    while i < nx or j < ny:
        if i >= nx:
            step_x = False
        elif j >= ny:
            step_x = True
        else:
            step_x = (1 + 2 * i) * ny <= (1 + 2 * j) * nx
        if step_x:
            x += sx
            i += 1
        else:
            y += sy
            j += 1
        cells.append((x, y))
    return cells
