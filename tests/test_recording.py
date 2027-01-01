"""Recording a scene on request, and replaying it (issue #14).

The plan is that of ``test_coordinator.py``: Alex sits at a desk in a study
and walks away. Subentry ids differ from the names here, so a name in the
file is easy to find.
"""

from __future__ import annotations

import asyncio
import json
import os
import stat
import threading
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
import voluptuous as vol
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import Context, HomeAssistant
from homeassistant.exceptions import ServiceValidationError, Unauthorized
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks import coordinator as coordinator_mod
from custom_components.silly_walks import recorder
from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_DOOR,
    CONF_HEADING,
    CONF_PEOPLE,
    CONF_SENSORS,
    CONF_WITNESSES,
    DOMAIN,
)
from custom_components.silly_walks.coordinator import (
    IntegrationCoordinator,
    recording_full_issue,
)
from custom_components.silly_walks.engine import Engine, Step
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor, Sighting
from custom_components.silly_walks.engine.places import PlaceConfig
from custom_components.silly_walks.engine.recording import (
    FORMAT,
    FORMATS,
    changes,
    config_from_json,
    config_to_json,
    format_of,
    published,
    step_from_json,
    step_to_json,
)
from custom_components.silly_walks.engine.rooms import RoomConfig
from scripts import replay

from .conftest import FakeUpstream
from .test_coordinator import AT_DESK, AWAY, _box, _run, _setup
from .test_model import floor, place, sensor

SENSOR_ID = "01JSENSOR0000000000000000A"
PLACE_ID = "01JPLACE00000000000000000B"
HOST = "192.0.2.10"  # tests/test_model.py, TEST-NET-1
RECORDING = "sensor.top_floor_recording"
WITNESS = "binary_sensor.pc_in_use"
DOOR = "binary_sensor.front_door"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """Recordings go to a fresh config folder, not the shared test one."""
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _entry(hass: HomeAssistant) -> MockConfigEntry:
    hass.states.async_set("person.alex", "home")
    hass.states.async_set(WITNESS, "off")
    hass.states.async_set(DOOR, "off")
    return floor(
        hass,
        sensor(SENSOR_ID, "Study", **{CONF_HEADING: 90.0}),
        place(
            PLACE_ID,
            "Desk",
            **{
                CONF_BOX: _box(1.0, 2.0, 2.0, 3.0),
                CONF_SENSORS: [SENSOR_ID],
                CONF_WITNESSES: [WITNESS],
            },
        ),
        **{CONF_PEOPLE: ["person.alex"], CONF_DOOR: DOOR},
    )


async def _start(
    hass: HomeAssistant, entry: MockConfigEntry, context: Context | None = None, **data
) -> None:
    await hass.services.async_call(
        DOMAIN,
        "start_recording",
        {"floor": entry.entry_id, **data},
        blocking=True,
        context=context,
    )
    await hass.async_block_till_done()


