"""A drawn room takes over the room from signals of its area (ADR-0012, #218).

Alex, the den, the hall, the kitchen and every entity in here are invented; the
plan is that of ``test_room_entities.py``.
"""

from __future__ import annotations

from pathlib import Path
from types import MappingProxyType
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryDisabler, ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.const import DOMAIN, SUBENTRY_ROOM

from .conftest import FakeUpstream
from .test_coordinator import AT_DESK, _run, _setup
from .test_model import _box, floor, room, sensor
from .test_signal_rooms import _area, _entry, _room, _signal, _start, _subentry_id

MOTION = "binary_sensor.den_motion"
LAMP = "light.den_lamp"
KITCHEN_MOTION = "binary_sensor.kitchen_motion"
# Renamed by the user, so only a move keeps it.
AREA_ENTITY = "binary_sensor.den_presence"
ROOM_SAVE = f"{DOMAIN}/room/save"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _den() -> dict[str, Any]:
    return room("den", "Den", [_box(0.0, 0.0, 4.0, 4.0)])


def _hall() -> dict[str, Any]:
    return room("hall", "Hall", [_box(0.0, 4.0, 4.0, 8.0)])


def _floor(hass: HomeAssistant, *rooms: dict[str, Any], **extra) -> MockConfigEntry:
    return floor(hass, sensor("study", "Study", heading=90.0), *rooms, **extra)


def _den_state(hass: HomeAssistant):
    """The state of the drawn den's *Occupied*, whatever its entity id."""
    entity_id = _find(hass, "den_occupied")
    assert entity_id is not None
    state = hass.states.get(entity_id)
    assert state is not None
    return state


def _motion(hass: HomeAssistant, value: str) -> None:
    hass.states.async_set(MOTION, value, {"device_class": "motion"})


def _find(hass: HomeAssistant, unique_id: str) -> str | None:
    return er.async_get(hass).async_get_entity_id("binary_sensor", DOMAIN, unique_id)


def _rooms_with_den(hass: HomeAssistant, *signals: dict[str, Any]):
    area = _area(hass, "Den")
    entry = _entry(hass, _room(area, "Den", *(signals or (_signal(MOTION),))))
    return area, entry


async def _area_room(hass: HomeAssistant) -> tuple[str, MockConfigEntry, str]:
    """The den as a room from signals, its entity renamed by the user."""
    _motion(hass, "off")
    area, rooms = _rooms_with_den(hass)
    await _start(hass, rooms)
    signal_id = _subentry_id(rooms, area)
    entity_id = _find(hass, f"{signal_id}_occupied")
    assert entity_id is not None
    er.async_get(hass).async_update_entity(
        entity_id, new_entity_id=AREA_ENTITY, name="Den presence"
    )
    await hass.async_block_till_done()
    assert hass.states.get(AREA_ENTITY) is not None
    return area, rooms, signal_id


def _draw_den(hass: HomeAssistant, top: MockConfigEntry) -> None:
    hass.config_entries.async_add_subentry(
        top,
        ConfigSubentry(
            data=MappingProxyType(_den()["data"]),
            subentry_id="den",
            subentry_type=SUBENTRY_ROOM,
            title="Den",
            unique_id=None,
        ),
    )


def _assert_taken_over(
    hass: HomeAssistant,
    top: MockConfigEntry,
    rooms: MockConfigEntry,
    area: str,
    signal_id: str,
    registry_id: str,
) -> None:
    registry = er.async_get(hass)
    moved = registry.async_get(AREA_ENTITY)
    assert moved is not None
    assert moved.id == registry_id
    assert moved.unique_id == "den_occupied"
    assert moved.name == "Den presence"
    assert moved.config_entry_id == top.entry_id
    assert moved.config_subentry_id == "den"
    device = dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, "den"), top.entry_id
    )
    assert device is not None and moved.device_id == device.id
    # The drawn room's device has no area: the entity keeps the den's.
    assert moved.area_id == area
    # One *Occupied*: the "Rooms" entry has none left, nor the area's device.
    assert _find(hass, f"{signal_id}_occupied") is None
    assert er.async_entries_for_config_entry(registry, rooms.entry_id) == []
    assert (
        dr.async_get(hass).async_get_device_by_identifier(
            (DOMAIN, signal_id), rooms.entry_id
        )
        is None
    )
    assert _find(hass, "den_occupied") == AREA_ENTITY
    assert registry.async_get_entity_id("sensor", DOMAIN, "den_people") is not None
    state = hass.states.get(AREA_ENTITY)
    assert state is not None and state.state != STATE_UNAVAILABLE
    assert set(state.attributes) >= {"reason", "last_seen", "sensors_missing"}


