"""Commands that read and save the people and the home (ADR-0010, ADR-0011).

All are for admins only, reading ones too: they carry entity ids. The first save
makes the "Household" entry; nothing is reloaded, the entry's update listener
applies a change in place.
"""

from __future__ import annotations

from types import MappingProxyType
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.core import HomeAssistant, callback, split_entity_id
from homeassistant.helpers import entity_registry as er

from .config_flow import async_ensure_household_entry
from .const import (
    AWAY_MINUTES_DEFAULT,
    AWAY_MINUTES_MAX,
    CONF_AWAY_MINUTES,
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_PERSON,
    CONF_SLEEP_ENTITY,
    DOMAIN,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SUBENTRY_PERSON,
)
from .household_runtime import away_after_s

COMMAND_SETUP = f"{DOMAIN}/household/setup"
COMMAND_PERSON_SAVE = f"{DOMAIN}/household/person/save"
COMMAND_PERSON_REMOVE = f"{DOMAIN}/household/person/remove"
COMMAND_SAVE = f"{DOMAIN}/household/save"

PEOPLE_MAX = 20
SLEEP_DOMAINS = ("binary_sensor", "input_boolean", "switch", "schedule")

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
                }
                for subentry_id, subentry in people.items()
            ],
            "persons": persons,
            "sleep_candidates": _sleep_candidates(hass),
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
    sleep = msg.get("sleep_entity", previous.get(CONF_SLEEP_ENTITY))
    if sleep is not None:
        if "." not in sleep or not _sleep_usable(hass, sleep):
            connection.send_error(msg["id"], ERR_INVALID, "Unusable sleep entity")
            return
        if not _exists(hass, sleep):
            connection.send_error(msg["id"], ERR_NOT_FOUND, "Sleep entity not found")
            return
    data = {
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
        vol.Required("away_minutes"): vol.All(
            int, vol.Range(min=0, max=AWAY_MINUTES_MAX)
        ),
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save the minutes until somebody who left is away."""
    if isinstance(msg["away_minutes"], bool):
        connection.send_error(msg["id"], ERR_INVALID, "Not a whole number")
        return
    entry = await async_ensure_household_entry(hass)
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_AWAY_MINUTES: msg["away_minutes"]}
    )
    connection.send_result(msg["id"], {})
