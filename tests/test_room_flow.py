"""Rooms are subentries of a floor: add, change, the errors, no entity."""

from __future__ import annotations

from typing import Any

import pytest
from homeassistant.config_entries import SOURCE_RECONFIGURE, SOURCE_USER
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, InvalidData
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.const import (
    CONF_BOXES,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y_FROM,
    CONF_Y_TO,
    SUBENTRY_ROOM,
)

from .test_model import _box, floor, room, sensor

LIVING = {CONF_X_FROM: 0.0, CONF_Y_FROM: 0.0, CONF_X_TO: 4.0, CONF_Y_TO: 3.0}
NOOK = {CONF_X_FROM: 4.0, CONF_Y_FROM: 0.0, CONF_X_TO: 5.0, CONF_Y_TO: 1.5}


async def _start(hass: HomeAssistant, entry: MockConfigEntry, user_input: dict):
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_ROOM), context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
    return await hass.config_entries.subentries.async_configure(
        result["flow_id"], user_input
    )


async def test_add_a_room(hass: HomeAssistant) -> None:
    entry = floor(hass)
    result = await _start(hass, entry, {CONF_NAME: "Living room", CONF_BOXES: [LIVING]})

    assert result["type"] is FlowResultType.CREATE_ENTRY
    (subentry,) = entry.subentries.values()
    assert subentry.subentry_type == SUBENTRY_ROOM
    assert subentry.title == "Living room"
    assert dict(subentry.data) == {CONF_BOXES: [LIVING]}


async def test_two_boxes_make_an_l_shaped_room(hass: HomeAssistant) -> None:
    entry = floor(hass)
    # Corners entered the wrong way round are put in order.
    flipped = {CONF_X_FROM: 5.0, CONF_Y_FROM: 1.5, CONF_X_TO: 4.0, CONF_Y_TO: 0.0}
    result = await _start(
        hass, entry, {CONF_NAME: "Living room", CONF_BOXES: [LIVING, flipped]}
    )

    assert result["type"] is FlowResultType.CREATE_ENTRY
    (subentry,) = entry.subentries.values()
    assert subentry.data[CONF_BOXES] == [LIVING, NOOK]


async def test_a_room_needs_a_box(hass: HomeAssistant) -> None:
    entry = floor(hass)
    result = await _start(hass, entry, {CONF_NAME: "Study", CONF_BOXES: []})

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_BOXES: "no_box"}
    assert not entry.subentries


async def test_a_box_without_area_is_refused(hass: HomeAssistant) -> None:
    entry = floor(hass)
    flat = {**LIVING, CONF_X_TO: 0.0}
    result = await _start(hass, entry, {CONF_NAME: "Study", CONF_BOXES: [LIVING, flat]})

    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {CONF_BOXES: "box_no_area"}
    assert not entry.subentries


async def test_an_incomplete_box_never_reaches_the_flow(hass: HomeAssistant) -> None:
    entry = floor(hass)
    # The box selector requires all four values, so the form itself refuses.
    with pytest.raises(InvalidData):
        await _start(
            hass, entry, {CONF_NAME: "Study", CONF_BOXES: [{CONF_X_FROM: 1.0}]}
        )
    assert not entry.subentries


async def test_change_a_room(hass: HomeAssistant) -> None:
    entry = floor(hass, room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]))
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_ROOM),
        context={"source": SOURCE_RECONFIGURE, "subentry_id": "living"},
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "reconfigure"
    suggested: dict[str, Any] = {
        key.schema: (key.description or {}).get("suggested_value")
        for key in result["data_schema"].schema
    }
    assert suggested == {CONF_NAME: "Living room", CONF_BOXES: [LIVING]}

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {CONF_NAME: "Lounge", CONF_BOXES: [LIVING, NOOK]},
    )

    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    subentry = entry.subentries["living"]
    assert subentry.title == "Lounge"
    assert subentry.data[CONF_BOXES] == [LIVING, NOOK]


async def _reconfigure(hass: HomeAssistant, entry, subentry_id: str):
    return await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_ROOM),
        context={"source": SOURCE_RECONFIGURE, "subentry_id": subentry_id},
    )


async def test_overlapping_rooms_ask_first(hass: HomeAssistant) -> None:
    entry = floor(hass, room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]))
    result = await _start(
        hass, entry, {CONF_NAME: "Study", CONF_BOXES: [_box(3.0, 0.0, 6.0, 3.0)]}
    )

    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "room_overlaps"
    assert result["description_placeholders"]["rooms"] == "Living room"
    assert len(entry.subentries) == 1

    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert len(entry.subentries) == 2


async def test_touching_rooms_do_not_overlap(hass: HomeAssistant) -> None:
    entry = floor(hass, room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]))
    result = await _start(hass, entry, {CONF_NAME: "Study", CONF_BOXES: [NOOK]})
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_a_room_does_not_overlap_itself_when_changed(
    hass: HomeAssistant,
) -> None:
    entry = floor(hass, room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]))
    result = await _reconfigure(hass, entry, "living")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {CONF_NAME: "Lounge", CONF_BOXES: [_box(0.0, 0.0, 5.0, 3.0)]},
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    assert entry.subentries["living"].title == "Lounge"


async def test_changing_a_room_into_another_asks_first(hass: HomeAssistant) -> None:
    entry = floor(
        hass,
        room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]),
        room("study", "Study", [_box(4.0, 0.0, 6.0, 3.0)]),
    )
    result = await _reconfigure(hass, entry, "study")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {CONF_NAME: "Study", CONF_BOXES: [_box(3.0, 0.0, 6.0, 3.0)]},
    )
    assert result["step_id"] == "room_overlaps"
    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["reason"] == "reconfigure_successful"
    assert entry.subentries["study"].data[CONF_BOXES] == [_box(3.0, 0.0, 6.0, 3.0)]


async def test_a_room_creates_no_entity_and_no_device(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study"),
        room("living", "Living room", [_box(0.0, 0.0, 4.0, 3.0)]),
    )
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entities = er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
    devices = dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id)
    assert not [e for e in entities if "living" in e.unique_id]
    assert not [d for d in devices if "living" in str(d.identifiers)]
    assert (
        "living room"
        not in " ".join(e.entity_id + (e.original_name or "") for e in entities).lower()
    )
