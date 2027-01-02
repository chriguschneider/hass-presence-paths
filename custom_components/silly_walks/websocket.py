"""Live positions for an open map card over the WebSocket connection.

`silly_walks/live` is a subscription (ADR-0007): first the floor's layout,
then its state after every engine step, and `gone` when the floor is
unloaded. Positions go only here: never into an entity, a log or the
diagnostics (ADR-0002, amendment).

`silly_walks/heat_map` answers once with the floor's heat map, or that it is
off.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import voluptuous as vol
from homeassistant.auth.models import User
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import CONF_KIND, DOMAIN, VERSION, is_floor_entry
from .coordinator import IntegrationConfigEntry, LiveState
from .engine.geometry import Box
from .viewers import SIGNAL_VIEWERS, is_switched_off

COMMAND_LIVE = f"{DOMAIN}/live"
COMMAND_HEAT_MAP = f"{DOMAIN}/heat_map"
# A place stored before kinds existed shows as the catch-all kind.
DEFAULT_KIND = "other"


@callback
def async_setup_websocket(hass: HomeAssistant) -> None:
    """Register the commands; once per run, from `async_setup`."""
    websocket_api.async_register_command(hass, ws_live)
    websocket_api.async_register_command(hass, ws_heat_map)


def _box(box: Box) -> dict[str, float]:
    return {
        "x_from": box.x_min,
        "y_from": box.y_min,
        "x_to": box.x_max,
        "y_to": box.y_max,
    }


def _kind(entry: IntegrationConfigEntry, place_id: str) -> str:
    subentry = entry.subentries.get(place_id)
    kind = subentry.data.get(CONF_KIND) if subentry is not None else None
    return kind or DEFAULT_KIND


def _title(entry: IntegrationConfigEntry, subentry_id: str) -> str:
    subentry = entry.subentries.get(subentry_id)
    return subentry_id if subentry is None else subentry.title


def layout_message(entry: IntegrationConfigEntry) -> dict[str, Any]:
    """The floor as configured: what the card draws under the people."""
    model = entry.runtime_data.model
    config = model.config
    # `model.rooms` has no sensors; the engine's rooms have them resolved,
    # including the sensors without rooms for a room that nobody names.
    room_sensors = {room.id: room.sensors for room in config.rooms}
    return {
        "type": "layout",
        "version": VERSION,
        "floor": {
            "name": entry.title,
            "box": None if config.box is None else _box(config.box),
        },
        "rooms": [
            {
                "id": room.id,
                "name": room.name,
                "boxes": [_box(box) for box in room.boxes],
                # [] when no sensor sees it.
                "sensors": sorted(room_sensors.get(room.id, ())),
            }
            for room in model.rooms
        ],
        "places": [
            {
                "id": place.id,
                "name": model.names.get(place.id, place.id),
                "kind": _kind(entry, place.id),
                "box": _box(place.box),
                "room": place.room,
            }
            for place in config.places
        ],
        "sensors": [
            {
                "id": sensor_id,
                "name": _title(entry, sensor_id),
                # Where it hangs; the measured correction dx, dy is left out.
                "x": sensor.pose.x,
                "y": sensor.pose.y,
                "heading": sensor.pose.heading,
                # Ids of rooms that exist; [] means it sees everywhere.
                "rooms": sorted(sensor.rooms),
            }
            for sensor_id, sensor in config.sensors.items()
        ],
    }


def state_message(live: LiveState) -> dict[str, Any]:
    """One step: the tracks, rounded to 1 cm, and the occupancy."""
    state = live.state
    return {
        "type": "state",
        "people": [
            {
                "id": track.id,
                "x": round(track.x, 2),
                "y": round(track.y, 2),
                "sensors": sorted(track.sensors),
                # The room the engine gave the track; null outside every room.
                "room": state.track_rooms.get(track.id),
            }
            for track in state.tracks
        ],
        "floor": {"count": state.floor.count, "occupied": state.floor.occupied},
        "places": {
            place_id: {"count": place.count, "occupied": place.occupied}
            for place_id, place in state.places.items()
        },
        # {} on a floor without rooms; null while a room is unknown.
        "rooms": {
            room_id: {"count": room.count, "occupied": room.occupied}
            for room_id, room in state.rooms.items()
        },
        "offline": sorted(live.offline),
    }


def may_read_entity(
    hass: HomeAssistant, user: User, platform: Platform, unique_id: str
) -> bool:
    """Whether `user` may read the entity of this integration with `unique_id`;
    without the entity only an admin may."""
    entity_id = er.async_get(hass).async_get_entity_id(platform, DOMAIN, unique_id)
    if entity_id is None:
        # Nothing to check the right against: only an admin may.
        return user.is_admin
    return user.permissions.check_entity(entity_id, POLICY_READ)


def may_read(hass: HomeAssistant, user: User, entry_id: str) -> bool:
    """Whether `user` may read the floor's *Occupied* entity (ADR-0007)."""
    return may_read_entity(hass, user, Platform.BINARY_SENSOR, f"{entry_id}_occupied")


