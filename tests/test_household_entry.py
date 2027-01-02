"""The "Household" entry (ADR-0010): a third kind of entry that does nothing yet.

Created by the menu of *Add* or by code, it loads without platforms and never
reloads, and nothing that expects a floor stumbles over it. The people in here
are invented.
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
    async_ensure_household_entry,
    async_ensure_rooms_entry,
)
from custom_components.silly_walks.const import (
    CONF_AWAY_MINUTES,
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_ENTRY_TYPE,
    CONF_PERSON,
    CONF_SLEEP_ENTITY,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SUBENTRY_PERSON,
    is_floor_entry,
    is_household_entry,
    is_rooms_entry,
)
from custom_components.silly_walks.overview import floor_entries
from custom_components.silly_walks.signal_rooms import claimed_areas

from .test_coordinator import _setup
from .test_model import floor, sensor

CARD = "silly-walks-card.js"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _has_page(hass: HomeAssistant) -> bool:
    return DOMAIN in hass.data.get(DATA_PANELS, {})


def _has_card(hass: HomeAssistant) -> bool:
    urls = hass.data.get(DATA_EXTRA_MODULE_URL)
    return urls is not None and page.frontend_url(hass, CARD) in urls.urls


async def _household(hass: HomeAssistant):
    entry = await async_ensure_household_entry(hass)
    await hass.async_block_till_done()
    return entry


def _person(entity_id: str, title: str, **data) -> ConfigSubentry:
    return ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_PERSON: entity_id,
                CONF_COLOR: PERSON_COLORS[0],
                CONF_CAN_STAY_BEHIND: False,
                **data,
            }
        ),
        subentry_type=SUBENTRY_PERSON,
        title=title,
        unique_id=entity_id,
    )


# --- the flow ---------------------------------------------------------------


async def test_add_asks_what_to_add(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.MENU
    assert result["step_id"] == "user"
    assert result["menu_options"] == ["floor", "household"]


async def test_menu_to_a_floor(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"next_step_id": "floor"}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "floor"
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: "Top floor"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {CONF_NAME: "Top floor"}


async def test_menu_to_the_household(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {"next_step_id": "household"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Household"
    assert result["data"] == {CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD, CONF_AWAY_MINUTES: 5}
    entry = result["result"]
    assert entry.unique_id == HOUSEHOLD_UNIQUE_ID
    assert is_household_entry(entry)
    assert not is_floor_entry(entry)
    assert not is_rooms_entry(entry)


async def test_no_menu_with_a_household(hass: HomeAssistant) -> None:
    await _household(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "floor"


async def test_only_one_household(hass: HomeAssistant) -> None:
    first = await _household(hass)
    assert (await _household(hass)).entry_id == first.entry_id

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": "system"}, data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "already_configured"
    assert len(hass.config_entries.async_entries(DOMAIN)) == 1


async def test_a_system_flow_without_data_is_still_rooms(hass: HomeAssistant) -> None:
    rooms = await async_ensure_rooms_entry(hass)
    assert is_rooms_entry(rooms)
    assert not is_household_entry(rooms)


async def test_no_forms_and_reconfigure_aborts(hass: HomeAssistant) -> None:
    household = await _household(hass)
    assert IntegrationConfigFlow.async_get_supported_subentry_types(household) == {}

    result = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": SOURCE_RECONFIGURE, "entry_id": household.entry_id},
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "nothing_to_configure"


async def test_a_floor_may_be_called_household(hass: HomeAssistant) -> None:
    await _household(hass)
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: "Household"}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert is_floor_entry(result["result"])


# --- the entry --------------------------------------------------------------


async def test_loads_reloads_unloads_alone(hass: HomeAssistant) -> None:
    household = await _household(hass)
    assert household.state is ConfigEntryState.LOADED
    assert _has_page(hass)
    assert not _has_card(hass)

    assert await hass.config_entries.async_reload(household.entry_id)
    await hass.async_block_till_done()
    assert household.state is ConfigEntryState.LOADED

    assert await hass.config_entries.async_unload(household.entry_id)
    await hass.async_block_till_done()
    assert household.state is ConfigEntryState.NOT_LOADED
    assert _has_page(hass)

    assert await hass.config_entries.async_remove(household.entry_id)
    await hass.async_block_till_done()
    assert hass.config_entries.async_entries(DOMAIN) == []
    assert not _has_page(hass)


async def test_removing_it_leaves_floors_and_rooms_alone(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    await _setup(hass, config_entry)
    rooms = await async_ensure_rooms_entry(hass)
    household = await _household(hass)

    assert await hass.config_entries.async_remove(household.entry_id)
    await hass.async_block_till_done()
    assert config_entry.state is ConfigEntryState.LOADED
    assert rooms.state is ConfigEntryState.LOADED
    assert _has_page(hass)
    assert _has_card(hass)


async def test_changing_it_reloads_nothing(hass: HomeAssistant, mock_upstream) -> None:
    top = floor(hass, sensor("study", "Study"))
    await _setup(hass, top)
    household = await _household(hass)
    sources = len(mock_upstream.created)

    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
        hass.config_entries.async_update_entry(
            household, data={**household.data, CONF_AWAY_MINUTES: 10}
        )
        await hass.async_block_till_done()
        hass.config_entries.async_add_subentry(
            household, _person("person.alex", "Alex")
        )
        await hass.async_block_till_done()

    reload.assert_not_called()
    assert household.state is ConfigEntryState.LOADED
    assert top.state is ConfigEntryState.LOADED
    assert len(mock_upstream.created) == sources


# --- it is no floor ---------------------------------------------------------


async def test_floor_entries_and_claimed_areas_leave_it_out(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    await _setup(hass, config_entry)
    await _household(hass)
    assert [entry.entry_id for entry in floor_entries(hass)] == [config_entry.entry_id]
    assert claimed_areas(hass) == set()


async def test_the_overview_as_before(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream, hass_ws_client
) -> None:
    await _setup(hass, config_entry)
    await _household(hass)
    client = await hass_ws_client(hass)

    await client.send_json_auto_id({"type": "silly_walks/overview"})
    assert (await client.receive_json())["success"]
    event = (await client.receive_json())["event"]
    assert [floor["name"] for floor in event["floors"]] == ["Top floor"]


async def test_live_and_heat_map_refuse_it(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream, hass_ws_client
) -> None:
    await _setup(hass, config_entry)
    household = await _household(hass)
    client = await hass_ws_client(hass)

    for command in ("silly_walks/live", "silly_walks/heat_map"):
        await client.send_json_auto_id(
            {"type": command, "entry_id": household.entry_id}
        )
        refused = await client.receive_json()
        assert not refused["success"], command
        assert refused["error"]["code"] == "not_found", command


async def test_recording_actions_refuse_it(
    hass: HomeAssistant, config_entry: MockConfigEntry, mock_upstream
) -> None:
    await _setup(hass, config_entry)
    household = await _household(hass)

    for service in ("start_recording", "stop_recording"):
        with pytest.raises(ServiceValidationError) as err:
            await hass.services.async_call(
                DOMAIN, service, {"floor": household.entry_id}, blocking=True
            )
        assert err.value.translation_key == "unknown_floor"


# --- diagnostics ------------------------------------------------------------


async def test_diagnostics_hold_no_person(hass: HomeAssistant, hass_client) -> None:
    household = await _household(hass)
    hass.config_entries.async_add_subentry(
        household,
        _person(
            "person.alex",
            "Alex",
            **{CONF_CAN_STAY_BEHIND: True, CONF_SLEEP_ENTITY: "switch.alex_sleeping"},
        ),
    )
    hass.config_entries.async_add_subentry(household, _person("person.robin", "Robin"))
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, household)

    assert result == {
        "version": result["version"],
        "entry": {
            "title": "household",
            "data": {CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD, CONF_AWAY_MINUTES: 5},
            "options": {},
        },
        "people": 2,
        "can_stay_behind": 1,
        "sleep_domains": ["switch"],
        "sleep": {
            "modes": {"none": 1, "entity": 1, "signs": 0},
            "bed_domains": [],
            "sign_domains": [],
            "against_domains": [],
        },
        "unlisted_keys": [],
    }
    text = json.dumps(result).lower()
    for word in ("alex", "robin", "person.", "sleeping", PERSON_COLORS[0]):
        assert word not in text
