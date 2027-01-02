"""The button *Delete heat map* of a floor, while its heat map is on (ADR-0007)."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.const import EntityCategory, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import DOMAIN, is_household_entry
from .coordinator import IntegrationConfigEntry
from .entity import SECTION_FLOOR, PresenceEntity
from .household_entities import async_setup_buttons

PARALLEL_UPDATES = 0

DELETE_HEAT_MAP = "delete_heat_map"


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the button while the heat map is on; drop it once it is off."""
    if is_household_entry(entry):
        await async_setup_buttons(hass, entry, async_add_entities)
        return
    coordinator = entry.runtime_data.coordinator
    if coordinator.heat_map is not None:
        async_add_entities(
            [DeleteHeatMapButton(coordinator, entry.entry_id, entry.title)]
        )
        return
    # Otherwise it would stay in the registry as an entity nobody provides.
    registry = er.async_get(hass)
    entity_id = registry.async_get_entity_id(
        Platform.BUTTON, DOMAIN, f"{entry.entry_id}_{DELETE_HEAT_MAP}"
    )
    if entity_id is not None:
        registry.async_remove(entity_id)


class DeleteHeatMapButton(PresenceEntity, ButtonEntity):
    """Empties the floor's heat map and starts it again today."""

    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator, subject_id: str, name: str) -> None:
        super().__init__(coordinator, subject_id, name, DELETE_HEAT_MAP, SECTION_FLOOR)

    @property
    def available(self) -> bool:
        """The heat map can be deleted whatever the sensors do."""
        return True

    async def async_press(self) -> None:
        await self.coordinator.async_delete_heat_map()
