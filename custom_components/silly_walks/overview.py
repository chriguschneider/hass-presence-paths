"""All floors at once for the page: the `silly_walks/overview` subscription.

ADR-0011: the floors with their rooms, whether each is occupied, empty or
unknown, the sensors that are silent and the open repairs of this
integration. Sent once at the start, then only when the message differs from
the last one of the connection, never on a timer. No position, coordinate,
host, entity id or person is in it (ADR-0002).
"""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Callable
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, VERSION
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator
from .websocket import may_read

COMMAND_OVERVIEW = f"{DOMAIN}/overview"

# Most urgent first; an unknown severity goes last.
_SEVERITY_ORDER = {
    ir.IssueSeverity.CRITICAL: 0,
    ir.IssueSeverity.ERROR: 1,
    ir.IssueSeverity.WARNING: 2,
}

_REGISTRY_EVENTS = (
    ir.EVENT_REPAIRS_ISSUE_REGISTRY_UPDATED,
    fr.EVENT_FLOOR_REGISTRY_UPDATED,
    ar.EVENT_AREA_REGISTRY_UPDATED,
    dr.EVENT_DEVICE_REGISTRY_UPDATED,
)


@callback
def async_setup_overview(hass: HomeAssistant) -> None:
    """Register the command; once per run, from `async_setup`."""
    websocket_api.async_register_command(hass, ws_overview)


@callback
def floor_entries(hass: HomeAssistant) -> list[ConfigEntry]:
    """The entries that are floors: today every one that is not disabled.

    The one place that says so, because ADR-0010 adds an entry that is none.
    """
    return hass.config_entries.async_entries(DOMAIN, include_disabled=False)


def _loaded(entry: ConfigEntry) -> bool:
    # After a failed setup `runtime_data` may still be there; the state says
    # whether it is in use.
    return entry.state is ConfigEntryState.LOADED


def _room_key(boxes: Any) -> tuple[float, float]:
    """Left to right on the plan; at the same left edge the higher one first."""
    if not boxes:
        return (float("inf"), 0.0)
    return (min(box.x_min for box in boxes), -max(box.y_max for box in boxes))


def _offline_since(coordinator: IntegrationCoordinator, sensor_id: str) -> float | None:
    connection = (coordinator.data or {}).get("connections", {}).get(sensor_id)
    source = coordinator.sources.get(sensor_id)
    if not connection or not connection.get("offline") or source is None:
        return None
    return source.last_change.timestamp()


def _floor(entry: IntegrationConfigEntry) -> dict[str, Any]:
    if not _loaded(entry):
        return {
            "id": entry.entry_id,
            "name": entry.title,
            "loaded": False,
            "occupied": None,
            "rooms": [],
            "sensors": [],
        }
    coordinator = entry.runtime_data.coordinator
    model = entry.runtime_data.model
    data = coordinator.data or {}
    rooms_data = data.get("rooms", {})
    rooms = sorted(model.rooms, key=lambda room: (*_room_key(room.boxes), room.name))
    sensors = []
    for sensor_id in model.config.sensors:
        subentry = entry.subentries.get(sensor_id)
        sensors.append(
            {
                "id": sensor_id,
                "name": sensor_id if subentry is None else subentry.title,
                "offline_since": _offline_since(coordinator, sensor_id),
            }
        )
    return {
        "id": entry.entry_id,
        "name": entry.title,
        "loaded": True,
        "occupied": data.get("floor", {}).get("occupied"),
        "rooms": [
            {
                "id": room.id,
                "name": room.name,
                "occupied": rooms_data.get(room.id, {}).get("occupied"),
            }
            for room in rooms
        ],
        "sensors": sensors,
    }


def _registry_floor(
    hass: HomeAssistant, entry: ConfigEntry, floors: fr.FloorRegistry
) -> fr.FloorEntry | None:
    """The floor with the entry's title as name or alias, otherwise the one
    most areas of its devices lie on; equally many: the first in the
    registry."""
    by_name = floors.async_get_floor_by_name(entry.title)
    if by_name is not None:
        return by_name
    by_alias = floors.async_get_floors_by_alias(entry.title)
    if by_alias:
        order = {
            floor.floor_id: i for i, floor in enumerate(floors.async_list_floors())
        }
        return min(by_alias, key=lambda floor: order.get(floor.floor_id, len(order)))
    areas = ar.async_get(hass)
    counts: Counter[str] = Counter()
    for device in dr.async_entries_for_config_entry(dr.async_get(hass), entry.entry_id):
        if device.area_id is None:
            continue
        area = areas.async_get_area(device.area_id)
        if area is not None and area.floor_id is not None:
            counts[area.floor_id] += 1
    if not counts:
        return None
    most = max(counts.values())
    for floor in floors.async_list_floors():
        if counts.get(floor.floor_id) == most:
            return floor
    return None


