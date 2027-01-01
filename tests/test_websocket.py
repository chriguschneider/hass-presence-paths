"""Live positions for an open card: the `silly_walks/live` subscription.

The flat is invented: a study with one sensor on the wall at (2.0, 1.0)
looking up the plan, a desk and a bed. Positions have odd digits so a leak
into an entity is easy to find.
"""

from __future__ import annotations

import json
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry, MockUser

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_DX,
    CONF_FLOOR_BOX,
    CONF_HEADING,
    CONF_KIND,
    CONF_ROOMS,
    CONF_X,
    CONF_Y,
    VERSION,
)
from custom_components.silly_walks.coordinator import IntegrationCoordinator

from .conftest import FakeUpstream
from .test_coordinator import _run, _setup, whole_second
from .test_model import _box, floor, place, room, sensor

FLOOR = "binary_sensor.top_floor_occupied"
# Alex in the sensor's coordinates (sideways, forward) and where that lands on
# the plan: sensor at (2.0, 1.0) plus dx 0.13, looking along +y.
SEEN = (0.51, 1.37)
ON_PLAN = (2.64, 2.37)


def _flat(hass: HomeAssistant) -> MockConfigEntry:
    return floor(
        hass,
        sensor(
            "study",
            "Study",
            **{CONF_X: 2.0, CONF_Y: 1.0, CONF_HEADING: 90.0, CONF_DX: 0.13},
        ),
        place(
            "desk", "Desk", **{CONF_KIND: "desk", CONF_BOX: _box(2.0, 2.0, 3.0, 3.0)}
        ),
        # Stored before places had a kind.
        place("bed", "Bed", **{CONF_BOX: _box(5.0, 4.0, 7.0, 6.0)}),
        room("room", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
        **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
    )


async def _subscribe(client, entry_id: str) -> int:
    await client.send_json_auto_id({"type": "silly_walks/live", "entry_id": entry_id})
    result = await client.receive_json()
    assert result["success"], result
    return result["id"]


async def _event(client, msg_id: int) -> dict[str, Any]:
    msg = await client.receive_json()
    assert msg["id"] == msg_id
    assert msg["type"] == "event"
    return msg["event"]


async def test_layout_then_state(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)

    layout = await _event(client, msg_id)
    assert layout == {
        "type": "layout",
        "version": VERSION,
        "floor": {
            "name": "Top floor",
            "box": {"x_from": 0.0, "y_from": 0.0, "x_to": 8.0, "y_to": 6.0},
        },
        "rooms": [
            {
                "id": "room",
                "name": "Study",
                "boxes": [{"x_from": 0.0, "y_from": 0.0, "x_to": 4.0, "y_to": 6.0}],
                # Nobody names the room: the sensor without rooms sees it.
                "sensors": ["study"],
            }
        ],
        "places": [
            {
                "id": "desk",
                "name": "Desk",
                "kind": "desk",
                "box": {"x_from": 2.0, "y_from": 2.0, "x_to": 3.0, "y_to": 3.0},
                "room": "room",
            },
            {
                "id": "bed",
                "name": "Bed",
                "kind": "other",
                "box": {"x_from": 5.0, "y_from": 4.0, "x_to": 7.0, "y_to": 6.0},
                "room": None,
            },
        ],
        # Where it hangs, without the correction dx.
        "sensors": [
            {
                "id": "study",
                "name": "Study",
                "x": 2.0,
                "y": 1.0,
                "heading": 90.0,
                "rooms": [],
            }
        ],
    }

    state = await _event(client, msg_id)
    assert state["type"] == "state"
    assert state["people"] == []
    assert set(state["floor"]) == {"count", "occupied"}
    assert set(state["places"]) == {"desk", "bed"}
    # The desk is new and does not make its room unknown (issue #110).
    assert state["rooms"] == {"room": {"count": 0, "occupied": False}}
    assert state["offline"] == []

    # A state after every step, also when nothing changed.
    await _run(hass, freezer, 1)
    assert (await _event(client, msg_id))["type"] == "state"

    await _run(hass, freezer, 1, mock_upstream, SEEN)
    state = await _event(client, msg_id)
    assert state["people"] == [
        {
            "id": 1,
            "x": ON_PLAN[0],
            "y": ON_PLAN[1],
            "sensors": ["study"],
            "room": "room",
        }
    ]


def _two_rooms(hass: HomeAssistant) -> MockConfigEntry:
    return floor(
        hass,
        sensor(
            "study",
            "Study",
            **{
                CONF_X: 2.0,
                CONF_Y: 1.0,
                CONF_HEADING: 90.0,
                CONF_DX: 0.13,
                # "gone" no longer exists and is left out.
                CONF_ROOMS: ["hall", "room", "gone"],
            },
        ),
        sensor("free", "Free", **{CONF_X: 6.0, CONF_Y: 1.0}),
        place("desk", "Desk", **{CONF_BOX: _box(2.0, 2.0, 3.0, 3.0)}),
        place("bed", "Bed", **{CONF_BOX: _box(5.0, 4.0, 7.0, 6.0)}),
        place("yard", "Yard", **{CONF_BOX: _box(20.0, 20.0, 21.0, 21.0)}),
        room("room", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
        room("hall", "Hall", [_box(4.0, 0.0, 8.0, 6.0)]),
        **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
    )


async def test_layout_names_rooms_of_places_and_sensors(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = _two_rooms(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)

    layout = await _event(client, msg_id)
    assert {p["id"]: p["room"] for p in layout["places"]} == {
        "desk": "room",
        "bed": "hall",
        "yard": None,
    }
    assert {s["id"]: s["rooms"] for s in layout["sensors"]} == {
        "study": ["hall", "room"],
        "free": [],
    }
    # Both rooms are named by `study`: `free` sees neither.
    assert {r["id"]: r["sensors"] for r in layout["rooms"]} == {
        "room": ["study"],
        "hall": ["study"],
    }


async def test_layout_sensors_of_each_room(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **{CONF_X: 2.0, CONF_Y: 1.0, CONF_ROOMS: ["room"]}),
        sensor("free", "Free", **{CONF_X: 6.0, CONF_Y: 1.0}),
        sensor("other", "Other", **{CONF_X: 5.0, CONF_Y: 1.0}),
        room("room", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
        room("hall", "Hall", [_box(4.0, 0.0, 8.0, 6.0)]),
    )
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    layout = await _event(client, msg_id)
    # The study is named; the hall nobody names, so the sensors without rooms
    # see it, sorted.
    assert {r["id"]: r["sensors"] for r in layout["rooms"]} == {
        "room": ["study"],
        "hall": ["free", "other"],
    }


async def test_layout_a_room_no_sensor_sees(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **{CONF_X: 2.0, CONF_Y: 1.0, CONF_ROOMS: ["room"]}),
        room("room", "Study", [_box(0.0, 0.0, 4.0, 6.0)]),
        room("attic", "Attic", [_box(4.0, 0.0, 8.0, 6.0)]),
    )
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    layout = await _event(client, msg_id)
    assert {r["id"]: r["sensors"] for r in layout["rooms"]} == {
        "room": ["study"],
        "attic": [],
    }


async def test_state_room_is_null_outside_every_room(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    # Lands at (6.13, 2.37): on the floor, 2.13 m from the study.
    await _run(hass, freezer, 1, mock_upstream, (4.0, 1.37))
    person = (await _event(client, msg_id))["people"][0]
    assert person["x"] == 6.13
    assert person["room"] is None


async def test_state_rooms_while_alex_is_in_the_study(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _two_rooms(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    await _run(hass, freezer, 8, mock_upstream, SEEN)
    state = {}
    for _ in range(8):
        state = await _event(client, msg_id)
    assert state["rooms"]["room"] == {"count": 1, "occupied": True}
    assert set(state["rooms"]) == {"room", "hall"}


async def test_state_rooms_are_null_while_the_only_sensor_is_offline(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    mock_upstream["Study"].set_unreadable(True)
    await _run(hass, freezer, 1)
    state = await _event(client, msg_id)
    assert state["offline"] == ["study"]
    assert state["rooms"] == {"room": {"count": None, "occupied": None}}


async def test_floor_without_rooms(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **{CONF_X: 2.0, CONF_Y: 1.0, CONF_HEADING: 90.0}),
        place("desk", "Desk", **{CONF_BOX: _box(2.0, 2.0, 3.0, 3.0)}),
    )
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    layout = await _event(client, msg_id)
    assert layout["rooms"] == []
    assert layout["places"][0]["room"] is None
    assert layout["sensors"][0]["rooms"] == []
    assert (await _event(client, msg_id))["rooms"] == {}

    await _run(hass, freezer, 1, mock_upstream, SEEN)
    person = (await _event(client, msg_id))["people"][0]
    assert person["room"] is None


async def test_positions_are_rounded_to_1_cm(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    await _run(hass, freezer, 1, mock_upstream, (0.51234, 1.37891))
    person = (await _event(client, msg_id))["people"][0]
    assert (person["x"], person["y"]) == (2.64, 2.38)


async def test_offline_sensors(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    mock_upstream["Study"].set_unreadable(True)
    await _run(hass, freezer, 1)
    assert (await _event(client, msg_id))["offline"] == ["study"]


async def test_gone_on_unload(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = _flat(hass)
    coordinator = await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert await _event(client, msg_id) == {"type": "gone"}
    assert coordinator._live == []

    # The subscription is over: unsubscribing finds nothing.
    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": msg_id}
    )
    result = await client.receive_json()
    assert not result["success"]
    assert result["error"]["code"] == "not_found"


async def test_not_found(
    hass: HomeAssistant, hass_ws_client, mock_upstream: FakeUpstream
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    other = MockConfigEntry(domain="other_domain")
    other.add_to_hass(hass)

    # Unknown, of another integration, and known but not loaded.
    for entry_id in ("nope", other.entry_id, entry.entry_id):
        await client.send_json_auto_id(
            {"type": "silly_walks/live", "entry_id": entry_id}
        )
        result = await client.receive_json()
        assert not result["success"]
        assert result["error"]["code"] == "not_found"


async def test_unauthorized_without_the_right_to_read(
    hass: HomeAssistant,
    hass_ws_client,
    hass_admin_user: MockUser,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    coordinator = await _setup(hass, entry)
    # No group: not an admin, and no entity may be read.
    hass_admin_user.groups = []
    hass_admin_user.invalidate_cache()
    client = await hass_ws_client(hass)

    await client.send_json_auto_id(
        {"type": "silly_walks/live", "entry_id": entry.entry_id}
    )
    result = await client.receive_json()
    assert not result["success"]
    assert result["error"]["code"] == "unauthorized"
    assert coordinator._live == []


async def test_allowed_for_a_read_only_user(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass, hass_read_only_access_token)
    msg_id = await _subscribe(client, entry.entry_id)
    assert (await _event(client, msg_id))["type"] == "layout"


async def test_without_a_registry_entry_only_admins(
    hass: HomeAssistant,
    hass_ws_client,
    hass_read_only_access_token: str,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    await _setup(hass, entry)
    er.async_get(hass).async_remove(FLOOR)
    await hass.async_block_till_done()

    reader = await hass_ws_client(hass, hass_read_only_access_token)
    await reader.send_json_auto_id(
        {"type": "silly_walks/live", "entry_id": entry.entry_id}
    )
    result = await reader.receive_json()
    assert not result["success"]
    assert result["error"]["code"] == "unauthorized"

    admin = await hass_ws_client(hass)
    await _subscribe(admin, entry.entry_id)


async def test_unsubscribe_and_close_empty_the_callbacks(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    entry = _flat(hass)
    coordinator: IntegrationCoordinator = await _setup(hass, entry)
    assert coordinator._live == []

    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    assert len(coordinator._live) == 1
    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": msg_id}
    )
    # The layout and the first state may still be ahead of the answer.
    while (msg := await client.receive_json())["type"] == "event":
        pass
    assert msg["success"]
    assert coordinator._live == []

    for _ in range(2):
        msg_id = await _subscribe(client, entry.entry_id)
        await _event(client, msg_id)
        await _event(client, msg_id)
    assert len(coordinator._live) == 2
    await client.close()
    await hass.async_block_till_done()
    assert coordinator._live == []

    # Steps go on without anyone listening.
    await _run(hass, freezer, 2, mock_upstream, SEEN)
    assert coordinator._live == []


async def test_no_entity_holds_a_coordinate_while_subscribed(
    hass: HomeAssistant,
    hass_ws_client,
    freezer: FrozenDateTimeFactory,
    mock_upstream: FakeUpstream,
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    entry = _flat(hass)
    await _setup(hass, entry)
    client = await hass_ws_client(hass)
    msg_id = await _subscribe(client, entry.entry_id)
    await _event(client, msg_id)
    await _event(client, msg_id)

    await _run(hass, freezer, 8, mock_upstream, SEEN)
    people = []
    for _ in range(8):
        people.extend((await _event(client, msg_id))["people"])
    # The card got the positions ...
    assert {(p["x"], p["y"]) for p in people} == {ON_PLAN}

    # ... and no entity did.
    # Every entity in Home Assistant, not only those of the floor.
    states = hass.states.async_all()
    assert hass.states.get(FLOOR).state == "on"
    dumped = json.dumps([state.as_dict() for state in states], default=str)
    for value in (*SEEN, *ON_PLAN):
        assert str(value) not in dumped
    for state in states:
        assert not {"x", "y", "position", "positions", "track", "tracks"} & set(
            state.attributes
        )
