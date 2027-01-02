"""Who is switched off for Silly Walks, and the two commands that set it (ADR-0015).

The one question is `is_switched_off`: every command, message and request that
is not for admins only asks it, each time, never once per connection. An admin
is never switched off, also when the id is in the list. The list lives in the
data of the "Rooms" entry (`hidden_users`); its update listener reloads
nothing. No user name or id goes into a log or the diagnostics.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.auth.models import User
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send

from .config_flow import async_ensure_rooms_entry
from .const import CONF_HIDDEN_USERS, DOMAIN, ROOMS_UNIQUE_ID

COMMAND_VIEWERS = f"{DOMAIN}/viewers"
COMMAND_VIEWERS_SAVE = f"{DOMAIN}/viewers/save"

# Sent after every change of the list; open subscriptions follow it at once.
SIGNAL_VIEWERS = f"{DOMAIN}_viewers"


@callback
def async_setup_viewers(hass: HomeAssistant) -> None:
    """Register the commands; once per run, from `async_setup`."""
    websocket_api.async_register_command(hass, ws_viewers)
    websocket_api.async_register_command(hass, ws_viewers_save)


def hidden_users(hass: HomeAssistant) -> frozenset[str]:
    """The stored ids; anything that is not a list of strings counts as none."""
    entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    value = entry.data.get(CONF_HIDDEN_USERS) if entry is not None else None
    if not isinstance(value, list):
        return frozenset()
    return frozenset(item for item in value if isinstance(item, str))


def is_switched_off(hass: HomeAssistant, user: User) -> bool:
    """Whether Silly Walks gives `user` nothing; never for an admin."""
    if user.is_admin:
        return False
    return user.id in hidden_users(hass)


def _listed(user: User) -> bool:
    return user.is_active and not user.system_generated


@websocket_api.websocket_command({vol.Required("type"): COMMAND_VIEWERS})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_viewers(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Every active person's user: admins first, then by name."""
    hidden = hidden_users(hass)
    users = [user for user in await hass.auth.async_get_users() if _listed(user)]
    users.sort(key=lambda user: (not user.is_admin, (user.name or "").casefold()))
    connection.send_result(
        msg["id"],
        {
            "users": [
                {
                    "id": user.id,
                    "name": user.name or "",
                    "admin": user.is_admin,
                    "on": user.is_admin or user.id not in hidden,
                }
                for user in users
            ]
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_VIEWERS_SAVE,
        vol.Required("user"): str,
        vol.Required("on"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_viewers_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Switch one user on or off; an admin cannot be switched off."""
    user = await hass.auth.async_get_user(msg["user"])
    if user is None or user.system_generated:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Unknown user")
        return
    if user.is_admin and not msg["on"]:
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            "An administrator cannot be switched off",
        )
        return
    hidden = set(hidden_users(hass))
    if msg["on"]:
        hidden.discard(user.id)
    else:
        hidden.add(user.id)
    # Ids of users that are gone are dropped with every save.
    existing = {
        known.id
        for known in await hass.auth.async_get_users()
        if not known.system_generated
    }
    entry = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_HIDDEN_USERS: sorted(hidden & existing)}
    )
    async_dispatcher_send(hass, SIGNAL_VIEWERS)
    # Here, not at the top: sidebar.py asks `is_switched_off` from this module.
    from .sidebar import async_sync  # noqa: PLC0415

    await async_sync(hass)
    connection.send_result(msg["id"], {})
