"""Commands that read and save the people and the home (ADR-0010, ADR-0011).

All are for admins only, reading ones too: they carry entity ids. The first save
makes the "Household" entry; nothing is reloaded, the entry's update listener
applies a change in place.
"""

from __future__ import annotations

import re
from collections.abc import Collection, Mapping
from types import MappingProxyType
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant, callback, split_entity_id
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er

from .config_flow import async_ensure_household_entry
from .const import (
    AWAY_MINUTES_DEFAULT,
    AWAY_MINUTES_MAX,
    CONF_AWAY_MINUTES,
    CONF_BED_ENTITY,
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_EARLIEST_WAKE,
    CONF_LATEST_WAKE,
    CONF_NIGHT_END,
    CONF_NIGHT_START,
    CONF_PERSON,
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_SLEEP_ROOM,
    CONF_SLEEP_SIGNS,
    DOMAIN,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SLEEP_ENTITY,
    SLEEP_LIST_MAX,
    SLEEP_MODES,
    SLEEP_SIGNS,
    SLEEP_TIMES_DEFAULT,
    SUBENTRY_PERSON,
    SUBENTRY_ROOM,
    sleep_mode,
)
from .household_runtime import away_after_s
from .overview import floor_entries

COMMAND_SETUP = f"{DOMAIN}/household/setup"
COMMAND_PERSON_SAVE = f"{DOMAIN}/household/person/save"
COMMAND_PERSON_REMOVE = f"{DOMAIN}/household/person/remove"
COMMAND_SAVE = f"{DOMAIN}/household/save"

PEOPLE_MAX = 20
SLEEP_DOMAINS = ("binary_sensor", "input_boolean", "switch", "schedule")
# ADR-0014: what may be a bed, a sign of one's own, or something against sleep.
BED_DOMAINS = ("binary_sensor", "input_boolean")
SIGN_DOMAINS = ("binary_sensor", "input_boolean", "switch", "schedule")
AGAINST_DOMAINS = ("binary_sensor", "input_boolean", "switch", "light", "schedule")
_TIME = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")

ERR_INVALID = websocket_api.ERR_INVALID_FORMAT
ERR_NOT_FOUND = websocket_api.ERR_NOT_FOUND


@callback
def async_setup_household_setup(hass: HomeAssistant) -> None:
    """Register the commands; once per run, from `async_setup`."""
    for command in (ws_setup, ws_person_save, ws_person_remove, ws_save):
        websocket_api.async_register_command(hass, command)


def _entry(hass: HomeAssistant) -> ConfigEntry | None:
    return hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, HOUSEHOLD_UNIQUE_ID
    )


def _people(entry: ConfigEntry | None) -> dict[str, ConfigSubentry]:
    if entry is None:
        return {}
    return {
        subentry_id: subentry
        for subentry_id, subentry in entry.subentries.items()
        if subentry.subentry_type == SUBENTRY_PERSON
    }


