"""Commands for what is pressed on the page: the household (ADR-0010, ADR-0011).

Not for admins only (ADR-0011 amendment): every command checks that the user
may see the page and may read the home's status, else nothing changes. Answers
hold a token for undo and nothing else: no name, entity id or state.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .household.home import HomeStatus
from .household.person import Status
from .household_runtime import HouseholdCoordinator, household_of
from .page import may_see_page
from .websocket import may_read_entity

COMMAND_LEAVE = f"{DOMAIN}/household/leave"
COMMAND_HERE = f"{DOMAIN}/household/here"
COMMAND_STATUS = f"{DOMAIN}/household/status"
COMMAND_PERSON = f"{DOMAIN}/household/person"
COMMAND_VISITORS = f"{DOMAIN}/household/visitors"
COMMAND_UNDO = f"{DOMAIN}/household/undo"

ERR_OUTDATED = "outdated"


@callback
def async_setup_household_commands(hass: HomeAssistant) -> None:
    """Register the commands; once per run, from `async_setup`."""
    for command in (
        ws_leave,
        ws_here,
        ws_status,
        ws_person,
        ws_visitors,
        ws_undo,
    ):
        websocket_api.async_register_command(hass, command)


def _coordinator(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> HouseholdCoordinator | None:
    """The household for a user who may press; else the error is sent."""
    user = connection.user
    coordinator = household_of(hass)
    entry = coordinator.config_entry if coordinator is not None else None
    if not may_see_page(hass, user) or (
        entry is not None
        and not may_read_entity(hass, user, Platform.SENSOR, f"{entry.entry_id}_status")
    ):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return None
    if coordinator is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "No household")
        return None
    return coordinator


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_LEAVE,
        vol.Required("mode"): vol.In(("away", "holidays")),
    }
)
@websocket_api.async_response
async def ws_leave(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """We are leaving."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    token = await coordinator.leave(msg["mode"])
    connection.send_result(msg["id"], {"undo": token})


@websocket_api.websocket_command({vol.Required("type"): COMMAND_HERE})
@websocket_api.async_response
async def ws_here(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """We are here."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    connection.send_result(msg["id"], {"undo": await coordinator.we_are_here()})


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_STATUS,
        vol.Required("status"): vol.In([s.value for s in HomeStatus]),
    }
)
@websocket_api.async_response
async def ws_status(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """That is wrong, for the home."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    token = await coordinator.set_status(HomeStatus(msg["status"]))
    connection.send_result(msg["id"], {"undo": token})


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_PERSON,
        vol.Required("person"): str,
        vol.Required("status"): vol.In([s.value for s in Status]),
    }
)
@websocket_api.async_response
async def ws_person(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """That is wrong, for a person."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    try:
        token = await coordinator.set_person(msg["person"], Status(msg["status"]))
    except KeyError:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Unknown person")
        return
    connection.send_result(msg["id"], {"undo": token})


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_VISITORS, vol.Required("here"): bool}
)
@websocket_api.async_response
async def ws_visitors(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Switch the visitors."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    connection.send_result(
        msg["id"], {"undo": await coordinator.set_visitors(msg["here"])}
    )


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_UNDO, vol.Required("undo"): int}
)
@websocket_api.async_response
async def ws_undo(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Take back the last press."""
    coordinator = _coordinator(hass, connection, msg)
    if coordinator is None:
        return
    if not await coordinator.undo(msg["undo"]):
        connection.send_error(msg["id"], ERR_OUTDATED, "Not the last press")
        return
    connection.send_result(msg["id"], {})
