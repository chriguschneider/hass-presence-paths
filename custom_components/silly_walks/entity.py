"""Base class of every entity: one device per floor, place and sensor."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import (
    CONF_ROOMS,
    DOMAIN,
    SUBENTRY_PLACE,
    SUBENTRY_SENSOR,
)
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator
from .engine.geometry import Box
from .model import FloorModel

SECTION_FLOOR = "floor"
SECTION_PLACES = "places"
SECTION_ROOMS = "rooms"
SECTION_CONNECTIONS = "connections"

MODEL_FLOOR = "Floor"
MODEL_ROOM = "Room"
MODEL_SENSOR = "Sensor"
MODEL_PLACE = "Place"

# The sensors' section is "connections": it belongs to a sensor's device.
_MODELS = {
    SECTION_FLOOR: MODEL_FLOOR,
    SECTION_ROOMS: MODEL_ROOM,
    SECTION_PLACES: MODEL_PLACE,
    SECTION_CONNECTIONS: MODEL_SENSOR,
}


def device_fields(subject_id: str, name: str, model: str) -> dict[str, Any]:
    """The fields that identify a device; the card finds rooms by `model`."""
    return {
        "identifiers": {(DOMAIN, subject_id)},
        "name": name,
        "model": model,
        "entry_type": dr.DeviceEntryType.SERVICE,
    }


def _distance(point: tuple[float, float], box: Box) -> float:
    dx = max(box.x_min - point[0], 0.0, point[0] - box.x_max)
    dy = max(box.y_min - point[1], 0.0, point[1] - box.y_max)
    return (dx * dx + dy * dy) ** 0.5


def _sensor_parent(
    entry: IntegrationConfigEntry, model: FloorModel, sensor_id: str
) -> str | None:
    """The nearest of the rooms the sensor names, from where it hangs to the
    room's boxes; the first in the stored order when equally near."""
    sensor = model.config.sensors[sensor_id]
    stored = entry.subentries[sensor_id].data.get(CONF_ROOMS)
    if not isinstance(stored, list | tuple):
        return None
    boxes = {room.id: room.boxes for room in model.rooms}
    point = (sensor.pose.x, sensor.pose.y)
    best: str | None = None
    best_distance = float("inf")
    for room_id in stored:
        if not isinstance(room_id, str) or room_id not in boxes:
            continue
        distance = min(_distance(point, box) for box in boxes[room_id])
        if distance < best_distance:
            best, best_distance = room_id, distance
    return best


def create_devices(hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
    """Create the devices in the order of ADR-0008: rooms below the floor,
    sensors and places below their room.

    `via_device_id` is set at every setup, so a changed or removed room moves
    its devices. A subentry that cannot be read gets no device.
    """
    model = entry.runtime_data.model
    registry = dr.async_get(hass)
    floor = registry.async_get_or_create(
        config_entry_id=entry.entry_id,
        **device_fields(entry.entry_id, entry.title, MODEL_FLOOR),
    )
    devices: dict[str, str] = {}
    for room in model.rooms:
        device = registry.async_get_or_create(
            config_entry_id=entry.entry_id,
            config_subentry_id=room.id,
            **device_fields(room.id, entry.subentries[room.id].title, MODEL_ROOM),
        )
        devices[room.id] = device.id
        registry.async_update_device(device.id, via_device_id=floor.id)

    def hang(subentry_id: str, kind: str, parent: str | None) -> None:
        subentry = entry.subentries[subentry_id]
        device = registry.async_get_or_create(
            config_entry_id=entry.entry_id,
            config_subentry_id=subentry_id,
            **device_fields(subentry_id, subentry.title, kind),
        )
        registry.async_update_device(
            device.id, via_device_id=devices.get(parent or "", floor.id)
        )

    for place in model.config.places:
        if entry.subentries[place.id].subentry_type == SUBENTRY_PLACE:
            hang(place.id, MODEL_PLACE, place.room)
    for sensor_id in model.config.sensors:
        if entry.subentries[sensor_id].subentry_type == SUBENTRY_SENSOR:
            hang(sensor_id, MODEL_SENSOR, _sensor_parent(entry, model, sensor_id))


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
            **device_fields(subject_id, device_name, _MODELS[section])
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
