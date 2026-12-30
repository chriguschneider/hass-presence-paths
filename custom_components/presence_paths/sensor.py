"""Sensors: people (floor, places) and reason (places)."""

from __future__ import annotations

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import SUBENTRY_PLACE
from .coordinator import IntegrationConfigEntry
from .engine.places import Reason
from .entity import SECTION_FLOOR, SECTION_PLACES, PresenceEntity

# The coordinator publishes; entities never poll.
PARALLEL_UPDATES = 0

# Every reason of the engine; tests compare it with the translations.
REASONS = [reason.value for reason in Reason]


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the floor's entities and one set per place."""
    coordinator = entry.runtime_data.coordinator
    model = entry.runtime_data.model
    async_add_entities(
        [PeopleSensor(coordinator, entry.entry_id, entry.title, SECTION_FLOOR)]
    )
    for subentry in entry.subentries.values():
        subentry_id = subentry.subentry_id
        if subentry.subentry_type == SUBENTRY_PLACE and subentry_id in model.names:
            async_add_entities(
                [
                    PeopleSensor(
                        coordinator, subentry_id, subentry.title, SECTION_PLACES
                    ),
                    ReasonSensor(coordinator, subentry_id, subentry.title),
                ],
                config_subentry_id=subentry_id,
            )


class PeopleSensor(PresenceEntity, SensorEntity):
    """How many people a place or the floor holds; unknown stays unknown."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator, subject_id: str, name: str, section: str) -> None:
        super().__init__(coordinator, subject_id, name, "people", section)

    @property
    def native_value(self) -> int | None:
        subject = self._subject()
        return None if subject is None else subject["count"]


class ReasonSensor(PresenceEntity, SensorEntity):
    """The engine's reason for a place's state (ADR-0004)."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = REASONS
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, subject_id: str, name: str) -> None:
        super().__init__(coordinator, subject_id, name, "reason", SECTION_PLACES)

    @property
    def native_value(self) -> str | None:
        subject = self._subject()
        return None if subject is None else subject["reason"]
