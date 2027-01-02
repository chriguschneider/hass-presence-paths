"""Actions to start and stop a recording (issue #14). Admins only.

A recording shows how people live, so only an administrator may start one,
and it is never started automatically (ADR-0002).
"""

from __future__ import annotations

import logging

import voluptuous as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.service import async_register_admin_service

from .const import DOMAIN, is_floor_entry
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator
from .recorder import DURATION_DEFAULT, DURATION_MAX, DURATION_MIN

_LOGGER = logging.getLogger(__name__)

SERVICE_START_RECORDING = "start_recording"
SERVICE_STOP_RECORDING = "stop_recording"
ATTR_FLOOR = "floor"
ATTR_DURATION = "duration"

START_SCHEMA = vol.Schema(
    {
        vol.Required(ATTR_FLOOR): cv.string,
        vol.Optional(ATTR_DURATION, default=DURATION_DEFAULT): vol.All(
            cv.time_period, vol.Range(min=DURATION_MIN, max=DURATION_MAX)
        ),
    }
)
STOP_SCHEMA = vol.Schema({vol.Required(ATTR_FLOOR): cv.string})


def _coordinator(hass: HomeAssistant, call: ServiceCall) -> IntegrationCoordinator:
    entry: IntegrationConfigEntry | None = hass.config_entries.async_get_entry(
        call.data[ATTR_FLOOR]
    )
    if entry is None or entry.domain != DOMAIN or not is_floor_entry(entry):
        raise ServiceValidationError(
            translation_domain=DOMAIN, translation_key="unknown_floor"
        )
    if entry.state is not ConfigEntryState.LOADED:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="floor_not_loaded",
            translation_placeholders={"floor": entry.title},
        )
    return entry.runtime_data.coordinator


async def _async_start(hass: HomeAssistant, call: ServiceCall) -> None:
    coordinator = _coordinator(hass, call)
    floor = coordinator.config_entry.title
    if coordinator.recording is not None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="already_recording",
            translation_placeholders={"floor": floor},
        )
    try:
        await coordinator.async_start_recording(call.data[ATTR_DURATION])
    except OSError as err:
        _LOGGER.error("Recording of %s cannot be started: %s", floor, err)
        raise HomeAssistantError(
            translation_domain=DOMAIN,
            translation_key="cannot_record",
            translation_placeholders={"floor": floor},
        ) from err


async def _async_stop(hass: HomeAssistant, call: ServiceCall) -> None:
    await _coordinator(hass, call).async_stop_recording()


def async_setup_services(hass: HomeAssistant) -> None:
    """Register the actions once for the integration, not per floor."""

    async def start(call: ServiceCall) -> None:
        await _async_start(hass, call)

    async def stop(call: ServiceCall) -> None:
        await _async_stop(hass, call)

    async_register_admin_service(
        hass, DOMAIN, SERVICE_START_RECORDING, start, START_SCHEMA
    )
    async_register_admin_service(
        hass, DOMAIN, SERVICE_STOP_RECORDING, stop, STOP_SCHEMA
    )
