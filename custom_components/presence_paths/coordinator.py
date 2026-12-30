"""Coordinator for Presence Paths: one per config entry, one entry per floor.

The sensors push positions, so nothing is polled (``update_interval`` is
None). The engine computes the state of every place and hands it over with
``async_set_updated_data``; entities read ``coordinator.data``.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator

from .const import DOMAIN
from .model import FloorModel

_LOGGER = logging.getLogger(__name__)


@dataclass
class IntegrationData:
    """Everything a loaded entry needs, stored on ``entry.runtime_data``."""

    coordinator: IntegrationCoordinator
    model: FloorModel


type IntegrationConfigEntry = ConfigEntry[IntegrationData]


class IntegrationCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Hold the state of all places on one floor."""

    config_entry: IntegrationConfigEntry

    def __init__(self, hass: HomeAssistant, entry: IntegrationConfigEntry) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} {entry.title}",
            update_interval=None,
        )
        self.data = {}