def _readable_floor(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> IntegrationConfigEntry | None:
    """The loaded floor the user may read, or None after sending the error."""
    if is_switched_off(hass, connection.user):
        # First: not even whether the floor exists (ADR-0015).
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return None
    entry: IntegrationConfigEntry | None = hass.config_entries.async_get_entry(
        msg["entry_id"]
    )
    if (
        entry is None
        or entry.domain != DOMAIN
        or not is_floor_entry(entry)
        or entry.state is not ConfigEntryState.LOADED
    ):
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Floor not found")
        return None
    if not may_read(hass, connection.user, entry.entry_id):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return None
    return entry


def heat_map_message(entry: IntegrationConfigEntry) -> dict[str, Any]:
    """The floor's heat map as the card draws it, or that it is off."""
    coordinator = entry.runtime_data.coordinator
    heat_map = coordinator.heat_map
    if heat_map is None:
        return {"enabled": False}
    return {
        "enabled": True,
        "since": coordinator.heat_map_since,
        # A sensor was moved since `since`: part of the map is from before.
        "moved": heat_map.moved,
        **heat_map.view(),
    }


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_HEAT_MAP, vol.Required("entry_id"): str}
)
@callback
def ws_heat_map(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Answer once with the floor's heat map."""
    entry = _readable_floor(hass, connection, msg)
    if entry is not None:
        connection.send_result(msg["id"], heat_map_message(entry))


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_LIVE, vol.Required("entry_id"): str}
)
@callback
def ws_live(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to a floor: layout, then a state per step, `gone` at unload."""
    msg_id = msg["id"]
    entry = _readable_floor(hass, connection, msg)
    if entry is None:
        return

    coordinator = entry.runtime_data.coordinator
    unsubs: list[Callable[[], None]] = []

    @callback
    def unsubscribe() -> None:
        while unsubs:
            unsubs.pop()()

    @callback
    def gone() -> None:
        connection.subscriptions.pop(msg_id, None)
        connection.send_message(websocket_api.event_message(msg_id, {"type": "gone"}))

    @callback
    def forward(live: LiveState | None) -> None:
        if live is None:
            # The coordinator has ended the subscription itself.
            unsubscribe()
            gone()
            return
        if is_switched_off(hass, connection.user):
            return
        connection.send_message(
            websocket_api.event_message(msg_id, state_message(live))
        )

    @callback
    def viewers_changed() -> None:
        # Switched off: the subscription ends once, with `gone` (ADR-0015).
        if is_switched_off(hass, connection.user) and unsubs:
            unsubscribe()
            gone()

    unsubs.append(async_dispatcher_connect(hass, SIGNAL_VIEWERS, viewers_changed))
    unsubs.append(coordinator.async_subscribe_live(forward))
    # Closing the connection calls every unsubscribe in `subscriptions`.
    connection.subscriptions[msg_id] = unsubscribe
    connection.send_result(msg_id)
    connection.send_message(websocket_api.event_message(msg_id, layout_message(entry)))
    live = coordinator.live_state
    if live is not None:
        connection.send_message(
            websocket_api.event_message(msg_id, state_message(live))
        )
