"""Sensors: people (floor, places), reason (places) and recording (floor)."""

from __future__ import annotations

from datetime import datetime

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import SUBENTRY_PLACE, SUBENTRY_ROOM, is_household_entry
from .coordinator import IntegrationConfigEntry
from .engine.places import Reason
from .entity import SECTION_FLOOR, SECTION_PLACES, SECTION_ROOMS, PresenceEntity
from .household_entities import async_setup_sensors

# The coordinator publishes; entities never poll.
PARALLEL_UPDATES = 0

# Every reason of the engine; tests compare it with the translations.
REASONS = [reason.value for reason in Reason]
RECORDING_STATES = ["off", "on"]


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the floor's entities and one set per place."""
    if is_household_entry(entry):
        await async_setup_sensors(hass, entry, async_add_entities)
        return
    coordinator = entry.runtime_data.coordinator
    model = entry.runtime_data.model
    async_add_entities(
        [
            PeopleSensor(coordinator, entry.entry_id, entry.title, SECTION_FLOOR),
            RecordingSensor(coordinator, entry.entry_id, entry.title),
        ]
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
        elif subentry.subentry_type == SUBENTRY_ROOM and any(
            room.id == subentry_id for room in model.config.rooms
        ):
            async_add_entities(
                [PeopleSensor(coordinator, subentry_id, subentry.title, SECTION_ROOMS)],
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


class RecordingSensor(PresenceEntity, SensorEntity):
    """Whether a recording of the floor runs, and when it ends (issue #14)."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = RECORDING_STATES
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, subject_id: str, name: str) -> None:
        super().__init__(coordinator, subject_id, name, "recording", SECTION_FLOOR)

    @property
    def available(self) -> bool:
        """Whether a recording runs is always known."""
        return True

    @property
    def native_value(self) -> str:
        return "off" if self.coordinator.recording is None else "on"

    @property
    def extra_state_attributes(self) -> dict[str, datetime | None]:
        recording = self.coordinator.recording
        return {
            "ends": None
            if recording is None
            else dt_util.utc_from_timestamp(recording.until)
        }
