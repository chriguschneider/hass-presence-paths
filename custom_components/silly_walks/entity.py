"""Base class of every entity: one device per floor, place and sensor."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN
from .coordinator import IntegrationCoordinator

SECTION_FLOOR = "floor"
SECTION_PLACES = "places"
SECTION_ROOMS = "rooms"
SECTION_CONNECTIONS = "connections"


class PresenceEntity(CoordinatorEntity[IntegrationCoordinator]):
    """An entity that shows one part of the coordinator's data.

    ``subject_id`` is the entry id (floor) or a subentry id (place, sensor),
    never a name, so renaming keeps the entity and its history.
    """

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: IntegrationCoordinator,
        subject_id: str,
        device_name: str,
        key: str,
        section: str,
    ) -> None:
        super().__init__(coordinator)
        self._subject_id = subject_id
        self._section = section
        self._attr_unique_id = f"{subject_id}_{key}"
        self._attr_translation_key = key
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, subject_id)}, name=device_name
        )

    def _subject(self) -> Mapping[str, Any] | None:
        data = self.coordinator.data
        if data is None:
            return None
        part = data[self._section]
        if self._section == SECTION_FLOOR:
            return part
        return part.get(self._subject_id)

    @property
    def available(self) -> bool:
        """Available while the engine has something to show for this subject."""
        return self._subject() is not None
