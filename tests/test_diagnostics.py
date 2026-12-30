"""Diagnostics are downloadable and leak no secret or location."""

from __future__ import annotations

import json

from homeassistant.components.diagnostics import REDACTED
from homeassistant.const import (
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_NAME,
)
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.presence_paths.const import DOMAIN, SUBENTRY_SENSOR

SECRET = "s3cr3t-api-key"


async def test_diagnostics_redact_secrets_and_location(
    hass: HomeAssistant,
    hass_client,
    config_entry: MockConfigEntry,
    mock_upstream,
) -> None:
    hass.config_entries.async_update_entry(
        config_entry,
        data={
            **config_entry.data,
            CONF_API_KEY: SECRET,
            CONF_LATITUDE: 46.948,
            CONF_LONGITUDE: 7.447,
        },
    )
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, config_entry)

    data = result["entry"]["data"]
    assert data[CONF_API_KEY] == REDACTED
    assert data[CONF_LATITUDE] == REDACTED
    assert data[CONF_LONGITUDE] == REDACTED
    dumped = json.dumps(result)
    assert SECRET not in dumped
    assert "46.948" not in dumped
    assert "coordinator" in result


async def test_diagnostics_redact_sensor_host_and_device_id(
    hass: HomeAssistant,
    hass_client,
    mock_upstream,
) -> None:
    device_id = "shellypresence-aabbccddeeff"
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Top floor",
        data={CONF_NAME: "Top floor"},
        subentries_data=[
            {
                "data": {CONF_HOST: "192.0.2.10", "x": 1.0, "y": 2.0, "heading": 90.0},
                "subentry_type": SUBENTRY_SENSOR,
                "title": "Study",
                "unique_id": device_id,
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    result = await get_diagnostics_for_config_entry(hass, hass_client, entry)

    (sensor,) = result["subentries"]
    assert sensor["type"] == SUBENTRY_SENSOR
    assert sensor["unique_id"] == REDACTED
    assert sensor["data"][CONF_HOST] == REDACTED
    dumped = json.dumps(result)
    assert "aabbccddeeff" not in dumped
    assert "192.0.2.10" not in dumped
