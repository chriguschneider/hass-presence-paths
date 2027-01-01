"""Rooms from signals in Home Assistant (ADR-0012, #207).

Every room, area and entity in here is invented.
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from types import MappingProxyType
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks.const import (
    CONF_AREA,
    CONF_ENTRY_TYPE,
    CONF_SIGNALS,
    DOMAIN,
    ENTRY_ROOMS,
    ROOMS_TITLE,
    ROOMS_UNIQUE_ID,
    SUBENTRY_SIGNAL_ROOM,
)
from custom_components.silly_walks.coordinator import storage_key
from custom_components.silly_walks.signal_rooms import (
    RoomView,
    SignalRooms,
    parse_signals,
    rooms_of,
)

from .test_coordinator import _setup
from .test_model import floor, sensor

MOTION = "binary_sensor.kitchen_motion"
SECOND_MOTION = "binary_sensor.kitchen_corner_motion"
DOOR = "binary_sensor.kitchen_door"
LIGHT = "light.kitchen_ceiling"
BUTTON = "input_button.kitchen_tea"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _signal(entity_id: str, **extra: Any) -> dict[str, Any]:
    return {"entity_id": entity_id, **extra}


def _room(area: str, title: str, *signals: dict[str, Any]) -> dict[str, Any]:
    return {
        "data": {CONF_AREA: area, CONF_SIGNALS: list(signals)},
        "subentry_type": SUBENTRY_SIGNAL_ROOM,
        "title": title,
        "unique_id": area,
    }


def _entry(hass: HomeAssistant, *rooms: dict[str, Any]) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=ROOMS_TITLE,
        unique_id=ROOMS_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_ROOMS},
        subentries_data=list(rooms),
    )
    entry.add_to_hass(hass)
    return entry


async def _start(hass: HomeAssistant, entry: MockConfigEntry) -> SignalRooms:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry.runtime_data


def _area(hass: HomeAssistant, name: str) -> str:
    return ar.async_get(hass).async_create(name).id


def _subentry_id(entry: MockConfigEntry, area: str) -> str:
    return next(s.subentry_id for s in entry.subentries.values() if s.unique_id == area)


def _entity_id(hass: HomeAssistant, subentry_id: str) -> str | None:
    return er.async_get(hass).async_get_entity_id(
        "binary_sensor", DOMAIN, f"{subentry_id}_occupied"
    )


def _device(hass: HomeAssistant, entry: MockConfigEntry, subentry_id: str):
    return dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, subentry_id), entry.entry_id
    )


def _state(hass: HomeAssistant, entry: MockConfigEntry, area: str):
    entity_id = _entity_id(hass, _subentry_id(entry, area))
    assert entity_id is not None
    state = hass.states.get(entity_id)
    assert state is not None
    return state


def _motion(hass: HomeAssistant, value: str, entity_id: str = MOTION) -> None:
    hass.states.async_set(entity_id, value, {"device_class": "motion"})


async def _wait(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, seconds: float
) -> None:
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


async def _kitchen(
    hass: HomeAssistant, *signals: dict[str, Any]
) -> tuple[MockConfigEntry, SignalRooms]:
    area = _area(hass, "Kitchen")
    entry = _entry(hass, _room(area, "Kitchen", *signals))
    return entry, await _start(hass, entry)


# -- the rule in Home Assistant ----------------------------------------


async def test_motion_on_off_minutes_empty(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "off")
    entry, _ = await _kitchen(hass, _signal(MOTION, minutes=2))
    area = entry.subentries[_subentry_id(entry, "kitchen")].data[CONF_AREA]
    state = _state(hass, entry, area)
    assert state.state == "off"
    assert state.attributes["reason"] == "quiet"
    assert state.attributes["sensors_missing"] == 0
    assert state.attributes["device_class"] == "occupancy"

    _motion(hass, "on")
    await hass.async_block_till_done()
    state = _state(hass, entry, area)
    assert state.state == "on"
    assert state.attributes["reason"] == "signal"

    _motion(hass, "off")
    await hass.async_block_till_done()
    await _wait(hass, freezer, 119)
    assert _state(hass, entry, area).state == "on"
    assert _state(hass, entry, area).attributes["reason"] == "signal_recent"

    # The timer at the end of the two minutes, no state change needed.
    await _wait(hass, freezer, 2)
    state = _state(hass, entry, area)
    assert state.state == "off"
    assert state.attributes["last_seen"] is not None


async def test_button_counts_its_minutes_and_never_gives_off(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(BUTTON, "unknown")
    entry, _ = await _kitchen(hass, _signal(BUTTON))
    await _wait(hass, freezer, 91)
    assert _state(hass, entry, "kitchen").state == "unknown"

    hass.states.async_set(BUTTON, dt_util.utcnow().isoformat())
    await hass.async_block_till_done()
    assert _state(hass, entry, "kitchen").state == "on"

    await _wait(hass, freezer, 29 * 60)
    assert _state(hass, entry, "kitchen").state == "on"
    await _wait(hass, freezer, 61)
    # Only a button: never empty.
    assert _state(hass, entry, "kitchen").state == "unknown"


async def test_door_counts_a_change_not_being_open(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "off")
    hass.states.async_set(DOOR, "on", {"device_class": "door"})
    entry, _ = await _kitchen(hass, _signal(MOTION), _signal(DOOR))
    # Open since before the start: counts nothing.
    assert _state(hass, entry, "kitchen").state == "off"

    hass.states.async_set(DOOR, "off", {"device_class": "door"})
    await hass.async_block_till_done()
    assert _state(hass, entry, "kitchen").state == "on"
    await _wait(hass, freezer, 5 * 60 + 1)
    assert _state(hass, entry, "kitchen").state == "off"


async def test_a_light_holds_and_never_starts(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "off")
    hass.states.async_set(LIGHT, "on")
    entry, rooms = await _kitchen(hass, _signal(MOTION), _signal(LIGHT))
    assert _state(hass, entry, "kitchen").state == "off"
    assert rooms.holding("kitchen")

    _motion(hass, "on")
    await hass.async_block_till_done()
    _motion(hass, "off")
    await hass.async_block_till_done()
    await _wait(hass, freezer, 30 * 60)
    state = _state(hass, entry, "kitchen")
    assert state.state == "on"
    assert state.attributes["reason"] == "signal_held"

    hass.states.async_set(LIGHT, "off")
    await hass.async_block_till_done()
    assert _state(hass, entry, "kitchen").state == "off"
    assert not rooms.holding("kitchen")


async def test_unavailable_detector_gives_unknown(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "unavailable")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    await _wait(hass, freezer, 91)
    state = _state(hass, entry, "kitchen")
    assert state.state == "unknown"
    assert state.attributes["sensors_missing"] == 1

    _motion(hass, "off")
    await hass.async_block_till_done()
    assert _state(hass, entry, "kitchen").state == "off"


async def test_a_number_or_an_own_entity_is_no_signal(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set("sensor.kitchen_temperature", "21")
    entry, rooms = await _kitchen(hass, _signal("sensor.kitchen_temperature"))
    await _wait(hass, freezer, 91)
    state = _state(hass, entry, "kitchen")
    assert state.state == "unknown"
    assert state.attributes["sensors_missing"] == 1
    assert rooms.views()["kitchen"].signals[0].missing


async def test_empty_list_has_no_entity(hass: HomeAssistant) -> None:
    area = _area(hass, "Kitchen")
    entry = _entry(hass, _room(area, "Kitchen"))
    rooms = await _start(hass, entry)
    assert _entity_id(hass, _subentry_id(entry, area)) is None
    assert rooms.data == {"rooms": {}}
    assert rooms.views() == {}


async def test_emptied_while_unloaded_loses_its_entity(hass: HomeAssistant) -> None:
    _motion(hass, "off")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    subentry_id = _subentry_id(entry, "kitchen")
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries[subentry_id],
        data={CONF_AREA: "kitchen", CONF_SIGNALS: []},
    )
    assert _entity_id(hass, subentry_id) is not None

    await _start(hass, entry)
    assert _entity_id(hass, subentry_id) is None


def test_parse_signals_leaves_out_what_is_broken() -> None:
    stored = parse_signals(
        {
            CONF_SIGNALS: [
                {"entity_id": MOTION, "role": "holds", "minutes": 7},
                {"entity_id": MOTION},
                {"entity_id": "nonsense"},
                "binary_sensor.text",
                {"entity_id": LIGHT, "role": "boss", "minutes": 241},
                {"entity_id": BUTTON, "minutes": True},
            ]
        }
    )
    assert [(s.entity_id, s.role, s.minutes) for s in stored] == [
        (MOTION, "holds", 7),
        (LIGHT, None, None),
        (BUTTON, None, None),
    ]
    assert parse_signals({}) == ()


# -- views, the entity and the device ----------------------------------


async def test_views_holding_and_rooms_of(hass: HomeAssistant) -> None:
    assert rooms_of(hass) is None
    _motion(hass, "on")
    entry, rooms = await _kitchen(hass, _signal(MOTION))
    assert rooms_of(hass) is rooms

    view = rooms.views()["kitchen"]
    assert isinstance(view, RoomView)
    assert view.subentry_id == _subentry_id(entry, "kitchen")
    [signal] = view.signals
    assert signal.entity_id == MOTION
    assert signal.on and not signal.stuck and not signal.missing
    assert signal.since == hass.states.get(MOTION).last_changed.timestamp()
    assert rooms.holding("kitchen")
    assert not rooms.holding("study")

    calls: list[None] = []
    rooms.async_add_listener(lambda: calls.append(None))
    _motion(hass, "off")
    await hass.async_block_till_done()
    # The view changed (since), the detector still counts its minutes.
    assert calls
    assert rooms.views()["kitchen"].signals[0].on

    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert rooms_of(hass) is None


async def test_the_device_is_the_area(hass: HomeAssistant) -> None:
    _motion(hass, "off")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    subentry_id = _subentry_id(entry, "kitchen")
    device = _device(hass, entry, subentry_id)
    assert device is not None
    assert device.name == "Kitchen"
    assert device.model == "Room"
    assert device.area_id == "kitchen"
    assert device.config_entry_id == entry.entry_id
    assert device.config_subentry_id == subentry_id
    registered = er.async_get(hass).async_get(_entity_id(hass, subentry_id))
    assert registered.config_subentry_id == subentry_id
    assert registered.device_id == device.id


# -- changes in place --------------------------------------------------


async def test_changes_apply_in_place(
    hass: HomeAssistant, mock_upstream, freezer: FrozenDateTimeFactory
) -> None:
    top = floor(hass, sensor("study", "Study"))
    coordinator = await _setup(hass, top)
    _motion(hass, "off")
    hass.states.async_set(LIGHT, "on")
    entry, rooms = await _kitchen(hass, _signal(MOTION))
    study = _area(hass, "Study")
    kitchen_id = _subentry_id(entry, "kitchen")
    kitchen_entity = _entity_id(hass, kitchen_id)

    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
        # Added.
        hass.config_entries.async_add_subentry(
            entry,
            _subentry(study, "Study", _signal(SECOND_MOTION)),
        )
        await hass.async_block_till_done()
        study_id = _subentry_id(entry, study)
        assert _entity_id(hass, study_id) is not None

        # Changed: the same entity, the new signals.
        kitchen = entry.subentries[kitchen_id]
        hass.config_entries.async_update_subentry(
            entry,
            kitchen,
            data={CONF_AREA: "kitchen", CONF_SIGNALS: [_signal(LIGHT)]},
        )
        await hass.async_block_till_done()
        assert _entity_id(hass, kitchen_id) == kitchen_entity
        await _wait(hass, freezer, 91)
        # Only a light: it never starts, and without a detector never empty.
        assert hass.states.get(kitchen_entity).state == "unknown"

        # Emptied: the entity leaves the registry.
        hass.config_entries.async_update_subentry(
            entry, kitchen, data={CONF_AREA: "kitchen", CONF_SIGNALS: []}
        )
        await hass.async_block_till_done()
        assert _entity_id(hass, kitchen_id) is None
        assert hass.states.get(kitchen_entity) is None
        assert kitchen_id not in rooms.data["rooms"]

        # Filled again: back.
        hass.config_entries.async_update_subentry(
            entry,
            kitchen,
            data={CONF_AREA: "kitchen", CONF_SIGNALS: [_signal(MOTION)]},
        )
        await hass.async_block_till_done()
        assert _entity_id(hass, kitchen_id) is not None

        # Removed.
        hass.config_entries.async_remove_subentry(entry, study_id)
        await hass.async_block_till_done()
        assert _entity_id(hass, study_id) is None
        assert study_id not in rooms.data["rooms"]

    reload.assert_not_called()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data is rooms
    assert top.state is ConfigEntryState.LOADED
    assert top.runtime_data.coordinator is coordinator
    assert mock_upstream["Study"].running


def _subentry(area: str, title: str, *signals: dict[str, Any]) -> ConfigSubentry:
    room = _room(area, title, *signals)
    return ConfigSubentry(
        data=MappingProxyType(room["data"]),
        subentry_type=room["subentry_type"],
        title=room["title"],
        unique_id=room["unique_id"],
    )


async def test_a_change_keeps_what_the_room_knew(hass: HomeAssistant) -> None:
    _motion(hass, "on")
    hass.states.async_set(LIGHT, "off")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    _motion(hass, "off")
    await hass.async_block_till_done()
    assert _state(hass, entry, "kitchen").state == "on"

    subentry = entry.subentries[_subentry_id(entry, "kitchen")]
    hass.config_entries.async_update_subentry(
        entry,
        subentry,
        data={CONF_AREA: "kitchen", CONF_SIGNALS: [_signal(MOTION), _signal(LIGHT)]},
    )
    await hass.async_block_till_done()
    # Still within the five minutes of the detector.
    assert _state(hass, entry, "kitchen").state == "on"


# -- registries --------------------------------------------------------


async def test_area_renamed_and_removed(hass: HomeAssistant) -> None:
    _motion(hass, "off")
    entry, rooms = await _kitchen(hass, _signal(MOTION))
    subentry_id = _subentry_id(entry, "kitchen")
    entity_id = _entity_id(hass, subentry_id)
    areas = ar.async_get(hass)

    areas.async_update("kitchen", name="Galley")
    await hass.async_block_till_done()
    assert entry.subentries[subentry_id].title == "Galley"
    assert _device(hass, entry, subentry_id).name == "Galley"
    assert _entity_id(hass, subentry_id) == entity_id

    areas.async_delete("kitchen")
    await hass.async_block_till_done()
    assert subentry_id not in entry.subentries
    assert _entity_id(hass, subentry_id) is None
    assert _device(hass, entry, subentry_id) is None
    assert rooms.data == {"rooms": {}}


@pytest.mark.parametrize(
    ("name", "expected"),
    [("Library", "library"), ("Café Süd", "cafe_sud")],
)
async def test_new_room_id_has_the_area_once(
    hass: HomeAssistant, name: str, expected: str
) -> None:
    _motion(hass, "off")
    area = _area(hass, name)
    entry = _entry(hass, _room(area, name, _signal(MOTION)))
    await _start(hass, entry)
    assert _entity_id(hass, _subentry_id(entry, area)) == (
        f"binary_sensor.{expected}_occupied"
    )


async def test_taken_room_id_gets_a_suffix(hass: HomeAssistant) -> None:
    _motion(hass, "off")
    er.async_get(hass).async_get_or_create(
        "binary_sensor",
        "demo",
        "other",
        suggested_object_id="library_occupied",
    )
    area = _area(hass, "Library")
    entry = _entry(hass, _room(area, "Library", _signal(MOTION)))
    await _start(hass, entry)
    assert (
        _entity_id(hass, _subentry_id(entry, area))
        == "binary_sensor.library_occupied_2"
    )


async def test_existing_room_id_is_kept(hass: HomeAssistant) -> None:
    _motion(hass, "off")
    area = _area(hass, "Library")
    entry = _entry(hass, _room(area, "Library", _signal(MOTION)))
    subentry_id = _subentry_id(entry, area)
    er.async_get(hass).async_get_or_create(
        "binary_sensor",
        DOMAIN,
        f"{subentry_id}_occupied",
        suggested_object_id="reading_nook",
        config_entry=entry,
        config_subentry_id=subentry_id,
    )
    await _start(hass, entry)
    assert _entity_id(hass, subentry_id) == "binary_sensor.reading_nook"

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert _entity_id(hass, subentry_id) == "binary_sensor.reading_nook"

    ar.async_get(hass).async_update(area, name="Study")
    await hass.async_block_till_done()
    assert _entity_id(hass, subentry_id) == "binary_sensor.reading_nook"


async def test_entity_id_renamed(hass: HomeAssistant) -> None:
    entities = er.async_get(hass)
    registered = entities.async_get_or_create(
        "binary_sensor",
        "demo",
        "kitchen-motion-1",
        suggested_object_id="kitchen_motion",
        original_device_class="motion",
    )
    assert registered.entity_id == MOTION
    _motion(hass, "on")
    entry, rooms = await _kitchen(hass, _signal(MOTION, minutes=3))
    assert _state(hass, entry, "kitchen").state == "on"

    renamed = "binary_sensor.galley_motion"
    entities.async_update_entity(MOTION, new_entity_id=renamed)
    await hass.async_block_till_done()
    subentry = entry.subentries[_subentry_id(entry, "kitchen")]
    assert subentry.data[CONF_SIGNALS] == [{"entity_id": renamed, "minutes": 3}]
    # The room follows the new id.
    hass.states.async_set(renamed, "on", {"device_class": "motion"})
    await hass.async_block_till_done()
    assert rooms.views()["kitchen"].signals[0].entity_id == renamed
    assert _state(hass, entry, "kitchen").state == "on"


# -- restart -----------------------------------------------------------


async def test_restart_keeps_an_occupied_room(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    _motion(hass, "on")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    assert _state(hass, entry, "kitchen").state == "on"

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["rooms"][_subentry_id(entry, "kitchen")]["occupied"] is True

    # Back, but the detector is not yet there.
    await _wait(hass, freezer, 60)
    _motion(hass, "unavailable")
    await _start(hass, entry)
    assert _state(hass, entry, "kitchen").state == "on"
    await _wait(hass, freezer, 85)
    assert _state(hass, entry, "kitchen").state == "on"
    # Its last on counts as off since the save: five minutes from there, then
    # unknown, never empty.
    await _wait(hass, freezer, 5 * 60 - 145 + 1)
    assert _state(hass, entry, "kitchen").state == "unknown"


async def test_restart_detector_off_still_counts_its_minutes(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "on")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    await _wait(hass, freezer, 60)
    _motion(hass, "off")
    await _start(hass, entry)
    # Off since the snapshot, so its five minutes run from there.
    assert _state(hass, entry, "kitchen").state == "on"
    await _wait(hass, freezer, 4 * 60 + 1)
    assert _state(hass, entry, "kitchen").state == "off"


async def test_never_off_in_the_first_90_s_while_signals_are_missing(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "off")
    _motion(hass, "unavailable", SECOND_MOTION)
    entry, _ = await _kitchen(hass, _signal(MOTION), _signal(SECOND_MOTION))
    assert _state(hass, entry, "kitchen").state == "unknown"
    await _wait(hass, freezer, 89)
    assert _state(hass, entry, "kitchen").state == "unknown"
    # The others go on without it.
    await _wait(hass, freezer, 2)
    assert _state(hass, entry, "kitchen").state == "off"


async def test_a_snapshot_older_than_12_h_is_dropped(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    _motion(hass, "on")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    await _wait(hass, freezer, 12 * 3600 + 60)
    _motion(hass, "unavailable")
    await _start(hass, entry)
    assert _state(hass, entry, "kitchen").state == "unknown"


async def test_saved_after_a_change_and_removed_with_the_entry(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    _motion(hass, "off")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    _motion(hass, "on")
    await hass.async_block_till_done()
    await _wait(hass, freezer, 31)
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["rooms"][_subentry_id(entry, "kitchen")]["occupied"] is True

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert storage_key(entry) not in hass_storage


async def test_unload_leaves_no_listener_and_no_timer(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    before = dict(hass.bus.async_listeners())
    _motion(hass, "on")
    entry, rooms = await _kitchen(hass, _signal(MOTION))
    _motion(hass, "off")
    await hass.async_block_till_done()
    assert rooms._unsub_timer is not None

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert rooms._unsub_timer is None
    after = hass.bus.async_listeners()
    for event_type in (
        EVENT_STATE_CHANGED,
        ar.EVENT_AREA_REGISTRY_UPDATED,
        er.EVENT_ENTITY_REGISTRY_UPDATED,
    ):
        assert after.get(event_type, 0) == before.get(event_type, 0), event_type

    # Neither a state nor time wakes it.
    calls: list[None] = []
    rooms.async_add_listener(lambda: calls.append(None))
    _motion(hass, "on")
    await _wait(hass, freezer, 10 * 60)
    assert calls == []


# -- a stuck detector is a repair --------------------------------------


def _stuck_issues(hass: HomeAssistant) -> dict[str, ir.IssueEntry]:
    return {
        issue_id: issue
        for (domain, issue_id), issue in ir.async_get(hass).issues.items()
        if domain == DOMAIN and issue_id.endswith("_stuck")
    }


async def test_stuck_detector_is_a_repair_until_it_reports_off(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "on")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    sub = _subentry_id(entry, "kitchen")
    await _wait(hass, freezer, 24 * 3600 - 60)
    assert _stuck_issues(hass) == {}

    await _wait(hass, freezer, 120)
    issue_id = f"{entry.entry_id}_{sub}_{MOTION}_stuck"
    issues = _stuck_issues(hass)
    # Not registered: the entity id stands for the registry id.
    assert list(issues) == [issue_id]
    issue = issues[issue_id]
    assert issue.translation_key == "detector_stuck"
    assert issue.is_fixable is False
    assert issue.translation_placeholders == {
        "detector": "kitchen motion",
        "room": "Kitchen",
    }
    # It no longer counts.
    assert _state(hass, entry, "kitchen").state != "on"

    _motion(hass, "off")
    await hass.async_block_till_done()
    assert _stuck_issues(hass) == {}


async def test_stuck_repair_uses_the_registry_id_and_survives_a_restart(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    registered = er.async_get(hass).async_get_or_create(
        "binary_sensor", "test", "motion-1", suggested_object_id="kitchen_motion"
    )
    assert registered.entity_id == MOTION
    _motion(hass, "on")
    entry, _ = await _kitchen(hass, _signal(MOTION))
    sub = _subentry_id(entry, "kitchen")
    await _wait(hass, freezer, 24 * 3600 + 60)
    expected = f"{entry.entry_id}_{sub}_{registered.id}_stuck"
    assert list(_stuck_issues(hass)) == [expected]

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    await _wait(hass, freezer, 60)
    await _start(hass, entry)
    # No new 24 h.
    assert list(_stuck_issues(hass)) == [expected]


async def test_stuck_repair_goes_with_the_signal_and_with_the_room(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    _motion(hass, "on")
    _motion(hass, "off", SECOND_MOTION)
    entry, _ = await _kitchen(hass, _signal(MOTION), _signal(SECOND_MOTION))
    kitchen_id = _subentry_id(entry, "kitchen")
    await _wait(hass, freezer, 24 * 3600 + 60)
    assert len(_stuck_issues(hass)) == 1

    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries[kitchen_id],
        data={CONF_AREA: "kitchen", CONF_SIGNALS: [_signal(SECOND_MOTION)]},
    )
    await hass.async_block_till_done()
    assert _stuck_issues(hass) == {}

    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries[kitchen_id],
        data={CONF_AREA: "kitchen", CONF_SIGNALS: [_signal(MOTION)]},
    )
    await hass.async_block_till_done()
    await _wait(hass, freezer, 24 * 3600 + 60)
    assert len(_stuck_issues(hass)) == 1

    hass.config_entries.async_remove_subentry(entry, kitchen_id)
    await hass.async_block_till_done()
    assert _stuck_issues(hass) == {}


# -- diagnostics -------------------------------------------------------


async def test_diagnostics_hold_no_name_area_or_entity_id(
    hass: HomeAssistant, hass_client
) -> None:
    _motion(hass, "on")
    hass.states.async_set(LIGHT, "off")
    area = _area(hass, "Kitchen")
    entry = _entry(
        hass,
        _room(area, "Kitchen", _signal(MOTION), _signal(LIGHT, role="present")),
        _room("pantry", "Pantry"),
    )
    await _start(hass, entry)

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    assert result["rooms"] == [
        {
            "signals": [
                {
                    "domain": "binary_sensor",
                    "role": "present",
                    "minutes": 5,
                    "signal": True,
                },
                {"domain": "light", "role": "present", "minutes": 0, "signal": True},
            ],
            "state": {
                "occupied": True,
                "reason": "signal",
                "sensors_missing": 0,
                "stuck": 0,
            },
        },
        {"signals": [], "state": None},
    ]
    text = json.dumps(result)
    for secret in (
        "Kitchen",
        "kitchen",
        "Pantry",
        "pantry",
        MOTION,
        LIGHT,
        entry.entry_id,
        *(subentry.subentry_id for subentry in entry.subentries.values()),
    ):
        assert secret not in text, secret
