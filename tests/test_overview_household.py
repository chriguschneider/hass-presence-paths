"""The `household` key of the page's overview (ADR-0010, ADR-0011, #283).

Every person and entity in here is invented.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from homeassistant.components import frontend
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockUser

from custom_components.silly_walks.const import (
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_SLEEP_ENTITY,
    DOMAIN,
    PERSON_COLORS,
)
from custom_components.silly_walks.page import may_see_page

from .test_household_entities import ALEX, ROBIN, _person, _start
from .test_overview import _event, _quiet, _subscribe, _until_quiet

SAM = "person.sam"
ROBIN_SLEEP = "input_boolean.robin_sleeps"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _panel(
    hass: HomeAssistant, require_admin: bool, stored: bool | None = None
) -> None:
    hass.data.setdefault(frontend.DATA_PANELS, {})[DOMAIN] = SimpleNamespace(
        require_admin=require_admin
    )
    config = hass.data.setdefault(frontend.DATA_PANELS_CONFIG, {})
    config.pop(DOMAIN, None)
    if stored is not None:
        config[DOMAIN] = {"require_admin": stored}


def _people() -> tuple[dict[str, Any], ...]:
    robin = _person(ROBIN, "Robin")
    robin["data"] = {
        **robin["data"],
        CONF_COLOR: PERSON_COLORS[1],
        CONF_SLEEP_ENTITY: ROBIN_SLEEP,
        CONF_CAN_STAY_BEHIND: True,
    }
    return _person(ALEX, "Alex"), robin, _person(SAM, "Sam")


def _all_values(value: Any) -> list[Any]:
    if isinstance(value, dict):
        return [v for item in value.values() for v in _all_values(item)]
    if isinstance(value, list):
        return [v for item in value for v in _all_values(item)]
    return [value]


async def test_a_household_with_people_in_every_state(
    hass: HomeAssistant, hass_ws_client
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ROBIN, "home")
    hass.states.async_set(ROBIN_SLEEP, "on")
    hass.states.async_set(SAM, "unknown")
    entry = await _start(hass, *_people())
    _panel(hass, require_admin=True)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    household = (await _event(client, msg_id))["household"]
    alex, robin, sam = household["people"]
    ids = list(entry.subentries)
    assert [p["id"] for p in household["people"]] == ids
    assert [p["name"] for p in household["people"]] == ["Alex", "Robin", "Sam"]
    assert (alex["status"], alex["at_home"], alex["has_sleep"]) == ("home", True, False)
    assert alex["sleeping"] is None
    assert alex["color"] == PERSON_COLORS[0]
    assert alex["can_stay_behind"] is False
    assert (robin["status"], robin["sleeping"], robin["has_sleep"]) == (
        "asleep",
        True,
        True,
    )
    assert robin["color"] == PERSON_COLORS[1]
    assert robin["can_stay_behind"] is True
    assert (sam["status"], sam["at_home"]) == (None, None)
    assert household["visitors"] is False
    assert household["can_press"] is True
    home = household["home"]
    assert home["status"] == "home"
    assert home["away_minutes"] == 5
    assert home["perhaps_empty"] is False
    assert set(home) == {
        "status",
        "since",
        "reason",
        "person",
        "perhaps_empty",
        "away_minutes",
    }
    assert set(alex) == {
        "id",
        "name",
        "color",
        "status",
        "since",
        "reason",
        "can_stay_behind",
        "at_home",
        "has_sleep",
        "sleep_mode",
        "sleep",
        "sleeping",
    }

    # A change of one person's state sends one message.
    assert await _until_quiet(client, msg_id) == []
    hass.states.async_set(ALEX, "not_home")
    events = await _quiet(hass, client, msg_id)
    assert len(events) == 1
    # Somebody who just left is still home until the away minutes have passed.
    assert events[0]["household"]["people"][0]["reason"] == "leaving"
    assert events[0]["household"]["people"][0]["at_home"] is False

    # No entity id anywhere in the message.
    entity_ids = set(hass.states.async_entity_ids())
    for value in _all_values(events[0]):
        assert value not in entity_ids
        if isinstance(value, str):
            assert not any(entity_id in value for entity_id in entity_ids)


async def test_visitors_and_holidays(hass: HomeAssistant, hass_ws_client) -> None:
    hass.states.async_set(ALEX, "not_home")
    await _start(hass, _person(ALEX, "Alex"))
    _panel(hass, require_admin=True)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    first = (await _event(client, msg_id))["household"]
    assert first["visitors"] is False
    assert first["home"]["status"] == "away"

    hass.states.async_set("switch.unrelated", "on")
    await hass.services.async_call(
        "switch", "turn_on", {"entity_id": "switch.home_visitors"}, blocking=True
    )
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"]["visitors"] is True
    assert events[-1]["household"]["home"]["reason"] == "visitors"

    await hass.services.async_call(
        "switch", "turn_on", {"entity_id": "switch.home_holidays"}, blocking=True
    )
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"]["home"]["status"] == "holidays"


async def test_null_without_a_household_or_a_person(
    hass: HomeAssistant, hass_ws_client
) -> None:
    # The commands are registered with the first entry.
    hass.states.async_set(ALEX, "home")
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    first = await _event(client, msg_id)
    assert first["household"]["people"][0]["name"] == "Alex"

    # Removed: gone again.
    await hass.config_entries.async_remove(entry.entry_id)
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"] is None

    # Added later: the same subscription follows it.
    await _start(hass, _person(ALEX, "Alex"))
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"]["people"][0]["name"] == "Alex"


async def test_null_for_a_household_without_a_person(
    hass: HomeAssistant, hass_ws_client
) -> None:
    await _start(hass)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert (await _event(client, msg_id))["household"] is None


async def test_null_for_a_user_who_may_not_read_the_status(
    hass: HomeAssistant, hass_ws_client, hass_admin_user: MockUser
) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert (await _event(client, msg_id))["household"] is None


@pytest.mark.parametrize(
    ("admin", "registered", "stored", "expected"),
    [
        # The page is open to everybody.
        (True, False, None, True),
        (False, False, None, True),
        # Admins only: a user who may read the status may not press.
        (True, True, None, True),
        (False, True, None, False),
        # The setting Home Assistant stores wins over the registered one.
        (False, True, False, True),
        (False, False, True, False),
    ],
)
async def test_can_press(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    admin: bool,
    registered: bool,
    stored: bool | None,
    expected: bool,
) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))
    _panel(hass, require_admin=registered, stored=stored)
    if admin:
        client = await hass_ws_client(hass)
    else:
        client = await hass_ws_client(hass, hass_read_only_access_token)
    msg_id = await _subscribe(client)
    household = (await _event(client, msg_id))["household"]
    assert household["can_press"] is expected


async def test_may_see_page(
    hass: HomeAssistant, hass_admin_user: MockUser, hass_read_only_user: MockUser
) -> None:
    # No panel: only an admin.
    assert may_see_page(hass, hass_admin_user) is True
    assert may_see_page(hass, hass_read_only_user) is False
    _panel(hass, require_admin=False)
    assert may_see_page(hass, hass_read_only_user) is True
    _panel(hass, require_admin=True)
    assert may_see_page(hass, hass_read_only_user) is False


async def test_a_reload_of_the_household_is_followed(
    hass: HomeAssistant, hass_ws_client
) -> None:
    hass.states.async_set(ALEX, "home")
    entry = await _start(hass, _person(ALEX, "Alex"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)

    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    hass.states.async_set(ALEX, "not_home")
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["household"]["people"][0]["at_home"] is False
