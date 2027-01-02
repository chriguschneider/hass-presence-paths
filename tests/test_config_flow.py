"""The UI setup creates one entry per floor, and refuses a duplicate name."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.config_flow import IntegrationConfigFlow
from custom_components.silly_walks.const import CONF_HEAT_MAP, DOMAIN


async def _add_floor(hass: HomeAssistant, name: str):
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    if result["type"] is FlowResultType.MENU:
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], {"next_step_id": "floor"}
        )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "floor"
    return await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_NAME: name}
    )


async def test_user_flow_creates_entry(hass: HomeAssistant) -> None:
    result = await _add_floor(hass, "Top floor")
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Top floor"
    assert result["data"] == {CONF_NAME: "Top floor"}


async def test_second_floor_is_allowed_same_name_is_not(hass: HomeAssistant) -> None:
    await _add_floor(hass, "Top floor")
    assert (await _add_floor(hass, "Kitchen"))["type"] is FlowResultType.CREATE_ENTRY

    again = await _add_floor(hass, "Top floor")
    assert again["type"] is FlowResultType.ABORT
    assert again["reason"] == "already_configured"


async def test_a_renamed_floor_is_compared_by_its_title(hass: HomeAssistant) -> None:
    created = await _add_floor(hass, "Top floor")
    entry = hass.config_entries.async_get_entry(created["result"].entry_id)
    hass.config_entries.async_update_entry(entry, title="Attic")

    # data still says "Top floor"; the floor is called Attic now.
    assert (await _add_floor(hass, "Top floor"))["type"] is FlowResultType.CREATE_ENTRY
    again = await _add_floor(hass, "Attic")
    assert again["type"] is FlowResultType.ABORT
    assert again["reason"] == "already_configured"


def test_subentry_types_come_in_the_order_of_adr_0008() -> None:
    """Home Assistant shows the buttons in this order: room, sensor, place."""
    floor = MockConfigEntry(domain=DOMAIN, title="Attic", data={CONF_NAME: "Attic"})
    types = IntegrationConfigFlow.async_get_supported_subentry_types(floor)
    assert list(types) == ["room", "sensor", "place"]


async def _reconfigure(hass: HomeAssistant, entry_id: str):
    return await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry_id},
    )


def _heat_map_key(result):
    return next(key for key in result["data_schema"].schema if key == CONF_HEAT_MAP)


async def test_heat_map_is_off_until_switched_on(hass: HomeAssistant) -> None:
    created = await _add_floor(hass, "Top floor")
    entry = hass.config_entries.async_get_entry(created["result"].entry_id)

    result = await _reconfigure(hass, entry.entry_id)
    assert result["step_id"] == "reconfigure"
    assert _heat_map_key(result).default() is False

    # On: stored as True.
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HEAT_MAP: True}
    )
    assert result["reason"] == "reconfigure_successful"
    assert entry.data == {CONF_NAME: "Top floor", CONF_HEAT_MAP: True}
    await hass.async_block_till_done()

    # The form shows it on; switched off, the key is gone.
    result = await _reconfigure(hass, entry.entry_id)
    assert _heat_map_key(result).description == {"suggested_value": True}
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_HEAT_MAP: False}
    )
    assert result["reason"] == "reconfigure_successful"
    assert entry.data == {CONF_NAME: "Top floor"}
    await hass.async_block_till_done()
