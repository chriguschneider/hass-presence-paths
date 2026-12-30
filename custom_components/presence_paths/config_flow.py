"""Config flow for Presence Paths: one entry per floor (ADR-0005).

Sensors are subentries of the floor. Places and exits follow in later issues.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.const import CONF_HOST, CONF_NAME
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    ObjectSelector,
    ObjectSelectorConfig,
    TextSelector,
)

from .const import (
    BOX_FIELDS,
    CONF_DOOR,
    CONF_DX,
    CONF_DY,
    CONF_FLOOR_BOX,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_PEOPLE,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    SUBENTRY_SENSOR,
)
from .sources.shelly import (
    AuthenticationRequired,
    CannotConnect,
    DeviceInfo,
    LiveTrackNotSupported,
    NotPresenceGen4,
    async_probe,
)

_LOGGER = logging.getLogger(__name__)

_METRES = NumberSelector(
    NumberSelectorConfig(
        mode=NumberSelectorMode.BOX, step="any", unit_of_measurement="m"
    )
)
_DEGREES = NumberSelector(
    NumberSelectorConfig(
        mode=NumberSelectorMode.BOX,
        min=-360,
        max=360,
        step="any",
        unit_of_measurement="°",
    )
)
_BOXES = ObjectSelector(
    ObjectSelectorConfig(
        fields={
            field: {"selector": _METRES.serialize()["selector"], "required": True}
            for field in BOX_FIELDS
        },
        multiple=True,
        translation_key="box",
    )
)

_FLOOR_SCHEMA = vol.Schema(
    {
        **{vol.Optional(field): _METRES for field in BOX_FIELDS},
        vol.Optional(CONF_DOOR): EntitySelector(
            EntitySelectorConfig(domain="binary_sensor")
        ),
        vol.Optional(CONF_PEOPLE): EntitySelector(
            EntitySelectorConfig(domain="person", multiple=True)
        ),
        vol.Optional(CONF_GUESTS): EntitySelector(
            EntitySelectorConfig(domain=["input_boolean", "binary_sensor"])
        ),
    }
)


class BoxError(ValueError):
    """A box the user entered cannot be used; the message is an error key."""


def parse_box(raw: Mapping[str, Any]) -> dict[str, float]:
    """A box as stored: from <= to on both axes, never without area."""
    try:
        x_a, y_a, x_b, y_b = (float(raw[field]) for field in BOX_FIELDS)
    except (KeyError, TypeError, ValueError) as err:
        raise BoxError("box_incomplete") from err
    if x_a == x_b or y_a == y_b:
        raise BoxError("box_no_area")
    return {
        CONF_X_FROM: min(x_a, x_b),
        CONF_Y_FROM: min(y_a, y_b),
        CONF_X_TO: max(x_a, x_b),
        CONF_Y_TO: max(y_a, y_b),
    }


def _probe_error(err: Exception) -> str:
    if isinstance(err, AuthenticationRequired):
        return "auth_enabled"
    if isinstance(err, NotPresenceGen4):
        return "not_presence_gen4"
    if isinstance(err, LiveTrackNotSupported):
        return "no_live_track"
    if isinstance(err, CannotConnect):
        return "cannot_connect"
    # The form promises details in the log for this one.
    _LOGGER.error("Unexpected error while probing a sensor", exc_info=err)
    return "unknown"


def _sensor_taken(hass: HomeAssistant, device_id: str) -> bool:
    """Whether a sensor with this device id is on any floor already."""
    return any(
        subentry.subentry_type == SUBENTRY_SENSOR and subentry.unique_id == device_id
        for entry in hass.config_entries.async_entries(DOMAIN)
        for subentry in entry.subentries.values()
    )


class IntegrationConfigFlow(ConfigFlow, domain=DOMAIN):
    """Create a floor, and change its optional parts later."""

    VERSION = 1

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls, config_entry: ConfigEntry
    ) -> dict[str, type[ConfigSubentryFlow]]:
        return {SUBENTRY_SENSOR: SensorSubentryFlow}

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            self._async_abort_entries_match({CONF_NAME: user_input[CONF_NAME]})
            return self.async_create_entry(title=user_input[CONF_NAME], data=user_input)
        return self.async_show_form(
            step_id="user", data_schema=vol.Schema({vol.Required(CONF_NAME): str})
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            # Everything here is optional: a field the user emptied is simply
            # missing from user_input and must disappear from the entry too.
            data = {CONF_NAME: entry.data[CONF_NAME]}
            if any(field in user_input for field in BOX_FIELDS):
                try:
                    data[CONF_FLOOR_BOX] = parse_box(user_input)
                except BoxError as err:
                    errors["base"] = str(err)
            for key in (CONF_DOOR, CONF_PEOPLE, CONF_GUESTS):
                if user_input.get(key):
                    data[key] = user_input[key]
            if not errors:
                return self.async_update_reload_and_abort(entry, data=data)
        suggested = user_input
        if suggested is None:
            suggested = {**entry.data, **entry.data.get(CONF_FLOOR_BOX, {})}
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self.add_suggested_values_to_schema(_FLOOR_SCHEMA, suggested),
            errors=errors,
        )


class SensorSubentryFlow(ConfigSubentryFlow):
    """Add or change one sensor of a floor: first the host, then the pose."""

    def __init__(self) -> None:
        self._host: str | None = None
        self._device: DeviceInfo | None = None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_host("user", user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_host("reconfigure", user_input)

    async def _async_step_host(
        self, step_id: str, user_input: dict[str, Any] | None
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        reconfiguring = self.source == SOURCE_RECONFIGURE
        if user_input is not None:
            host = user_input[CONF_HOST].strip()
            try:
                device = await async_probe(async_get_clientsession(self.hass), host)
            except Exception as err:  # noqa: BLE001 - every error is shown
                errors[CONF_HOST] = _probe_error(err)
            else:
                if reconfiguring:
                    if device.id != self._get_reconfigure_subentry().unique_id:
                        errors[CONF_HOST] = "wrong_device"
                elif _sensor_taken(self.hass, device.id):
                    return self.async_abort(reason="already_configured")
            if not errors:
                self._host, self._device = host, device
                return await self.async_step_details()
        suggested = user_input
        if suggested is None and reconfiguring:
            suggested = dict(self._get_reconfigure_subentry().data)
        schema = vol.Schema({vol.Required(CONF_HOST): TextSelector()})
        return self.async_show_form(
            step_id=step_id,
            data_schema=self.add_suggested_values_to_schema(schema, suggested or {}),
            errors=errors,
        )

    async def async_step_details(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        assert self._host is not None and self._device is not None
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                ignore = [parse_box(box) for box in user_input.get(CONF_IGNORE) or []]
            except BoxError as err:
                errors[CONF_IGNORE] = str(err)
            if not errors:
                data = {
                    CONF_HOST: self._host,
                    CONF_X: float(user_input[CONF_X]),
                    CONF_Y: float(user_input[CONF_Y]),
                    CONF_HEADING: float(user_input[CONF_HEADING]),
                    CONF_DX: float(user_input.get(CONF_DX, 0.0)),
                    CONF_DY: float(user_input.get(CONF_DY, 0.0)),
                    CONF_IGNORE: ignore,
                }
                title = user_input[CONF_NAME]
                if self.source == SOURCE_RECONFIGURE:
                    return self.async_update_and_abort(
                        self._get_entry(),
                        self._get_reconfigure_subentry(),
                        title=title,
                        data=data,
                    )
                return self.async_create_entry(
                    title=title, data=data, unique_id=self._device.id
                )

        if user_input is not None:
            suggested: dict[str, Any] = user_input
        elif self.source == SOURCE_RECONFIGURE:
            subentry = self._get_reconfigure_subentry()
            suggested = {**subentry.data, CONF_NAME: subentry.title}
        else:
            suggested = {CONF_NAME: self._device.name} if self._device.name else {}
        schema = vol.Schema(
            {
                vol.Required(CONF_NAME): TextSelector(),
                vol.Required(CONF_X): _METRES,
                vol.Required(CONF_Y): _METRES,
                vol.Required(CONF_HEADING): _DEGREES,
                vol.Optional(CONF_DX, default=0.0): _METRES,
                vol.Optional(CONF_DY, default=0.0): _METRES,
                vol.Optional(CONF_IGNORE): _BOXES,
            }
        )
        return self.async_show_form(
            step_id="details",
            data_schema=self.add_suggested_values_to_schema(schema, suggested),
            errors=errors,
        )
