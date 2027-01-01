"""The coordinator: sources, engine and Home Assistant, once per second.

The plan is invented: one sensor in the corner of a study looking up the
plan, so its coordinates are the plan's, and a desk a little in front of it.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta
from typing import Any
from unittest.mock import Mock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_DOOR,
    CONF_EXIT_AFTER_S,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_PEOPLE,
    CONF_WITNESSES,
)
from custom_components.silly_walks.coordinator import (
    IntegrationCoordinator,
    door_state,
    people_home,
    storage_key,
    witnesses_on,
)

from .conftest import FakeUpstream
from .test_model import _box, floor, place, sensor
from .test_place_flow import _form as _place_form
from .test_place_flow import _reconfigure as _reconfigure_place

# Where Alex sits at the desk and where Alex stands after leaving it, in the
# sensor's (and the plan's) coordinates. Odd digits, so a leak is easy to find.
AT_DESK = (1.37, 2.61)
AWAY = (1.37, 4.13)
DOOR = "binary_sensor.front_door"
WITNESS = "binary_sensor.pc_in_use"


def whole_second() -> datetime:
    return dt_util.utcnow().replace(microsecond=0)


def _study(
    hass: HomeAssistant, *places: dict[str, Any], **data: Any
) -> MockConfigEntry:
    return floor(
        hass,
        sensor("study", "Study", **{CONF_HEADING: 90.0}),
        *places,
        **data,
    )


def _desk(**data: Any) -> dict[str, Any]:
    return place("desk", "Desk", **{CONF_BOX: _box(1.0, 2.0, 2.0, 3.0), **data})


async def _setup(hass: HomeAssistant, entry: MockConfigEntry) -> IntegrationCoordinator:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry.runtime_data.coordinator


async def _run(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    seconds: int,
    upstream: FakeUpstream | None = None,
    at: tuple[float, float] | None = None,
    every: int = 1,
) -> None:
    """Let `seconds` pass in steps of `every`; Alex is seen `at`, if given."""
    for _ in range(0, seconds, every):
        if upstream is not None and at is not None:
            upstream["Study"].feed((1, *at))
        freezer.tick(timedelta(seconds=every))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()


async def _occupy_desk(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, upstream: FakeUpstream
) -> None:
    """Alex sits down for 8 s, then is not seen any more (lying still)."""
    await _run(hass, freezer, 8, upstream, AT_DESK)
    await _run(hass, freezer, 25)


def _desk_state(coordinator: IntegrationCoordinator) -> dict[str, Any]:
    return coordinator.data["places"]["desk"]


async def test_place_becomes_occupied_and_empty(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    coordinator = await _setup(hass, _study(hass, _desk()))
    assert _desk_state(coordinator)["occupied"] is None

    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert _desk_state(coordinator)["occupied"] is True
    assert _desk_state(coordinator)["reason"] == "seen"
    assert coordinator.data["floor"]["occupied"] is True

    await _run(hass, freezer, 30, mock_upstream, AWAY)
    assert _desk_state(coordinator)["occupied"] is False
    assert _desk_state(coordinator)["reason"] == "path_out"


async def test_home(hass: HomeAssistant) -> None:
    people = ["person.alex", "person.sam"]
    hass.states.async_set("person.alex", "home")
    hass.states.async_set("person.sam", "home")
    assert people_home(hass, people, None) == 2

    hass.states.async_set("person.sam", "not_home")
    assert people_home(hass, people, None) == 1

    hass.states.async_set("person.sam", "unknown")
    assert people_home(hass, people, None) is None
    hass.states.async_set("person.sam", STATE_UNAVAILABLE)
    assert people_home(hass, people, None) is None
    assert people_home(hass, [*people, "person.missing"], None) is None

    hass.states.async_set("person.sam", "home")
    hass.states.async_set("input_boolean.guests", STATE_ON)
    assert people_home(hass, people, "input_boolean.guests") is None
    hass.states.async_set("input_boolean.guests", STATE_OFF)
    assert people_home(hass, people, "input_boolean.guests") == 2

    assert people_home(hass, [], None) is None


async def test_home_reaches_the_engine(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    """Rule 5: nobody home and nobody seen for 60 s empties the place."""
    hass.states.async_set("person.alex", "not_home")
    hass.states.async_set("input_boolean.guests", STATE_OFF)
    entry = _study(
        hass,
        _desk(),
        **{CONF_PEOPLE: ["person.alex"], CONF_GUESTS: "input_boolean.guests"},
    )
    coordinator = await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    await _run(hass, freezer, 65)
    assert _desk_state(coordinator)["reason"] == "nobody_home"


async def test_witnesses_and_door_states(hass: HomeAssistant) -> None:
    hass.states.async_set(WITNESS, STATE_ON)
    hass.states.async_set("switch.fan", STATE_UNAVAILABLE)
    witnesses = {"desk": (WITNESS,), "shower": ("switch.fan", "switch.missing")}
    assert witnesses_on(hass, witnesses) == {"desk"}

    assert door_state(hass, DOOR) is None
    hass.states.async_set(DOOR, STATE_OFF)
    assert door_state(hass, DOOR) is True
    hass.states.async_set(DOOR, STATE_ON)
    assert door_state(hass, DOOR) is False
    hass.states.async_set(DOOR, STATE_UNAVAILABLE)
    assert door_state(hass, DOOR) is None


async def test_witness_holds_the_place(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    hass.states.async_set(WITNESS, STATE_ON)
    coordinator = await _setup(hass, _study(hass, _desk(**{CONF_WITNESSES: [WITNESS]})))
    await _occupy_desk(hass, freezer, mock_upstream)
    assert _desk_state(coordinator)["reason"] == "witness"


@pytest.mark.parametrize(("unavailable_min", "held"), [(5, True), (11, False)])
async def test_door_unavailable(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream,
    unavailable_min: int,
    held: bool,
) -> None:
    hass.states.async_set(DOOR, STATE_OFF)
    coordinator = await _setup(hass, _study(hass, **{CONF_DOOR: DOOR}))
    await _run(hass, freezer, 20, mock_upstream, AT_DESK)
    assert coordinator.data["floor"]["reason"] == "seen"

    hass.states.async_set(DOOR, STATE_UNAVAILABLE)
    await _run(hass, freezer, unavailable_min * 60, every=30)

    floor_state = coordinator.data["floor"]
    if held:
        assert floor_state["occupied"] is True
        assert floor_state["reason"] == "door"
    else:
        assert floor_state["occupied"] is False
        assert floor_state["reason"] == "timeout"


async def test_offline(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    coordinator = await _setup(hass, _study(hass, _desk()))
    await _occupy_desk(hass, freezer, mock_upstream)
    before = dict(_desk_state(coordinator))
    assert before["reason"] == "held"

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 30)
    assert _desk_state(coordinator) == before
    assert coordinator.data["connections"]["study"] == {
        "connected": False,
        "offline": False,
    }

    await _run(hass, freezer, 31)
    assert _desk_state(coordinator)["occupied"] is None
    assert _desk_state(coordinator)["reason"] == "unknown"
    assert coordinator.data["connections"]["study"]["offline"] is True


async def test_listeners_only_hear_changes(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    coordinator = await _setup(hass, _study(hass, _desk()))
    listener = Mock()
    coordinator.async_add_listener(listener)

    await _run(hass, freezer, 10)
    listener.assert_not_called()

    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert listener.called
    listener.reset_mock()
    # Still seen at the same spot: nothing published changes.
    await _run(hass, freezer, 5, mock_upstream, AT_DESK)
    listener.assert_not_called()


def _keys(value: Any) -> set[str]:
    if isinstance(value, dict):
        return set(value) | {k for v in value.values() for k in _keys(v)}
    if isinstance(value, list):
        return {k for v in value for k in _keys(v)}
    return set()


async def test_reload_keeps_occupied_place(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream,
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    entry = _study(hass, _desk())
    coordinator = await _setup(hass, entry)
    await _occupy_desk(hass, freezer, mock_upstream)
    assert _desk_state(coordinator)["occupied"] is True

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    coordinator = entry.runtime_data.coordinator
    await _run(hass, freezer, 30)
    assert _desk_state(coordinator)["occupied"] is True
    assert _desk_state(coordinator)["reason"] == "held"

    raw = json.dumps(hass_storage[storage_key(entry)])
    for value in (*AT_DESK, *AWAY):
        assert str(value) not in raw
    assert not _keys(json.loads(raw)) & {"x", "y", "tracks", "sightings"}


async def test_snapshot_saved_after_30_s(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream,
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert storage_key(entry) not in hass_storage
    await _run(hass, freezer, 31)
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["engine"]["places"]["desk"]["count"] == 1


@pytest.mark.parametrize(("age_h", "occupied"), [(11, True), (13, None)])
async def test_old_snapshot_is_ignored(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    mock_upstream,
    age_h: int,
    occupied: bool | None,
) -> None:
    entry = _study(hass, _desk())
    now = dt_util.utcnow().timestamp()
    hass_storage[storage_key(entry)] = {
        "version": 1,
        "minor_version": 1,
        "key": storage_key(entry),
        "data": {
            "saved_at": now - age_h * 3600,
            "engine": {
                "places": {
                    "desk": {
                        "count": 1,
                        "since": now - age_h * 3600,
                        "last_seen": now - age_h * 3600,
                        "reason": "path_out",
                    }
                }
            },
        },
    }
    coordinator = await _setup(hass, entry)
    assert _desk_state(coordinator)["occupied"] is occupied


async def test_remove_deletes_the_file(
    hass: HomeAssistant, hass_storage: dict[str, Any], mock_upstream
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert storage_key(entry) in hass_storage

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert storage_key(entry) not in hass_storage


async def test_unload_stops_everything(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    entry = _study(hass, _desk())
    coordinator = await _setup(hass, entry)
    listener = Mock()
    coordinator.async_add_listener(listener)
    assert [s.running for s in mock_upstream.created] == [True]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    assert [s.running for s in mock_upstream.created] == [False]
    assert not coordinator.sources

    # No step runs any more: a sighting would wake the listener.
    await _run(hass, freezer, 70)
    listener.assert_not_called()


def _setup_error(caplog: pytest.LogCaptureFixture) -> BaseException | None:
    """The exception Home Assistant logged for a setup that failed."""
    for record in caplog.records:
        if record.getMessage().startswith("Error setting up entry"):
            assert record.exc_info is not None
            return record.exc_info[1]
    return None


@pytest.mark.parametrize("failing", ["devices", "platforms", "cancelled"])
async def test_a_failed_setup_stops_everything(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
    mock_upstream: FakeUpstream,
    failing: str,
) -> None:
    entry = _study(hass, _desk())
    error: BaseException = RuntimeError("a later step of the setup failed")
    if failing == "cancelled":
        error = asyncio.CancelledError()
    if failing in ("devices", "cancelled"):
        patcher = patch(
            "custom_components.silly_walks.create_devices", side_effect=error
        )
    else:
        patcher = patch.object(
            hass.config_entries, "async_forward_entry_setups", side_effect=error
        )
    with patcher:
        assert not await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert _setup_error(caplog) is error
    assert [s.running for s in mock_upstream.created] == [False]
    coordinator = entry.runtime_data.coordinator
    assert not coordinator.sources
    with patch.object(coordinator, "async_step") as step:
        await _run(hass, freezer, 5)
    step.assert_not_called()


async def test_reload_replaces_every_source(hass: HomeAssistant, mock_upstream) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert [s.running for s in mock_upstream.created] == [False, True]


async def test_diagnostics_have_states_and_no_positions(
    hass: HomeAssistant,
    hass_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream,
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    data = result["coordinator"]["data"]
    assert data["places"]["desk"]["occupied"] is True
    assert data["places"]["desk"]["count"] == 1
    assert data["floor"]["occupied"] is True
    assert data["connections"]["study"] == {"connected": True, "offline": False}
    dumped = json.dumps(result)
    for value in AT_DESK:
        assert str(value) not in dumped
    assert not _keys(data) & {"x", "y", "tracks", "sightings"}


@pytest.mark.parametrize(
    ("stored", "occupied"),
    [
        # Never had a state: empty after 10 minutes.
        (None, False),
        # A state that is too old to restore still says the place is known.
        ({"count": 1, "reason": "path_out"}, None),
    ],
    ids=["new", "too_old"],
)
async def test_a_new_place_is_empty_after_ten_minutes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    hass_storage: dict[str, Any],
    mock_upstream,
    stored: dict[str, Any] | None,
    occupied: bool | None,
) -> None:
    entry = _study(hass, _desk(**{CONF_EXIT_AFTER_S: 12 * 3600.0}))
    if stored is not None:
        old = dt_util.utcnow().timestamp() - 13 * 3600
        hass_storage[storage_key(entry)] = {
            "version": 1,
            "minor_version": 1,
            "key": storage_key(entry),
            "data": {
                "saved_at": old,
                "engine": {
                    "places": {"desk": {**stored, "since": old, "last_seen": old}}
                },
            },
        }
    coordinator = await _setup(hass, entry)
    assert _desk_state(coordinator)["occupied"] is None
    await _run(hass, freezer, 610, every=10)
    assert _desk_state(coordinator)["occupied"] is occupied


# Issue #131: a place moved to another spot is new, a small correction keeps it.
@pytest.mark.parametrize(
    ("box", "occupied"),
    [(_box(1.2, 2.2, 2.2, 3.2), STATE_ON), (_box(5.0, 5.0, 6.0, 6.0), "unknown")],
    ids=["corrected", "moved"],
)
async def test_changing_the_box_of_an_occupied_place(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    mock_upstream,
    box: dict[str, float],
    occupied: str,
) -> None:
    freezer.move_to(whole_second())
    entry = _study(hass, _desk())
    coordinator = await _setup(hass, entry)
    await _occupy_desk(hass, freezer, mock_upstream)
    assert hass.states.get("binary_sensor.desk_occupied").state == STATE_ON

    result = await _reconfigure_place(hass, entry, "desk")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _place_form(**box)
    )
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    # The entry reloaded with the new box.
    assert entry.runtime_data.coordinator is not coordinator
    coordinator = entry.runtime_data.coordinator

    await _run(hass, freezer, 30)
    assert hass.states.get("binary_sensor.desk_occupied").state == occupied
    if occupied == STATE_ON:
        assert _desk_state(coordinator)["count"] == 1
        return
    # A new place: it does not make the floor unknown, and is empty after ten
    # quiet minutes.
    assert coordinator.data["floor"]["occupied"] is not None
    await _run(hass, freezer, 600, every=10)
    assert hass.states.get("binary_sensor.desk_occupied").state == STATE_OFF
