"""Devices hang in the order of ADR-0008: floor, room, sensors and places.

Rooms, sensors and places are invented.
"""

from __future__ import annotations

import logging

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_ROOMS,
    CONF_X,
    CONF_Y,
    DOMAIN,
)

from .conftest import FakeUpstream
from .test_coordinator import _box, _setup
from .test_model import floor, place, room, sensor


def _rooms():
    return [
        room("den", "Den", [_box(0.0, 0.0, 4.0, 4.0)]),
        room("hall", "Hall", [_box(4.0, 0.0, 8.0, 4.0)]),
    ]


def _device(hass: HomeAssistant, entry, subject_id: str) -> dr.DeviceEntry:
    device = dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, subject_id), entry.entry_id
    )
    assert device is not None, subject_id
    return device


def _parent(hass: HomeAssistant, entry, subject_id: str) -> str | None:
    via = _device(hass, entry, subject_id).via_device_id
    if via is None:
        return None
    device = dr.async_get(hass).async_get(via)
    (identifier,) = device.identifiers
    return identifier[1]


def _at(x: float, y: float, **extra):
    return {CONF_X: x, CONF_Y: y, **extra}


async def test_order_of_the_devices(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        *_rooms(),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
        place("porch", "Porch", **{CONF_BOX: _box(20.0, 20.0, 21.0, 21.0)}),
        sensor("one", "One", **_at(1.0, 1.0, **{CONF_ROOMS: ["den"]})),
        # Hangs in the hall: the second room it names is nearer.
        sensor("two", "Two", **_at(7.0, 1.0, **{CONF_ROOMS: ["den", "hall"]})),
        # On the shared wall: equally near, the first in the stored order.
        sensor("wall", "Wall", **_at(4.0, 1.0, **{CONF_ROOMS: ["hall", "den"]})),
        sensor("free", "Free"),
    )
    await _setup(hass, entry)
    assert _parent(hass, entry, entry.entry_id) is None
    assert _device(hass, entry, entry.entry_id).model == "Floor"
    assert _parent(hass, entry, "den") == entry.entry_id
    assert _device(hass, entry, "den").model == "Room"
    assert _parent(hass, entry, "desk") == "den"
    assert _device(hass, entry, "desk").model == "Place"
    assert _parent(hass, entry, "porch") == entry.entry_id
    assert _parent(hass, entry, "one") == "den"
    assert _device(hass, entry, "one").model == "Sensor"
    assert _parent(hass, entry, "two") == "hall"
    assert _parent(hass, entry, "wall") == "hall"
    assert _parent(hass, entry, "free") == entry.entry_id


async def test_every_device_is_a_service(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        *_rooms(),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
        sensor("one", "One", **_at(1.0, 1.0, **{CONF_ROOMS: ["den"]})),
    )
    await _setup(hass, entry)
    devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    assert len(devices) == 5
    assert all(d.entry_type is dr.DeviceEntryType.SERVICE for d in devices)


async def test_a_device_stored_without_entry_type_gets_it(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        *_rooms(),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
    )
    entry.add_to_hass(hass)
    registry = dr.async_get(hass)
    old = {}
    for subject_id, name in (
        (entry.entry_id, "Top floor"),
        ("den", "Den"),
        ("desk", "Desk"),
    ):
        created = registry.async_get_or_create(
            config_entry_id=entry.entry_id,
            identifiers={(DOMAIN, subject_id)},
            name=name,
        )
        assert created.entry_type is None
        old[subject_id] = created.id
    await _setup(hass, entry)
    for subject_id, device_id in old.items():
        device = _device(hass, entry, subject_id)
        assert device.id == device_id
        assert device.entry_type is dr.DeviceEntryType.SERVICE
    assert _device(hass, entry, "desk").name == "Desk"


async def test_a_removed_room_moves_its_devices_to_the_floor(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        *_rooms(),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
        sensor("one", "One", **_at(1.0, 1.0, **{CONF_ROOMS: ["den", "hall"]})),
        sensor("two", "Two", **_at(1.0, 1.0, **{CONF_ROOMS: ["den"]})),
    )
    await _setup(hass, entry)
    assert _parent(hass, entry, "one") == "den"

    hass.config_entries.async_remove_subentry(entry, "den")
    await hass.async_block_till_done()
    assert _parent(hass, entry, "desk") == entry.entry_id
    assert _parent(hass, entry, "one") == "hall"
    assert _parent(hass, entry, "two") == entry.entry_id


async def test_a_floor_without_rooms(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study"),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
    )
    await _setup(hass, entry)
    assert _parent(hass, entry, "study") == entry.entry_id
    assert _parent(hass, entry, "desk") == entry.entry_id
    assert _device(hass, entry, "desk").name == "Desk"
    assert _device(hass, entry, entry.entry_id).name == "Top floor"


async def test_names_given_by_the_user_stay(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = floor(hass, sensor("study", "Study"))
    await _setup(hass, entry)
    registry = dr.async_get(hass)
    registry.async_update_device(
        _device(hass, entry, "study").id, name_by_user="My sensor"
    )
    hass.config_entries.async_update_entry(entry, title="Renamed")
    await hass.async_block_till_done()
    device = _device(hass, entry, "study")
    assert device.name_by_user == "My sensor"
    assert len(registry.devices) == 2


async def test_unreadable_subentries_get_no_device(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    broken_room = room("broken", "Broken", "not boxes")
    broken_place = place("bad", "Bad")
    del broken_place["data"][CONF_BOX]
    broken_sensor = sensor("dead", "Dead")
    del broken_sensor["data"][CONF_X]
    entry = floor(
        hass, broken_room, broken_place, broken_sensor, sensor("study", "Study")
    )
    await _setup(hass, entry)
    registry = dr.async_get(hass)
    for subject_id in ("broken", "bad", "dead"):
        assert (
            registry.async_get_device_by_identifier(
                (DOMAIN, subject_id), entry.entry_id
            )
            is None
        )
    assert _device(hass, entry, "study")


async def test_no_deprecation_warning(
    hass: HomeAssistant,
    mock_upstream: FakeUpstream,
    caplog: pytest.LogCaptureFixture,
) -> None:
    entry = floor(
        hass,
        *_rooms(),
        place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
        sensor("one", "One", **_at(1.0, 1.0, **{CONF_ROOMS: ["den"]})),
    )
    with caplog.at_level(logging.WARNING):
        await _setup(hass, entry)
    assert "deprecat" not in caplog.text.lower()