def _ordered(hass: HomeAssistant, entries: list[ConfigEntry]) -> list[ConfigEntry]:
    """Highest registry floor first; floors without a level after them, then
    entries without a registry floor. Same level: registry order, then title."""
    floors = fr.async_get(hass)
    order = {floor.floor_id: i for i, floor in enumerate(floors.async_list_floors())}

    def key(entry: ConfigEntry) -> tuple[int, int, int, str]:
        floor = _registry_floor(hass, entry, floors)
        if floor is None:
            return (2, 0, 0, entry.title)
        if floor.level is None:
            return (1, 0, order.get(floor.floor_id, 0), entry.title)
        return (0, -floor.level, order.get(floor.floor_id, 0), entry.title)

    return sorted(entries, key=key)


def _repairs(hass: HomeAssistant, entry_ids: list[str]) -> list[dict[str, Any]]:
    """The active, not ignored issues of the floors; Home Assistant 2026.10
    links no issue to its entry, so the id's prefix does (see
    `_async_delete_issues`)."""
    found = []
    for (domain, issue_id), issue in ir.async_get(hass).issues.items():
        if domain != DOMAIN or not issue.active or issue.dismissed_version:
            continue
        floor = next((e for e in entry_ids if issue_id.startswith(f"{e}_")), None)
        if floor is None:
            continue
        found.append((issue_id, floor, issue))
    found.sort(key=lambda item: (_SEVERITY_ORDER.get(item[2].severity, 9), item[0]))
    return [
        {
            "floor": floor,
            "severity": str(issue.severity),
            "key": issue.translation_key,
            "placeholders": dict(issue.translation_placeholders or {}),
        }
        for _issue_id, floor, issue in found
    ]


def overview_message(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> dict[str, Any]:
    """The whole overview for the user of `connection`, rights checked now."""
    entries = [
        entry
        for entry in floor_entries(hass)
        if may_read(hass, connection.user, entry.entry_id)
    ]
    entries = _ordered(hass, entries)
    return {
        "version": VERSION,
        "floors": [_floor(entry) for entry in entries],
        "repairs": _repairs(hass, [entry.entry_id for entry in entries]),
    }


class _Subscription:
    """One open overview: its listeners and the last message it sent."""

    def __init__(
        self,
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg_id: int,
    ) -> None:
        self._hass = hass
        self._connection = connection
        self._msg_id = msg_id
        self._last: dict[str, Any] | None = None
        self._due: asyncio.Handle | None = None
        self._closed = False
        # Per loaded floor: the coordinator listened to and how to stop it.
        self._coordinators: dict[
            str, tuple[IntegrationCoordinator, Callable[[], None]]
        ] = {}
        self._unsubs: list[Callable[[], None]] = [
            async_dispatcher_connect(
                hass, SIGNAL_CONFIG_ENTRY_CHANGED, self._on_entry_changed
            ),
            *(
                hass.bus.async_listen(event, self._on_event)
                for event in _REGISTRY_EVENTS
            ),
        ]

    @callback
    def _on_entry_changed(self, _change: ConfigEntryChange, entry: ConfigEntry) -> None:
        if entry.domain == DOMAIN:
            self.schedule()

    @callback
    def _on_event(self, _event: Event) -> None:
        self.schedule()

    @callback
    def schedule(self) -> None:
        """Mark a message as due; several causes in a row give one build."""
        if self._due is None and not self._closed:
            self._due = self._hass.loop.call_soon(self._send)

    @callback
    def _follow_coordinators(self) -> None:
        """Listen to the coordinator of every loaded floor; after a reload a
        floor has a new one."""
        current: dict[str, IntegrationCoordinator] = {
            entry.entry_id: entry.runtime_data.coordinator
            for entry in floor_entries(self._hass)
            if _loaded(entry)
        }
        for entry_id, (coordinator, remove) in list(self._coordinators.items()):
            if current.get(entry_id) is not coordinator:
                # A remove function of a coordinator raises the second time.
                del self._coordinators[entry_id]
                remove()
        for entry_id, coordinator in current.items():
            if entry_id not in self._coordinators:
                self._coordinators[entry_id] = (
                    coordinator,
                    coordinator.async_add_listener(self.schedule),
                )

    @callback
    def _send(self) -> None:
        self._due = None
        if self._closed:
            return
        self._follow_coordinators()
        message = overview_message(self._hass, self._connection)
        if message == self._last:
            return
        self._last = message
        self._connection.send_message(
            websocket_api.event_message(self._msg_id, message)
        )

    @callback
    def start(self) -> None:
        """The first message, at once."""
        self._send()

    @callback
    def close(self) -> None:
        """Remove every listener and a build that is still due."""
        self._closed = True
        if self._due is not None:
            self._due.cancel()
            self._due = None
        unsubs, self._unsubs = self._unsubs, []
        for unsub in unsubs:
            unsub()
        coordinators, self._coordinators = self._coordinators, {}
        for _coordinator, remove in coordinators.values():
            remove()


@websocket_api.websocket_command({vol.Required("type"): COMMAND_OVERVIEW})
@callback
def ws_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to the overview of every floor the user may read."""
    subscription = _Subscription(hass, connection, msg["id"])
    # Closing the connection calls every unsubscribe in `subscriptions`.
    connection.subscriptions[msg["id"]] = subscription.close
    connection.send_result(msg["id"])
    subscription.start()
