"""All floors at once for the page: the `silly_walks/overview` subscription.

ADR-0011 and ADR-0012: every floor of Home Assistant with all its areas, drawn
rooms and rooms from signals alike, and every floor entry. An element of the
message has its symbol and level, whether it is occupied, empty or unknown,
since when (`since`, seconds since 1970) and why (`reason`), its rooms, places
and sensors, and the open repairs of this integration come after the floors.

Floors come in this order: highest `level` first (floors of Home Assistant and
floor entries merged; several entries on one floor stay one element each, the
first one takes the areas), floors without a level, floor entries without a
floor of Home Assistant, `other` (areas without a floor), `outdoors` (every
room whose area is outdoors, whatever its floor). `plan` says that an element
is a floor entry; the others have no places and no sensors of their own, and
are left out without rooms. Hidden areas, and the areas of a hidden floor, are
left out; the data of the "Rooms" entry says which.

A room has the id of its subentry when it is drawn, otherwise the id of its
area, and `area` (the area id or None). Its `signals` hold the friendly name,
`on`, `off`, `missing` or `stuck`, and since when, never an entity id. Rooms
are ordered by how much is known (`_rank`), then by the order of their areas,
then left to right on the plan, never by what is going on.

Sent once at the start, then only when the message differs from the last one
of the connection, never on a timer. No position, coordinate, host, entity id
or person is in it (ADR-0002); area ids are, as the address of a room.
"""

from __future__ import annotations

import asyncio
import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, NamedTuple

import voluptuous as vol
from homeassistant.auth.models import User
from homeassistant.components import websocket_api
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import Platform
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator

from .areas import area_of
from .const import (
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_OUTDOOR_AREAS,
    CONF_PLAIN,
    CONF_SLEEP_ROOM,
    DOMAIN,
    PERSON_COLORS,
    ROOMS_UNIQUE_ID,
    SLEEP_NONE,
    SLEEP_SIGNS,
    VERSION,
    is_floor_entry,
    sleep_mode,
)
from .coordinator import IntegrationConfigEntry, IntegrationCoordinator
from .household_runtime import away_after_s, household_of
from .page import may_see_page
from .pictures import overview_picture
from .pictures import signal as picture_signal
from .signal_rooms import RoomView, SignalView, rooms_of, signal_class
from .viewers import SIGNAL_VIEWERS, is_switched_off
from .websocket import may_read, may_read_entity

COMMAND_OVERVIEW = f"{DOMAIN}/overview"

GROUP_OTHER = "other"
GROUP_OUTDOORS = "outdoors"
# Names of the two groups; the page may show its own texts for them.
_GROUP_NAMES = {GROUP_OTHER: "Other rooms", GROUP_OUTDOORS: "Outdoors"}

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

# The key of the rooms from signals among the coordinators listened to; no
# entry id looks like it.
_ROOMS_KEY = "\0rooms"
# The same for the household's coordinator.
_HOUSEHOLD_KEY = "\0household"
_COLOR = re.compile(r"#[0-9a-fA-F]{6}")


@callback
def async_setup_overview(hass: HomeAssistant) -> None:
    """Register the command; once per run, from `async_setup`."""
    websocket_api.async_register_command(hass, ws_overview)


@callback
def floor_entries(hass: HomeAssistant) -> list[ConfigEntry]:
    """The entries that are floors: every one that is not disabled and not the
    "Rooms" entry.

    The one place that says so (ADR-0012); ADR-0010 adds another that is none.
    """
    return [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN, include_disabled=False)
        if is_floor_entry(entry)
    ]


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


def _rank(sensors: frozenset[str], view: RoomView | None = None) -> int:
    """How much is known about a room, from the setup only: 1 when a sensor of
    this integration sees it, 2 when a signal is a detector, 3 for any other
    signal, 4 when there is nothing."""
    if sensors:
        return 1
    if view is not None and view.signals:
        return 2 if any(s.detector for s in view.signals) else 3
    return 4


@dataclass(frozen=True)
class _Context:
    """What every floor of one message shares."""

    area_order: dict[str, int]
    views: dict[str, RoomView]
    rooms_data: dict[str, Any]
    hidden_floors: frozenset[str]
    hidden_areas: frozenset[str]
    outdoor_areas: frozenset[str]

    def order_of(self, area_id: str | None) -> int:
        if area_id is None:
            return len(self.area_order)
        return self.area_order.get(area_id, len(self.area_order))


