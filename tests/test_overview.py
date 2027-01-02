"""All floors at once for the page: the `silly_walks/overview` subscription.

Two invented floors. The top floor has a study where Alex sits, a hall nobody
is in and an attic no sensor sees. The ground floor has a cellar sensor and no
rooms. Subentry ids differ between the floors, because devices and entities
are named after them.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntryDisabler,
    ConfigEntryState,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import DATA_DISPATCHER
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    MockUser,
    async_fire_time_changed,
)

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_ENTRY_TYPE,
    CONF_HEADING,
    CONF_HIDDEN_AREAS,
    CONF_HIDDEN_FLOORS,
    CONF_OUTDOOR_AREAS,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_X,
    CONF_Y,
    DOMAIN,
    ENTRY_ROOMS,
    ROOMS_TITLE,
    ROOMS_UNIQUE_ID,
    VERSION,
)
from custom_components.silly_walks.coordinator import IntegrationCoordinator
from custom_components.silly_walks.overview import (
    _REGISTRY_EVENTS,
    _ordered,
    _registry_floor,
    _Subscription,
)

from .conftest import FakeUpstream
from .test_coordinator import _setup
from .test_model import _box, place, room, sensor
from .test_signal_rooms import _room as signal_room
from .test_signal_rooms import _signal, _start

HOST = "192.0.2.10"  # of every sensor, see tests/test_model.py
# Alex in the study sensor's coordinates; on the plan (2.5, 2.4): in the study.
IN_STUDY = (0.5, 1.4)


def _entry(
    hass: HomeAssistant, title: str, *subentries: dict[str, Any]
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=title,
        data={CONF_NAME: title},
        subentries_data=list(subentries),
    )
    entry.add_to_hass(hass)
    return entry


def _top(hass: HomeAssistant, title: str = "Top floor") -> MockConfigEntry:
    return _entry(
        hass,
        title,
        sensor(
            "study",
            "Study sensor",
            **{
                CONF_X: 2.0,
                CONF_Y: 1.0,
                CONF_HEADING: 90.0,
                CONF_ROOMS: ["room", "hall"],
            },
        ),
        place("desk", "Desk", **{CONF_BOX: _box(0.2, 4.5, 1.2, 5.5)}),
        # Listed out of order: the overview sorts left to right.
        room("hall", "Hall", [_box(4.0, 0.0, 8.0, 6.0)]),
        room("attic", "Attic", [_box(8.0, 0.0, 10.0, 6.0)]),
        room("room", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
    )


def _ground(hass: HomeAssistant, title: str = "Ground floor") -> MockConfigEntry:
    return _entry(
        hass,
        title,
        sensor("cellar", "Cellar sensor", **{CONF_X: 1.0, CONF_Y: 1.0}),
        place(
            "bench",
            "Bench",
            **{CONF_BOX: _box(1.0, 2.0, 2.0, 3.0), CONF_SENSORS: ["cellar"]},
        ),
    )


def _empty(hass: HomeAssistant, title: str = "Loft") -> MockConfigEntry:
    """A floor without sensors, places or rooms."""
    return _entry(hass, title)


async def _subscribe(client) -> int:
    await client.send_json_auto_id({"type": "silly_walks/overview"})
    result = await client.receive_json()
    assert result["success"], result
    return result["id"]


async def _event(client, msg_id: int) -> dict[str, Any]:
    msg = await client.receive_json()
    assert msg["id"] == msg_id, msg
    assert msg["type"] == "event", msg
    return msg["event"]


async def _until_quiet(client, msg_id: int) -> list[dict[str, Any]]:
    """Every message still on the way; a ping answered means none is left."""
    await client.send_json_auto_id({"type": "ping"})
    events = []
    while (msg := await client.receive_json())["type"] != "pong":
        assert msg["id"] == msg_id, msg
        events.append(msg["event"])
    return events


async def _quiet(hass: HomeAssistant, client, msg_id: int) -> list[dict[str, Any]]:
    await hass.async_block_till_done()
    return await _until_quiet(client, msg_id)


async def _run(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    seconds: int,
    upstream: FakeUpstream | None = None,
    at: tuple[float, float] | None = None,
) -> None:
    for _ in range(seconds):
        if upstream is not None and at is not None:
            upstream["Study sensor"].feed((1, *at))
        freezer.tick(timedelta(seconds=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()


def _floor(message: dict[str, Any], name: str) -> dict[str, Any]:
    return next(f for f in message["floors"] if f["name"] == name)


def _ours(coordinator: IntegrationCoordinator) -> int:
    """How many overview listeners the coordinator has."""
    return sum(
        isinstance(getattr(update, "__self__", None), _Subscription)
        for update, _context in coordinator._listeners.values()
    )


async def test_two_floors(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    top = _top(hass)
    await _setup(hass, top)
    await _setup(hass, _ground(hass))
    await _setup(hass, _empty(hass))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)

    first = await _event(client, msg_id)
    assert first["version"] == VERSION
    # No registry floor: by name.
    assert [f["name"] for f in first["floors"]] == [
        "Ground floor",
        "Loft",
        "Top floor",
    ]
    top_first = _floor(first, "Top floor")
    started = top_first["since"]
    assert isinstance(started, float)
    assert top_first == {
        "id": top.entry_id,
        "name": "Top floor",
        "icon": None,
        "level": None,
        "plan": True,
        "group": None,
        "picture": None,
        "loaded": True,
        "occupied": False,
        "since": started,
        "reason": top_first["reason"],
        "rooms": [
            {
                "id": "room",
                "name": "Study",
                "icon": None,
                "occupied": False,
                "since": top_first["rooms"][0]["since"],
                "reason": top_first["rooms"][0]["reason"],
                "sensors": ["study"],
                "area": None,
                "asleep": False,
                "signals": [],
            },
            {
                "id": "hall",
                "name": "Hall",
                "icon": None,
                "occupied": False,
                "since": top_first["rooms"][1]["since"],
                "reason": top_first["rooms"][1]["reason"],
                "sensors": ["study"],
                "area": None,
                "asleep": False,
                "signals": [],
            },
            # No sensor sees it.
            {
                "id": "attic",
                "name": "Attic",
                "icon": None,
                "occupied": None,
                "since": top_first["rooms"][2]["since"],
                "reason": "unknown",
                "sensors": [],
                "area": None,
                "asleep": False,
                "signals": [],
            },
        ],
        "places": [
            {
                "id": "desk",
                "name": "Desk",
                "room": "room",
                "occupied": None,
                "since": top_first["places"][0]["since"],
                "reason": top_first["places"][0]["reason"],
            }
        ],
        "sensors": [{"id": "study", "name": "Study sensor", "offline_since": None}],
    }
    assert all(
        isinstance(r["since"], float) and isinstance(r["reason"], str)
        for r in (top_first, *top_first["rooms"], *top_first["places"])
    )
    assert _floor(first, "Ground floor")["places"] == [
        {
            "id": "bench",
            "name": "Bench",
            "room": None,
            "occupied": None,
            "since": _floor(first, "Ground floor")["places"][0]["since"],
            "reason": _floor(first, "Ground floor")["places"][0]["reason"],
        }
    ]
    assert _floor(first, "Ground floor")["rooms"] == []
    assert _floor(first, "Ground floor")["sensors"] == [
        {"id": "cellar", "name": "Cellar sensor", "offline_since": None}
    ]
    assert _floor(first, "Loft")["sensors"] == []
    assert _floor(first, "Loft")["rooms"] == []
    # Nothing else is on the way.
    assert await _until_quiet(client, msg_id) == []

    # Alex walks into the study.
    await _run(hass, freezer, 8, mock_upstream, IN_STUDY)
    last = (await _until_quiet(client, msg_id))[-1]
    top_floor = _floor(last, "Top floor")
    assert top_floor["occupied"] is True
    study = top_floor["rooms"][0]
    assert study["id"] == "room"
    assert study["occupied"] is True
    assert study["reason"] == "seen"
    assert study["since"] > top_first["rooms"][0]["since"]
    assert top_floor["since"] > started

    # Alex walks around inside the study, away from the desk: nothing to say.
    for step in range(10):
        await _run(hass, freezer, 1, mock_upstream, (0.5 + 0.1 * step, 1.4))
    assert await _until_quiet(client, msg_id) == []


async def test_several_causes_give_one_message(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    top = _top(hass)
    coordinator = await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)

    data = {**coordinator.data, "rooms": dict(coordinator.data["rooms"])}
    data["rooms"]["hall"] = {**data["rooms"]["hall"], "occupied": True}
    coordinator.async_set_updated_data(data)
    coordinator.async_update_listeners()
    hass.bus.async_fire(fr.EVENT_FLOOR_REGISTRY_UPDATED, {})
    events = await _quiet(hass, client, msg_id)
    assert len(events) == 1
    hall = _floor(events[0], "Top floor")["rooms"][1]
    assert (hall["id"], hall["name"], hall["occupied"]) == ("hall", "Hall", True)

    # A cause that changes nothing sends nothing.
    coordinator.async_update_listeners()
    assert await _quiet(hass, client, msg_id) == []


async def test_reload(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    top = _top(hass)
    old = await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)
    assert _ours(old) == 1

    # The test's storage writes at once; a real one waits for the disk, and
    # the overview is built while it does.
    stop = IntegrationCoordinator.async_stop

    async def slow_stop(self: IntegrationCoordinator) -> None:
        await asyncio.sleep(0)
        await stop(self)

    with patch.object(IntegrationCoordinator, "async_stop", slow_stop):
        assert await hass.config_entries.async_reload(top.entry_id)
    events = await _quiet(hass, client, msg_id)
    loaded = [_floor(e, "Top floor")["loaded"] for e in events]
    assert False in loaded
    assert loaded[-1] is True
    unloaded = next(_floor(e, "Top floor") for e in events if e["floors"])
    assert unloaded == {
        "id": top.entry_id,
        "name": "Top floor",
        "icon": None,
        "level": None,
        "plan": True,
        "group": None,
        "picture": None,
        "loaded": False,
        "occupied": None,
        "since": None,
        "reason": None,
        "rooms": [],
        "places": [],
        "sensors": [],
    }

    new = top.runtime_data.coordinator
    assert new is not old
    assert _ours(old) == 0
    assert _ours(new) == 1

    # Changes of the new coordinator still arrive.
    data = {**new.data, "floor": {**new.data["floor"], "occupied": None}}
    new.async_set_updated_data(data)
    events = await _quiet(hass, client, msg_id)
    assert [_floor(e, "Top floor")["occupied"] for e in events] == [None]


async def test_floors_added_renamed_disabled_removed(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    top = _top(hass)
    await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert [f["name"] for f in (await _event(client, msg_id))["floors"]] == [
        "Top floor"
    ]

    ground = _ground(hass)
    await _setup(hass, ground)
    last = (await _quiet(hass, client, msg_id))[-1]
    assert [(f["name"], f["loaded"]) for f in last["floors"]] == [
        ("Ground floor", True),
        ("Top floor", True),
    ]

    # Renaming reloads the floor.
    hass.config_entries.async_update_entry(ground, title="Basement")
    events = await _quiet(hass, client, msg_id)
    assert [(f["name"], f["loaded"]) for f in events[-1]["floors"]] == [
        ("Basement", True),
        ("Top floor", True),
    ]
    new = ground.runtime_data.coordinator
    assert _ours(new) == 1

    # Changes after the reload still arrive.
    data = {**new.data, "floor": {**new.data["floor"], "occupied": None}}
    new.async_set_updated_data(data)
    events = await _quiet(hass, client, msg_id)
    assert [_floor(e, "Basement")["occupied"] for e in events] == [None]

    await hass.config_entries.async_set_disabled_by(
        ground.entry_id, ConfigEntryDisabler.USER
    )
    events = await _quiet(hass, client, msg_id)
    assert [f["name"] for f in events[-1]["floors"]] == ["Top floor"]
    assert _ours(new) == 0

    await hass.config_entries.async_set_disabled_by(ground.entry_id, None)
    await hass.async_block_till_done()
    await _quiet(hass, client, msg_id)

    assert await hass.config_entries.async_remove(ground.entry_id)
    events = await _quiet(hass, client, msg_id)
    assert [f["name"] for f in events[-1]["floors"]] == ["Top floor"]


async def test_a_floor_whose_setup_fails(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    mock_upstream.start_errors["Study sensor"] = RuntimeError("cannot start")
    top = _top(hass)
    assert not await hass.config_entries.async_setup(top.entry_id)
    await hass.async_block_till_done()
    assert top.state is ConfigEntryState.SETUP_ERROR

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    floor = _floor(await _event(client, msg_id), "Top floor")
    assert floor["loaded"] is False
    assert floor["occupied"] is None
    assert floor["rooms"] == floor["sensors"] == []


async def test_a_sensor_goes_offline_and_comes_back(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    top = _top(hass)
    await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)

    source = mock_upstream["Study sensor"]
    source.set_unreadable(True)
    await _run(hass, freezer, 1)
    last = (await _until_quiet(client, msg_id))[-1]
    offline_since = _floor(last, "Top floor")["sensors"][0]["offline_since"]
    assert offline_since == source.last_change.timestamp()

    source.set_unreadable(False)
    await _run(hass, freezer, 1)
    last = (await _until_quiet(client, msg_id))[-1]
    assert _floor(last, "Top floor")["sensors"][0]["offline_since"] is None


async def test_a_sensor_waited_for_is_not_offline(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    mock_upstream.connect_on_start = False
    top = _top(hass)
    await _setup(hass, top)
    await _run(hass, freezer, 30)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    floor = _floor(await _event(client, msg_id), "Top floor")
    assert floor["sensors"][0]["offline_since"] is None


def _issue(
    hass: HomeAssistant,
    domain: str,
    issue_id: str,
    key: str,
    severity: ir.IssueSeverity = ir.IssueSeverity.WARNING,
    **placeholders: str,
) -> None:
    ir.async_create_issue(
        hass,
        domain,
        issue_id,
        is_fixable=False,
        severity=severity,
        translation_key=key,
        translation_placeholders=placeholders,
    )


async def test_repairs(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    top = _top(hass)
    await _setup(hass, top)
    prefix = f"{top.entry_id}_"
    # The attic's repair is created by the setup; the other kinds by hand.
    _issue(hass, DOMAIN, f"{prefix}desk_without_sensor", "place_without_sensor")
    _issue(hass, DOMAIN, f"{prefix}desk_not_seen", "place_not_seen")
    _issue(hass, DOMAIN, f"{prefix}desk_outside_rooms", "place_outside_rooms")
    _issue(hass, DOMAIN, f"{prefix}recording_full", "recording_full")
    _issue(
        hass,
        DOMAIN,
        f"{prefix}broken_invalid",
        "invalid_subentry",
        ir.IssueSeverity.ERROR,
        name="Broken",
    )
    # Ignored by the user.
    _issue(hass, DOMAIN, f"{prefix}ignored_without_sensor", "place_without_sensor")
    ir.async_ignore_issue(hass, DOMAIN, f"{prefix}ignored_without_sensor", True)
    # Of another integration, with a confusing id.
    _issue(hass, "other", f"{prefix}x", "other_key")
    # Of this integration but no floor.
    _issue(hass, DOMAIN, "elsewhere", "other_key")

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    repairs = (await _event(client, msg_id))["repairs"]
    assert repairs == [
        {
            "floor": top.entry_id,
            "severity": "error",
            "key": "invalid_subentry",
            "placeholders": {"name": "Broken"},
        },
        {
            "floor": top.entry_id,
            "severity": "warning",
            "key": "room_without_sensor",
            "placeholders": {"room": "Attic", "floor": "Top floor"},
        },
        {
            "floor": top.entry_id,
            "severity": "warning",
            "key": "place_not_seen",
            "placeholders": {},
        },
        {
            "floor": top.entry_id,
            "severity": "warning",
            "key": "place_outside_rooms",
            "placeholders": {},
        },
        {
            "floor": top.entry_id,
            "severity": "warning",
            "key": "place_without_sensor",
            "placeholders": {},
        },
        {
            "floor": top.entry_id,
            "severity": "warning",
            "key": "recording_full",
            "placeholders": {},
        },
    ]

    # Solved.
    ir.async_delete_issue(hass, DOMAIN, f"{prefix}broken_invalid")
    events = await _quiet(hass, client, msg_id)
    assert len(events) == 1
    assert "invalid_subentry" not in [r["key"] for r in events[0]["repairs"]]

    # Ignoring one takes it away.
    ir.async_ignore_issue(hass, DOMAIN, f"{prefix}recording_full", True)
    events = await _quiet(hass, client, msg_id)
    assert "recording_full" not in [r["key"] for r in events[-1]["repairs"]]


@pytest.fixture
def floors(hass: HomeAssistant) -> fr.FloorRegistry:
    return fr.async_get(hass)


def _titles(hass: HomeAssistant, *entries: MockConfigEntry) -> list[str]:
    registry = fr.async_get(hass)
    found = {e.entry_id: _registry_floor(hass, e, registry) for e in entries}
    return [entry.title for entry in _ordered(hass, list(entries), found)]


async def test_order_by_name_and_alias(
    hass: HomeAssistant, floors: fr.FloorRegistry
) -> None:
    floors.async_create("Cellar", level=-1)
    floors.async_create("Upstairs", level=1, aliases={"Top floor"})
    floors.async_create("Ground floor", level=0)
    top = _empty(hass, "Top floor")
    ground = _empty(hass, "ground floor")
    cellar = _empty(hass, "Cellar")
    outside = _empty(hass, "Garden")
    assert _titles(hass, outside, cellar, ground, top) == [
        "Top floor",
        "ground floor",
        "Cellar",
        "Garden",
    ]


async def test_order_by_area_of_devices(
    hass: HomeAssistant, floors: fr.FloorRegistry
) -> None:
    low = floors.async_create("Low", level=0)
    high = floors.async_create("High", level=2)
    areas = ar.async_get(hass)
    low_area = areas.async_create("Study", floor_id=low.floor_id)
    high_area = areas.async_create("Bedroom", floor_id=high.floor_id)
    devices = dr.async_get(hass)

    def place_devices(entry: MockConfigEntry, *area_ids: str | None) -> None:
        for i, area_id in enumerate(area_ids):
            device = devices.async_get_or_create(
                config_entry_id=entry.entry_id,
                identifiers={(DOMAIN, f"{entry.entry_id}_{i}")},
            )
            devices.async_update_device(device.id, area_id=area_id)

    mostly_low = _empty(hass, "A")
    place_devices(mostly_low, low_area.id, low_area.id, high_area.id, None, None, None)
    mostly_high = _empty(hass, "B")
    place_devices(mostly_high, high_area.id)
    # Equally many: the first floor in the registry, Low.
    tie = _empty(hass, "C")
    place_devices(tie, high_area.id, low_area.id)
    assert _titles(hass, mostly_low, tie, mostly_high) == ["B", "A", "C"]


async def test_order_within_a_level_and_without_one(
    hass: HomeAssistant, floors: fr.FloorRegistry
) -> None:
    floors.async_create("West", level=1)
    floors.async_create("East", level=1)
    floors.async_create("Shed")
    floors.async_create("Barn")
    west = _empty(hass, "West")
    east = _empty(hass, "East")
    shed = _empty(hass, "Shed")
    barn = _empty(hass, "Barn")
    none = _empty(hass, "Annex")
    # Same level and no level: the registry's order.
    assert _titles(hass, none, barn, shed, east, west) == [
        "West",
        "East",
        "Shed",
        "Barn",
        "Annex",
    ]
    # Two entries on the same registry floor: by title.
    west_b = _empty(hass, "west")
    assert _titles(hass, west, west_b)[0] == "West"


async def test_a_changed_level_sends_a_message(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    ground_floor = floors.async_create("Ground floor", level=0)
    floors.async_create("Top floor", level=1)
    await _setup(hass, _top(hass))
    await _setup(hass, _ground(hass))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    names = [f["name"] for f in (await _event(client, msg_id))["floors"]]
    assert names == ["Top floor", "Ground floor"]

    floors.async_update(ground_floor.floor_id, level=2)
    events = await _quiet(hass, client, msg_id)
    assert [[f["name"] for f in e["floors"]] for e in events] == [
        ["Ground floor", "Top floor"]
    ]


async def test_a_read_only_user_sees_the_floors(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    mock_upstream: FakeUpstream,
) -> None:
    top = _top(hass)
    await _setup(hass, top)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    msg_id = await _subscribe(client)
    message = await _event(client, msg_id)
    assert [f["id"] for f in message["floors"]] == [top.entry_id]
    assert message["repairs"]


async def test_without_the_right_to_read_nothing(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    await _setup(hass, _top(hass))
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert await _event(client, msg_id) == {
        "version": VERSION,
        # Only a switched-off user is denied (ADR-0015).
        "denied": False,
        "plain": False,
        "floors": [],
        "household": None,
        "repairs": [],
    }


async def test_plain_is_for_every_user_and_off_from_the_start(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _rooms_entry(hass, plain=True)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert (await _event(client, msg_id))["plain"] is True

    hass.config_entries.async_update_entry(entry, data={**entry.data, "plain": False})
    events = await _quiet(hass, client, msg_id)
    assert events[-1]["plain"] is False


def _walk(value: Any, keys: set[str], values: list[Any]) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            keys.add(key)
            _walk(item, keys, values)
    elif isinstance(value, list):
        for item in value:
            _walk(item, keys, values)
    else:
        values.append(value)


async def test_no_position_host_or_entity_id(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    top = _top(hass)
    # Found by alias; its id differs from every id in the message.
    ar.async_get(hass).async_create("Library", aliases={"Study"}, icon="mdi:desk")
    await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)
    await _run(hass, freezer, 8, mock_upstream, IN_STUDY)
    message = (await _until_quiet(client, msg_id))[-1]
    assert _floor(message, "Top floor")["occupied"] is True
    assert _floor(message, "Top floor")["rooms"][0]["icon"] == "mdi:desk"

    keys: set[str] = set()
    values: list[Any] = []
    _walk(message, keys, values)
    assert not {"x", "y", "box", "boxes", "host", "people", "count"} & keys
    assert not {"area_id", "last_seen", "entity_id"} & keys
    entity_ids = set(hass.states.async_entity_ids())
    assert entity_ids
    for value in values:
        assert value != HOST
        assert value not in entity_ids
        if isinstance(value, str):
            assert HOST not in value
            assert not any(entity_id in value for entity_id in entity_ids)


def _plan(hass: HomeAssistant) -> MockConfigEntry:
    """Four rooms left to right; a sensor sees the middle two."""
    return _entry(
        hass,
        "Plan",
        sensor("s", "Sensor", **{CONF_ROOMS: ["mid", "east"]}),
        room("west", "West", [_box(0.0, 0.0, 4.0, 6.0)]),
        room("mid", "Mid", [_box(4.0, 0.0, 8.0, 6.0)]),
        room("east", "East", [_box(8.0, 0.0, 12.0, 6.0)]),
        room("far", "Far", [_box(12.0, 0.0, 16.0, 6.0)]),
    )


async def _plan_rooms(hass: HomeAssistant, hass_ws_client) -> list[dict[str, Any]]:
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    return _floor(await _event(client, msg_id), "Plan")["rooms"]


async def test_symbols_from_areas(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    # The floor's own symbol and level.
    floor = floors.async_create("Plan", level=3, icon="mdi:stairs")
    areas.async_create("Attic", icon="mdi:desk")  # by name: no, no such room
    by_device = areas.async_create("Sleeping", icon="mdi:bed")
    areas.async_create("Guests", aliases={"East"}, icon="mdi:sofa")
    areas.async_create("Mid", icon=None)  # an area without a symbol
    entry = _plan(hass)
    await _setup(hass, entry)
    devices = dr.async_get(hass)
    device = devices.async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(DOMAIN, "west")}
    )
    devices.async_update_device(device.id, area_id=by_device.id)

    rooms = await _plan_rooms(hass, hass_ws_client)
    icons = {r["id"]: r["icon"] for r in rooms}
    assert icons == {
        "west": "mdi:bed",  # the device's area
        "mid": None,  # the area by name has no symbol
        "east": "mdi:sofa",  # by alias
        "far": None,  # no area
    }

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    message = _floor(await _event(client, msg_id), "Plan")
    assert (message["icon"], message["level"]) == ("mdi:stairs", 3)
    assert floor.floor_id  # the floor was found by the entry's title

    # A changed symbol sends one message.
    floors.async_update(floor.floor_id, icon="mdi:home")
    events = await _quiet(hass, client, msg_id)
    assert len(events) == 1
    assert _floor(events[0], "Plan")["icon"] == "mdi:home"


async def test_room_order(
    hass: HomeAssistant,
    hass_ws_client,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    west = areas.async_create("West")  # first in the registry, no sensor sees it
    east = areas.async_create("East")
    mid = areas.async_create("Mid")
    await _setup(hass, _plan(hass))

    # Seen rooms first, in the order of their areas; "far" has no sensor.
    rooms = await _plan_rooms(hass, hass_ws_client)
    assert [r["id"] for r in rooms] == ["east", "mid", "west", "far"]
    assert [r["sensors"] for r in rooms] == [["s"], ["s"], [], []]

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)
    areas.async_reorder([mid.id, east.id, west.id])
    events = await _quiet(hass, client, msg_id)
    assert [r["id"] for r in _floor(events[-1], "Plan")["rooms"]] == [
        "mid",
        "east",
        "west",
        "far",
    ]


async def test_room_order_without_areas_and_while_silent(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    areas.async_create("East")
    coordinator = await _setup(hass, _plan(hass))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    rooms = _floor(await _event(client, msg_id), "Plan")["rooms"]
    # A room with an area, then the rest left to right, then no sensor.
    assert [r["id"] for r in rooms] == ["east", "mid", "west", "far"]

    # The order does not follow what is going on.
    data = {**coordinator.data, "rooms": dict(coordinator.data["rooms"])}
    data["rooms"]["mid"] = {**data["rooms"]["mid"], "occupied": True}
    data["rooms"]["east"] = {**data["rooms"]["east"], "occupied": None}
    coordinator.async_set_updated_data(data)
    events = await _quiet(hass, client, msg_id)
    assert events
    for event in events:
        rooms = _floor(event, "Plan")["rooms"]
        assert [r["id"] for r in rooms] == ["east", "mid", "west", "far"]

    # Nothing is seen for a long time: the same order.
    freezer.tick(timedelta(hours=1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    for event in await _until_quiet(client, msg_id):
        rooms = _floor(event, "Plan")["rooms"]
        assert [r["id"] for r in rooms] == ["east", "mid", "west", "far"]


async def test_rooms_without_any_area_stand_left_to_right(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _plan(hass))
    rooms = await _plan_rooms(hass, hass_ws_client)
    assert [r["id"] for r in rooms] == ["mid", "east", "west", "far"]


async def test_closing_removes_every_listener(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    top = _top(hass)
    coordinator = await _setup(hass, top)
    listeners = {e: hass.bus.async_listeners().get(e, 0) for e in _REGISTRY_EVENTS}
    dispatchers = len(hass.data[DATA_DISPATCHER][SIGNAL_CONFIG_ENTRY_CHANGED])

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    await _event(client, msg_id)
    assert _ours(coordinator) == 1
    assert len(hass.data[DATA_DISPATCHER][SIGNAL_CONFIG_ENTRY_CHANGED]) == (
        dispatchers + 1
    )

    # A build that is still due when the connection closes.
    coordinator.async_update_listeners()
    await client.close()
    await hass.async_block_till_done()
    assert _ours(coordinator) == 0
    assert {
        e: hass.bus.async_listeners().get(e, 0) for e in _REGISTRY_EVENTS
    } == listeners
    assert len(hass.data[DATA_DISPATCHER][SIGNAL_CONFIG_ENTRY_CHANGED]) == dispatchers


# -- rooms from signals (ADR-0012) ---------------------------------------------

MOTION = "binary_sensor.bedroom_motion"
LIGHT = "light.kitchen_ceiling"
DOOR = "binary_sensor.shed_door"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Any) -> Any:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _rooms_entry(
    hass: HomeAssistant, *rooms: dict[str, Any], **data: Any
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=ROOMS_TITLE,
        unique_id=ROOMS_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_ROOMS, **data},
        subentries_data=list(rooms),
    )
    entry.add_to_hass(hass)
    return entry


def _motion(hass: HomeAssistant, entity_id: str, value: str, name: str) -> None:
    hass.states.async_set(
        entity_id, value, {"device_class": "motion", "friendly_name": name}
    )


def _summary(message: dict[str, Any]) -> list[tuple[str, list[str]]]:
    return [(f["name"], [r["name"] for r in f["rooms"]]) for f in message["floors"]]


async def test_a_whole_message(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    upstairs = floors.async_create("Upstairs", level=1, icon="mdi:stairs-up")
    downstairs = floors.async_create("Downstairs", level=0)
    annex = floors.async_create("Annex")
    floors.async_create("Empty floor", level=5)
    study = areas.async_create("Study", floor_id=upstairs.floor_id)
    bedroom = areas.async_create("Bedroom", floor_id=upstairs.floor_id, icon="mdi:bed")
    garden = areas.async_create("Garden", floor_id=upstairs.floor_id)
    kitchen = areas.async_create("Kitchen", floor_id=downstairs.floor_id)
    hall = areas.async_create("Hall", floor_id=downstairs.floor_id)
    areas.async_create("Shed", floor_id=annex.floor_id)
    areas.async_create("Porch")

    _motion(hass, MOTION, "on", "Bedroom motion")
    hass.states.async_set(LIGHT, "on", {"friendly_name": "Kitchen light"})
    rooms = _rooms_entry(
        hass,
        signal_room(bedroom.id, "Bedroom", _signal(MOTION)),
        signal_room(kitchen.id, "Kitchen", _signal(LIGHT)),
        **{CONF_OUTDOOR_AREAS: [garden.id]},
    )
    await _start(hass, rooms)
    # The study is drawn: it claims the area of that name.
    await _setup(
        hass,
        _entry(
            hass,
            "Upstairs",
            sensor("s", "Study sensor", **{CONF_ROOMS: ["study"]}),
            room("study", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
        ),
    )
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    message = await _event(client, msg_id)

    assert _summary(message) == [
        ("Upstairs", ["Study", "Bedroom"]),
        ("Downstairs", ["Kitchen", "Hall"]),
        ("Annex", ["Shed"]),
        ("Other rooms", ["Porch"]),
        ("Outdoors", ["Garden"]),
    ]
    up, down, annex_el, other, outdoors = message["floors"]
    assert [(f["id"], f["plan"], f["group"]) for f in message["floors"]] == [
        (up["id"], True, None),
        (f"floor_{downstairs.floor_id}", False, None),
        (f"floor_{annex.floor_id}", False, None),
        ("other", False, "other"),
        ("outdoors", False, "outdoors"),
    ]
    assert (up["icon"], up["level"]) == ("mdi:stairs-up", 1)
    study_room, bedroom_room = up["rooms"]
    assert study_room["id"] == "study"
    assert (study_room["area"], study_room["sensors"]) == (study.id, ["s"])
    since = bedroom_room["signals"][0]["since"]
    assert isinstance(since, float)
    assert bedroom_room == {
        "id": bedroom.id,
        "name": "Bedroom",
        "icon": "mdi:bed",
        "occupied": True,
        "since": bedroom_room["since"],
        "reason": "signal",
        "sensors": [],
        "area": bedroom.id,
        "asleep": False,
        "signals": [
            {
                "name": "Bedroom motion",
                "state": "on",
                "since": since,
                "domain": "binary_sensor",
                "device_class": "motion",
            }
        ],
    }
    kitchen_room = down["rooms"][0]
    assert down == {
        "id": f"floor_{downstairs.floor_id}",
        "name": "Downstairs",
        "icon": None,
        "level": 0,
        "plan": False,
        "group": None,
        "loaded": True,
        "occupied": kitchen_room["occupied"],
        "since": kitchen_room["since"],
        "reason": None,
        "rooms": [
            {
                "id": kitchen.id,
                "name": "Kitchen",
                "icon": None,
                "occupied": kitchen_room["occupied"],
                "since": kitchen_room["since"],
                "reason": kitchen_room["reason"],
                "sensors": [],
                "area": kitchen.id,
                "asleep": False,
                "signals": [
                    {
                        "name": "Kitchen light",
                        "state": "on",
                        "domain": "light",
                        "device_class": None,
                        "since": kitchen_room["signals"][0]["since"],
                    }
                ],
            },
            {
                "id": hall.id,
                "name": "Hall",
                "icon": None,
                "occupied": None,
                "since": None,
                "reason": None,
                "sensors": [],
                "area": hall.id,
                "asleep": False,
                "signals": [],
            },
        ],
        "places": [],
        "sensors": [],
    }
    # A light alone never starts occupancy: unknown, not occupied.
    assert kitchen_room["occupied"] is None
    assert annex_el["occupied"] is None
    assert other["rooms"][0]["area"] == other["rooms"][0]["id"]
    assert other["level"] is None
    assert outdoors["occupied"] is None
    assert outdoors["rooms"][0]["id"] == garden.id
    # The floor of Home Assistant without areas is left out.
    assert "Empty floor" not in [f["name"] for f in message["floors"]]


async def test_an_outdoor_area_of_a_floor_with_a_plan(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    ground = floors.async_create("Ground", level=0)
    areas.async_create("Terrace", floor_id=ground.floor_id)
    garden = areas.async_create("Garden", floor_id=ground.floor_id)
    _rooms_entry(hass, **{CONF_OUTDOOR_AREAS: [garden.id]})
    await _setup(hass, _entry(hass, "Ground"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [
        ("Ground", ["Terrace"]),
        ("Outdoors", ["Garden"]),
    ]


async def test_the_first_entry_of_a_floor_takes_the_areas(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    upstairs = floors.async_create("Upstairs", level=1, aliases={"B wing", "A wing"})
    ar.async_get(hass).async_create("Bedroom", floor_id=upstairs.floor_id)
    await _setup(hass, _entry(hass, "B wing"))
    await _setup(hass, _entry(hass, "A wing"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [
        ("A wing", ["Bedroom"]),
        ("B wing", []),
    ]


async def test_ranks_stay_whatever_the_states_are(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    areas = ar.async_get(hass)
    floor = fr.async_get(hass).async_create("Only", level=0)
    names = ["Nothing", "Other", "Detector", "Seen", "Nothing too", "Door"]
    made = {n: areas.async_create(n, floor_id=floor.floor_id) for n in names}
    _motion(hass, MOTION, "off", "Motion")
    hass.states.async_set(LIGHT, "off", {"friendly_name": "Light"})
    hass.states.async_set(DOOR, "off", {"device_class": "door"})
    rooms = _rooms_entry(
        hass,
        signal_room(made["Other"].id, "Other", _signal(LIGHT)),
        signal_room(made["Detector"].id, "Detector", _signal(MOTION)),
        signal_room(made["Door"].id, "Door", _signal(DOOR)),
    )
    await _start(hass, rooms)
    await _setup(
        hass,
        _entry(
            hass,
            "Only",
            sensor("s", "Sensor", **{CONF_ROOMS: ["seen"]}),
            room("seen", "Seen", [_box(0.0, 0.0, 4.0, 6.0)]),
        ),
    )
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    first = await _event(client, msg_id)
    # 1 a sensor, 2 a detector, 3 any other signal (a door is no detector),
    # 4 none; equal ones in the order of the areas.
    assert _summary(first) == [
        ("Only", ["Seen", "Detector", "Other", "Door", "Nothing", "Nothing too"])
    ]

    # The states change, the order does not.
    _motion(hass, MOTION, "on", "Motion")
    hass.states.async_set(LIGHT, "on", {"friendly_name": "Light"})
    events = await _quiet(hass, client, msg_id)
    assert events
    for event in events:
        assert _summary(event) == _summary(first)

    areas.async_reorder([made[n].id for n in reversed(names)])
    events = await _quiet(hass, client, msg_id)
    assert _summary(events[-1]) == [
        ("Only", ["Seen", "Detector", "Door", "Other", "Nothing too", "Nothing"])
    ]


async def test_hidden_areas_and_floors(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    up = floors.async_create("Up", level=1)
    down = floors.async_create("Down", level=0)
    areas.async_create("Bedroom", floor_id=up.floor_id)
    areas.async_create("Attic", floor_id=up.floor_id)
    areas.async_create("Cellar", floor_id=down.floor_id)
    areas.async_create("Pantry", floor_id=down.floor_id)
    attic = areas.async_get_area_by_name("Attic")
    assert attic is not None
    # No "Rooms" entry: nothing is hidden.
    await _setup(hass, _entry(hass, "Plan"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [
        ("Up", ["Bedroom", "Attic"]),
        ("Down", ["Cellar", "Pantry"]),
        ("Plan", []),
    ]

    rooms = _rooms_entry(
        hass,
        **{CONF_HIDDEN_AREAS: [attic.id], CONF_HIDDEN_FLOORS: [down.floor_id]},
    )
    await _start(hass, rooms)
    events = await _quiet(hass, client, msg_id)
    assert _summary(events[-1]) == [("Up", ["Bedroom"]), ("Plan", [])]


async def test_a_floor_with_a_plan_is_never_hidden(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    up = floors.async_create("Up", level=1)
    ar.async_get(hass).async_create("Bedroom", floor_id=up.floor_id)
    # A stale id: the floor had no plan when it was hidden (ADR-0012).
    _rooms_entry(hass, **{CONF_HIDDEN_FLOORS: [up.floor_id]})
    await _setup(hass, _entry(hass, "Up"))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [("Up", ["Bedroom"])]


async def test_a_hidden_area_with_a_drawn_room_is_in_no_element(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    study = areas.async_create("Study")
    attic = areas.async_create("Attic")
    _rooms_entry(
        hass,
        **{CONF_HIDDEN_AREAS: [study.id], CONF_OUTDOOR_AREAS: [attic.id]},
    )
    await _setup(hass, _top(hass))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    message = await _event(client, msg_id)
    names = [r["name"] for f in message["floors"] for r in f["rooms"]]
    # Study is hidden, Attic is outdoors; no room of signals takes the place of
    # a claimed area.
    assert "Study" not in names
    assert "Attic" in names
    assert "Hall" in names


async def test_a_repair_of_a_claimed_area_follows_the_floor_and_a_hidden_one_goes(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    study = ar.async_get(hass).async_create("Study")
    _motion(hass, MOTION, "off", "Study motion")
    rooms = _rooms_entry(hass, signal_room(study.id, "Study", _signal(MOTION)))
    await _start(hass, rooms)
    top = _top(hass)
    await _setup(hass, top)
    sub = next(iter(rooms.subentries))
    _issue(
        hass,
        DOMAIN,
        f"{rooms.entry_id}_{sub}_{MOTION}_stuck",
        "detector_stuck",
        detector="Study motion",
        room="Study",
    )
    # Only the floor's *Occupied* may be read, not that of the signals' room.
    occupied = er.async_get(hass).async_get_entity_id(
        "binary_sensor", DOMAIN, f"{top.entry_id}_occupied"
    )
    assert occupied is not None
    hass_admin_user.mock_policy({"entities": {"entity_ids": {occupied: True}}})
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    repairs = (await _event(client, msg_id))["repairs"]
    assert [r["key"] for r in repairs if r.get("room")] == ["detector_stuck"]

    hass_admin_user.mock_policy({"entities": {"entity_ids": {}}})
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    repairs = (await _event(client, msg_id))["repairs"]
    assert [r for r in repairs if r.get("room")] == []

    # Hidden: no repair, for somebody who may read everything either.
    hass_admin_user.mock_policy({"entities": {"all": True}})
    hass.config_entries.async_update_entry(
        rooms, data={**rooms.data, CONF_HIDDEN_AREAS: [study.id]}
    )
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    repairs = (await _event(client, msg_id))["repairs"]
    assert [r for r in repairs if r.get("room")] == []


async def test_a_signal_sends_one_message_and_a_quiet_minute_none(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    bedroom = ar.async_get(hass).async_create("Bedroom")
    _motion(hass, MOTION, "off", "Bedroom motion")
    rooms = _rooms_entry(hass, signal_room(bedroom.id, "Bedroom", _signal(MOTION)))
    await _start(hass, rooms)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    first = await _event(client, msg_id)
    assert first["floors"][0]["rooms"][0]["signals"][0]["state"] == "off"

    _motion(hass, MOTION, "on", "Bedroom motion")
    events = await _quiet(hass, client, msg_id)
    assert len(events) == 1
    room_ = events[0]["floors"][0]["rooms"][0]
    assert room_["signals"][0]["state"] == "on"
    assert (room_["occupied"], room_["reason"]) == (True, "signal")

    # Nothing changes for a minute.
    freezer.tick(timedelta(seconds=30))
    async_fire_time_changed(hass)
    freezer.tick(timedelta(seconds=30))
    async_fire_time_changed(hass)
    assert await _quiet(hass, client, msg_id) == []

    # The "Rooms" entry is gone: the listener goes with it.
    assert await hass.config_entries.async_remove(rooms.entry_id)
    events = await _quiet(hass, client, msg_id)
    assert _summary(events[-1]) == [("Other rooms", ["Bedroom"])]
    assert events[-1]["floors"][0]["rooms"][0]["signals"] == []


async def test_a_user_who_may_not_read_a_room_does_not_see_it(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    bedroom = areas.async_create("Bedroom")
    areas.async_create("Hall")
    _motion(hass, MOTION, "on", "Bedroom motion")
    rooms = _rooms_entry(hass, signal_room(bedroom.id, "Bedroom", _signal(MOTION)))
    await _start(hass, rooms)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [
        ("Other rooms", ["Bedroom", "Hall"])
    ]

    # Only the Hall has no signal: everybody sees it.
    hass_admin_user.mock_policy({"entities": {"entity_ids": {}}})
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _summary(await _event(client, msg_id)) == [("Other rooms", ["Hall"])]


async def test_a_stuck_detector_is_a_repair_of_its_room(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    areas = ar.async_get(hass)
    bedroom = areas.async_create("Bedroom")
    _motion(hass, MOTION, "off", "Bedroom motion")
    rooms = _rooms_entry(hass, signal_room(bedroom.id, "Bedroom", _signal(MOTION)))
    await _start(hass, rooms)
    sub = next(iter(rooms.subentries))
    _issue(
        hass,
        DOMAIN,
        f"{rooms.entry_id}_{sub}_{MOTION}_stuck",
        "detector_stuck",
        detector="Bedroom motion",
        room="Bedroom",
    )
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert (await _event(client, msg_id))["repairs"] == [
        {
            "floor": None,
            "room": bedroom.id,
            "severity": "warning",
            "key": "detector_stuck",
            "placeholders": {"detector": "Bedroom motion", "room": "Bedroom"},
        }
    ]

    # Somebody who may not read the room does not see its repair.
    hass_admin_user.mock_policy({"entities": {"entity_ids": {}}})
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert (await _event(client, msg_id))["repairs"] == []


async def test_rooms_from_signals_leak_no_entity_id(
    hass: HomeAssistant,
    hass_ws_client,
    floors: fr.FloorRegistry,
    mock_upstream: FakeUpstream,
) -> None:
    up = floors.async_create("Up", level=1)
    bedroom = ar.async_get(hass).async_create("Bedroom", floor_id=up.floor_id)
    _motion(hass, MOTION, "on", "Bedroom motion")
    rooms = _rooms_entry(hass, signal_room(bedroom.id, "Bedroom", _signal(MOTION)))
    await _start(hass, rooms)
    await _setup(hass, _top(hass))
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    message = await _event(client, msg_id)
    keys: set[str] = set()
    values: list[Any] = []
    _walk(message, keys, values)
    assert "entity_id" not in keys
    assert "area" in keys
    entity_ids = set(hass.states.async_entity_ids())
    assert MOTION in entity_ids
    for value in values:
        assert value != HOST
        assert value not in entity_ids
        if isinstance(value, str):
            assert not any(entity_id in value for entity_id in entity_ids)


async def test_picture_key_in_every_state(
    hass: HomeAssistant,
    hass_client,
    hass_ws_client,
    tmp_path,
    mock_upstream: FakeUpstream,
) -> None:
    """One key per floor with a plan, sent again after every change; no
    address, name or size in it (ADR-0013)."""
    from custom_components.silly_walks import pictures

    from .test_pictures import jpeg, png

    hass.config.config_dir = str(tmp_path)
    top = _top(hass)
    await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    assert _floor(await _event(client, msg_id), "Top floor")["picture"] is None

    http = await hass_client()
    url = f"/api/silly_walks/picture/{top.entry_id}"

    async def next_picture() -> dict[str, Any] | None:
        events = await _quiet(hass, client, msg_id)
        assert len(events) == 1
        return _floor(events[0], "Top floor")["picture"]

    fits = {"night": True, "night_fits": True}
    assert (await http.post(f"{url}/day", data=png(8, 4))).status == 200
    assert await next_picture() == {
        "night": False,
        "night_fits": False,
        "aligned": False,
    }

    assert (await http.post(f"{url}/night", data=png(16, 8))).status == 200
    assert await next_picture() == {**fits, "aligned": False}

    await pictures.async_save_points(
        hass,
        top.entry_id,
        [
            {"picture": [0.1, 0.1], "plan": [0.0, 0.0]},
            {"picture": [0.9, 0.4], "plan": [8.0, 3.0]},
        ],
    )
    assert await next_picture() == {**fits, "aligned": True}

    # Another ratio: the night does not fit, the points are gone.
    assert (await http.post(f"{url}/day", data=jpeg(8, 8))).status == 200
    assert await next_picture() == {
        "night": True,
        "night_fits": False,
        "aligned": False,
    }

    assert (await http.delete(url)).status == 204
    assert await next_picture() is None


async def test_picture_key_is_there_after_a_restart(
    hass: HomeAssistant, hass_ws_client, tmp_path, mock_upstream: FakeUpstream
) -> None:
    """The picture data is read when the floor is set up."""
    from custom_components.silly_walks import pictures

    hass.config.config_dir = str(tmp_path)
    top = _top(hass)
    await pictures.picture_store(hass, top.entry_id).async_save(
        {"revision": 1, "day": {"type": "png", "width": 8, "height": 4}}
    )
    # A run of Home Assistant that has not read it yet.
    pictures._cache(hass).clear()
    await _setup(hass, top)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client)
    picture = _floor(await _event(client, msg_id), "Top floor")["picture"]
    assert picture == {"night": False, "night_fits": False, "aligned": False}
