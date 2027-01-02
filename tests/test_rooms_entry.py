"""The "Rooms" entry (ADR-0012): a second kind of entry, still empty.

It is created by code only, loads without doing anything and never reloads,
and nothing that expects a floor stumbles over it. The rooms, areas and
signals in here are invented.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import MappingProxyType
from unittest.mock import patch

import pytest
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, DATA_PANELS
from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    SOURCE_USER,
    ConfigEntryState,
    ConfigSubentry,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks import page
from custom_components.silly_walks.config_flow import (
    IntegrationConfigFlow,
    async_ensure_rooms_entry,
)
from custom_components.silly_walks.const import (
    CONF_AREA,
    CONF_ENTRY_TYPE,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_OUTDOOR_AREAS,
    CONF_SIGNALS,
    DOMAIN,
    ENTRY_ROOMS,
    ROOMS_UNIQUE_ID,
    SUBENTRY_SIGNAL_ROOM,
    is_rooms_entry,
)
from custom_components.silly_walks.overview import floor_entries
from custom_components.silly_walks.signal_rooms import SignalRooms

from .test_coordinator import _setup
from .test_model import floor, sensor

CARD = "silly-walks-card.js"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """Recordings go to a fresh config folder, not the shared test one."""
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _has_page(hass: HomeAssistant) -> bool:
    return DOMAIN in hass.data.get(DATA_PANELS, {})


def _has_card(hass: HomeAssistant) -> bool:
    urls = hass.data.get(DATA_EXTRA_MODULE_URL)
    return urls is not None and page.frontend_url(hass, CARD) in urls.urls


async def _rooms(hass: HomeAssistant):
    entry = await async_ensure_rooms_entry(hass)
    await hass.async_block_till_done()
    return entry


def _signal_room(area: str, title: str) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(
            {CONF_AREA: area, CONF_SIGNALS: [{"entity_id": "binary_sensor.kitchen"}]}
        ),
        subentry_type=SUBENTRY_SIGNAL_ROOM,
        title=title,
        unique_id=area,
    )


async def test_created_once(hass: HomeAssistant) -> None:
    first = await _rooms(hass)
    second = await _rooms(hass)

    assert first.entry_id == second.entry_id
    entries = hass.config_entries.async_entries(DOMAIN)
    assert len(entries) == 1
    assert first.title == "Rooms"
    assert first.unique_id == ROOMS_UNIQUE_ID
    assert dict(first.data) == {CONF_ENTRY_TYPE: ENTRY_ROOMS}
    assert is_rooms_entry(first)
    assert first.state is ConfigEntryState.LOADED


async def test_a_second_system_flow_aborts(hass: HomeAssistant) -> None:
    await _rooms(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "system"}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "rooms_exist"
    assert len(hass.config_entries.async_entries(DOMAIN)) == 1


async def test_add_still_makes_floors_even_one_named_rooms(hass: HomeAssistant) -> None:
    await _rooms(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"next_step_id": "floor"}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: "Rooms"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {CONF_NAME: "Rooms"}
    assert not is_rooms_entry(result["result"])


async def test_no_forms_and_reconfigure_aborts(hass: HomeAssistant) -> None:
    rooms = await _rooms(hass)
    assert IntegrationConfigFlow.async_get_supported_subentry_types(rooms) == {}

    result = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": SOURCE_RECONFIGURE, "entry_id": rooms.entry_id},
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "nothing_to_configure"


async def test_loads_reloads_unloads_alone(hass: HomeAssistant) -> None:
    rooms = await _rooms(hass)
    assert _has_page(hass)
    # The card is for floors; this entry alone brings none.
    assert not _has_card(hass)
    # Its own coordinator, not a floor's (#207).
    assert isinstance(rooms.runtime_data, SignalRooms)

    assert await hass.config_entries.async_reload(rooms.entry_id)
    await hass.async_block_till_done()
    assert rooms.state is ConfigEntryState.LOADED
    assert _has_page(hass)
    assert not _has_card(hass)

    assert await hass.config_entries.async_unload(rooms.entry_id)
    await hass.async_block_till_done()
    assert rooms.state is ConfigEntryState.NOT_LOADED
    # Never at unload (ADR-0011).
    assert _has_page(hass)

    assert await hass.config_entries.async_remove(rooms.entry_id)
    await hass.async_block_till_done()
    assert hass.config_entries.async_entries(DOMAIN) == []
    assert not _has_page(hass)


async def test_the_page_stays_while_it_or_a_floor_exists(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    await _setup(hass, config_entry)
    rooms = await _rooms(hass)
    assert _has_card(hass)

    # The floor goes: the page stays for the rooms, the card goes with the floor.
    assert await hass.config_entries.async_remove(config_entry.entry_id)
    await hass.async_block_till_done()
    assert _has_page(hass)
    assert not _has_card(hass)

    # A floor comes back; then the rooms go: the page stays for the floor.
    second = floor(hass)
    await _setup(hass, second)
    assert await hass.config_entries.async_remove(rooms.entry_id)
    await hass.async_block_till_done()
    assert _has_page(hass)
    assert _has_card(hass)

    assert await hass.config_entries.async_remove(second.entry_id)
    await hass.async_block_till_done()
    assert not _has_page(hass)
    assert not _has_card(hass)


async def test_changing_it_reloads_nothing(hass: HomeAssistant, mock_upstream) -> None:
    top = floor(hass, sensor("study", "Study"))
    coordinator = await _setup(hass, top)
    rooms = await _rooms(hass)
    sources = len(mock_upstream.created)

    with (
        patch.object(
            hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
        ) as reload,
        patch(
            "custom_components.silly_walks._async_setup_rooms_entry",
        ) as setup_rooms,
    ):
        hass.config_entries.async_update_entry(
            rooms,
            data={**rooms.data, CONF_HIDDEN_AREAS: ["kitchen"]},
        )
        await hass.async_block_till_done()
        hass.config_entries.async_add_subentry(
            rooms, _signal_room("kitchen", "Kitchen")
        )
        await hass.async_block_till_done()

    reload.assert_not_called()
    setup_rooms.assert_not_called()
    assert rooms.state is ConfigEntryState.LOADED
    assert top.state is ConfigEntryState.LOADED
    assert top.runtime_data.coordinator is coordinator
    assert len(mock_upstream.created) == sources
    assert mock_upstream["Study"].running


async def test_floor_entries_leave_it_out(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    await _setup(hass, config_entry)
    await _rooms(hass)
    assert [entry.entry_id for entry in floor_entries(hass)] == [config_entry.entry_id]


async def test_the_overview_as_before(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream, hass_ws_client
) -> None:
    await _setup(hass, config_entry)
    await _rooms(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "silly_walks/overview"})
    assert (await client.receive_json())["success"]
    event = (await client.receive_json())["event"]
    assert [floor["name"] for floor in event["floors"]] == ["Top floor"]


async def test_live_and_heat_map_as_before(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream, hass_ws_client
) -> None:
    await _setup(hass, config_entry)
    rooms = await _rooms(hass)
    client = await hass_ws_client(hass)

    for command in ("silly_walks/live", "silly_walks/heat_map"):
        await client.send_json_auto_id({"type": command, "entry_id": rooms.entry_id})
        refused = await client.receive_json()
        assert not refused["success"], command
        assert refused["error"]["code"] == "not_found", command

    await client.send_json_auto_id(
        {"type": "silly_walks/heat_map", "entry_id": config_entry.entry_id}
    )
    answer = await client.receive_json()
    assert answer["success"]
    assert answer["result"] == {"enabled": False}

    await client.send_json_auto_id(
        {"type": "silly_walks/live", "entry_id": config_entry.entry_id}
    )
    assert (await client.receive_json())["success"]
    layout = (await client.receive_json())["event"]
    assert layout["type"] == "layout"
    assert layout["floor"]["name"] == "Top floor"


async def test_recording_actions_as_before(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    coordinator = await _setup(hass, config_entry)
    rooms = await _rooms(hass)

    for service in ("start_recording", "stop_recording"):
        with pytest.raises(ServiceValidationError) as err:
            await hass.services.async_call(
                DOMAIN, service, {"floor": rooms.entry_id}, blocking=True
            )
        assert err.value.translation_key == "unknown_floor"

    await hass.services.async_call(
        DOMAIN, "start_recording", {"floor": config_entry.entry_id}, blocking=True
    )
    await hass.async_block_till_done()
    assert coordinator.recording is not None
    await hass.services.async_call(
        DOMAIN, "stop_recording", {"floor": config_entry.entry_id}, blocking=True
    )
    await hass.async_block_till_done()
    assert coordinator.recording is None


async def test_diagnostics_hold_no_name(hass: HomeAssistant, hass_client) -> None:
    rooms = await _rooms(hass)
    hass.config_entries.async_update_entry(
        rooms,
        data={
            **rooms.data,
            CONF_HIDDEN_FLOORS: ["attic_floor"],
            CONF_HIDDEN_AREAS: ["guest_room", "storage_room"],
            CONF_OUTDOOR_AREAS: ["balcony"],
        },
    )
    hass.config_entries.async_add_subentry(rooms, _signal_room("kitchen", "Kitchen"))
    hass.config_entries.async_add_subentry(rooms, _signal_room("study", "Study"))
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, rooms)

    assert result == {
        "version": result["version"],
        "entry": {
            "title": "rooms",
            "data": {
                CONF_ENTRY_TYPE: ENTRY_ROOMS,
                CONF_HIDDEN_FLOORS: 1,
                CONF_HIDDEN_AREAS: 2,
                CONF_OUTDOOR_AREAS: 1,
            },
            "options": {},
        },
        "subentries": {SUBENTRY_SIGNAL_ROOM: 2},
        # Domains, roles and minutes; tests/test_signal_rooms.py checks them.
        "rooms": result["rooms"],
        "unlisted_keys": [],
    }
    text = json.dumps(result)
    for secret in (
        "Rooms",
        rooms.entry_id,
        "Kitchen",
        "kitchen",
        "Study",
        "study",
        "attic_floor",
        "guest_room",
        "storage_room",
        "balcony",
        # The domain of a signal is shown (#207), its entity id is not.
        "binary_sensor.kitchen",
        *(subentry.subentry_id for subentry in rooms.subentries.values()),
    ):
        assert secret not in text, secret
