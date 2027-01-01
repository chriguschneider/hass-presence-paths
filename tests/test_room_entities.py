"""Rooms as entities: Occupied and People, like the floor (ADR-0008).

Alex sits in a den and walks into a hall that lies behind it; both rooms are
invented, the plan is that of ``test_coordinator.py``.
"""

from __future__ import annotations

import json

from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks.const import CONF_BOX, CONF_ROOMS, DOMAIN

from .conftest import FakeUpstream
from .test_coordinator import (
    AT_DESK,
    _box,
    _desk,
    _run,
    _setup,
    whole_second,
)
from .test_model import floor, place, room, sensor

DEN = "binary_sensor.den_occupied"
HALL = "binary_sensor.hall_occupied"
FLOOR = "binary_sensor.top_floor_occupied"
# Well inside the hall: a track within 0.3 m of the den keeps its room.
IN_HALL = (1.37, 5.93)


async def _to_hall(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    upstream: FakeUpstream,
    seconds: int,
) -> None:
    """Alex walks from the desk into the hall (one track, 0.4 m per second),
    then stands there until `seconds` have passed."""
    y = AT_DESK[1]
    for _ in range(seconds):
        y = min(y + 0.4, IN_HALL[1])
        await _run(hass, freezer, 1, upstream, (IN_HALL[0], y))


def _rooms():
    return [
        room("den", "Den", [_box(0.0, 0.0, 4.0, 4.0)]),
        room("hall", "Hall", [_box(0.0, 4.0, 4.0, 8.0)]),
    ]


def _flat(hass: HomeAssistant, *subentries):
    return floor(hass, sensor("study", "Study", heading=90.0), *_rooms(), *subentries)


def _state(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state.state


async def test_alex_enters_the_den_and_leaves_for_the_hall(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _flat(hass))
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    assert _state(hass, DEN) == STATE_ON
    assert _state(hass, "sensor.den_people") == "1"
    assert hass.states.get(DEN).attributes["reason"] == "seen"
    assert _state(hass, FLOOR) == STATE_ON

    await _to_hall(hass, freezer, mock_upstream, 30)
    assert _state(hass, DEN) == STATE_OFF
    assert _state(hass, "sensor.den_people") == "0"
    assert hass.states.get(DEN).attributes["reason"] == "path_out"
    assert _state(hass, HALL) == STATE_ON
    assert _state(hass, FLOOR) == STATE_ON


async def test_unknown_while_the_only_sensor_is_offline(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _flat(hass))
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    await _to_hall(hass, freezer, mock_upstream, 30)
    assert _state(hass, DEN) == STATE_OFF

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 61)
    assert _state(hass, DEN) == STATE_UNKNOWN
    assert hass.states.get(DEN).attributes["sensors_missing"] == 1
    assert _state(hass, "sensor.den_people") == STATE_UNKNOWN


async def test_a_room_of_another_sensor_stays_known(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", heading=90.0, **{CONF_ROOMS: ["den"]}),
        sensor("corridor", "Corridor", heading=90.0, **{CONF_ROOMS: ["hall"]}),
        *_rooms(),
    )
    await _setup(hass, entry)
    await _run(hass, freezer, 10)
    assert _state(hass, DEN) == STATE_OFF

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 61)
    assert _state(hass, DEN) == STATE_UNKNOWN
    assert _state(hass, HALL) == STATE_OFF
    assert hass.states.get(HALL).attributes["sensors_missing"] == 0


async def test_two_sensors_one_offline_goes_on(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", heading=90.0),
        sensor("corner", "Corner", heading=90.0),
        *_rooms(),
    )
    await _setup(hass, entry)
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    assert _state(hass, DEN) == STATE_ON

    mock_upstream["Corner"].set_connected(False)
    await _run(hass, freezer, 61, mock_upstream, AT_DESK)
    assert _state(hass, DEN) == STATE_ON
    assert hass.states.get(DEN).attributes["sensors_missing"] == 1


async def test_an_occupied_place_keeps_its_room_on(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _flat(hass, _desk()))
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    # Alex lies still: nobody is seen any more.
    await _run(hass, freezer, 60)
    assert _state(hass, "binary_sensor.desk_occupied") == STATE_ON
    assert _state(hass, DEN) == STATE_ON


async def test_attributes_and_no_coordinate(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    freezer.move_to(whole_second())
    await _setup(hass, _flat(hass))
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    await _to_hall(hass, freezer, mock_upstream, 10)

    extra = set(hass.states.get(DEN).attributes) - {"device_class", "friendly_name"}
    assert extra == {"reason", "last_seen", "sensors_missing"}
    states = [
        s
        for s in hass.states.async_all()
        if s.entity_id.startswith(("binary_sensor.", "sensor."))
    ]
    dumped = json.dumps([s.as_dict() for s in states], default=str)
    for value in (*AT_DESK, *IN_HALL):
        assert str(value) not in dumped


async def test_last_seen_alone_does_not_call_listeners(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    coordinator = await _setup(hass, _flat(hass))
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)
    calls: list[int] = []
    coordinator.async_add_listener(lambda: calls.append(1))
    await _run(hass, freezer, 5, mock_upstream, AT_DESK)
    assert calls == []


async def test_rename_keeps_the_entity_and_remove_removes_it(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = _flat(hass, _desk())
    await _setup(hass, entry)
    registry = er.async_get(hass)
    before = registry.async_get(DEN)
    assert before.unique_id == "den_occupied"
    assert registry.async_get("sensor.den_people").unique_id == "den_people"

    hass.config_entries.async_update_subentry(
        entry, entry.subentries["den"], title="Workroom"
    )
    await hass.async_block_till_done()
    assert registry.async_get(DEN).id == before.id
    device = dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, "den"), entry.entry_id
    )
    assert device.name == "Workroom"

    hass.config_entries.async_remove_subentry(entry, "den")
    await hass.async_block_till_done()
    assert registry.async_get(DEN) is None
    assert registry.async_get("sensor.den_people") is None
    assert hass.states.get(DEN) is None
    for entity_id in (FLOOR, HALL, "binary_sensor.desk_occupied"):
        assert hass.states.get(entity_id) is not None


async def test_a_room_that_cannot_be_read_has_no_entity(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    broken = room("broken", "Broken", "not boxes")
    entry = floor(hass, sensor("study", "Study"), broken, *_rooms())
    await _setup(hass, entry)
    registry = er.async_get(hass)
    find = registry.async_get_entity_id
    assert find("binary_sensor", DOMAIN, "broken_occupied") is None
    assert find("sensor", DOMAIN, "broken_people") is None
    assert find("binary_sensor", DOMAIN, "den_occupied")


async def test_a_floor_without_rooms_has_no_room_data(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study"),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 2.0, 2.0, 3.0)}),
    )
    coordinator = await _setup(hass, entry)
    assert coordinator.data["rooms"] == {}


async def test_diagnostics_show_the_room_by_id_and_no_name(
    hass: HomeAssistant,
    hass_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    await _run(hass, freezer, 16, mock_upstream, AT_DESK)

    diagnostics = await get_diagnostics_for_config_entry(hass, hass_client, entry)
    rooms = diagnostics["coordinator"]["data"]["rooms"]
    assert set(rooms) == {"den", "hall"}
    assert rooms["den"]["occupied"] is True
    dumped = json.dumps(diagnostics)
    assert "Den" not in dumped
    assert "Hall" not in dumped
