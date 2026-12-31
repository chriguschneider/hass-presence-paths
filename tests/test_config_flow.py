"""The UI setup creates one entry per floor, and refuses a duplicate name."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.silly_walks.const import DOMAIN


async def _add_floor(hass: HomeAssistant, name: str):
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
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
