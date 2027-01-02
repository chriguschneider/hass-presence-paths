"""Sleep in the page's overview (ADR-0014, #307).

Every person, room and entity in here is invented.
"""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from pytest_homeassistant_custom_component.common import (
    MockUser,
    async_fire_time_changed,
)

from custom_components.silly_walks.const import (
    CONF_BED_ENTITY,
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_SLEEP_ROOM,
    CONF_SLEEP_SIGNS,
    SLEEP_ENTITY,
    SLEEP_SIGNS,
)
from custom_components.silly_walks.sleep.rule import BED_GAP_S

from .test_household_entities import ALEX, ROBIN, _person, _start
from .test_overview import _event, _quiet, _subscribe
from .test_overview_household import ROBIN_SLEEP, SAM

ALEX_BED = "binary_sensor.alex_bed"
ALEX_PHONE = "binary_sensor.alex_phone_charging"
ALEX_LIGHT = "light.study"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _with(person: dict[str, Any], **data: Any) -> dict[str, Any]:
    return {**person, "data": {**person["data"], **data}}


def _alex_by_signs(room: str | None) -> dict[str, Any]:
    return _with(
        _person(ALEX, "Alex"),
        **{
            CONF_SLEEP_MODE: SLEEP_SIGNS,
            CONF_BED_ENTITY: ALEX_BED,
            CONF_SLEEP_SIGNS: [ALEX_PHONE],
            CONF_SLEEP_AGAINST: [ALEX_LIGHT],
            CONF_SLEEP_ROOM: room,
        },
    )


def _robin_by_entity(room: str | None) -> dict[str, Any]:
    return _with(
        _person(ROBIN, "Robin"),
        **{
            CONF_SLEEP_MODE: SLEEP_ENTITY,
            CONF_SLEEP_ENTITY: ROBIN_SLEEP,
            CONF_SLEEP_ROOM: room,
        },
    )


def _rooms(message: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {
        room["name"]: room for floor in message["floors"] for room in floor["rooms"]
    }


async def test_sleep_by_signs_by_entity_and_not_at_all(
    hass: HomeAssistant, hass_ws_client, freezer: FrozenDateTimeFactory
) -> None:
    study = ar.async_get(hass).async_create("Study")
    for person in (ALEX, ROBIN, SAM):
        hass.states.async_set(person, "home")
    hass.states.async_set(ROBIN_SLEEP, "off")
    hass.states.async_set(ALEX_BED, "on")
    hass.states.async_set(ALEX_PHONE, "off")
    await _start(
        hass, _alex_by_signs(study.id), _robin_by_entity(None), _person(SAM, "Sam")
    )
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    first = await _event(client, msg_id)
    alex, robin, sam = first["household"]["people"]
    assert (alex["sleep_mode"], alex["has_sleep"]) == ("signs", True)
    assert set(alex["sleep"]) == {
        "reason",
        "since",
        "bed",
        "signs_on",
        "signs",
        "against_on",
    }
    assert alex["sleep"]["bed"] is True
    assert (alex["sleep"]["signs_on"], alex["sleep"]["signs"]) == (0, 1)
    assert alex["sleep"]["against_on"] == 0
    assert alex["sleep"]["since"] is None
    assert (robin["sleep_mode"], robin["has_sleep"], robin["sleep"]) == (
        "entity",
        True,
        None,
    )
    assert (sam["sleep_mode"], sam["has_sleep"], sam["sleep"]) == ("none", False, None)

    # A sign and a reason against on, the bed unknown.
    hass.states.async_set(ALEX_PHONE, "on")
    hass.states.async_set(ALEX_LIGHT, "on")
    hass.states.async_set(ALEX_BED, "unavailable")
    events = await _quiet(hass, client, msg_id)
    sleep = events[-1]["household"]["people"][0]["sleep"]
    assert sleep["bed"] is None
    assert (sleep["signs_on"], sleep["against_on"]) == (1, 1)

    # The bed off: it counts as empty after its gap.
    hass.states.async_set(ALEX_BED, "off")
    await _quiet(hass, client, msg_id)
    freezer.tick(timedelta(seconds=BED_GAP_S + 1))
    async_fire_time_changed(hass)
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"]["people"][0]["sleep"]["bed"] is False


async def test_the_room_of_a_sleeper(hass: HomeAssistant, hass_ws_client) -> None:
    study = ar.async_get(hass).async_create("Study")
    ar.async_get(hass).async_create("Attic")
    hass.states.async_set(ROBIN, "home")
    hass.states.async_set(ROBIN_SLEEP, "off")
    await _start(hass, _robin_by_entity(study.id))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    first = await _event(client, msg_id)
    assert {r["asleep"] for r in _rooms(first).values()} == {False}

    hass.states.async_set(ROBIN_SLEEP, "on")
    events = await _quiet(hass, client, msg_id)
    rooms = _rooms(events[-1])
    assert (rooms["Study"]["asleep"], rooms["Attic"]["asleep"]) == (True, False)
    # Nobody is named in a room, and no entity id is sent.
    assert "Robin" not in str([f["rooms"] for f in events[-1]["floors"]])
    assert ROBIN_SLEEP not in str(events[-1])


async def test_a_room_that_no_longer_exists(
    hass: HomeAssistant, hass_ws_client
) -> None:
    ar.async_get(hass).async_create("Attic")
    hass.states.async_set(ROBIN, "home")
    hass.states.async_set(ROBIN_SLEEP, "on")
    await _start(hass, _robin_by_entity("area_that_is_gone"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    message = await _event(client, msg_id)
    assert message["household"]["people"][0]["status"] == "asleep"
    assert {r["asleep"] for r in _rooms(message).values()} == {False}


async def test_no_asleep_for_a_user_without_the_right(
    hass: HomeAssistant, hass_ws_client, hass_admin_user: MockUser
) -> None:
    study = ar.async_get(hass).async_create("Study")
    hass.states.async_set(ROBIN, "home")
    hass.states.async_set(ROBIN_SLEEP, "on")
    await _start(hass, _robin_by_entity(study.id))
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    message = await _event(client, msg_id)
    assert message["household"] is None
    assert all(room["asleep"] is False for room in _rooms(message).values())