class _Found(NamedTuple):
    """A room with what it is sorted by; `area_id` only to place it."""

    key: tuple[Any, ...]
    room: dict[str, Any]
    area_id: str | None
    sensors: list[dict[str, Any]]


def _ids(value: Any) -> frozenset[str]:
    if not isinstance(value, list | tuple | set | frozenset):
        return frozenset()
    return frozenset(item for item in value if isinstance(item, str))


def _context(hass: HomeAssistant) -> _Context:
    registry = ar.async_get(hass)
    rooms = rooms_of(hass)
    entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    data = entry.data if entry is not None else {}
    return _Context(
        {area.id: i for i, area in enumerate(registry.async_list_areas())},
        rooms.views() if rooms is not None else {},
        dict(rooms.data.get("rooms", {})) if rooms is not None else {},
        _ids(data.get(CONF_HIDDEN_FLOORS)),
        _ids(data.get(CONF_HIDDEN_AREAS)),
        _ids(data.get(CONF_OUTDOOR_AREAS)),
    )


def _friendly_name(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    if state is not None:
        return state.name
    entry = er.async_get(hass).async_get(entity_id)
    if entry is not None:
        return entry.name or entry.original_name or ""
    return ""


def _signal_state(signal: SignalView) -> str:
    if signal.missing:
        return "missing"
    if signal.stuck:
        return "stuck"
    return "on" if signal.on else "off"


def _signals(hass: HomeAssistant, view: RoomView | None) -> list[dict[str, Any]]:
    """The signals as the page shows them; the entity id stays here."""
    if view is None:
        return []
    return [
        {
            "name": _friendly_name(hass, signal.entity_id),
            "state": _signal_state(signal),
            "since": signal.since,
            **signal_class(hass, signal.entity_id),
        }
        for signal in view.signals
    ]


def _sensors(
    entry: IntegrationConfigEntry, only: frozenset[str] | None = None
) -> list[dict[str, Any]]:
    coordinator = entry.runtime_data.coordinator
    found = []
    for sensor_id in entry.runtime_data.model.config.sensors:
        if only is not None and sensor_id not in only:
            continue
        subentry = entry.subentries.get(sensor_id)
        found.append(
            {
                "id": sensor_id,
                "name": sensor_id if subentry is None else subentry.title,
                "offline_since": _offline_since(coordinator, sensor_id),
            }
        )
    return found


def _drawn_rooms(
    hass: HomeAssistant, entry: IntegrationConfigEntry, ctx: _Context
) -> list[_Found]:
    """The drawn rooms of a loaded floor."""
    model = entry.runtime_data.model
    rooms_data = (entry.runtime_data.coordinator.data or {}).get("rooms", {})
    seeing = {room.id: room.sensors for room in model.config.rooms}
    found = []
    for room in model.rooms:
        sees = seeing.get(room.id, frozenset())
        area = area_of(hass, entry.entry_id, room.id, room.name)
        view = ctx.views.get(area.id) if area else None
        state = rooms_data.get(room.id, {})
        found.append(
            _Found(
                (
                    _rank(sees, view),
                    ctx.order_of(area.id if area else None),
                    _room_key(room.boxes),
                    room.name,
                ),
                {
                    "id": room.id,
                    "name": room.name,
                    "icon": area.icon if area else None,
                    "occupied": state.get("occupied"),
                    "since": state.get("since"),
                    "reason": state.get("reason"),
                    "sensors": [s for s in model.config.sensors if s in sees],
                    "area": area.id if area else None,
                    "signals": _signals(hass, view),
                },
                area.id if area else None,
                _sensors(entry, sees),
            )
        )
    return found


def _area_room(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    ctx: _Context,
    area: ar.AreaEntry,
) -> _Found | None:
    """A room for an area no drawn room claims; None when the user may not
    read its *Occupied*."""
    view = ctx.views.get(area.id)
    state: dict[str, Any] = {}
    if view is not None:
        if not may_read(hass, connection.user, view.subentry_id):
            return None
        state = ctx.rooms_data.get(view.subentry_id) or {}
    return _Found(
        (_rank(frozenset(), view), ctx.order_of(area.id), _room_key(()), area.name),
        {
            "id": area.id,
            "name": area.name,
            "icon": area.icon,
            "occupied": state.get("occupied"),
            "since": state.get("since"),
            "reason": state.get("reason"),
            "sensors": [],
            "area": area.id,
            "signals": _signals(hass, view),
        },
        area.id,
        [],
    )


def _status(rooms: list[dict[str, Any]]) -> tuple[bool | None, float | None]:
    """Of rooms from signals: occupied when one is, unknown when one is, else
    empty; a room without signals says nothing. Since when that holds."""
    states = [room for room in rooms if room["reason"] is not None]
    if not states:
        return None, None
    if any(room["occupied"] is True for room in states):
        occupied: bool | None = True
    elif any(room["occupied"] is None for room in states):
        occupied = None
    else:
        occupied = False
    sinces = [
        room["since"]
        for room in states
        if room["occupied"] is occupied and room["since"] is not None
    ]
    return occupied, max(sinces, default=None)


def _plan_element(
    entry: IntegrationConfigEntry,
    registry_floor: fr.FloorEntry | None,
    rooms: list[dict[str, Any]],
    picture: dict[str, bool] | None,
) -> dict[str, Any]:
    icon = registry_floor.icon if registry_floor is not None else None
    level = registry_floor.level if registry_floor is not None else None
    base = {
        "id": entry.entry_id,
        "name": entry.title,
        "icon": icon,
        "level": level,
        "plan": True,
        "group": None,
        # Only what the page needs to offer the next step (ADR-0013).
        "picture": picture,
    }
    if not _loaded(entry):
        return {
            **base,
            "loaded": False,
            "occupied": None,
            "since": None,
            "reason": None,
            "rooms": rooms,
            "places": [],
            "sensors": [],
        }
    coordinator = entry.runtime_data.coordinator
    model = entry.runtime_data.model
    data = coordinator.data or {}
    places_data = data.get("places", {})
    floor_data = data.get("floor", {})
    found_places = []
    for place in model.config.places:
        subentry = entry.subentries.get(place.id)
        place_name = place.id if subentry is None else subentry.title
        state = places_data.get(place.id, {})
        found_places.append(
            (
                (*_room_key((place.box,)), place_name),
                {
                    "id": place.id,
                    "name": place_name,
                    "room": place.room,
                    "occupied": state.get("occupied"),
                    "since": state.get("since"),
                    "reason": state.get("reason"),
                },
            )
        )
    found_places.sort(key=lambda item: item[0])
    return {
        **base,
        "loaded": True,
        "occupied": floor_data.get("occupied"),
        "since": floor_data.get("since"),
        "reason": floor_data.get("reason"),
        "rooms": rooms,
        "places": [place for _key, place in found_places],
        "sensors": _sensors(entry),
    }


def _group_element(
    element_id: str,
    name: str,
    icon: str | None,
    level: int | None,
    group: str | None,
    found: list[_Found],
    status: bool = True,
) -> dict[str, Any] | None:
    """An element without a plan; None when it has no rooms."""
    if not found:
        return None
    found = sorted(found, key=lambda item: item.key)
    rooms = [item.room for item in found]
    occupied, since = _status(rooms) if status else (None, None)
    sensors: list[dict[str, Any]] = []
    for item in found:
        sensors.extend(s for s in item.sensors if s not in sensors)
    return {
        "id": element_id,
        "name": name,
        "icon": icon,
        "level": level,
        "plan": False,
        "group": group,
        "loaded": True,
        "occupied": occupied,
        "since": since,
        "reason": None,
        "rooms": rooms,
        "places": [],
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


def _floor_key(
    floor: fr.FloorEntry | None, order: dict[str, int], title: str
) -> tuple[int, int, int, str]:
    """Highest level first; floors without a level after them, then what has no
    registry floor. Same level: registry order, then title."""
    if floor is None:
        return (2, 0, 0, title)
    if floor.level is None:
        return (1, 0, order.get(floor.floor_id, 0), title)
    return (0, -floor.level, order.get(floor.floor_id, 0), title)


def ordered_registry_floors(hass: HomeAssistant) -> list[fr.FloorEntry]:
    """The floors of Home Assistant in the order of *Today*: the one order for
    the overview and for Setup."""
    floors = fr.async_get(hass)
    listed = floors.async_list_floors()
    order = {floor.floor_id: i for i, floor in enumerate(listed)}
    return sorted(listed, key=lambda floor: _floor_key(floor, order, floor.name))


def _ordered(
    hass: HomeAssistant,
    entries: list[ConfigEntry],
    registry_floors: dict[str, fr.FloorEntry | None],
) -> list[ConfigEntry]:
    """The entries as the floors stand in the message."""
    floors = fr.async_get(hass)
    order = {floor.floor_id: i for i, floor in enumerate(floors.async_list_floors())}
    return sorted(
        entries,
        key=lambda entry: _floor_key(
            registry_floors[entry.entry_id], order, entry.title
        ),
    )


def _repairs(
    hass: HomeAssistant,
    entry_ids: list[str],
    user: User | None = None,
    ctx: _Context | None = None,
    claimed: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """The active, not ignored issues of the floors and, for rooms the user may
    read, of the "Rooms" entry (`floor` None, `room` the area id); Home
    Assistant 2026.10 links no issue to its entry, so the id's prefix does (see
    `_async_delete_issues`)."""
    rooms_entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    areas = (
        {view.subentry_id: area_id for area_id, view in ctx.views.items()}
        if ctx is not None
        else {}
    )
    found: list[tuple[str, str | None, str | None, ir.IssueEntry]] = []
    for (domain, issue_id), issue in ir.async_get(hass).issues.items():
        if domain != DOMAIN or not issue.active or issue.dismissed_version:
            continue
        floor = next((e for e in entry_ids if issue_id.startswith(f"{e}_")), None)
        if floor is not None:
            found.append((issue_id, floor, None, issue))
            continue
        if (
            rooms_entry is None
            or user is None
            or not issue_id.startswith(f"{rooms_entry.entry_id}_")
        ):
            continue
        subentry_id = next(
            (
                s
                for s in rooms_entry.subentries
                if issue_id.startswith(f"{rooms_entry.entry_id}_{s}_")
            ),
            None,
        )
        if subentry_id is None or subentry_id not in areas:
            continue
        area_id = areas[subentry_id]
        if ctx is not None and area_id in ctx.hidden_areas:
            continue
        # A drawn room took the area over: its floor's right counts, as the
        # *Occupied* of the signals no longer moves.
        owner = (claimed or {}).get(area_id)
        if not may_read(hass, user, owner if owner is not None else subentry_id):
            continue
        found.append((issue_id, None, area_id, issue))
    found.sort(key=lambda item: (_SEVERITY_ORDER.get(item[3].severity, 9), item[0]))
    return [
        {
            "floor": floor,
            "severity": str(issue.severity),
            "key": issue.translation_key,
            "placeholders": dict(issue.translation_placeholders or {}),
            **({"room": room} if room is not None else {}),
        }
        for _issue_id, floor, room, issue in found
    ]


def _readable(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> tuple[Any, Any, Any] | None:
    """The household's coordinator, entry and data for a user who may read the
    home's status; None without a loaded household with a person, or without
    the right."""
    coordinator = household_of(hass)
    entry = coordinator.config_entry if coordinator is not None else None
    view = coordinator.data if coordinator is not None else None
    if entry is None or view is None or not view.people:
        return None
    if not may_read_entity(
        hass, connection.user, Platform.SENSOR, f"{entry.entry_id}_status"
    ):
        return None
    return coordinator, entry, view


def _sleep(coordinator: Any, person_id: str) -> dict[str, Any] | None:
    """Why a person with signs counts as asleep or not; never an entity id."""
    sleep = coordinator.sleep_view(person_id)
    if sleep is None:
        return None
    return {
        "reason": sleep.reason.value,
        "since": None if sleep.since is None else sleep.since.timestamp(),
        "bed": sleep.bed,
        "signs_on": sleep.signs_on,
        "signs": sleep.signs,
        "against_on": sleep.against_on,
    }


def _asleep_rooms(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> set[str]:
    """The ids of the rooms where somebody is asleep, for a user who may read
    the home's status; no person is named."""
    found = _readable(hass, connection)
    if found is None:
        return set()
    _coordinator, entry, view = found
    rooms: set[str] = set()
    for person in view.people:
        if person.status is None or person.status.value != "asleep":
            continue
        subentry = entry.subentries.get(person.id)
        room = subentry.data.get(CONF_SLEEP_ROOM) if subentry is not None else None
        if isinstance(room, str) and room:
            rooms.add(room)
    return rooms


def _household(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> dict[str, Any] | None:
    """The home and its people for the page; None without a loaded household
    with a person, or for a user who may not read the home's status. No entity
    id is in it (ADR-0010, ADR-0011)."""
    found = _readable(hass, connection)
    if found is None:
        return None
    coordinator, entry, view = found
    user = connection.user
    people = []
    for person in view.people:
        subentry = entry.subentries.get(person.id)
        data = subentry.data if subentry is not None else {}
        color = data.get(CONF_COLOR)
        mode = sleep_mode(data)
        people.append(
            {
                "id": person.id,
                "name": subentry.title if subentry is not None else "",
                "color": color
                if isinstance(color, str) and _COLOR.fullmatch(color)
                else PERSON_COLORS[0],
                "status": None if person.status is None else person.status.value,
                "since": person.since,
                "reason": person.reason.value,
                "can_stay_behind": data.get(CONF_CAN_STAY_BEHIND) is True,
                "at_home": person.at_home,
                "has_sleep": mode != SLEEP_NONE,
                "sleep_mode": mode,
                "sleep": _sleep(coordinator, person.id)
                if mode == SLEEP_SIGNS
                else None,
                "sleeping": person.sleeping,
            }
        )
    home = view.home
    return {
        "home": {
            "status": None if home.status is None else home.status.value,
            "since": home.since,
            "reason": home.reason.value,
            "person": home.person,
            "perhaps_empty": home.perhaps_empty,
            "away_minutes": int(away_after_s(entry.data) // 60),
        },
        "people": people,
        "visitors": view.visitors,
        "can_press": may_see_page(hass, user),
    }


def denied_message() -> dict[str, Any]:
    """What a switched-off user gets instead of the overview."""
    return {
        "version": VERSION,
        "denied": True,
        "plain": False,
        "floors": [],
        "repairs": [],
        "household": None,
    }


def overview_message(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection
) -> dict[str, Any]:
    """The whole overview for the user of `connection`, rights checked now."""
    if is_switched_off(hass, connection.user):
        # No error: the page retries errors every few seconds (ADR-0015).
        return denied_message()
    ctx = _context(hass)
    registry = fr.async_get(hass)
    all_entries = floor_entries(hass)
    # Worked out once per entry and message.
    registry_floors = {
        entry.entry_id: _registry_floor(hass, entry, registry) for entry in all_entries
    }
    drawn = {
        entry.entry_id: _drawn_rooms(hass, entry, ctx)
        for entry in all_entries
        if _loaded(entry)
    }
    claimed = {
        item.area_id: entry_id
        for entry_id, found in drawn.items()
        for item in found
        if item.area_id
    }
    # A floor with a plan is never hidden (ADR-0012).
    planned = {floor.floor_id for floor in registry_floors.values() if floor}
    entries = [
        entry
        for entry in all_entries
        if may_read(hass, connection.user, entry.entry_id)
    ]

    areas_of_floor: dict[str | None, list[ar.AreaEntry]] = {}
    for area in ar.async_get(hass).async_list_areas():
        floor_id = (
            area.floor_id if registry.async_get_floor(area.floor_id or "") else None
        )
        areas_of_floor.setdefault(floor_id, []).append(area)

    outdoors: list[_Found] = []

    def area_rooms(floor_id: str | None) -> list[_Found]:
        """The rooms of the floor's areas; outdoor ones are put aside."""
        if (
            floor_id is not None
            and floor_id in ctx.hidden_floors
            and floor_id not in planned
        ):
            return []
        inside = []
        for area in areas_of_floor.get(floor_id, []):
            if area.id in ctx.hidden_areas or area.id in claimed:
                continue
            found = _area_room(hass, connection, ctx, area)
            if found is None:
                continue
            (outdoors if area.id in ctx.outdoor_areas else inside).append(found)
        return inside

    order = {floor.floor_id: i for i, floor in enumerate(registry.async_list_floors())}
    elements: list[tuple[tuple[Any, ...], dict[str, Any]]] = []
    taken: set[str] = set()
    for entry in _ordered(hass, entries, registry_floors):
        registry_floor = registry_floors[entry.entry_id]
        found = [
            item
            for item in drawn.get(entry.entry_id, [])
            if item.area_id not in ctx.outdoor_areas
            and item.area_id not in ctx.hidden_areas
        ]
        outdoors.extend(
            item
            for item in drawn.get(entry.entry_id, [])
            if item.area_id in ctx.outdoor_areas
            and item.area_id not in ctx.hidden_areas
        )
        if registry_floor is not None and registry_floor.floor_id not in taken:
            taken.add(registry_floor.floor_id)
            found = [*found, *area_rooms(registry_floor.floor_id)]
        found.sort(key=lambda item: item.key)
        elements.append(
            (
                (*_floor_key(registry_floor, order, entry.title), entry.entry_id),
                _plan_element(
                    entry,
                    registry_floor,
                    [item.room for item in found],
                    overview_picture(hass, entry.entry_id),
                ),
            )
        )
    with_entry = {
        floor.floor_id
        for entry in all_entries
        if (floor := registry_floors[entry.entry_id]) is not None
    }
    for floor in registry.async_list_floors():
        if floor.floor_id in with_entry:
            continue
        element = _group_element(
            f"floor_{floor.floor_id}",
            floor.name,
            floor.icon,
            floor.level,
            None,
            area_rooms(floor.floor_id),
        )
        if element is not None:
            elements.append(
                ((*_floor_key(floor, order, floor.name), element["id"]), element)
            )
    elements.sort(key=lambda item: item[0])
    floors = [element for _key, element in elements]
    for group, found, status in (
        (GROUP_OTHER, area_rooms(None), True),
        (GROUP_OUTDOORS, outdoors, False),
    ):
        element = _group_element(
            group, _GROUP_NAMES[group], None, None, group, found, status
        )
        if element is not None:
            floors.append(element)
    asleep = _asleep_rooms(hass, connection)
    for floor in floors:
        for room in floor["rooms"]:
            room["asleep"] = room["id"] in asleep
    rooms_entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    return {
        "version": VERSION,
        "denied": False,
        # Off from the start; one setting for everybody who sees the page.
        "plain": rooms_entry is not None and rooms_entry.data.get(CONF_PLAIN) is True,
        "floors": floors,
        "household": _household(hass, connection),
        "repairs": _repairs(
            hass,
            [entry.entry_id for entry in entries],
            connection.user,
            ctx,
            claimed,
        ),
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
        # Per loaded floor, and the rooms from signals: the coordinator
        # listened to and how to stop it.
        self._coordinators: dict[
            str, tuple[DataUpdateCoordinator[Any], Callable[[], None]]
        ] = {}
        # Per floor entry: its picture signal and how to stop listening.
        self._pictures: dict[str, Callable[[], None]] = {}
        self._unsubs: list[Callable[[], None]] = [
            async_dispatcher_connect(
                hass, SIGNAL_CONFIG_ENTRY_CHANGED, self._on_entry_changed
            ),
            async_dispatcher_connect(hass, SIGNAL_VIEWERS, self.schedule),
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
        """Listen to the coordinator of every loaded floor and to the rooms
        from signals; after a reload a floor has a new one."""
        current: dict[str, DataUpdateCoordinator[Any]] = {
            entry.entry_id: entry.runtime_data.coordinator
            for entry in floor_entries(self._hass)
            if _loaded(entry)
        }
        rooms = rooms_of(self._hass)
        if rooms is not None:
            current[_ROOMS_KEY] = rooms
        household = household_of(self._hass)
        if household is not None:
            current[_HOUSEHOLD_KEY] = household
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
    def _follow_pictures(self) -> None:
        """Send again after a picture of a floor changed."""
        current = {entry.entry_id for entry in floor_entries(self._hass)}
        for entry_id in list(self._pictures):
            if entry_id not in current:
                self._pictures.pop(entry_id)()
        for entry_id in current - self._pictures.keys():
            self._pictures[entry_id] = async_dispatcher_connect(
                self._hass, picture_signal(entry_id), self.schedule
            )

    @callback
    def _send(self) -> None:
        self._due = None
        if self._closed:
            return
        self._follow_coordinators()
        self._follow_pictures()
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
        pictures, self._pictures = self._pictures, {}
        for remove_picture in pictures.values():
            remove_picture()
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
