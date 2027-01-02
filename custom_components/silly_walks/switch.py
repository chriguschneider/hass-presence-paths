"""The switches *Holidays* and *Visitors* of the household (ADR-0010)."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .household_entities import async_setup_switches

PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Only the household entry has switches."""
    await async_setup_switches(hass, entry, async_add_entities)