async def _stop(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    await hass.services.async_call(
        DOMAIN, "stop_recording", {"floor": entry.entry_id}, blocking=True
    )
    await hass.async_block_till_done()


def _file(coordinator: IntegrationCoordinator, config_dir: Path) -> Path:
    files = list((config_dir / DOMAIN / "recordings").glob("*.jsonl"))
    assert len(files) == 1
    return files[0]


def _lines(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text().splitlines()]


async def _scene(hass: HomeAssistant, freezer: FrozenDateTimeFactory, upstream) -> None:
    """Alex sits at the desk, then walks away."""
    await _run(hass, freezer, 8, upstream, AT_DESK)
    await _run(hass, freezer, 30, upstream, AWAY)


async def test_start_record_stop(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    assert hass.states.get(RECORDING).state == "off"
    assert hass.states.get(RECORDING).attributes["ends"] is None
    assert not (config_dir / DOMAIN).exists()

    await _start(hass, entry, duration={"minutes": 10})
    state = hass.states.get(RECORDING)
    assert state.state == "on"
    assert state.attributes["ends"] is not None

    await _scene(hass, freezer, mock_upstream)
    await _stop(hass, entry)
    assert coordinator.recording is None
    assert hass.states.get(RECORDING).state == "off"

    lines = _lines(_file(coordinator, config_dir))
    header, steps = lines[0], lines[1:]
    assert header["format"] == 1
    assert set(header["config"]["sensors"]) == {SENSOR_ID}
    assert [p["id"] for p in header["config"]["places"]] == [PLACE_ID]
    assert len(steps) == 38
    assert steps[0]["sightings"] == [[SENSOR_ID, *AT_DESK]]
    assert steps[0]["home"] == 1
    assert steps[0]["witnesses"] == []
    assert steps[0]["offline"] == []
    assert steps[0]["door"] is True
    changed = [
        s["changes"]["places"][PLACE_ID]
        for s in steps
        if "places" in s.get("changes", {})
    ]
    assert [(c["occupied"], c["reason"]) for c in changed] == [
        (True, "seen"),
        (False, "path_out"),
    ]

    # Stopping again does nothing.
    await _stop(hass, entry)


async def test_no_host_device_id_or_name_in_the_file(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _scene(hass, freezer, mock_upstream)
    await _stop(hass, entry)

    raw = _file(coordinator, config_dir).read_text()
    assert HOST not in raw
    lowered = raw.lower()
    # A sensor's device id is shellypresence-<mac> (docs/upstream.md).
    assert "shellypresence" not in lowered
    for name in ("top floor", "study", "desk", "alex", WITNESS, DOOR, "person."):
        assert name not in lowered


async def test_ends_by_time(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry, duration={"minutes": 1})
    await _run(hass, freezer, 59)
    assert coordinator.recording is not None

    await _run(hass, freezer, 5)
    assert coordinator.recording is None
    assert hass.states.get(RECORDING).state == "off"
    lines = _lines(_file(coordinator, config_dir))
    assert lines[-1]["t"] >= lines[0]["until"]
    assert len(lines) == 1 + 60


async def test_ends_by_restart(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _run(hass, freezer, 5, mock_upstream, AT_DESK)

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert coordinator.recording is None
    assert entry.runtime_data.coordinator.recording is None
    assert hass.states.get(RECORDING).state == "off"
    # Every step until the restart was written.
    assert len(_lines(_file(coordinator, config_dir))) == 1 + 5


async def test_ends_when_home_assistant_stops(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _run(hass, freezer, 5, mock_upstream, AT_DESK)

    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    assert coordinator.recording is None
    # Every step until the stop was written.
    assert len(_lines(_file(coordinator, config_dir))) == 1 + 5


async def test_the_newest_message_of_a_second_counts(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    # Two messages of the same person before the next step.
    mock_upstream["Study"].feed((1, *AWAY))
    mock_upstream["Study"].feed((1, *AT_DESK))
    await _run(hass, freezer, 1)
    await _stop(hass, entry)

    steps = _lines(_file(coordinator, config_dir))[1:]
    assert [s["sightings"] for s in steps] == [[[SENSOR_ID, *AT_DESK]]]


async def test_stops_at_the_size_limit(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    with patch.object(coordinator_mod, "MAX_BYTES", 4000):
        await _start(hass, entry)
    await _run(hass, freezer, 60, mock_upstream, AT_DESK)

    assert coordinator.recording is None
    assert hass.states.get(RECORDING).state == "off"
    path = _file(coordinator, config_dir)
    assert 3000 < path.stat().st_size <= 4000
    issue = ir.async_get(hass).async_get_issue(
        DOMAIN, recording_full_issue(entry.entry_id)
    )
    assert issue is not None
    assert issue.translation_placeholders == {"floor": "Top floor", "size": "0.004 MB"}

    # A reload keeps the issue, a new recording clears it.
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    registry = ir.async_get(hass)
    assert registry.async_get_issue(DOMAIN, recording_full_issue(entry.entry_id))
    freezer.tick(timedelta(seconds=1))
    await _start(hass, entry)
    assert not registry.async_get_issue(DOMAIN, recording_full_issue(entry.entry_id))
    await _stop(hass, entry)


async def test_non_admin_is_refused(
    hass: HomeAssistant, hass_read_only_user, mock_upstream: FakeUpstream
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    context = Context(user_id=hass_read_only_user.id)
    with pytest.raises(Unauthorized):
        await _start(hass, entry, context)
    with pytest.raises(Unauthorized):
        await hass.services.async_call(
            DOMAIN,
            "stop_recording",
            {"floor": entry.entry_id},
            blocking=True,
            context=context,
        )
    assert coordinator.recording is None


@pytest.mark.parametrize(
    "duration", [{"seconds": 59}, {"hours": 24, "seconds": 1}, {"hours": -1}]
)
async def test_duration_is_checked(
    hass: HomeAssistant, mock_upstream: FakeUpstream, duration: dict[str, int]
) -> None:
    entry = _entry(hass)
    await _setup(hass, entry)
    with pytest.raises(vol.Invalid):
        await _start(hass, entry, duration=duration)


async def test_default_duration_is_one_hour(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    recording = coordinator.recording
    assert recording is not None
    header = _lines(recording.path)[0]
    assert header["until"] - header["start"] == 3600
    await _stop(hass, entry)


async def test_wrong_floor_and_second_start(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = _entry(hass)
    await _setup(hass, entry)
    other = MockConfigEntry(domain="sun", title="Sun")
    other.add_to_hass(hass)
    with pytest.raises(ServiceValidationError) as err:
        await _start(hass, other)
    assert err.value.translation_key == "unknown_floor"

    await _start(hass, entry)
    with pytest.raises(ServiceValidationError) as err:
        await _start(hass, entry)
    assert err.value.translation_key == "already_recording"
    await _stop(hass, entry)

    assert await hass.config_entries.async_unload(entry.entry_id)
    with pytest.raises(ServiceValidationError) as err:
        await _start(hass, entry)
    assert err.value.translation_key == "floor_not_loaded"


async def test_files_are_written_in_the_executor(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    loop_thread = threading.get_ident()
    threads: list[int] = []
    create, append = recorder._create, recorder._append

    def spy(func):
        def wrapper(*args):
            threads.append(threading.get_ident())
            return func(*args)

        return wrapper

    entry = _entry(hass)
    await _setup(hass, entry)
    with (
        patch.object(recorder, "_create", spy(create)),
        patch.object(recorder, "_append", spy(append)),
    ):
        await _start(hass, entry)
        await _run(hass, freezer, 5, mock_upstream, AT_DESK)
        await _stop(hass, entry)
    assert threads
    assert loop_thread not in threads


async def test_replay_shows_no_difference(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _scene(hass, freezer, mock_upstream)
    # Alex comes back while the witness is on, then the door opens.
    hass.states.async_set(WITNESS, "on")
    await _run(hass, freezer, 10, mock_upstream, AT_DESK)
    await _run(hass, freezer, 30)
    hass.states.async_set(DOOR, "on")
    await _run(hass, freezer, 5)
    await _stop(hass, entry)
    path = _file(coordinator, config_dir)

    assert replay.main([str(path), "--compare"]) == 0
    assert capsys.readouterr().out.strip() == "no difference"

    assert replay.main([str(path)]) == 0
    printed = capsys.readouterr().out
    assert f"{PLACE_ID}: occupied, 1 people, seen" in printed
    assert f"{PLACE_ID}: empty, 0 people, path_out" in printed
    assert "floor: " in printed


async def test_replay_right_after_a_reload_shows_no_difference(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    entry = _entry(hass)
    await _setup(hass, entry)
    await _scene(hass, freezer, mock_upstream)
    assert entry.runtime_data.coordinator.data["places"][PLACE_ID]["occupied"] is False

    # The sensor does not answer after the reload; the recording starts at once.
    mock_upstream.connect_on_start = False
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    coordinator = entry.runtime_data.coordinator
    await _start(hass, entry)
    await _run(hass, freezer, 20)
    assert coordinator.data["places"][PLACE_ID]["occupied"] is None
    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 2)
    assert coordinator.data["places"][PLACE_ID]["occupied"] is False
    await _scene(hass, freezer, mock_upstream)
    await _stop(hass, entry)
    path = _file(coordinator, config_dir)

    lines = _lines(path)
    assert lines[0]["state"]["places"][PLACE_ID]["occupied"] is None
    assert lines[1]["waiting"] == [SENSOR_ID]
    assert "waiting" not in lines[-1]
    assert replay.main([str(path), "--compare"]) == 0
    assert capsys.readouterr().out.strip() == "no difference"


async def test_replay_finds_a_difference(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _scene(hass, freezer, mock_upstream)
    await _stop(hass, entry)
    path = _file(coordinator, config_dir)

    # The same steps with a longer stay before a place counts someone.
    lines = _lines(path)
    lines[0]["config"]["places"][0]["enter_s"] = 9
    lines[0]["config"]["places"][0]["enter_window_s"] = 10
    path.write_text("".join(json.dumps(line) + "\n" for line in lines))

    assert replay.main([str(path), "--compare"]) == 1
    out = capsys.readouterr().out
    assert f"{PLACE_ID}: recorded occupied, 1 people, seen, replayed" in out
    assert out.strip().endswith("differences")


async def test_a_write_failure_ends_the_recording(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    recording = coordinator.recording
    assert recording is not None

    with patch.object(recorder, "_append", side_effect=OSError("disk full")):
        await _run(hass, freezer, 3, mock_upstream, AT_DESK)
        assert recording.failed
        # The next step notices and ends the recording.
        await _run(hass, freezer, 2, mock_upstream, AT_DESK)

    assert coordinator.recording is None
    assert hass.states.get(RECORDING).state == "off"
    assert "cannot be written" in caplog.text
    assert "disk full" in caplog.text
    # Nothing but the header was written, and later steps are not queued.
    assert len(_lines(_file(coordinator, config_dir))) == 1


async def _recorded(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    upstream: FakeUpstream,
    config_dir: Path,
) -> tuple[Path, list[str]]:
    entry = _entry(hass)
    coordinator = await _setup(hass, entry)
    await _start(hass, entry)
    await _scene(hass, freezer, upstream)
    await _stop(hass, entry)
    path = _file(coordinator, config_dir)
    return path, path.read_text().splitlines(keepends=True)


async def test_replay_of_an_empty_file(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    path, _lines_ = await _recorded(hass, freezer, mock_upstream, config_dir)
    path.write_text("")
    with pytest.raises(SystemExit) as err:
        replay.main([str(path)])
    assert "empty or cut" in str(err.value)


async def test_replay_of_a_cut_header(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    path, lines = await _recorded(hass, freezer, mock_upstream, config_dir)
    path.write_text(lines[0][: len(lines[0]) // 2])
    with pytest.raises(SystemExit) as err:
        replay.main([str(path), "--compare"])
    assert "empty or cut" in str(err.value)


async def test_replay_of_a_header_without_config(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
) -> None:
    path, lines = await _recorded(hass, freezer, mock_upstream, config_dir)
    header = json.loads(lines[0])
    del header["config"]
    path.write_text(json.dumps(header) + "\n" + "".join(lines[1:]))
    with pytest.raises(SystemExit) as err:
        replay.main([str(path)])
    assert "no config" in str(err.value)


async def test_replay_skips_a_cut_last_line(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    config_dir: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    path, lines = await _recorded(hass, freezer, mock_upstream, config_dir)
    path.write_text("".join(lines[:-1]) + lines[-1][: len(lines[-1]) // 2])
    assert replay.main([str(path), "--compare"]) == 0
    captured = capsys.readouterr()
    assert captured.out.strip() == "no difference"
    assert f"line {len(lines)} cannot be read" in captured.err


def test_published_and_changes_know_rooms_only_when_there_are_some() -> None:
    plain = Engine(FloorConfig()).step(0.0, ())
    assert set(published(plain)) == {"floor", "places"}

    cfg = FloorConfig(rooms=(RoomConfig("study", (Box(0.0, 0.0, 4.0, 4.0),)),))
    first = published(Engine(cfg).step(0.0, ()))
    assert set(first["rooms"]) == {"study"}
    assert changes(first, first) == {}
    assert changes(None, first)["rooms"] == first["rooms"]
    other = {**first, "rooms": {"study": {**first["rooms"]["study"], "count": 3}}}
    assert changes(first, other) == {"rooms": other["rooms"]}


ROOMS = FloorConfig(
    sensors={"a": Sensor(Pose(0.0, 0.0, 90.0), (), frozenset({"study", "hall"}))},
    places=(
        PlaceConfig(
            id="desk", box=Box(0.0, 0.0, 2.0, 2.0), exit_after_s=900.0, room="study"
        ),
    ),
    rooms=(
        RoomConfig("study", (Box(0.0, 0.0, 4.0, 4.0),), frozenset({"a"})),
        RoomConfig("hall", (Box(4.0, 0.0, 8.0, 4.0),), frozenset({"a"})),
    ),
)
NO_ROOMS = FloorConfig(
    sensors={"a": Sensor(Pose(0.0, 0.0, 90.0))},
    places=(PlaceConfig(id="desk", box=Box(0.0, 0.0, 2.0, 2.0), exit_after_s=900.0),),
)


def _write_scene(
    path: Path,
    config: FloorConfig,
    fmt: Any,
    held: frozenset[str] = frozenset(),
) -> None:
    """Alex sits at the desk, walks into the hall and is gone, with `fmt`.

    `held` are the rooms a signal holds in every step.
    """
    path_x = [1.0] * 30 + [2.0, 3.0, 4.0, 5.0] + [6.0] * 20 + [None] * 330
    engine = Engine(config)
    header: dict[str, Any] = {
        "config": config_to_json(config),
        "snapshot": engine.snapshot(),
        "state": None,
    }
    if fmt is not None:
        header["format"] = fmt
    lines, last = [header], None
    for t, x in enumerate(path_x):
        seen = () if x is None else (Sighting("a", x, 1.0),)
        step = Step(1767225600.0 + t, seen, held=held)
        now = published(engine.step(step.now, step.sightings, held=step.held))
        line = step_to_json(step)
        if diff := changes(last, now):
            line["changes"] = diff
        lines.append(line)
        last = now
    path.write_text("".join(json.dumps(line) + "\n" for line in lines))


@pytest.mark.parametrize("fmt", [1, 2])
def test_a_recording_with_rooms_replays_without_a_difference(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], fmt: int
) -> None:
    """A file with rooms replays the rooms, with format 2 and with format 1.

    Format 1 with rooms was written between rooms and format 2 (ADR-0006,
    amendment 2027-01-01); the number does not change how a file is read.
    """
    path = tmp_path / "rooms.jsonl"
    _write_scene(path, ROOMS, fmt)

    assert replay.main([str(path), "--compare"]) == 0
    assert capsys.readouterr().out.strip() == "no difference"
    assert replay.main([str(path)]) == 0
    printed = capsys.readouterr().out
    assert "study: occupied, 1 people, place" in printed
    assert "study: empty, 0 people" in printed
    assert "hall: occupied, 1 people, recent" in printed
    assert "hall: empty, 0 people, timeout" in printed


def test_a_recording_with_held_rooms_replays_without_a_difference(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "held.jsonl"
    _write_scene(path, ROOMS, 2, frozenset({"hall"}))
    assert '"held": ["hall"]' in path.read_text()

    assert replay.main([str(path), "--compare"]) == 0
    assert capsys.readouterr().out.strip() == "no difference"
    assert replay.main([str(path)]) == 0
    assert "hall: occupied, 1 people, witness" in capsys.readouterr().out

    # Without `held` no line has the key, as before.
    plain = tmp_path / "plain.jsonl"
    _write_scene(plain, ROOMS, 2)
    assert '"held"' not in plain.read_text()


def test_a_recording_without_rooms_in_format_1_replays(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / "plain.jsonl"
    _write_scene(path, NO_ROOMS, 1)
    assert replay.main([str(path), "--compare"]) == 0
    assert capsys.readouterr().out.strip() == "no difference"


@pytest.mark.parametrize("fmt", [3, 0, None, "2", True, 2.0])
def test_replay_refuses_an_unknown_format(tmp_path: Path, fmt: Any) -> None:
    path = tmp_path / "unknown.jsonl"
    _write_scene(path, ROOMS, fmt)
    with pytest.raises(SystemExit) as err:
        replay.main([str(path), "--compare"])
    message = str(err.value)
    assert f"unknown format {fmt!r}" in message
    assert "reads formats 1, 2" in message


def test_the_format_follows_the_rooms() -> None:
    assert format_of(ROOMS) == 2
    assert format_of(NO_ROOMS) == 1
    assert FORMAT == max(FORMATS)


def _state(t: float) -> Any:
    return Engine(FloorConfig()).step(t, ())


async def _recording(
    hass: HomeAssistant, config: FloorConfig = NO_ROOMS
) -> recorder.Recording:
    return await recorder.Recording.async_create(
        hass,
        "entry",
        config,
        Engine(config).snapshot(),
        _state(0.0),
        1767225600.0,
        timedelta(hours=1),
    )


@pytest.mark.parametrize(("config", "fmt"), [(ROOMS, 2), (NO_ROOMS, 1)])
async def test_a_floor_with_rooms_writes_format_2(
    hass: HomeAssistant, config: FloorConfig, fmt: int
) -> None:
    recording = await _recording(hass, config)
    await recording.async_close()
    header = _lines(recording.path)[0]
    assert header["format"] == fmt
    assert ("rooms" in header["config"]) is bool(config.rooms)


async def test_the_file_is_for_its_owner_only(hass: HomeAssistant) -> None:
    # With a umask of 0 only the mode passed to open protects the file.
    old = os.umask(0)
    try:
        recording = await _recording(hass)
    finally:
        os.umask(old)
    await recording.async_close()
    assert stat.S_IMODE(recording.path.stat().st_mode) == 0o600


class _BlockedAppend:
    """`recorder._append` whose first call waits until it is let go."""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.go = threading.Event()
        self._append = recorder._append
        self._first = True

    def __call__(self, path: Path, data: str) -> None:
        if self._first:
            self._first = False
            self.started.set()
            assert self.go.wait(10)
        self._append(path, data)


def _times(path: Path) -> list[float]:
    return [line["t"] for line in _lines(path)[1:]]


async def test_steps_during_a_write_are_not_lost(hass: HomeAssistant) -> None:
    blocked = _BlockedAppend()
    with patch.object(recorder, "_append", blocked):
        recording = await _recording(hass)
        try:
            recording.add(Step(1.0), _state(1.0))
            assert await hass.async_add_executor_job(blocked.started.wait, 10)
            # The write of step 1 is under way; these arrive meanwhile.
            for t in (2.0, 3.0, 4.0):
                assert recording.add(Step(t), _state(t))
        finally:
            blocked.go.set()
        await hass.async_block_till_done()
        await recording.async_close()
    assert _times(recording.path) == [1.0, 2.0, 3.0, 4.0]


async def test_close_waits_for_a_write_under_way(hass: HomeAssistant) -> None:
    blocked = _BlockedAppend()
    with patch.object(recorder, "_append", blocked):
        recording = await _recording(hass)
        try:
            recording.add(Step(1.0), _state(1.0))
            assert await hass.async_add_executor_job(blocked.started.wait, 10)
            for t in (2.0, 3.0):
                assert recording.add(Step(t), _state(t))
            close = hass.async_create_task(recording.async_close())
            await asyncio.sleep(0.05)
            # Step 1 is still being written, so close has not returned.
            assert not close.done()
        finally:
            blocked.go.set()
        await close
    assert _times(recording.path) == [1.0, 2.0, 3.0]


def test_config_and_steps_round_trip() -> None:
    config = FloorConfig(
        box=Box(0.0, 0.0, 10.0, 6.0),
        sensors={
            "a": Sensor(Pose(0.0, 0.0, 45.0, 0.1, -0.2), (Box(1.0, 1.0, 2.0, 2.0),)),
            "b": Sensor(Pose(10.0, 0.0, 135.0)),
        },
        places=(
            PlaceConfig(
                id="p",
                box=Box(1.0, 2.0, 2.0, 3.0),
                exit_after_s=900.0,
                capacity=2,
                enter_s=15,
                enter_window_s=30,
                release_delay_s=30.0,
                sensors=frozenset({"a", "b"}),
            ),
        ),
        hold_s=120.0,
        exit_after_s=3600.0,
    )
    assert config_from_json(json.loads(json.dumps(config_to_json(config)))) == config

    # A floor without rooms writes no room keys; a header without them reads.
    header = config_to_json(config)
    assert "rooms" not in header
    assert all("rooms" not in s for s in header["sensors"].values())

    assert all("room" not in p for p in header["places"])

    with_rooms = FloorConfig(
        sensors={"a": Sensor(Pose(0.0, 0.0, 90.0), (), frozenset({"y", "x"}))},
        places=(
            PlaceConfig(
                id="p", box=Box(0.0, 0.0, 1.0, 1.0), exit_after_s=900.0, room="x"
            ),
        ),
        rooms=(
            RoomConfig(
                "x",
                (Box(0.0, 0.0, 1.0, 1.0), Box(1.0, 0.0, 2.0, 1.0)),
                frozenset({"a"}),
                hold_s=90.0,
            ),
            RoomConfig("y", (Box(2.0, 0.0, 3.0, 1.0),)),
        ),
    )
    raw = json.loads(json.dumps(config_to_json(with_rooms)))
    assert raw["sensors"]["a"]["rooms"] == ["x", "y"]
    assert raw["rooms"][0]["id"] == "x"
    assert raw["rooms"][0]["sensors"] == ["a"]
    assert raw["rooms"][0]["hold_s"] == 90.0
    assert raw["places"][0]["room"] == "x"
    assert config_from_json(raw) == with_rooms

    # A header written before rooms had sensors and a hold still reads.
    del raw["rooms"][0]["sensors"], raw["rooms"][0]["hold_s"], raw["places"][0]["room"]
    old = config_from_json(raw)
    assert old.rooms[0].sensors == frozenset() and old.places[0].room is None

    step = Step(
        1767225600.25,
        (Sighting("a", 1.37, 2.61), Sighting("b", -0.1, 3.0)),
        home=2,
        witnesses=frozenset({"p"}),
        offline=frozenset({"b"}),
        door_closed=False,
        waiting=frozenset({"a"}),
    )
    assert step_from_json(json.loads(json.dumps(step_to_json(step)))) == step
    # Only the first seconds after a start wait for a sensor; others leave it out.
    quiet = Step(1767225601.25)
    assert "waiting" not in step_to_json(quiet)
    assert step_from_json(step_to_json(quiet)) == quiet

    # `held` is written only while a signal holds a room.
    held = Step(1767225602.25, held=frozenset({"study", "hall"}))
    assert step_to_json(held)["held"] == ["hall", "study"]
    assert step_from_json(json.loads(json.dumps(step_to_json(held)))) == held
    assert "held" not in step_to_json(quiet)
