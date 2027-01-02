"""Who is switched off gets nothing from the server (ADR-0015, #319).

Alex is the admin, Robin reads everything but is no admin, Sam and jo are
more people; all invented.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import Unauthorized
from homeassistant.setup import async_setup_component
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser
from pytest_homeassistant_custom_component.components.diagnostics import (
    get_diagnostics_for_config_entry,
)

from custom_components.silly_walks.config_flow import async_ensure_rooms_entry
from custom_components.silly_walks.const import (
    CONF_HIDDEN_USERS,
    DOMAIN,
    ROOMS_UNIQUE_ID,
    VERSION,
)
from custom_components.silly_walks.page import may_see_page
from custom_components.silly_walks.viewers import hidden_users, is_switched_off

from .conftest import FakeUpstream
from .test_coordinator import _setup
from .test_overview_household import _panel
from .test_pictures import png
from .test_websocket import _flat

DENIED = {
    "version": VERSION,
    "denied": True,
    "plain": False,
    "floors": [],
    "repairs": [],
    "household": None,
}


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


@pytest.fixture(autouse=True)
async def component(hass: HomeAssistant, config_dir: Path) -> None:
    assert await async_setup_component(hass, DOMAIN, {})


@pytest.fixture
def alex(hass_admin_user: MockUser) -> MockUser:
    hass_admin_user.name = "Alex"
    return hass_admin_user


@pytest.fixture
def robin(hass_read_only_user: MockUser) -> MockUser:
    hass_read_only_user.name = "Robin"
    return hass_read_only_user


@pytest.fixture
async def entry(
    hass: HomeAssistant, mock_upstream: FakeUpstream, alex: MockUser, robin: MockUser
) -> MockConfigEntry:
    floor = _flat(hass)
    await _setup(hass, floor)
    return floor


async def _send(ws, type_: str, **fields: Any) -> dict[str, Any]:
    await ws.send_json_auto_id({"type": f"silly_walks/{type_}", **fields})
    return await ws.receive_json()


async def _switch(ws, user: MockUser, on: bool) -> None:
    result = await _send(ws, "viewers/save", user=user.id, on=on)
    assert result["success"], result


async def _drain(ws) -> list[dict[str, Any]]:
    """Every message up to the pong of a ping sent now."""
    await ws.send_json_auto_id({"type": "ping"})
    found = []
    while (msg := await ws.receive_json())["type"] != "pong":
        found.append(msg)
    return found


async def _store(hass: HomeAssistant, value: Any) -> None:
    rooms = await async_ensure_rooms_entry(hass)
    hass.config_entries.async_update_entry(
        rooms, data={**rooms.data, CONF_HIDDEN_USERS: value}
    )
    await hass.async_block_till_done()


async def _subscribe(ws, type_: str, **fields: Any) -> tuple[int, list[dict]]:
    await ws.send_json_auto_id({"type": f"silly_walks/{type_}", **fields})
    result = await ws.receive_json()
    assert result["success"], result
    return result["id"], [m["event"] for m in await _drain(ws)]


async def _signed_day(hass: HomeAssistant, hass_client, entry, reader_ws) -> str:
    response = await (await hass_client()).post(
        f"/api/silly_walks/picture/{entry.entry_id}/day", data=png(8, 4)
    )
    assert response.status == 200
    _msg_id, events = await _subscribe(reader_ws, "picture", entry_id=entry.entry_id)
    return events[-1]["day"]["url"]


# --- the one question -----------------------------------------------------


async def test_the_list_is_read_defensively(
    hass: HomeAssistant, alex: MockUser, robin: MockUser
) -> None:
    assert hidden_users(hass) == frozenset()
    for value in ("robin", {robin.id: True}, None, 3):
        await _store(hass, value)
        assert hidden_users(hass) == frozenset()
        assert not is_switched_off(hass, robin)
    await _store(hass, [robin.id, 7, None, ["x"]])
    assert hidden_users(hass) == {robin.id}
    assert is_switched_off(hass, robin)
    # An admin is never switched off, also with the id in the list.
    await _store(hass, [robin.id, alex.id])
    assert not is_switched_off(hass, alex)


async def test_may_see_page(
    hass: HomeAssistant, alex: MockUser, robin: MockUser
) -> None:
    _panel(hass, require_admin=False)
    assert may_see_page(hass, robin)
    await _store(hass, [robin.id, alex.id])
    assert not may_see_page(hass, robin)
    assert may_see_page(hass, alex)
    await _store(hass, [])
    assert may_see_page(hass, robin)


# --- every surface --------------------------------------------------------


async def test_a_switched_off_user_gets_nothing_and_everything_comes_back(
    hass: HomeAssistant,
    hass_ws_client,
    hass_client,
    hass_client_no_auth,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    admin = await hass_ws_client(hass)
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    reader_http = await hass_client(hass_read_only_access_token)
    day = f"/api/silly_walks/picture/{entry.entry_id}/day"
    signed = await _signed_day(hass, hass_client, entry, reader)

    overview_id, events = await _subscribe(reader, "overview")
    assert events[-1]["denied"] is False and events[-1]["floors"]
    live_id, events = await _subscribe(reader, "live", entry_id=entry.entry_id)
    assert events[0]["type"] == "layout"
    picture_id, _events = await _subscribe(reader, "picture", entry_id=entry.entry_id)

    await _switch(admin, robin, on=False)
    await hass.async_block_till_done()
    followed = await _drain(reader)
    by_id: dict[int, list[dict]] = {}
    for msg in followed:
        by_id.setdefault(msg["id"], []).append(msg["event"])
    # The overview says denied, live ends once with `gone`, the picture is quiet.
    assert by_id.pop(overview_id) == [DENIED]
    assert by_id.pop(live_id) == [{"type": "gone"}]
    assert by_id == {}

    for type_, fields in (
        ("live", {"entry_id": entry.entry_id}),
        ("heat_map", {"entry_id": entry.entry_id}),
        ("picture", {"entry_id": entry.entry_id}),
        # Not even whether a floor or subject exists.
        ("live", {"entry_id": "nope"}),
        ("timeline", {"kind": "room", "subject": entry.entry_id}),
        ("timeline", {"kind": "room", "subject": "nope"}),
    ):
        result = await _send(reader, type_, **fields)
        assert result["error"]["code"] == "unauthorized", (type_, result)
    _msg_id, events = await _subscribe(reader, "overview")
    assert events == [DENIED]
    assert (await reader_http.get(day)).status == 401
    # Also with the address signed before.
    assert (await (await hass_client_no_auth()).get(signed)).status == 401
    _panel(hass, require_admin=False)
    assert not may_see_page(hass, robin)

    await _switch(admin, robin, on=True)
    await hass.async_block_till_done()
    by_id = {}
    for msg in await _drain(reader):
        by_id.setdefault(msg["id"], []).append(msg["event"])
    overview = by_id[overview_id][-1]
    assert overview["denied"] is False and overview["floors"]
    # The picture's addresses come at once, and they load.
    assert by_id[picture_id][-1]["day"]["url"]
    assert live_id not in by_id
    assert (await (await hass_client_no_auth()).get(signed)).status == 200
    assert (await reader_http.get(day)).status == 200
    assert (await _send(reader, "heat_map", entry_id=entry.entry_id))["success"]
    _id, events = await _subscribe(reader, "live", entry_id=entry.entry_id)
    assert events[0]["type"] == "layout"
    timeline = await _send(reader, "timeline", kind="room", subject=entry.entry_id)
    # Past the lock; no recorder in this test.
    assert timeline["error"]["code"] == "no_recorder"
    assert may_see_page(hass, robin)


async def test_a_user_nobody_switched_off_sees_no_difference(
    hass: HomeAssistant,
    hass_ws_client,
    hass_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    alex: MockUser,
    robin: MockUser,
) -> None:
    admin = await hass_ws_client(hass)
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    signed = await _signed_day(hass, hass_client, entry, reader)
    _id, events = await _subscribe(reader, "overview")
    assert events[-1]["denied"] is False

    # Somebody else is switched off: nothing is sent to Robin.
    sam = await hass.auth.async_create_user("Sam")
    await _switch(admin, sam, on=False)
    await hass.async_block_till_done()
    assert await _drain(reader) == []
    assert not is_switched_off(hass, robin)
    response = await (await hass_client(hass_read_only_access_token)).get(signed)
    assert response.status == 200
    assert (await _send(reader, "heat_map", entry_id=entry.entry_id))["success"]


async def test_an_admin_in_the_list_gets_everything(
    hass: HomeAssistant,
    hass_ws_client,
    hass_client,
    entry: MockConfigEntry,
    alex: MockUser,
) -> None:
    await _store(hass, [alex.id])
    admin = await hass_ws_client(hass)
    signed = await _signed_day(hass, hass_client, entry, admin)
    _id, events = await _subscribe(admin, "overview")
    assert events[-1]["denied"] is False and events[-1]["floors"]
    _id, events = await _subscribe(admin, "live", entry_id=entry.entry_id)
    assert events[0]["type"] == "layout"
    assert (await _send(admin, "heat_map", entry_id=entry.entry_id))["success"]
    assert (await (await hass_client()).get(signed)).status == 200
    assert may_see_page(hass, alex)


# --- the two commands -----------------------------------------------------


async def test_the_list_of_users(
    hass: HomeAssistant, hass_ws_client, alex: MockUser, robin: MockUser
) -> None:
    sam = await hass.auth.async_create_user("Sam")
    jo = await hass.auth.async_create_user("jo")
    await hass.auth.async_create_system_user("Robot")
    MockUser(name="Kim", is_active=False).add_to_hass(hass)
    admin = await hass_ws_client(hass)
    await _switch(admin, sam, on=False)

    result = await _send(admin, "viewers")
    assert result["success"]
    users = result["result"]["users"]
    assert [u["name"] for u in users] == ["Alex", "jo", "Robin", "Sam"]
    by_name = {u["name"]: u for u in users}
    assert by_name["Alex"] == {"id": alex.id, "name": "Alex", "admin": True, "on": True}
    assert by_name["Robin"] == {
        "id": robin.id,
        "name": "Robin",
        "admin": False,
        "on": True,
    }
    assert by_name["jo"]["id"] == jo.id
    assert by_name["Sam"]["on"] is False

    # Alex stays on even with the id in the list.
    await _store(hass, [alex.id, sam.id])
    users = (await _send(admin, "viewers"))["result"]["users"]
    assert users[0] == {"id": alex.id, "name": "Alex", "admin": True, "on": True}


async def test_saving_one_user(
    hass: HomeAssistant, hass_ws_client, entry: MockConfigEntry, robin: MockUser
) -> None:
    admin = await hass_ws_client(hass)
    await _store(hass, ["a-user-that-is-gone"])
    with patch.object(hass.config_entries, "async_reload") as reload:
        result = await _send(admin, "viewers/save", user=robin.id, on=False)
        await hass.async_block_till_done()
    assert result == {**result, "success": True, "result": {}}
    reload.assert_not_called()
    # The id of a user who is gone is dropped.
    assert hidden_users(hass) == {robin.id}

    result = await _send(admin, "viewers/save", user=robin.id, on=True)
    assert result["success"]
    assert hidden_users(hass) == frozenset()


async def test_saving_creates_the_rooms_entry(
    hass: HomeAssistant, hass_ws_client, alex: MockUser, robin: MockUser
) -> None:
    assert (
        hass.config_entries.async_entry_for_domain_unique_id(DOMAIN, ROOMS_UNIQUE_ID)
        is None
    )
    admin = await hass_ws_client(hass)
    await _switch(admin, robin, on=False)
    rooms = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    assert rooms is not None
    assert rooms.data[CONF_HIDDEN_USERS] == [robin.id]


async def test_saving_rejects(
    hass: HomeAssistant, hass_ws_client, alex: MockUser, robin: MockUser
) -> None:
    robot = await hass.auth.async_create_system_user("Robot")
    admin = await hass_ws_client(hass)
    for user_id, on, code in (
        ("nobody", False, "not_found"),
        (robot.id, False, "not_found"),
        (alex.id, False, "invalid_format"),
    ):
        result = await _send(admin, "viewers/save", user=user_id, on=on)
        assert result["error"]["code"] == code, user_id
    # Nothing was stored: not even the "Rooms" entry was made.
    assert (
        hass.config_entries.async_entry_for_domain_unique_id(DOMAIN, ROOMS_UNIQUE_ID)
        is None
    )


async def test_both_commands_are_for_admins_only(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    robin: MockUser,
) -> None:
    reader = await hass_ws_client(hass, hass_read_only_access_token)
    assert (await _send(reader, "viewers"))["error"]["code"] == "unauthorized"
    result = await _send(reader, "viewers/save", user=robin.id, on=True)
    assert result["error"]["code"] == "unauthorized"
    # An admin is never refused.
    admin = await hass_ws_client(hass)
    assert (await _send(admin, "viewers"))["success"]


async def test_diagnostics_count_but_never_name(
    hass: HomeAssistant, hass_client, hass_ws_client, alex: MockUser, robin: MockUser
) -> None:
    admin = await hass_ws_client(hass)
    await _switch(admin, robin, on=False)
    rooms = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    diagnostics = await get_diagnostics_for_config_entry(hass, hass_client, rooms)
    assert diagnostics["entry"]["data"][CONF_HIDDEN_USERS] == 1
    dumped = json.dumps(diagnostics)
    assert robin.id not in dumped and "Robin" not in dumped


# --- nothing can forget the lock --------------------------------------------


class _Msg(dict):
    """A message with every field a command may read."""

    def __init__(self, entry_id: str) -> None:
        super().__init__(id=1)
        self._entry_id = entry_id

    def __missing__(self, key: str) -> Any:
        return self._entry_id if key == "entry_id" else "unknown"


def _connection(user: MockUser) -> MagicMock:
    connection = MagicMock()
    connection.user = user
    connection.subscriptions = {}
    connection.refresh_token_id = None
    return connection


async def _call(hass: HomeAssistant, handler, user: MockUser, entry_id: str):
    connection = _connection(user)
    try:
        handler(hass, connection, _Msg(entry_id))
    except Unauthorized:
        # What `require_admin` raises; the connection answers `unauthorized`.
        connection.send_error(1, websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
    except Exception:  # noqa: BLE001 - a crash is "not refused"
        pass
    await hass.async_block_till_done()
    for unsubscribe in connection.subscriptions.values():
        unsubscribe()
    return connection


def _refused(connection: MagicMock) -> bool:
    return any(
        call.args[1] == websocket_api.ERR_UNAUTHORIZED
        for call in connection.send_error.call_args_list
    ) or any(
        isinstance(call.args[1], Unauthorized)
        for call in connection.async_handle_exception.call_args_list
    )


def _events(connection: MagicMock) -> list[Any]:
    return [
        call.args[0]["event"]
        for call in connection.send_message.call_args_list
        if isinstance(call.args[0], dict) and call.args[0].get("type") == "event"
    ]


async def test_every_command_that_is_not_for_admins_asks_the_lock(
    hass: HomeAssistant, entry: MockConfigEntry, robin: MockUser
) -> None:
    """Robin may read everything and the page is open: a command that refuses
    Robin then is for admins only. Every other one must refuse Robin once
    switched off (the overview answers `denied`)."""
    _panel(hass, require_admin=False)
    handlers = {
        command: handler
        for command, (handler, _schema) in hass.data[websocket_api.DOMAIN].items()
        if command.startswith(f"{DOMAIN}/")
    }
    open_commands = set()
    for command, handler in handlers.items():
        if not _refused(await _call(hass, handler, robin, entry.entry_id)):
            open_commands.add(command)
    # What is known today; a new one is covered without being listed here.
    assert {
        f"{DOMAIN}/overview",
        f"{DOMAIN}/live",
        f"{DOMAIN}/heat_map",
        f"{DOMAIN}/picture",
        f"{DOMAIN}/timeline",
        f"{DOMAIN}/household/leave",
    } <= open_commands
    assert f"{DOMAIN}/viewers/save" not in open_commands
    # The one command a switched-off user must still send: the browser's own
    # list of hidden pages. It acts only on its sender and gives nothing back.
    assert f"{DOMAIN}/sidebar" in open_commands
    open_commands.discard(f"{DOMAIN}/sidebar")

    await _store(hass, [robin.id])
    for command in sorted(open_commands):
        connection = await _call(hass, handlers[command], robin, entry.entry_id)
        if command == f"{DOMAIN}/overview":
            assert _events(connection) == [DENIED]
        else:
            assert _refused(connection), command
            connection.send_result.assert_not_called()
            assert _events(connection) == [], command


async def test_every_view_that_is_not_for_admins_asks_the_lock(
    hass: HomeAssistant,
    hass_client,
    hass_read_only_access_token: str,
    entry: MockConfigEntry,
    robin: MockUser,
) -> None:
    admin = await hass_client()
    response = await admin.post(
        f"/api/silly_walks/picture/{entry.entry_id}/day", data=png(8, 4)
    )
    assert response.status == 200
    reader = await hass_client(hass_read_only_access_token)
    routes = [
        (route.method, resource.canonical)
        for resource in hass.http.app.router.resources()
        if resource.canonical.startswith(f"/api/{DOMAIN}")
        for route in resource
        # HEAD follows GET; OPTIONS is the CORS answer of Home Assistant.
        if route.method not in ("HEAD", "OPTIONS")
    ]
    assert routes

    async def status(method: str, canonical: str) -> int:
        url = canonical.format(entry_id=entry.entry_id, kind="day")
        return (await reader.request(method, url)).status

    open_routes = [r for r in routes if await status(*r) != 401]
    assert ("GET", "/api/silly_walks/picture/{entry_id}/{kind}") in open_routes
    await _store(hass, [robin.id])
    for route in open_routes:
        assert await status(*route) == 401, route