# -- the move -------------------------------------------------------------


async def test_drawn_later_takes_over_the_entity_of_the_area(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    area, rooms, signal_id = await _area_room(hass)
    before = er.async_get(hass).async_get(AREA_ENTITY)
    top = _floor(hass, _hall())
    await _setup(hass, top)
    assert _find(hass, f"{signal_id}_occupied") == AREA_ENTITY

    _draw_den(hass, top)
    await hass.async_block_till_done()

    _assert_taken_over(hass, top, rooms, area, signal_id, before.id)
    # The signals stay in the "Rooms" entry and are still followed.
    assert area in rooms.runtime_data.views()


@pytest.mark.parametrize("first", ["rooms", "floor"])
@pytest.mark.parametrize("moved_before", [True, False])
async def test_the_same_after_a_restart_whichever_loads_first(
    hass: HomeAssistant, mock_upstream: FakeUpstream, first: str, moved_before: bool
) -> None:
    area, rooms, signal_id = await _area_room(hass)
    before = er.async_get(hass).async_get(AREA_ENTITY)
    top = _floor(hass, _den())
    if moved_before:
        await _setup(hass, top)
        await hass.config_entries.async_unload(top.entry_id)
    await hass.config_entries.async_unload(rooms.entry_id)
    await hass.async_block_till_done()

    order = [rooms, top] if first == "rooms" else [top, rooms]
    for entry in order:
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()

    _assert_taken_over(hass, top, rooms, area, signal_id, before.id)


async def test_drawn_first_keeps_its_own_and_nothing_moves(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    top = _floor(hass, _den(), _hall())
    await _setup(hass, top)
    own = er.async_get(hass).async_get("binary_sensor.den_occupied")
    assert own is not None and own.unique_id == "den_occupied"

    _motion(hass, "off")
    area, rooms = _rooms_with_den(hass)
    await _start(hass, rooms)
    signal_id = _subentry_id(rooms, area)
    assert _find(hass, f"{signal_id}_occupied") is None

    # A reload of the floor moves nothing either.
    hass.config_entries.async_update_subentry(
        top, top.subentries["hall"], title="Corridor"
    )
    await hass.async_block_till_done()
    assert er.async_get(hass).async_get("binary_sensor.den_occupied").id == own.id
    assert _find(hass, f"{signal_id}_occupied") is None
    assert er.async_entries_for_config_entry(er.async_get(hass), rooms.entry_id) == []


async def test_a_switched_off_floor_claims_its_areas(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    off = MockConfigEntry(
        domain=DOMAIN,
        title="Attic",
        data={"name": "Attic"},
        subentries_data=[_den()],
        disabled_by=ConfigEntryDisabler.USER,
    )
    off.add_to_hass(hass)
    _motion(hass, "off")
    area, rooms = _rooms_with_den(hass)
    await _start(hass, rooms)
    assert _find(hass, f"{_subentry_id(rooms, area)}_occupied") is None


# -- removing the drawn room ---------------------------------------------


@pytest.mark.parametrize("how", ["room", "floor"])
async def test_without_the_drawn_room_the_area_has_an_entity_again(
    hass: HomeAssistant, mock_upstream: FakeUpstream, how: str
) -> None:
    _area_id, rooms, signal_id = await _area_room(hass)
    top = _floor(hass, _den(), _hall())
    await _setup(hass, top)
    assert _find(hass, f"{signal_id}_occupied") is None

    if how == "room":
        hass.config_entries.async_remove_subentry(top, "den")
    else:
        await hass.config_entries.async_remove(top.entry_id)
    await hass.async_block_till_done()

    assert _find(hass, "den_occupied") is None
    entity_id = _find(hass, f"{signal_id}_occupied")
    assert entity_id is not None
    state = hass.states.get(entity_id)
    assert state is not None and state.state == STATE_OFF
    device = dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, signal_id), rooms.entry_id
    )
    assert device is not None and device.area_id == _area_id


# -- holding --------------------------------------------------------------


async def _seen_then_still(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, upstream: FakeUpstream
) -> None:
    """Alex is seen in the den, then sits still for six minutes: longer than a
    room stays occupied after the last sighting (5 min, docs/engine.md)."""
    await _run(hass, freezer, 16, upstream, AT_DESK)
    assert _den_state(hass).state == STATE_ON


async def test_a_detector_holds_an_occupied_drawn_room(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    _motion(hass, "off")
    _area_id, rooms = _rooms_with_den(hass, _signal(MOTION, minutes=0))
    await _start(hass, rooms)
    top = _floor(hass, _den(), _hall())
    await _setup(hass, top)

    await _seen_then_still(hass, freezer, mock_upstream)
    _motion(hass, "on")
    await _run(hass, freezer, 360, every=10)
    state = _den_state(hass)
    assert state.state == STATE_ON
    assert state.attributes["reason"] == "witness"

    _motion(hass, "off")
    await _run(hass, freezer, 2)
    assert _den_state(hass).state == STATE_OFF


async def test_without_a_signal_the_drawn_room_empties(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    _motion(hass, "off")
    _area_id, rooms = _rooms_with_den(hass, _signal(MOTION, minutes=0))
    await _start(hass, rooms)
    await _setup(hass, _floor(hass, _den(), _hall()))

    await _seen_then_still(hass, freezer, mock_upstream)
    await _run(hass, freezer, 360, every=10)
    assert _den_state(hass).state == STATE_OFF


async def test_a_detector_never_starts_a_drawn_room(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    _motion(hass, "on")
    _area_id, rooms = _rooms_with_den(hass, _signal(MOTION, minutes=0))
    await _start(hass, rooms)
    await _setup(hass, _floor(hass, _den(), _hall()))

    await _run(hass, freezer, 30)
    assert rooms.runtime_data.holding(_area_id)
    assert _den_state(hass).state == STATE_OFF


async def test_saving_signals_changes_the_hold_without_a_reload(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    _motion(hass, "off")
    kitchen = _area(hass, "Kitchen")
    hass.states.async_set(KITCHEN_MOTION, "off", {"device_class": "motion"})
    hass.states.async_set(LAMP, "off")
    # The den holds with a lamp that is off, so nothing holds it yet.
    den, rooms = _rooms_with_den(hass, _signal(LAMP))
    await _start(hass, rooms)
    top = _floor(hass, _den(), _hall())
    coordinator = await _setup(hass, top)
    sources = len(mock_upstream.created)

    async def save(area: str, signals: list[dict[str, Any]]) -> None:
        # A new connection each time: the frozen clock jumps past its heartbeat.
        client = await hass_ws_client(hass)
        await client.send_json_auto_id(
            {"type": ROOM_SAVE, "area_id": area, "signals": signals}
        )
        answer = await client.receive_json()
        assert answer["success"], answer
        await hass.async_block_till_done()

    await _seen_then_still(hass, freezer, mock_upstream)
    _motion(hass, "on")
    await save(den, [{"entity_id": MOTION, "role": "present", "minutes": 0}])
    await _run(hass, freezer, 360, every=10)
    assert _den_state(hass).attributes["reason"] == "witness"
    assert top.runtime_data.coordinator is coordinator

    await save(den, [])
    await _run(hass, freezer, 2)
    assert _den_state(hass).state == STATE_OFF

    # An area without a drawn room reloads no floor either.
    await save(
        kitchen, [{"entity_id": KITCHEN_MOTION, "role": "present", "minutes": 5}]
    )
    assert top.runtime_data.coordinator is coordinator
    assert len(mock_upstream.created) == sources
