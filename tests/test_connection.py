"""Sensors that are not connected, connect late, or send what cannot be read.

Seen through the entities, so an automation's view is tested: an empty place
must never turn "off" while a sensor that covers it is not there (issue #36,
ADR-0004). The plan and the positions are those of ``test_coordinator.py``.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import (
    CONF_HOST,
    EVENT_HOMEASSISTANT_STOP,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import Event, EventStateChangedData, HomeAssistant
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.const import (
    CONF_DOOR,
    CONF_HEADING,
    CONF_SENSORS,
)
from custom_components.silly_walks.coordinator import storage_key
from custom_components.silly_walks.sources import shelly

from .conftest import FakeUpstream
from .test_coordinator import (
    AT_DESK,
    AWAY,
    DOOR,
    _desk,
    _run,
    _setup,
    _setup_error,
    _study,
    whole_second,
)
from .test_model import floor, place, sensor
from .test_source_shelly import DEVICE, FakeShelly, fake  # noqa: F401

DESK = "binary_sensor.desk_occupied"
FLOOR = "binary_sensor.top_floor_occupied"
CONNECTED = "binary_sensor.study_connected"


def _state(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state.state


def _store(
    hass_storage: dict[str, Any], entry: MockConfigEntry, desk_count: int
) -> None:
    """A snapshot saved just before the start: desk and floor as given."""
    now = dt_util.utcnow().timestamp()
    hass_storage[storage_key(entry)] = {
        "version": 1,
        "minor_version": 1,
        "key": storage_key(entry),
        "data": {
            "saved_at": now - 5,
            "engine": {
                "places": {
                    "desk": {
                        "count": desk_count,
                        "since": now - 600,
                        "last_seen": now - 600,
                        "reason": "path_out",
                    }
                },
                "floor": {
                    "active": desk_count > 0,
                    "door_hold": False,
                    "last_seen": now - 600,
                    "last_steady": now - 600,
                    "since": now - 600,
                    "reason": "timeout",
                },
            },
        },
    }


def _missing(hass: HomeAssistant, entity_id: str) -> Any:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state.attributes["sensors_missing"]


def _two_sensors(hass: HomeAssistant, **desk: Any) -> MockConfigEntry:
    # Both sensors sit at the same spot and see the desk.
    return floor(
        hass,
        sensor("study", "Study", **{CONF_HEADING: 90.0}),
        sensor("hall", "Hall", **{CONF_HEADING: 90.0}),
        _desk(**{CONF_SENSORS: ["study", "hall"], **desk}),
    )


class History:
    """Every state an entity took, in order."""

    def __init__(self, hass: HomeAssistant, *entity_ids: str) -> None:
        self.states: dict[str, list[str]] = {e: [] for e in entity_ids}

        def changed(event: Event[EventStateChangedData]) -> None:
            new = event.data["new_state"]
            if new is not None:
                self.states[event.data["entity_id"]].append(new.state)

        async_track_state_change_event(hass, list(entity_ids), changed)


async def test_never_connects(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 0)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    history = History(hass, DESK, FLOOR)

    for _ in range(3):
        assert _state(hass, DESK) == STATE_UNKNOWN
        assert _state(hass, FLOOR) == STATE_UNKNOWN
        assert _state(hass, CONNECTED) == STATE_OFF
        await _run(hass, freezer, 40)
    assert STATE_OFF not in history.states[DESK]
    assert STATE_OFF not in history.states[FLOOR]
    # With only that sensor, unknown stays unknown.
    await _run(hass, freezer, 600, every=10)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_UNKNOWN
    assert _missing(hass, DESK) == 1


async def test_connects_late(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 0)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    await _run(hass, freezer, 20)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_UNKNOWN

    # The restored state applies at the next step, and counting goes on.
    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 1)
    assert _state(hass, CONNECTED) == STATE_ON
    assert _state(hass, DESK) == STATE_OFF
    assert _state(hass, "sensor.desk_reason") == "path_out"
    assert _state(hass, FLOOR) == STATE_OFF
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert _state(hass, DESK) == STATE_ON


async def test_restored_occupied_holds_for_the_start_wait(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 1)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    assert _state(hass, DESK) == STATE_ON
    assert _state(hass, FLOOR) == STATE_ON
    await _run(hass, freezer, 90)
    assert _state(hass, DESK) == STATE_ON
    await _run(hass, freezer, 2)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_UNKNOWN

    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 1)
    assert _state(hass, DESK) == STATE_ON
    assert _state(hass, "sensor.desk_reason") == "held"


async def test_offline_and_back(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 0)
    await _setup(hass, entry)
    assert _state(hass, DESK) == STATE_OFF

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 30)
    assert _state(hass, CONNECTED) == STATE_OFF
    assert _state(hass, DESK) == STATE_OFF
    await _run(hass, freezer, 31)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_UNKNOWN

    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 1)
    assert _state(hass, CONNECTED) == STATE_ON
    assert _state(hass, DESK) == STATE_OFF
    assert _state(hass, FLOOR) == STATE_OFF


async def test_unreadable_is_offline_at_once(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 0)
    coordinator = await _setup(hass, entry)
    assert _state(hass, DESK) == STATE_OFF

    mock_upstream["Study"].set_unreadable(True)
    await _run(hass, freezer, 1)
    assert _state(hass, CONNECTED) == STATE_OFF
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_UNKNOWN
    assert coordinator.data["connections"]["study"]["offline"] is True

    mock_upstream["Study"].set_unreadable(False)
    await _run(hass, freezer, 1)
    assert _state(hass, CONNECTED) == STATE_ON
    assert _state(hass, DESK) == STATE_OFF


async def test_reload_while_the_sensor_is_offline_never_reports_empty(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    """Issue #36: a reload while the sensor is offline never turns the desk
    or the floor off; the desk stays unknown until the sensor is back."""
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    await _run(hass, freezer, 30, mock_upstream, AWAY)
    assert _state(hass, DESK) == STATE_OFF

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 61)
    assert _state(hass, DESK) == STATE_UNKNOWN
    history = History(hass, DESK, FLOOR)
    mock_upstream.connect_on_start = False
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await _run(hass, freezer, 70)

    assert STATE_OFF not in history.states[DESK]
    assert STATE_OFF not in history.states[FLOOR]
    assert history.states[DESK][-1] == STATE_UNKNOWN


# --- the real source, end to end ------------------------------------------


@pytest.fixture
async def shelly_device(fake: FakeShelly) -> AsyncIterator[FakeShelly]:  # noqa: F811
    """The fake Shelly of the source tests, listening on 127.0.0.1."""
    yield fake


def _position(x: float, y: float) -> dict[str, Any]:
    return {
        "src": DEVICE,
        "dst": "silly_walks",
        "method": "NotifyEvent",
        "params": {
            "ts": 1700000000.0,
            "events": [
                {
                    "component": "presence",
                    "event": "track",
                    "object": [{"id": 3, "x": x, "y": y, "z": 1.0}],
                    "ts": 1700000000.0,
                }
            ],
        },
    }


async def _until(condition: Any) -> None:
    async with asyncio.timeout(5):
        while not condition():
            await asyncio.sleep(0.01)


async def test_real_source_end_to_end(
    hass: HomeAssistant, shelly_device: FakeShelly
) -> None:
    """A config entry, a Shelly on a WebSocket and an occupied place.

    The clock is not frozen here: the WebSocket needs real time, so the test
    runs the steps itself instead of the timer.
    """
    entry = floor(
        hass,
        sensor("study", "Study", **{CONF_HEADING: 90.0, CONF_HOST: shelly_device.host}),
        _desk(),
    )
    coordinator = await _setup(hass, entry)
    source = coordinator.sources["study"]
    assert isinstance(source, shelly.ShellySource)
    await _until(lambda: source.connected)
    assert source.firmware == "2.2.2"
    coordinator.async_step()
    await hass.async_block_till_done()
    assert _state(hass, CONNECTED) == STATE_ON

    for _ in range(8):
        await shelly_device.send(_position(*AT_DESK))
        await _until(lambda: coordinator._pending)
        coordinator.async_step()
        await hass.async_block_till_done()
    assert _state(hass, DESK) == STATE_ON
    assert _state(hass, "sensor.desk_reason") == "seen"
    assert source.events_read == 8

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert not source.connected


# --- what is saved and restored -------------------------------------------


@pytest.mark.parametrize(("after_min", "reason"), [(6, "door"), (11, "timeout")])
async def test_restart_keeps_the_door_hold_while_the_contact_is_unavailable(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    after_min: int,
    reason: str,
) -> None:
    hass.states.async_set(DOOR, STATE_OFF)
    entry = _study(hass, **{CONF_DOOR: DOOR})
    coordinator = await _setup(hass, entry)
    await _run(hass, freezer, 20, mock_upstream, AT_DESK)
    assert coordinator.data["floor"]["reason"] == "seen"

    # Home Assistant restarts; the door contact needs a while to come back.
    hass.states.async_set(DOOR, STATE_UNAVAILABLE)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    coordinator = entry.runtime_data.coordinator
    await _run(hass, freezer, after_min * 60, every=30)

    # 5 min after the last sighting only the restored door hold keeps the
    # floor; 10 min after the door was last known it no longer does.
    assert coordinator.data["floor"]["reason"] == reason


async def test_every_change_reaches_the_storage(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    # Alex stays in view, so walking away afterwards is one path out.
    await _run(hass, freezer, 39, mock_upstream, AT_DESK)
    desk = hass_storage[storage_key(entry)]["data"]["engine"]["places"]["desk"]
    assert desk["count"] == 1

    await _run(hass, freezer, 30, mock_upstream, AWAY)
    await _run(hass, freezer, 31)
    desk = hass_storage[storage_key(entry)]["data"]["engine"]["places"]["desk"]
    assert desk["count"] == 0
    assert desk["reason"] == "path_out"


async def test_stop_saves_at_once(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert storage_key(entry) not in hass_storage

    hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
    await hass.async_block_till_done()
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["engine"]["places"]["desk"]["count"] == 1
    assert [s.running for s in mock_upstream.created] == [False]
    raw = json.dumps(saved)
    for value in AT_DESK:
        assert str(value) not in raw


async def test_a_source_that_fails_to_start_stops_the_others(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _two_sensors(hass)
    # Eleven hours old: fresh enough to restore, so a new `saved_at` would
    # wrongly keep it fresh for another twelve.
    _store(hass_storage, entry, 1)
    stored = hass_storage[storage_key(entry)]["data"]
    stored["saved_at"] -= 11 * 3600
    before = json.dumps(hass_storage[storage_key(entry)], sort_keys=True)
    error = OSError("the second sensor failed to start")
    mock_upstream.start_errors["Hall"] = error

    assert not await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert _setup_error(caplog) is error
    assert [s.name for s in mock_upstream.created] == ["Study", "Hall"]
    assert [s.running for s in mock_upstream.created] == [False, False]

    # No timer runs: it would save a snapshot after 30 s.
    await _run(hass, freezer, 40)
    assert json.dumps(hass_storage[storage_key(entry)], sort_keys=True) == before


# --- the start wait of 90 s and `sensors_missing` (issue #75) ---------------


async def test_second_sensor_never_connects_the_first_goes_on(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _two_sensors(hass)
    _store(hass_storage, entry, 0)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    mock_upstream["Study"].set_connected(True)
    history = History(hass, DESK, FLOOR)

    await _run(hass, freezer, 85)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _missing(hass, DESK) == 1
    await _run(hass, freezer, 10)
    assert _state(hass, DESK) == STATE_OFF
    assert _state(hass, FLOOR) == STATE_OFF
    assert _missing(hass, DESK) == 1
    assert _missing(hass, FLOOR) == 1
    # Not once "off" before the wait was over.
    assert history.states[DESK][:1] == [STATE_UNKNOWN]
    assert history.states[DESK].count(STATE_OFF) == 1


async def test_second_sensor_connects_after_40_seconds(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _two_sensors(hass)
    _store(hass_storage, entry, 0)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    mock_upstream["Study"].set_connected(True)
    history = History(hass, DESK)

    await _run(hass, freezer, 40)
    assert STATE_OFF not in history.states[DESK]
    assert _missing(hass, DESK) == 1
    mock_upstream["Hall"].set_connected(True)
    await _run(hass, freezer, 1)
    assert _missing(hass, DESK) == 0
    assert _missing(hass, FLOOR) == 0
    assert _state(hass, DESK) == STATE_OFF


async def test_restored_occupied_with_a_second_sensor_stays_occupied(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _two_sensors(hass)
    _store(hass_storage, entry, 1)
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 80)
    assert _state(hass, DESK) == STATE_ON
    await _run(hass, freezer, 30)
    assert _state(hass, DESK) == STATE_ON


async def test_a_blip_of_30_seconds_changes_nothing(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = _study(hass, _desk())
    _store(hass_storage, entry, 0)
    await _setup(hass, entry)
    assert _missing(hass, DESK) == 0
    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 30)
    assert _state(hass, DESK) == STATE_OFF
    assert _missing(hass, DESK) == 0
    await _run(hass, freezer, 31)
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _missing(hass, DESK) == 1


async def test_sensors_missing_without_own_sensors_and_with_a_removed_one(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream: FakeUpstream,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **{CONF_HEADING: 90.0}),
        sensor("hall", "Hall", **{CONF_HEADING: 90.0}),
        _desk(**{CONF_SENSORS: ["study", "hall"]}),
        place("bed", "Bed", **{CONF_SENSORS: ["gone"]}),
    )
    mock_upstream.connect_on_start = False
    await _setup(hass, entry)
    mock_upstream["Study"].set_connected(True)
    await _run(hass, freezer, 1)
    assert _missing(hass, DESK) == 1
    # The removed sensor counts as missing for ever.
    assert _missing(hass, "binary_sensor.bed_occupied") == 1
    assert _missing(hass, FLOOR) == 1
    await _run(hass, freezer, 100)
    assert _missing(hass, DESK) == 1
    assert _missing(hass, "binary_sensor.bed_occupied") == 1


# --- only the sensors that cover a place count (issue #79) ------------------


@pytest.mark.parametrize(
    ("fails", "desk_state", "desk_missing"),
    [("Hall", STATE_ON, 0), ("Study", STATE_UNKNOWN, 1)],
)
async def test_sensors_missing_counts_the_covering_sensors(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
    fails: str,
    desk_state: str,
    desk_missing: int,
) -> None:
    """After 600 s only Study saw Alex at the desk: Hall does not cover it."""
    coordinator = await _setup(hass, _two_sensors(hass))
    await _run(hass, freezer, 610, mock_upstream, AT_DESK)
    assert coordinator.engine.covering("desk") == frozenset({"study"})
    mock_upstream[fails].set_connected(False)
    await _run(hass, freezer, 70)
    assert _state(hass, DESK) == desk_state
    assert _missing(hass, DESK) == desk_missing
    # The floor counts all of its sensors.
    assert _missing(hass, FLOOR) == 1
