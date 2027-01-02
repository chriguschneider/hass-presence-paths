"""The last 24 hours of the home, a person or a room, from the recorder (ADR-0010).

The integration keeps no history of its own: the answer is read from the
recorder's history of the entity that shows the state. Nothing is stored and no
entity id is answered.
"""

from __future__ import annotations

from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .household.home import HomeStatus
from .household.person import Status
from .household_runtime import household_of
from .overview import floor_entries
from .preview import WINDOW_S, _history, recorder_loaded
from .signal_rooms import rooms_of
from .viewers import is_switched_off
from .websocket import may_read_entity

COMMAND_TIMELINE = f"{DOMAIN}/timeline"

UNKNOWN = "unknown"
KINDS = ("home", "person", "room")
# What each kind may say; every other state of the entity is unknown.
_STATES: dict[str, dict[str, str]] = {
    "home": {s.value: s.value for s in HomeStatus},
    "person": {s.value: s.value for s in Status},
    "room": {"on": "occupied", "off": "empty"},
}


@callback
def async_setup_timeline(hass: HomeAssistant) -> None:
    """Register the command; once per run, from `async_setup`."""
    websocket_api.async_register_command(hass, ws_timeline)


def _unique_id(
    hass: HomeAssistant, kind: str, subject: str | None
) -> tuple[Platform, str] | None:
    """The platform and unique id of the entity that shows the state, or None
    when there is no such home, person or room."""
    if kind == "home":
        coordinator = household_of(hass)
        if coordinator is None or coordinator.config_entry is None:
            return None
        return Platform.SENSOR, f"{coordinator.config_entry.entry_id}_status"
    if subject is None:
        return None
    if kind == "person":
        coordinator = household_of(hass)
        entry = coordinator.config_entry if coordinator is not None else None
        if entry is None or subject not in entry.subentries:
            return None
        return Platform.SENSOR, f"{subject}_status"
    for entry in floor_entries(hass):
        if subject == entry.entry_id or subject in entry.subentries:
            return Platform.BINARY_SENSOR, f"{subject}_occupied"
    rooms = rooms_of(hass)
    view = rooms.views().get(subject) if rooms is not None else None
    if view is not None:
        return Platform.BINARY_SENSOR, f"{view.subentry_id}_occupied"
    return None


def segments_of(
    kind: str, states: list[Any], start: float, end: float
) -> list[dict[str, Any]]:
    """Runs in the executor: one segment per stretch of the same state. Time
    before the first state, and `unavailable` or `unknown`, is unknown."""
    names = _STATES[kind]
    changes = sorted(
        (state.last_updated.timestamp(), names.get(state.state, UNKNOWN))
        for state in states
    )
    result: list[dict[str, Any]] = []

    def add(low: float, high: float, name: str) -> None:
        if high <= low:
            return
        if result and result[-1]["state"] == name:
            result[-1]["to"] = high
        else:
            result.append({"from": low, "to": high, "state": name})

    current = UNKNOWN
    at = start
    for when, name in changes:
        when = min(max(when, start), end)
        add(at, when, current)
        at = max(at, when)
        current = name
    add(at, end, current)
    if not result:
        result.append({"from": start, "to": end, "state": UNKNOWN})
    return result


def _read(
    hass: HomeAssistant, kind: str, entity_id: str, start: float, end: float
) -> list[dict[str, Any]]:
    """Runs in the recorder's executor."""
    history = _history(hass, [entity_id], start, end)
    return segments_of(kind, history.get(entity_id, []), start, end)


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_TIMELINE,
        vol.Required("kind"): vol.In(KINDS),
        vol.Optional("subject"): str,
    }
)
@websocket_api.async_response
async def ws_timeline(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Not for admins only: the right to read the entity decides."""
    if is_switched_off(hass, connection.user):
        # First: not even whether it exists (ADR-0015).
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    kind = msg["kind"]
    found = _unique_id(hass, kind, msg.get("subject"))
    entity_id = (
        er.async_get(hass).async_get_entity_id(found[0], DOMAIN, found[1])
        if found is not None
        else None
    )
    if found is None or entity_id is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Not found")
        return
    if not may_read_entity(hass, connection.user, *found):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    if not recorder_loaded(hass):
        connection.send_error(msg["id"], "no_recorder", "The recorder is not loaded")
        return
    from homeassistant.components.recorder import get_instance

    end = dt_util.utcnow().timestamp()
    start = end - WINDOW_S
    segments = await get_instance(hass).async_add_executor_job(
        _read, hass, kind, entity_id, start, end
    )
    connection.send_result(
        msg["id"], {"start": start, "end": end, "segments": segments}
    )
