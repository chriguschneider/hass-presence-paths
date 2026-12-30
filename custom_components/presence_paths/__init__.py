"""The Presence Paths integration."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store

from .const import DOMAIN
from .coordinator import (
    STORAGE_VERSION,
    IntegrationConfigEntry,
    IntegrationCoordinator,
    IntegrationData,
    storage_key,
)
from .model import FloorModel, build

_LOGGER = logging.getLogger(__name__)

# Platforms are added by the issues that implement them.
PLATFORMS: list[Platform] = []


async def async_setup_entry(hass: HomeAssistant, entry: IntegrationConfigEntry) -> bool:
    """Set up Presence Paths from a config entry."""
    model = build(entry)
    _async_update_issues(hass, entry, model)
    store = _store(hass, entry)
    coordinator = IntegrationCoordinator(
        hass, entry, model, store, await store.async_load()
    )
    # A sensor that is offline must not block setup: its places are unknown
    # until it answers (ADR-0004), so there is no first refresh to wait for.
    await coordinator.async_start()
    entry.runtime_data = IntegrationData(coordinator=coordinator, model=model)

    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> bool:
    """Unload a config entry; stop every task and connection."""
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.coordinator.async_stop()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Drop the repair issues and the saved state of a floor that is gone."""
    _async_delete_issues(hass, entry, keep=set())
    await _store(hass, entry).async_remove()


def _store(hass: HomeAssistant, entry: ConfigEntry) -> Store[dict[str, Any]]:
    return Store(hass, STORAGE_VERSION, storage_key(entry))


async def _async_update_listener(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> None:
    """Reload the entry so a changed floor takes effect."""
    await hass.config_entries.async_reload(entry.entry_id)


@callback
def _async_update_issues(
    hass: HomeAssistant, entry: ConfigEntry, model: FloorModel
) -> None:
    """One repair issue per place without a sensor and per unusable subentry."""
    keep: set[str] = set()
    for place_id, name in model.without_sensor.items():
        issue_id = f"{entry.entry_id}_{place_id}_without_sensor"
        keep.add(issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="place_without_sensor",
            translation_placeholders={"place": name, "floor": entry.title},
        )
    for invalid in model.invalid:
        issue_id = f"{entry.entry_id}_{invalid.subentry_id}_invalid"
        keep.add(issue_id)
        _LOGGER.warning(
            "%s on floor %s cannot be used and is left out: %s",
            invalid.name,
            entry.title,
            invalid.error,
        )
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key="invalid_subentry",
            translation_placeholders={
                "name": invalid.name,
                "floor": entry.title,
                "error": invalid.error,
            },
        )
    _async_delete_issues(hass, entry, keep)


@callback
def _async_delete_issues(
    hass: HomeAssistant, entry: ConfigEntry, keep: set[str]
) -> None:
    registry = ir.async_get(hass)
    prefix = f"{entry.entry_id}_"
    for domain, issue_id in list(registry.issues):
        if domain == DOMAIN and issue_id.startswith(prefix) and issue_id not in keep:
            ir.async_delete_issue(hass, DOMAIN, issue_id)
