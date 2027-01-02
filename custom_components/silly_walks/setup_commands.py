"""Commands that read and save rooms from signals and areas (ADR-0012).

All are for admins only, reading ones too: they carry entity ids. Saving makes
the "Rooms" entry on the first call and never reloads anything; the entry's
update listener applies a change in place.
"""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr

from .areas import area_of
from .config_flow import async_ensure_rooms_entry
from .const import (
    CONF_AREA,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_OUTDOOR_AREAS,
    CONF_PLAIN,
    CONF_SETUP,
    CONF_SIGNALS,
    DOMAIN,
    ROOMS_UNIQUE_ID,
    SETUP_STEPS,
    SUBENTRY_PERSON,
    SUBENTRY_SIGNAL_ROOM,
    is_household_entry,
)
from .engine.signals import (
    MINUTES_MAX,
    SIGNALS_MAX,
    Count,
    Kind,
    Role,
)
from .overview import _loaded, _registry_floor, floor_entries, ordered_registry_floors
from .pictures import DAY, picture_meta
from .preview import async_preview, recorder_loaded
from .signal_rooms import (
    KEY_ENTITY_ID,
    KEY_MINUTES,
    KEY_ROLE,
    parse_signals,
    signal_class,
    signal_kind,
)

COMMAND_ROOM = f"{DOMAIN}/room"
COMMAND_ROOM_SAVE = f"{DOMAIN}/room/save"
COMMAND_ROOM_PREVIEW = f"{DOMAIN}/room/preview"
COMMAND_AREAS = f"{DOMAIN}/areas"
COMMAND_AREAS_SAVE = f"{DOMAIN}/areas/save"
COMMAND_TAKE_DETECTORS = f"{DOMAIN}/areas/take_detectors"
COMMAND_PAGE_SAVE = f"{DOMAIN}/page/save"
COMMAND_PROGRESS = f"{DOMAIN}/setup/progress"
COMMAND_PROGRESS_SAVE = f"{DOMAIN}/setup/progress/save"

ERR_INVALID = websocket_api.ERR_INVALID_FORMAT


@callback
def async_setup_setup_commands(hass: HomeAssistant) -> None:
    """Register the commands; once per run, from `async_setup`."""
    for command in (
        ws_room,
        ws_room_save,
        ws_room_preview,
        ws_areas,
        ws_areas_save,
        ws_take_detectors,
        ws_page_save,
        ws_progress,
        ws_progress_save,
    ):
        websocket_api.async_register_command(hass, command)


# -- helpers -----------------------------------------------------------------


def _rooms_entry(hass: HomeAssistant) -> ConfigEntry | None:
    return hass.config_entries.async_entry_for_domain_unique_id(DOMAIN, ROOMS_UNIQUE_ID)


def _subentries(entry: ConfigEntry | None) -> dict[str, ConfigSubentry]:
    """The signal rooms by area id."""
    if entry is None:
        return {}
    return {
        subentry.unique_id: subentry
        for subentry in entry.subentries.values()
        if subentry.subentry_type == SUBENTRY_SIGNAL_ROOM and subentry.unique_id
    }


def _min_minutes(kind: Kind | None) -> int:
    """At least a minute for what counts from a moment (ADR-0012)."""
    return 0 if kind is None or kind.count is Count.WHILE_ON else 1


def _entity_area(entry: er.RegistryEntry, devices: dr.DeviceRegistry) -> str | None:
    """The entity's area, else its device's."""
    if entry.area_id is not None:
        return entry.area_id
    if entry.device_id is not None:
        device = devices.async_get(entry.device_id)
        if device is not None:
            return device.area_id
    return None


def _usable(entry: er.RegistryEntry | None) -> bool:
    """Not disabled, not hidden, not of category config or diagnostic."""
    return entry is None or not (
        entry.disabled_by is not None
        or entry.hidden_by is not None
        or entry.entity_category is not None
    )


