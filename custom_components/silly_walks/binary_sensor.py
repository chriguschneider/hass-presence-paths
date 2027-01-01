"""Binary sensors: occupied (floor, places, rooms) and connected (sensors)."""

from __future__ import annotations

from typing import Any

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .const import SUBENTRY_PLACE, SUBENTRY_ROOM, SUBENTRY_SENSOR, is_rooms_entry
from .coordinator import IntegrationConfigEntry
from .entity import (
    SECTION_CONNECTIONS,
    SECTION_FLOOR,
    SECTION_PLACES,
    SECTION_ROOMS,
    PresenceEntity,
)

# The coordinator publishes; entities never poll.
PARALLEL_UPDATES = 0


async def async_setup_entry(
    hass: HomeAssistant,
    entry: IntegrationConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the floor's entities and one set per place and sensor; for the
    "Rooms" entry one *Occupied* per room from signals, now and later."""
    if is_rooms_entry(entry):
        entry.runtime_data.async_set_add_entities(async_add_entities)  # type: ignore[attr-defined]
        return
    coordinator = entry.runtime_data.coordinator
    model = entry.runtime_data.model
    async_add_entities(
        [OccupiedBinarySensor(coordinator, entry.entry_id, entry.title, SECTION_FLOOR)]
    )
    for subentry in entry.subentries.values():
        subentry_id = subentry.subentry_id
        if subentry.subentry_type == SUBENTRY_PLACE and subentry_id in model.names:
            async_add_entities(
                [
                    OccupiedBinarySensor(
                        coordinator, subentry_id, subentry.title, SECTION_PLACES
                    )
                ],
                config_subentry_id=subentry_id,
            )
        elif subentry.subentry_type == SUBENTRY_ROOM and any(
            room.id == subentry_id for room in model.config.rooms
        ):
            async_add_entities(
                [
                    OccupiedBinarySensor(
                        coordinator, subentry_id, subentry.title, SECTION_ROOMS
                    )
                ],
                config_subentry_id=subentry_id,
            )
        elif (
            subentry.subentry_type == SUBENTRY_SENSOR
            and subentry_id in model.config.sensors
        ):
            async_add_entities(
                [ConnectedBinarySensor(coordinator, subentry_id, subentry.title)],
                config_subentry_id=subentry_id,
            )


class OccupiedBinarySensor(PresenceEntity, BinarySensorEntity):
    """Whether a place or the floor is occupied; unknown stays unknown."""

    _attr_device_class = BinarySensorDeviceClass.OCCUPANCY

    def __init__(self, coordinator, subject_id: str, name: str, section: str) -> None:
        super().__init__(coordinator, subject_id, name, "occupied", section)

    @property
    def is_on(self) -> bool | None:
        """True, False, or None while the engine cannot know."""
        subject = self._subject()
        return None if subject is None else subject["occupied"]

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Why, and when someone was last seen. Never a position (ADR-0002)."""
        subject = self._subject()
        if subject is None:
            return None
        last_seen = subject["last_seen"]
        return {
            "reason": subject["reason"],
            "last_seen": (
                None
                if last_seen is None
                else dt_util.utc_from_timestamp(last_seen).isoformat()
            ),
            "sensors_missing": subject["sensors_missing"],
        }


class ConnectedBinarySensor(PresenceEntity, BinarySensorEntity):
    """Whether the connection to a sensor is up."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator, subject_id: str, name: str) -> None:
        super().__init__(
            coordinator, subject_id, name, "connected", SECTION_CONNECTIONS
        )

    @property
    def is_on(self) -> bool | None:
        subject = self._subject()
        return None if subject is None else subject["connected"]
