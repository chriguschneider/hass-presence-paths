"""The commands of the page's household buttons (ADR-0010, ADR-0011, #284).

Every person and entity in here is invented.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockUser

from custom_components.silly_walks.household_runtime import household_of

from .test_household_entities import ALEX, ROBIN, _person, _start
from .test_overview_household import _panel


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


async def _send(client, type_: str, **fields: Any) -> dict[str, Any]:
    await client.send_json_auto_id({"type": f"silly_walks/household/{type_}", **fields})
    return await client.receive_json()


def _status(hass: HomeAssistant) -> str | None:
    view = household_of(hass).data
    return view.home.status.value if view.home.status is not None else None


async def _setup(hass: HomeAssistant, alex: str = "home") -> Any:
    hass.states.async_set(ALEX, alex)
    hass.states.async_set(ROBIN, "home")
    return await _start(hass, _person(ALEX, "Alex"), _person(ROBIN, "Robin"))


async def test_a_user_who_may_do_all_six(hass: HomeAssistant, hass_ws_client) -> None:
    entry = await _setup(hass)
    _panel(hass, require_admin=False)
    client = await hass_ws_client(hass)
    alex_id = list(entry.subentries)[0]
    assert _status(hass) == "home"

    res = await _send(client, "leave", mode="holidays")
    assert res["success"] and isinstance(res["result"]["undo"], int)
    assert _status(hass) == "holidays"

    res = await _send(client, "here")
    assert res["success"]
    assert _status(hass) == "home"

    res = await _send(client, "status", status="away")
    assert res["success"]
    assert _status(hass) == "away"
    undo = res["result"]["undo"]

    res = await _send(client, "undo", undo=undo)
    assert res["success"] and res["result"] == {}
    assert _status(hass) == "home"

    res = await _send(client, "person", person=alex_id, status="away")
    assert res["success"]
    view = household_of(hass).data
    assert view.people[0].status.value == "away"

    res = await _send(client, "visitors", here=True)
    assert res["success"]
    assert household_of(hass).data.visitors is True

    res = await _send(client, "leave", mode="away")
    assert res["success"]
    assert _status(hass) == "away"


async def test_undo_with_an_old_token_is_outdated(
    hass: HomeAssistant, hass_ws_client
) -> None:
    await _setup(hass)
    client = await hass_ws_client(hass)
    first = (await _send(client, "status", status="away"))["result"]["undo"]
    await _send(client, "status", status="asleep")
    res = await _send(client, "undo", undo=first)
    assert not res["success"]
    assert res["error"]["code"] == "outdated"
    assert _status(hass) == "asleep"


async def test_rejections(hass: HomeAssistant, hass_ws_client) -> None:
    await _setup(hass)
    client = await hass_ws_client(hass)

    res = await _send(client, "person", person="nobody", status="home")
    assert res["error"]["code"] == "not_found"
    for type_, fields in (
        ("leave", {"mode": "sleep"}),
        ("status", {"status": "dancing"}),
        ("person", {"person": "x", "status": "holidays"}),
        ("visitors", {"here": "yes"}),
        ("undo", {"undo": "token"}),
    ):
        res = await _send(client, type_, **fields)
        assert res["error"]["code"] == "invalid_format", type_
    assert _status(hass) == "home"


async def test_not_found_without_a_household(
    hass: HomeAssistant, hass_ws_client
) -> None:
    entry = await _setup(hass)
    await hass.config_entries.async_remove(entry.entry_id)
    client = await hass_ws_client(hass)
    res = await _send(client, "here")
    assert res["error"]["code"] == "not_found"


async def test_a_user_who_may_not_see_the_page_changes_nothing(
    hass: HomeAssistant, hass_ws_client, hass_read_only_access_token: str
) -> None:
    await _setup(hass)
    _panel(hass, require_admin=True)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    before = household_of(hass).data
    for type_, fields in (
        ("leave", {"mode": "away"}),
        ("here", {}),
        ("status", {"status": "away"}),
        ("person", {"person": "x", "status": "away"}),
        ("visitors", {"here": True}),
        ("undo", {"undo": 1}),
    ):
        res = await _send(client, type_, **fields)
        assert res["error"]["code"] == "unauthorized", type_
    assert household_of(hass).data == before
    assert household_of(hass).household._token == 0


async def test_a_user_who_may_not_read_the_status_changes_nothing(
    hass: HomeAssistant, hass_ws_client, hass_admin_user: MockUser
) -> None:
    await _setup(hass)
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    res = await _send(client, "status", status="away")
    assert res["error"]["code"] == "unauthorized"
    assert household_of(hass).household._token == 0