def _candidates(hass: HomeAssistant) -> list[tuple[str, Kind, str | None]]:
    """Every signal of Home Assistant: entity id, kind and area id."""
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    found = []
    for entity_id in sorted(state.entity_id for state in hass.states.async_all()):
        entry = entities.async_get(entity_id)
        if not _usable(entry):
            continue
        kind = signal_kind(hass, entity_id)
        if kind is None:
            continue
        area = _entity_area(entry, devices) if entry is not None else None
        found.append((entity_id, kind, area))
    return found


def _shown(entity_id: str, kind: Kind | None, role: Role, minutes: int) -> dict:
    return {
        "entity_id": entity_id,
        "role": role.value,
        "minutes": minutes,
        "min_minutes": _min_minutes(kind),
        "detector": kind.detector if kind is not None else False,
    }


def _drawn_areas(hass: HomeAssistant) -> set[str]:
    """The areas that a drawn room of a floor claims."""
    claimed: set[str] = set()
    for entry in floor_entries(hass):
        if not _loaded(entry):
            continue
        for room in entry.runtime_data.model.rooms:
            area = area_of(hass, entry.entry_id, room.id, room.name)
            if area is not None:
                claimed.add(area.id)
    return claimed


def _valid_signals(hass: HomeAssistant, raw: list[Any]) -> list[dict[str, Any]] | None:
    """The signals to store, or None when anything about them is wrong."""
    if len(raw) > SIGNALS_MAX:
        return None
    stored: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            return None
        entity_id = item.get(KEY_ENTITY_ID)
        role = item.get(KEY_ROLE)
        minutes = item.get(KEY_MINUTES)
        if not isinstance(entity_id, str) or "." not in entity_id or entity_id in seen:
            return None
        seen.add(entity_id)
        if signal_kind(hass, entity_id) is None:
            return None
        if role not in tuple(Role):
            return None
        if not isinstance(minutes, int) or isinstance(minutes, bool):
            return None
        if not _min_minutes(signal_kind(hass, entity_id)) <= minutes <= MINUTES_MAX:
            return None
        stored.append({KEY_ENTITY_ID: entity_id, KEY_ROLE: role, KEY_MINUTES: minutes})
    return stored


async def _save_room(
    hass: HomeAssistant, area: ar.AreaEntry, signals: list[dict[str, Any]]
) -> None:
    entry = await async_ensure_rooms_entry(hass)
    existing = _subentries(entry).get(area.id)
    data = {CONF_AREA: area.id, CONF_SIGNALS: signals}
    if existing is None:
        hass.config_entries.async_add_subentry(
            entry,
            ConfigSubentry(
                data=MappingProxyType(data),
                subentry_type=SUBENTRY_SIGNAL_ROOM,
                title=area.name,
                unique_id=area.id,
            ),
        )
    else:
        hass.config_entries.async_update_subentry(
            entry, existing, data=data, title=area.name
        )


