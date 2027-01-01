"""Which area of Home Assistant a room belongs to (ADR-0008, ADR-0012)."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr

from .const import DOMAIN


def area_of(
    hass: HomeAssistant, entry_id: str, room_id: str, name: str
) -> ar.AreaEntry | None:
    """The area of the room's device, else the one named like the room, else
    the first with that alias."""
    areas = ar.async_get(hass)
    # Identifiers are unique within an entry only; `async_get_device` is
    # deprecated for that reason.
    device = dr.async_get(hass).async_get_device_by_identifier(
        (DOMAIN, room_id), entry_id
    )
    if device is not None and device.area_id is not None:
        area = areas.async_get_area(device.area_id)
        if area is not None:
            return area
    by_name = areas.async_get_area_by_name(name)
    if by_name is not None:
        return by_name
    by_alias = areas.async_get_areas_by_alias(name)
    return by_alias[0] if by_alias else None
