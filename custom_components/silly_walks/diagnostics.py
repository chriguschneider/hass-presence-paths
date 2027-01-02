"""Diagnostics for Silly Walks (its entry → ⋮ → Download diagnostics).

Users attach this file to bug reports, and bug reports are public. The file
is built from what is known to be safe, not from the stored data minus a
list: every stored key has a rule below, and a key without one is redacted
and named under ``unlisted_keys`` (``tests/test_diagnostics.py`` fails until
the new key gets a rule).

What it contains: how many people, witnesses and ignore boxes there are and
the domain of each entity, the size of each box in metres, kinds and times,
and per sensor the firmware, event counts and the connection. What it leaves
out: titles (replaced by ``floor``, ``place 1``, ``sensor 1``, the same number
wherever that place or sensor appears), entity ids, hosts, device ids, and
every coordinate and viewing direction (ADR-0002), and of the heat map
everything but whether it is on and how many cells it has (ADR-0007).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Mapping
from typing import Any

from homeassistant.components.diagnostics import REDACTED, async_redact_data
from homeassistant.const import (
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_NAME,
    CONF_PASSWORD,
    CONF_TOKEN,
    CONF_USERNAME,
)
from homeassistant.core import HomeAssistant

from .const import (
    CONF_AREA,
    CONF_AWAY_MINUTES,
    CONF_BED_ENTITY,
    CONF_BOX,
    CONF_BOXES,
    CONF_CAN_STAY_BEHIND,
    CONF_CAPACITY,
    CONF_COLOR,
    CONF_DOOR,
    CONF_DX,
    CONF_DY,
    CONF_EARLIEST_WAKE,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_ENTRY_TYPE,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_HEAT_MAP,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_HIDDEN_USERS,
    CONF_IGNORE,
    CONF_KIND,
    CONF_LATEST_WAKE,
    CONF_NIGHT_END,
    CONF_NIGHT_START,
    CONF_OUTDOOR_AREAS,
    CONF_PEOPLE,
    CONF_PERSON,
    CONF_PLAIN,
    CONF_RELEASE_DELAY_S,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_SETUP,
    CONF_SIGNALS,
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_SLEEP_ROOM,
    CONF_SLEEP_SIGNS,
    CONF_WITNESSES,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    SLEEP_MODES,
    SUBENTRY_PERSON,
    SUBENTRY_PLACE,
    SUBENTRY_ROOM,
    SUBENTRY_SENSOR,
    VERSION,
    is_household_entry,
    is_rooms_entry,
    sleep_mode,
)
from .coordinator import IntegrationConfigEntry
from .signal_rooms import SignalRooms

TO_REDACT = {
    CONF_API_KEY,
    CONF_HOST,
    CONF_LATITUDE,
    CONF_LONGITUDE,
    CONF_PASSWORD,
    CONF_TOKEN,
    CONF_USERNAME,
    "serial",
    "serial_number",
    "unique_id",
}


def _size(box: Any) -> dict[str, float] | None:
    """A box as its size in metres; where it lies is not told."""
    if not isinstance(box, Mapping):
        return None
    try:
        return {
            "width_m": round(abs(float(box[CONF_X_TO]) - float(box[CONF_X_FROM])), 3),
            "depth_m": round(abs(float(box[CONF_Y_TO]) - float(box[CONF_Y_FROM])), 3),
        }
    except KeyError, TypeError, ValueError:
        return None


def _domain(entity_id: Any) -> str | None:
    if not isinstance(entity_id, str) or "." not in entity_id:
        return None
    return entity_id.split(".", 1)[0]


def _domains(entity_ids: Any) -> list[str | None]:
    """One domain per entity: how many there are and of which kind."""
    if not isinstance(entity_ids, list | tuple):
        return []
    return [_domain(entity_id) for entity_id in entity_ids]


def _sizes(boxes: Any) -> list[dict[str, float] | None]:
    if not isinstance(boxes, list | tuple):
        return []
    return [_size(box) for box in boxes]


def _keep(value: Any) -> Any:
    return value


# How each stored key is shown; None leaves the key out. A key that is not
# here is redacted.
type Rules = dict[str, Callable[[Any], Any] | None]

FLOOR_RULES: Rules = {
    CONF_NAME: None,  # the floor's title
    CONF_FLOOR_BOX: _size,
    CONF_DOOR: _domain,
    CONF_PEOPLE: _domains,
    CONF_GUESTS: _domain,
    CONF_HEAT_MAP: _keep,
}
SENSOR_RULES: Rules = {
    CONF_HOST: None,
    CONF_X: None,
    CONF_Y: None,
    CONF_HEADING: None,
    CONF_DX: None,
    CONF_DY: None,
    CONF_IGNORE: _sizes,
    # Subentry ids, not names.
    CONF_ROOMS: _keep,
}
PLACE_RULES: Rules = {
    CONF_BOX: _size,
    CONF_KIND: _keep,
    CONF_CAPACITY: _keep,
    # Subentry ids, not names.
    CONF_SENSORS: _keep,
    CONF_WITNESSES: _domains,
    CONF_EXIT_AFTER_S: _keep,
    CONF_ENTER_S: _keep,
    CONF_ENTER_WINDOW_S: _keep,
    CONF_RELEASE_DELAY_S: _keep,
}
ROOM_RULES: Rules = {CONF_BOXES: _sizes}
SUBENTRY_RULES = {
    SUBENTRY_SENSOR: SENSOR_RULES,
    SUBENTRY_PLACE: PLACE_RULES,
    SUBENTRY_ROOM: ROOM_RULES,
}


def _apply(rules: Rules, data: Mapping[str, Any], unlisted: list[str]) -> dict:
    shown: dict[str, Any] = {}
    for key, value in data.items():
        if key not in rules:
            unlisted.append(key)
            shown[key] = REDACTED
            continue
        rule = rules[key]
        if rule is not None:
            shown[key] = rule(value)
    return shown


def _connection(source: Any) -> dict[str, Any]:
    """What a source tells about itself; no host, no id."""
    since = source.last_change if source.connected else None
    return {
        "connected": source.connected,
        "unreadable": source.unreadable,
        "connected_since": since.isoformat() if since else None,
        "firmware": getattr(source, "firmware", None),
        "events_read": getattr(source, "events_read", None),
        "events_unreadable": getattr(source, "events_unreadable", None),
    }


def _count(value: Any) -> int:
    return len(value) if isinstance(value, list | tuple) else 0


# The "Rooms" entry (ADR-0012): numbers only. Area and floor ids, names and
# entity ids tell how a home is laid out.
ROOMS_RULES: Rules = {
    CONF_ENTRY_TYPE: _keep,
    CONF_HIDDEN_FLOORS: _count,
    CONF_HIDDEN_AREAS: _count,
    CONF_OUTDOOR_AREAS: _count,
    CONF_PLAIN: _keep,
    # How many users are switched off, never who (ADR-0015).
    CONF_HIDDEN_USERS: _count,
    # Where *Step by step* stands: no entity, name or position in it (ADR-0015).
    CONF_SETUP: _keep,
}
# The data of a room from signals is never shown as stored: only how many rooms
# there are and, under "rooms", what `SignalRooms.diagnostics` tells.
SIGNAL_ROOM_KEYS = (CONF_AREA, CONF_SIGNALS)


def _rooms_diagnostics(entry: IntegrationConfigEntry) -> dict[str, Any]:
    unlisted: list[str] = []
    rooms = getattr(entry, "runtime_data", None)
    subentries = Counter(
        subentry.subentry_type for subentry in entry.subentries.values()
    )
    unlisted.extend(f"options.{key}" for key in entry.options)
    return async_redact_data(
        {
            "version": VERSION,
            "entry": {
                "title": "rooms",
                "data": _apply(ROOMS_RULES, entry.data, unlisted),
                "options": {key: REDACTED for key in entry.options},
            },
            "subentries": dict(sorted(subentries.items())),
            # Per room the domains, roles and minutes of its signals, and its
            # state; no name, area or entity id.
            "rooms": (rooms.diagnostics() if isinstance(rooms, SignalRooms) else None),
            "unlisted_keys": sorted(set(unlisted)),
        },
        TO_REDACT,
    )


# The "Household" entry (ADR-0010): numbers and domains only. No name, entity
# id or title of a person, and no state or time.
HOUSEHOLD_RULES: Rules = {
    CONF_ENTRY_TYPE: _keep,
    CONF_AWAY_MINUTES: _keep,
    # The times of the night tell when a home sleeps: left out.
    CONF_NIGHT_START: None,
    CONF_NIGHT_END: None,
    CONF_EARLIEST_WAKE: None,
    CONF_LATEST_WAKE: None,
}
# The data of a person is never shown as stored: only how many people there
# are, how many can stay behind, the domain of each sleep switch and, per way
# of knowing sleep, how many people and which domains. No entity id, name, room.
PERSON_KEYS = (
    CONF_PERSON,
    CONF_COLOR,
    CONF_CAN_STAY_BEHIND,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_BED_ENTITY,
    CONF_SLEEP_SIGNS,
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ROOM,
)


def _sleep_diagnostics(people: list[Any]) -> dict[str, Any]:
    modes = Counter(sleep_mode(person.data) for person in people)
    return {
        "modes": {mode: modes.get(mode, 0) for mode in SLEEP_MODES},
        "bed_domains": sorted(
            str(_domain(person.data.get(CONF_BED_ENTITY)))
            for person in people
            if person.data.get(CONF_BED_ENTITY)
        ),
        "sign_domains": sorted(
            str(domain)
            for person in people
            for domain in _domains(person.data.get(CONF_SLEEP_SIGNS))
        ),
        "against_domains": sorted(
            str(domain)
            for person in people
            for domain in _domains(person.data.get(CONF_SLEEP_AGAINST))
        ),
    }


def _household_diagnostics(entry: IntegrationConfigEntry) -> dict[str, Any]:
    unlisted: list[str] = []
    people = [
        subentry
        for subentry in entry.subentries.values()
        if subentry.subentry_type == SUBENTRY_PERSON
    ]
    unlisted.extend(
        f"subentry type {subentry.subentry_type}"
        for subentry in entry.subentries.values()
        if subentry.subentry_type != SUBENTRY_PERSON
    )
    unlisted.extend(f"options.{key}" for key in entry.options)
    return async_redact_data(
        {
            "version": VERSION,
            "entry": {
                "title": "household",
                "data": _apply(HOUSEHOLD_RULES, entry.data, unlisted),
                "options": {key: REDACTED for key in entry.options},
            },
            "people": len(people),
            "can_stay_behind": sum(
                1 for person in people if person.data.get(CONF_CAN_STAY_BEHIND)
            ),
            "sleep_domains": [
                _domain(person.data[CONF_SLEEP_ENTITY])
                for person in people
                if person.data.get(CONF_SLEEP_ENTITY)
            ],
            "sleep": _sleep_diagnostics(people),
            "unlisted_keys": sorted(set(unlisted)),
        },
        TO_REDACT,
    )


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> dict[str, Any]:
    """Return diagnostics for a config entry."""
    if is_household_entry(entry):
        return _household_diagnostics(entry)
    if is_rooms_entry(entry):
        return _rooms_diagnostics(entry)
    coordinator = entry.runtime_data.coordinator
    sources = coordinator.sources
    unlisted: list[str] = []

    counters = {SUBENTRY_PLACE: 0, SUBENTRY_SENSOR: 0, SUBENTRY_ROOM: 0}
    subentries = []
    for subentry in entry.subentries.values():
        kind = subentry.subentry_type
        shown: dict[str, Any] = {"type": kind, "id": subentry.subentry_id}
        if kind not in SUBENTRY_RULES:
            # A type nobody wrote a rule for: nothing of it is shown.
            unlisted.append(f"subentry type {kind}")
            shown["title"] = REDACTED
            subentries.append(shown)
            continue
        counters[kind] += 1
        shown["title"] = f"{kind} {counters[kind]}"
        shown["data"] = _apply(SUBENTRY_RULES[kind], subentry.data, unlisted)
        if kind == SUBENTRY_SENSOR:
            source = sources.get(subentry.subentry_id)
            shown["connection"] = _connection(source) if source else None
        subentries.append(shown)

    unlisted.extend(f"options.{key}" for key in entry.options)

    return async_redact_data(
        {
            "version": VERSION,
            "entry": {
                "title": "floor",
                "data": _apply(FLOOR_RULES, entry.data, unlisted),
                "options": {key: REDACTED for key in entry.options},
            },
            "subentries": subentries,
            "unlisted_keys": sorted(set(unlisted)),
            # Whether it is on and how big; no cell and no date (ADR-0007).
            "heat_map": {
                "enabled": coordinator.heat_map is not None,
                "cells": (
                    coordinator.heat_map.cell_count
                    if coordinator.heat_map is not None
                    else None
                ),
            },
            "coordinator": {
                "last_update_success": coordinator.last_update_success,
                # The message may name a sensor or an entity.
                "last_exception": (
                    type(coordinator.last_exception).__name__
                    if coordinator.last_exception
                    else None
                ),
                "update_interval": str(coordinator.update_interval),
                "data": coordinator.data,
            },
        },
        TO_REDACT,
    )