# -- room ----------------------------------------------------------------------


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_ROOM, vol.Required("area_id"): str}
)
@websocket_api.require_admin
@callback
def ws_room(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """The signals of one area and what could be added."""
    area = ar.async_get(hass).async_get_area(msg["area_id"])
    if area is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Area not found")
        return
    existing = _subentries(_rooms_entry(hass)).get(area.id)
    stored = parse_signals(existing.data if existing is not None else {})
    signals = []
    for item in stored:
        kind = signal_kind(hass, item.entity_id)
        role = item.role or (kind.role if kind else Role.HOLDS)
        minutes = item.minutes
        if minutes is None:
            minutes = kind.minutes if kind else 0
        # As `_signal()` does: what counts from a moment counts at least a minute.
        minutes = max(_min_minutes(kind), minutes)
        signals.append(
            {
                **_shown(item.entity_id, kind, role, minutes),
                **signal_class(hass, item.entity_id),
            }
        )
    candidates = [
        {
            **_shown(entity_id, kind, kind.role, kind.minutes),
            **signal_class(hass, entity_id),
            "here": entity_area == area.id,
        }
        for entity_id, kind, entity_area in _candidates(hass)
    ]
    connection.send_result(
        msg["id"],
        {
            "name": area.name,
            "drawn": area.id in _drawn_areas(hass),
            "signals": signals,
            "candidates": candidates,
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_ROOM_PREVIEW,
        vol.Required("area_id"): str,
        vol.Required("signals"): list,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_room_preview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """How the last 24 hours would have been with these signals; stores nothing."""
    area = ar.async_get(hass).async_get_area(msg["area_id"])
    if area is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Area not found")
        return
    if area.id in _drawn_areas(hass):
        connection.send_error(msg["id"], "has_sensor", "A drawn room claims this area")
        return
    signals = _valid_signals(hass, msg["signals"])
    if signals is None:
        connection.send_error(msg["id"], ERR_INVALID, "Invalid signals")
        return
    if not recorder_loaded(hass):
        connection.send_error(msg["id"], "no_recorder", "The recorder is not loaded")
        return
    connection.send_result(msg["id"], await async_preview(hass, signals))


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_ROOM_SAVE,
        vol.Required("area_id"): str,
        vol.Required("signals"): list,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_room_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Replace the signals of an area; an empty list is stored too."""
    area = ar.async_get(hass).async_get_area(msg["area_id"])
    if area is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Area not found")
        return
    signals = _valid_signals(hass, msg["signals"])
    if signals is None:
        connection.send_error(msg["id"], ERR_INVALID, "Invalid signals")
        return
    await _save_room(hass, area, signals)
    connection.send_result(msg["id"], {})


# -- areas ---------------------------------------------------------------------


@websocket_api.websocket_command({vol.Required("type"): COMMAND_AREAS})
@websocket_api.require_admin
@callback
def ws_areas(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Floors and areas with level, hidden and outdoors."""
    entry = _rooms_entry(hass)
    data = entry.data if entry is not None else {}
    hidden_floors = set(data.get(CONF_HIDDEN_FLOORS, ()))
    hidden_areas = set(data.get(CONF_HIDDEN_AREAS, ()))
    outdoors = set(data.get(CONF_OUTDOOR_AREAS, ()))
    saved = _subentries(entry)

    def area_item(area: ar.AreaEntry) -> dict[str, Any]:
        return {
            "id": area.id,
            "name": area.name,
            "hidden": area.id in hidden_areas,
            "outdoors": area.id in outdoors,
            "saved": area.id in saved,
        }

    registry = ar.async_get(hass)
    areas = registry.async_list_areas()
    planned = _floors_with_plan(hass)
    floors = [
        {
            "id": floor.floor_id,
            "name": floor.name,
            "level": floor.level,
            "has_plan": floor.floor_id in planned,
            # A floor with a plan is never hidden; a stale id drops on the next save.
            "hidden": floor.floor_id in hidden_floors and floor.floor_id not in planned,
            "areas": [area_item(a) for a in areas if a.floor_id == floor.floor_id],
        }
        for floor in ordered_registry_floors(hass)
    ]
    known = {floor["id"] for floor in floors}
    other = [area_item(a) for a in areas if a.floor_id not in known]
    connection.send_result(msg["id"], {"floors": floors, "other": other})


def _floors_with_plan(hass: HomeAssistant) -> set[str]:
    floors = fr.async_get(hass)
    found = set()
    for entry in floor_entries(hass):
        floor = _registry_floor(hass, entry, floors)
        if floor is not None:
            found.add(floor.floor_id)
    return found


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_AREAS_SAVE,
        vol.Required("hidden_floors"): [str],
        vol.Required("hidden_areas"): [str],
        vol.Required("outdoor_areas"): [str],
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_areas_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Replace hidden floors and areas and outdoor areas; unknown ids go."""
    floors = fr.async_get(hass)
    areas = ar.async_get(hass)
    hidden_floors = sorted(
        {f for f in msg["hidden_floors"] if floors.async_get_floor(f) is not None}
    )
    if set(hidden_floors) & _floors_with_plan(hass):
        connection.send_error(
            msg["id"], ERR_INVALID, "A floor with a plan cannot be hidden"
        )
        return
    hidden_areas = sorted(
        {a for a in msg["hidden_areas"] if areas.async_get_area(a) is not None}
    )
    outdoors = sorted(
        {a for a in msg["outdoor_areas"] if areas.async_get_area(a) is not None}
    )
    entry = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_HIDDEN_FLOORS: hidden_floors,
            CONF_HIDDEN_AREAS: hidden_areas,
            CONF_OUTDOOR_AREAS: outdoors,
        },
    )
    connection.send_result(msg["id"], {})


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_PAGE_SAVE, vol.Required("plain"): bool}
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_page_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save whether the page keeps to plain words; for everybody who sees it."""
    entry = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_PLAIN: msg["plain"]}
    )
    connection.send_result(msg["id"], {})


# -- step by step ----------------------------------------------------------------

SUMMARY_STEP = len(SETUP_STEPS) + 1


def _read_progress(data: Mapping[str, Any]) -> dict[str, Any] | None:
    """What was saved, or None when it is missing or of another shape."""
    saved = data.get(CONF_SETUP)
    if not isinstance(saved, Mapping):
        return None
    step = saved.get("step")
    left_out = saved.get("left_out")
    done = saved.get("done")
    if (
        not isinstance(step, int)
        or isinstance(step, bool)
        or not 1 <= step <= SUMMARY_STEP
        or not isinstance(done, bool)
        or not isinstance(left_out, list)
        or any(item not in SETUP_STEPS for item in left_out)
        or len(set(left_out)) != len(left_out)
    ):
        return None
    return {"step": step, "left_out": list(left_out), "done": done}


def _fresh(hass: HomeAssistant) -> bool:
    """Nothing is set up: no room from signals, no person, no floor picture."""
    if _subentries(_rooms_entry(hass)):
        return False
    for entry in hass.config_entries.async_entries(DOMAIN):
        if is_household_entry(entry) and any(
            s.subentry_type == SUBENTRY_PERSON for s in entry.subentries.values()
        ):
            return False
    return not any(
        picture_meta(hass, entry.entry_id).get(DAY) is not None
        for entry in floor_entries(hass)
    )


@websocket_api.websocket_command({vol.Required("type"): COMMAND_PROGRESS})
@websocket_api.require_admin
@callback
def ws_progress(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Where *Step by step* stands, and whether there is anything set up yet."""
    entry = _rooms_entry(hass)
    saved = _read_progress(entry.data) if entry is not None else None
    connection.send_result(
        msg["id"],
        {
            **(saved or {"step": 1, "left_out": [], "done": False}),
            "started": saved is not None,
            "fresh": _fresh(hass),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_PROGRESS_SAVE,
        vol.Required("step"): vol.All(int, vol.Range(min=1, max=SUMMARY_STEP)),
        vol.Required("left_out"): [vol.In(SETUP_STEPS)],
        vol.Required("done"): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_progress_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Keep where *Step by step* stands; reloads nothing."""
    left_out = msg["left_out"]
    if isinstance(msg["step"], bool) or len(set(left_out)) != len(left_out):
        connection.send_error(msg["id"], ERR_INVALID, "Invalid progress")
        return
    entry = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            CONF_SETUP: {
                "step": msg["step"],
                "left_out": list(left_out),
                "done": msg["done"],
            },
        },
    )
    connection.send_result(msg["id"], {})


@websocket_api.websocket_command({vol.Required("type"): COMMAND_TAKE_DETECTORS})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_take_detectors(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save every area that was never saved with all its detectors."""
    saved = _subentries(_rooms_entry(hass))
    areas = ar.async_get(hass)
    detectors: dict[str, list[dict[str, Any]]] = {}
    for entity_id, kind, area_id in _candidates(hass):
        if not kind.detector or area_id is None or area_id in saved:
            continue
        if areas.async_get_area(area_id) is None:
            continue
        detectors.setdefault(area_id, []).append(
            {
                KEY_ENTITY_ID: entity_id,
                KEY_ROLE: kind.role.value,
                KEY_MINUTES: kind.minutes,
            }
        )
    count = 0
    for area_id, signals in detectors.items():
        area = areas.async_get_area(area_id)
        assert area is not None
        await _save_room(hass, area, signals[:SIGNALS_MAX])
        count += 1
    connection.send_result(msg["id"], {"rooms": count})
