"""Replay a recording through the engine (issue #14, ADR-0003).

    python3 scripts/replay.py <file> [--compare]

Prints every change of a place and of the floor. With ``--compare`` it prints
only where the replay differs from what was recorded, and exits with 1 when
it does. Needs no Home Assistant: the engine is loaded on its own.

The replay starts from the counts saved at the start of the recording, not
from the paths that existed then, so its first minute can differ.
"""

from __future__ import annotations

import argparse
import importlib
import json
import sys
from collections.abc import Iterator, Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
COMPONENT = ROOT / "custom_components" / "silly_walks"


def _engine() -> tuple[Any, Any]:
    """`engine` and `engine.recording` without the integration's package.

    The package imports Home Assistant; the engine imports nothing above
    itself (tests/test_engine_boundary.py), so it loads as a package of its own.
    """
    if str(COMPONENT) not in sys.path:
        sys.path.insert(0, str(COMPONENT))
    return (
        importlib.import_module("engine"),
        importlib.import_module("engine.recording"),
    )


def _lines(path: Path) -> Iterator[dict[str, Any]]:
    with path.open(encoding="ascii") as file:
        for number, text in enumerate(file, 1):
            if not text.strip():
                continue
            try:
                yield json.loads(text)
            except json.JSONDecodeError:
                # The last line can be cut short when Home Assistant was killed.
                print(f"line {number} cannot be read, stopping there", file=sys.stderr)
                return


def replay(path: Path) -> Iterator[tuple[float, dict[str, Any], dict[str, Any]]]:
    """(time, recorded changes, replayed changes) for every step of `path`."""
    engine_mod, recording = _engine()
    lines = _lines(path)
    header = next(lines, None)
    if not isinstance(header, dict):
        raise SystemExit(f"{path}: no readable first line, the file is empty or cut")
    if not recording.readable(header.get("format")):
        known = ", ".join(str(f) for f in sorted(recording.FORMATS))
        raise SystemExit(
            f"{path}: unknown format {header.get('format')!r}, this replay reads"
            f" formats {known}"
        )
    if not isinstance(header.get("config"), dict):
        raise SystemExit(f"{path}: the first line has no config")
    engine = engine_mod.Engine(
        recording.config_from_json(header["config"]), header.get("snapshot")
    )
    last = header.get("state")
    for line in lines:
        step = recording.step_from_json(line)
        now = recording.published(
            engine.step(
                step.now,
                step.sightings,
                home=step.home,
                witnesses=step.witnesses,
                offline=step.offline,
                door_closed=step.door_closed,
                waiting=step.waiting,
                held=step.held,
            )
        )
        yield step.now, line.get("changes") or {}, recording.changes(last, now)
        last = now


def _flat(changes: Mapping[str, Any]) -> dict[str, Any]:
    flat = {}
    if "floor" in changes:
        flat["floor"] = changes["floor"]
    for place_id, value in (changes.get("places") or {}).items():
        flat[place_id] = value
    for room_id, value in (changes.get("rooms") or {}).items():
        flat[room_id] = value
    return flat


def _show(value: Mapping[str, Any] | None) -> str:
    if value is None:
        return "no change"
    occupied = {True: "occupied", False: "empty", None: "unknown"}[value["occupied"]]
    return f"{occupied}, {value['count']} people, {value['reason']}"


def _time(t: float) -> str:
    return datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%d %H:%M:%S")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("file", type=Path)
    parser.add_argument(
        "--compare",
        action="store_true",
        help="print only where the replay differs from the recording",
    )
    args = parser.parse_args(argv)

    differences = 0
    for t, recorded, replayed in replay(args.file):
        recorded, replayed = _flat(recorded), _flat(replayed)
        if not args.compare:
            for subject, value in replayed.items():
                print(f"{_time(t)}  {subject}: {_show(value)}")
            continue
        for subject in sorted(recorded.keys() | replayed.keys()):
            if recorded.get(subject) != replayed.get(subject):
                differences += 1
                print(
                    f"{_time(t)}  {subject}: recorded {_show(recorded.get(subject))}"
                    f", replayed {_show(replayed.get(subject))}"
                )
    if args.compare:
        print("no difference" if not differences else f"{differences} differences")
    return 1 if differences else 0


if __name__ == "__main__":
    sys.exit(main())