def _name(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    name = state.attributes.get("friendly_name") if state is not None else None
    return name if isinstance(name, str) and name else entity_id


def _exists(hass: HomeAssistant, entity_id: str) -> bool:
    return (
        hass.states.get(entity_id) is not None
        or er.async_get(hass).async_get(entity_id) is not None
    )


def _sleep_usable(hass: HomeAssistant, entity_id: str) -> bool:
    """Of a right domain, not ours and not disabled."""
    if split_entity_id(entity_id)[0] not in SLEEP_DOMAINS:
        return False
    registered = er.async_get(hass).async_get(entity_id)
    return registered is None or (
        registered.platform != DOMAIN and registered.disabled_by is None
    )


def _sleep_candidates(hass: HomeAssistant) -> list[dict[str, str]]:
    ids = {state.entity_id for state in hass.states.async_all(SLEEP_DOMAINS)}
    ids.update(
        entry.entity_id
        for entry in er.async_get(hass).entities.values()
        if entry.domain in SLEEP_DOMAINS
    )
    return [
        {"entity_id": entity_id, "name": _name(hass, entity_id)}
        for entity_id in sorted(ids)
        if _sleep_usable(hass, entity_id)
    ]


def _usable(hass: HomeAssistant, entity_id: str, domains: Collection[str]) -> bool:
    """Of a right domain, not disabled and not of the household itself.

    Places and rooms of Silly Walks are read like any entity (ADR-0014).
    """
    if "." not in entity_id or split_entity_id(entity_id)[0] not in domains:
        return False
    registered = er.async_get(hass).async_get(entity_id)
    if registered is None:
        return True
    if registered.disabled_by is not None:
        return False
    household = _entry(hass)
    return not (
        registered.platform == DOMAIN
        and household is not None
        and registered.config_entry_id == household.entry_id
    )


def _candidates(hass: HomeAssistant, domains: Collection[str]) -> list[dict[str, str]]:
    ids = {state.entity_id for state in hass.states.async_all(domains)}
    ids.update(
        entry.entity_id
        for entry in er.async_get(hass).entities.values()
        if entry.domain in domains
    )
    return [
        {"entity_id": entity_id, "name": _name(hass, entity_id)}
        for entity_id in sorted(ids)
        if _usable(hass, entity_id, domains)
    ]


def _as_list(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []


def _minutes_of(text: Any) -> int | None:
    match = _TIME.fullmatch(text) if isinstance(text, str) else None
    return int(match[1]) * 60 + int(match[2]) if match else None


def _times_fit(times: Mapping[str, Any]) -> bool:
    """earliest_wake < night_end <= latest_wake < night_start."""
    start, end, early, late = (
        _minutes_of(times.get(key))
        for key in (
            CONF_NIGHT_START,
            CONF_NIGHT_END,
            CONF_EARLIEST_WAKE,
            CONF_LATEST_WAKE,
        )
    )
    if None in (start, end, early, late):
        return False
    return early < end <= late < start  # type: ignore[operator]


def sleep_times(data: Mapping[str, Any]) -> dict[str, str]:
    """The four times of the home; the defaults when unset or out of order."""
    times = {
        key: data.get(key, default) for key, default in SLEEP_TIMES_DEFAULT.items()
    }
    return times if _times_fit(times) else dict(SLEEP_TIMES_DEFAULT)


def _room_ids(hass: HomeAssistant) -> set[str]:
    """What the overview calls a room: a drawn room or an area."""
    ids = {area.id for area in ar.async_get(hass).async_list_areas()}
    for entry in floor_entries(hass):
        ids.update(
            subentry.subentry_id
            for subentry in entry.subentries.values()
            if subentry.subentry_type == SUBENTRY_ROOM
        )
    return ids


def _first_free_color(people: dict[str, ConfigSubentry]) -> str:
    used = {subentry.data.get(CONF_COLOR) for subentry in people.values()}
    for color in PERSON_COLORS:
        if color not in used:
            return color
    return PERSON_COLORS[len(people) % len(PERSON_COLORS)]


def _minutes(entry: ConfigEntry | None) -> int:
    if entry is None:
        return AWAY_MINUTES_DEFAULT
    return int(away_after_s(entry.data) // 60)


# -- setup ---------------------------------------------------------------------


@websocket_api.websocket_command({vol.Required("type"): COMMAND_SETUP})
@websocket_api.require_admin
@callback
def ws_setup(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """The people, the waiting time and what could be added."""
    entry = _entry(hass)
    people = _people(entry)
    taken = {subentry.data.get(CONF_PERSON) for subentry in people.values()}
    persons = [
        {"entity_id": state.entity_id, "name": _name(hass, state.entity_id)}
        for state in sorted(hass.states.async_all("person"), key=lambda s: s.entity_id)
        if state.entity_id not in taken
    ]
    connection.send_result(
        msg["id"],
        {
            "away_minutes": _minutes(entry),
            "people": [
                {
                    "id": subentry_id,
                    "person": subentry.data.get(CONF_PERSON),
                    "name": subentry.title,
                    "color": subentry.data.get(CONF_COLOR),
                    "can_stay_behind": subentry.data.get(CONF_CAN_STAY_BEHIND) is True,
                    "sleep_entity": subentry.data.get(CONF_SLEEP_ENTITY),
                    "sleep_mode": sleep_mode(subentry.data),
                    "bed_entity": subentry.data.get(CONF_BED_ENTITY),
                    "sleep_signs": _as_list(subentry.data.get(CONF_SLEEP_SIGNS)),
                    "sleep_against": _as_list(subentry.data.get(CONF_SLEEP_AGAINST)),
                    "sleep_room": subentry.data.get(CONF_SLEEP_ROOM),
                }
                for subentry_id, subentry in people.items()
            ],
            "persons": persons,
            "sleep_candidates": _sleep_candidates(hass),
            "bed_candidates": _candidates(hass, BED_DOMAINS),
            "sign_candidates": _candidates(hass, SIGN_DOMAINS),
            "against_candidates": _candidates(hass, AGAINST_DOMAINS),
            **sleep_times(entry.data if entry is not None else {}),
            "colors": list(PERSON_COLORS),
        },
    )


# -- person --------------------------------------------------------------------


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_PERSON_SAVE,
        vol.Optional("person_id"): str,
        vol.Required("person"): str,
        vol.Optional("color"): vol.In(PERSON_COLORS),
        vol.Optional("can_stay_behind"): bool,
        vol.Optional("sleep_entity"): vol.Any(None, str),
        vol.Optional(CONF_SLEEP_MODE): vol.In(SLEEP_MODES),
        vol.Optional(CONF_BED_ENTITY): vol.Any(None, str),
        vol.Optional(CONF_SLEEP_SIGNS): vol.All([str], vol.Length(max=SLEEP_LIST_MAX)),
        vol.Optional(CONF_SLEEP_AGAINST): vol.All(
            [str], vol.Length(max=SLEEP_LIST_MAX)
        ),
        vol.Optional(CONF_SLEEP_ROOM): vol.Any(None, str),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_person_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Add a person, or change one; nothing is stored on an error."""
    person = msg["person"]
    if "." not in person or split_entity_id(person)[0] != "person":
        connection.send_error(msg["id"], ERR_INVALID, "Not a person entity")
        return
    entry = _entry(hass)
    people = _people(entry)
    existing = None
    if "person_id" in msg:
        existing = people.get(msg["person_id"])
        if existing is None:
            connection.send_error(msg["id"], ERR_NOT_FOUND, "Person not found")
            return
    if not _exists(hass, person):
        connection.send_error(msg["id"], ERR_NOT_FOUND, "Person entity not found")
        return
    if any(
        subentry.data.get(CONF_PERSON) == person and subentry is not existing
        for subentry in people.values()
    ):
        connection.send_error(msg["id"], ERR_INVALID, "Person added already")
        return
    if existing is None and len(people) >= PEOPLE_MAX:
        connection.send_error(msg["id"], ERR_INVALID, "Too many people")
        return
    previous = existing.data if existing is not None else {}
    sleep = msg.get(CONF_SLEEP_ENTITY, previous.get(CONF_SLEEP_ENTITY))
    mode = msg.get(CONF_SLEEP_MODE) or sleep_mode(previous)
    bed = msg.get(CONF_BED_ENTITY, previous.get(CONF_BED_ENTITY))
    signs = list(
        dict.fromkeys(
            msg.get(CONF_SLEEP_SIGNS, _as_list(previous.get(CONF_SLEEP_SIGNS)))
        )
    )
    against = list(
        dict.fromkeys(
            msg.get(CONF_SLEEP_AGAINST, _as_list(previous.get(CONF_SLEEP_AGAINST)))
        )
    )
    room = msg.get(CONF_SLEEP_ROOM, previous.get(CONF_SLEEP_ROOM))
    # What the command sends is always checked. A stored value that is not sent
    # is checked only when it is needed by the resulting way of knowing sleep,
    # and only when the command touches that way: a colour never fails because
    # of an entity or room that was deleted since (ADR-0014).
    touches_way = any(
        key in msg
        for key in (
            CONF_SLEEP_MODE,
            CONF_SLEEP_ENTITY,
            CONF_BED_ENTITY,
            CONF_SLEEP_SIGNS,
            CONF_SLEEP_AGAINST,
        )
    )

    def _checked(key: str, used: bool) -> bool:
        return key in msg or (touches_way and used)

    if sleep is not None and _checked(CONF_SLEEP_ENTITY, mode == SLEEP_ENTITY):
        if "." not in sleep or not _sleep_usable(hass, sleep):
            connection.send_error(msg["id"], ERR_INVALID, "Unusable sleep entity")
            return
        if not _exists(hass, sleep):
            connection.send_error(msg["id"], ERR_NOT_FOUND, "Sleep entity not found")
            return
    in_signs = mode == SLEEP_SIGNS
    for key, entity_ids, domains in (
        (CONF_BED_ENTITY, [bed] if bed is not None else [], BED_DOMAINS),
        (CONF_SLEEP_SIGNS, signs, SIGN_DOMAINS),
        (CONF_SLEEP_AGAINST, against, AGAINST_DOMAINS),
    ):
        if not _checked(key, in_signs and key != CONF_SLEEP_AGAINST):
            continue
        for entity_id in entity_ids:
            if not _usable(hass, entity_id, domains):
                connection.send_error(msg["id"], ERR_INVALID, "Unusable sleep entity")
                return
            if not _exists(hass, entity_id):
                connection.send_error(
                    msg["id"], ERR_NOT_FOUND, "Sleep entity not found"
                )
                return
    if touches_way and in_signs and (bed is None or not signs):
        connection.send_error(
            msg["id"], ERR_INVALID, "Signs need a bed and at least one sign"
        )
        return
    if CONF_SLEEP_ROOM in msg and room is not None and room not in _room_ids(hass):
        connection.send_error(msg["id"], ERR_NOT_FOUND, "Room not found")
        return
    data = {
        CONF_SLEEP_MODE: mode,
        CONF_BED_ENTITY: bed,
        CONF_SLEEP_SIGNS: signs,
        CONF_SLEEP_AGAINST: against,
        CONF_SLEEP_ROOM: room,
        CONF_PERSON: person,
        CONF_COLOR: msg.get(CONF_COLOR)
        or previous.get(CONF_COLOR)
        or _first_free_color(people),
        CONF_CAN_STAY_BEHIND: msg.get(
            CONF_CAN_STAY_BEHIND, previous.get(CONF_CAN_STAY_BEHIND) is True
        ),
        CONF_SLEEP_ENTITY: sleep,
    }
    name = _name(hass, person)
    if existing is not None:
        hass.config_entries.async_update_subentry(
            entry, existing, data=data, title=name, unique_id=person
        )
        connection.send_result(msg["id"], {"id": existing.subentry_id})
        return
    entry = await async_ensure_household_entry(hass)
    subentry = ConfigSubentry(
        data=MappingProxyType(data),
        subentry_type=SUBENTRY_PERSON,
        title=name,
        unique_id=person,
    )
    hass.config_entries.async_add_subentry(entry, subentry)
    connection.send_result(msg["id"], {"id": subentry.subentry_id})


@websocket_api.websocket_command(
    {vol.Required("type"): COMMAND_PERSON_REMOVE, vol.Required("person_id"): str}
)
@websocket_api.require_admin
@callback
def ws_person_remove(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Remove a person with the entities and the device."""
    entry = _entry(hass)
    if entry is None or msg["person_id"] not in _people(entry):
        connection.send_error(msg["id"], ERR_NOT_FOUND, "Person not found")
        return
    hass.config_entries.async_remove_subentry(entry, msg["person_id"])
    connection.send_result(msg["id"], {})


# -- the home ------------------------------------------------------------------


@websocket_api.websocket_command(
    {
        vol.Required("type"): COMMAND_SAVE,
        vol.Optional("away_minutes"): vol.All(
            int, vol.Range(min=0, max=AWAY_MINUTES_MAX)
        ),
        vol.Optional(CONF_NIGHT_START): str,
        vol.Optional(CONF_NIGHT_END): str,
        vol.Optional(CONF_EARLIEST_WAKE): str,
        vol.Optional(CONF_LATEST_WAKE): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save the minutes until somebody who left is away and the sleep times.

    What is left out stays; nothing is stored on an error.
    """
    if isinstance(msg.get("away_minutes"), bool):
        connection.send_error(msg["id"], ERR_INVALID, "Not a whole number")
        return
    given = {
        key: msg[key]
        for key in (
            CONF_NIGHT_START,
            CONF_NIGHT_END,
            CONF_EARLIEST_WAKE,
            CONF_LATEST_WAKE,
        )
        if key in msg
    }
    if given:
        current = _entry(hass)
        times = {**sleep_times(current.data if current is not None else {}), **given}
        if not _times_fit(times):
            connection.send_error(msg["id"], ERR_INVALID, "The times are out of order")
            return
    else:
        times = {}
    entry = await async_ensure_household_entry(hass)
    changes = dict(given)
    if "away_minutes" in msg:
        changes[CONF_AWAY_MINUTES] = msg["away_minutes"]
    if times:
        # Stored together, so that a later read never mixes old and new.
        changes.update(times)
    hass.config_entries.async_update_entry(entry, data={**entry.data, **changes})
    connection.send_result(msg["id"], {})
