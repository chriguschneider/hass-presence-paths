"""A floor's entry and its subentries become the engine's FloorConfig."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from homeassistant.const import CONF_HOST, CONF_NAME
from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_BOXES,
    CONF_CAPACITY,
    CONF_DX,
    CONF_DY,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_RELEASE_DELAY_S,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    SUBENTRY_PLACE,
    SUBENTRY_ROOM,
    SUBENTRY_SENSOR,
)
from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.floor import FloorConfig
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor
from custom_components.silly_walks.engine.places import PlaceConfig, Reason
from custom_components.silly_walks.engine.rooms import RoomConfig
from custom_components.silly_walks.model import Invalid, Room, build


def _box(x_from: float, y_from: float, x_to: float, y_to: float) -> dict[str, float]:
    return {CONF_X_FROM: x_from, CONF_Y_FROM: y_from, CONF_X_TO: x_to, CONF_Y_TO: y_to}


def sensor(subentry_id: str, title: str, **data: Any) -> dict[str, Any]:
    return {
        "data": {
            CONF_HOST: "192.0.2.10",  # TEST-NET-1, RFC 5737
            CONF_X: 0.0,
            CONF_Y: 0.0,
            CONF_HEADING: 0.0,
            CONF_DX: 0.0,
            CONF_DY: 0.0,
            CONF_IGNORE: [],
            **data,
        },
        "subentry_id": subentry_id,
        "subentry_type": SUBENTRY_SENSOR,
        "title": title,
        "unique_id": f"shellypresence-{subentry_id}",
    }


def place(subentry_id: str, title: str, **data: Any) -> dict[str, Any]:
    return {
        "data": {
            CONF_BOX: _box(0.0, 0.0, 1.0, 1.0),
            CONF_CAPACITY: 1,
            CONF_SENSORS: ["study"],
            CONF_WITNESSES: [],
            CONF_EXIT_AFTER_S: 900.0,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
            **data,
        },
        "subentry_id": subentry_id,
        "subentry_type": SUBENTRY_PLACE,
        "title": title,
        "unique_id": None,
    }


def room(subentry_id: str, title: str, boxes: Any) -> dict[str, Any]:
    return {
        "data": {CONF_BOXES: boxes},
        "subentry_id": subentry_id,
        "subentry_type": SUBENTRY_ROOM,
        "title": title,
        "unique_id": None,
    }


def floor(hass: HomeAssistant, *subentries: dict[str, Any], **data) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Top floor",
        data={CONF_NAME: "Top floor", **data},
        subentries_data=list(subentries),
    )
    entry.add_to_hass(hass)
    return entry


async def test_two_sensors_three_places(hass: HomeAssistant) -> None:
    entry = floor(
        hass,
        sensor(
            "study",
            "Study ceiling",
            **{
                CONF_X: 1.5,
                CONF_Y: 2.0,
                CONF_HEADING: 90.0,
                CONF_DX: 0.1,
                CONF_IGNORE: [_box(3.0, 0.0, 4.0, 1.0)],
            },
        ),
        sensor("hall", "Hall wall", **{CONF_X: 6.0, CONF_Y: 0.0, CONF_HEADING: 180.0}),
        place(
            "bed",
            "Bed",
            **{
                CONF_BOX: _box(0.5, 3.0, 2.5, 5.0),
                CONF_CAPACITY: 2,
                CONF_EXIT_AFTER_S: 43200.0,
                CONF_RELEASE_DELAY_S: 30.0,
            },
        ),
        place(
            "desk",
            "Desk",
            **{
                CONF_BOX: _box(3.0, 2.0, 4.0, 3.0),
                CONF_SENSORS: ["study", "hall"],
                CONF_WITNESSES: ["binary_sensor.pc_in_use"],
                CONF_ENTER_S: 15,
                CONF_ENTER_WINDOW_S: 30,
            },
        ),
        place(
            "shower",
            "Shower",
            **{
                CONF_BOX: _box(5.0, 0.5, 6.0, 1.5),
                CONF_SENSORS: ["hall"],
                CONF_WITNESSES: ["binary_sensor.steam", "switch.fan"],
                CONF_EXIT_AFTER_S: 300.0,
            },
        ),
        **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
    )

    model = build(entry)

    assert model.config == FloorConfig(
        box=Box(0.0, 0.0, 8.0, 6.0),
        sensors={
            "study": Sensor(Pose(1.5, 2.0, 90.0, 0.1, 0.0), (Box(3.0, 0.0, 4.0, 1.0),)),
            "hall": Sensor(Pose(6.0, 0.0, 180.0)),
        },
        places=(
            PlaceConfig(
                id="bed",
                box=Box(0.5, 3.0, 2.5, 5.0),
                exit_after_s=43200.0,
                capacity=2,
                release_delay_s=30.0,
                sensors=frozenset({"study"}),
            ),
            PlaceConfig(
                id="desk",
                box=Box(3.0, 2.0, 4.0, 3.0),
                exit_after_s=900.0,
                enter_s=15,
                enter_window_s=30,
                sensors=frozenset({"study", "hall"}),
            ),
            PlaceConfig(
                id="shower",
                box=Box(5.0, 0.5, 6.0, 1.5),
                exit_after_s=300.0,
                sensors=frozenset({"hall"}),
            ),
        ),
    )
    assert model.names == {"bed": "Bed", "desk": "Desk", "shower": "Shower"}
    assert model.witnesses == {
        "bed": (),
        "desk": ("binary_sensor.pc_in_use",),
        "shower": ("binary_sensor.steam", "switch.fan"),
    }
    assert model.offline == frozenset()
    assert model.without_sensor == {}
    assert model.invalid == ()


async def test_floor_without_box(hass: HomeAssistant) -> None:
    model = build(floor(hass, sensor("study", "Study")))
    assert model.config.box is None
    assert model.config.places == ()


async def test_renaming_a_place_keeps_its_id(hass: HomeAssistant) -> None:
    entry = floor(hass, sensor("study", "Study"), place("desk", "Desk"))
    before = build(entry).config

    subentry = entry.subentries["desk"]
    hass.config_entries.async_update_subentry(entry, subentry, title="Writing desk")
    model = build(entry)

    assert model.config == before
    assert model.names == {"desk": "Writing desk"}


async def test_removed_sensor_is_dropped_while_another_covers_the_place(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("hall", "Hall"),
        place("desk", "Desk", **{CONF_SENSORS: ["study", "hall"]}),
    )
    model = build(entry)
    (desk,) = model.config.places
    assert desk.sensors == frozenset({"hall"})
    assert model.without_sensor == {}
    assert model.offline == frozenset()


async def test_place_without_sensor_stays_unknown(hass: HomeAssistant) -> None:
    entry = floor(hass, sensor("hall", "Hall"), place("desk", "Desk"))
    model = build(entry)

    (desk,) = model.config.places
    # Not covered by every sensor: the removed one is kept and is offline.
    assert desk.sensors == frozenset({"study"})
    assert model.offline == frozenset({"study"})
    assert model.without_sensor == {"desk": "Desk"}

    engine = Engine(model.config)
    for now in range(0, 3600, 60):
        state = engine.step(float(now), (), home=0, offline=model.offline)
    assert state.places["desk"].count is None
    assert state.places["desk"].reason is Reason.UNKNOWN


async def test_invalid_subentries_are_reported_by_name(hass: HomeAssistant) -> None:
    entry = floor(
        hass,
        sensor("study", "Study"),
        {**sensor("hall", "Hall"), "data": {CONF_HOST: "192.0.2.11"}},
        place("shower", "Shower", **{CONF_EXIT_AFTER_S: 0.0}),
        place("bed", "Bed", **{CONF_SENSORS: "study"}),
        place("desk", "Desk"),
    )
    model = build(entry)

    assert list(model.config.sensors) == ["study"]
    assert [p.id for p in model.config.places] == ["desk"]
    assert [(i.subentry_id, i.name) for i in model.invalid] == [
        ("hall", "Hall"),
        ("shower", "Shower"),
        ("bed", "Bed"),
    ]
    assert model.invalid[0] == Invalid("hall", "Hall", f"missing {CONF_X}")


async def test_rooms_are_in_the_model_and_in_the_engine_config(
    hass: HomeAssistant,
) -> None:
    plain = build(floor(hass, sensor("study", "Study"), place("desk", "Desk")))
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Other floor",
        data={CONF_NAME: "Other floor"},
        subentries_data=[
            sensor("study", "Study"),
            place("desk", "Desk"),
            room(
                "living",
                "Living room",
                [_box(0.0, 0.0, 4.0, 3.0), _box(4.0, 0.0, 5.0, 1.5)],
            ),
        ],
    )
    entry.add_to_hass(hass)
    model = build(entry)

    assert model.rooms == (
        Room(
            "living",
            "Living room",
            (Box(0.0, 0.0, 4.0, 3.0), Box(4.0, 0.0, 5.0, 1.5)),
        ),
    )
    assert model.config.rooms == (
        RoomConfig(
            "living",
            (Box(0.0, 0.0, 4.0, 3.0), Box(4.0, 0.0, 5.0, 1.5)),
            sensors=frozenset({"study"}),
        ),
    )
    (desk,) = model.config.places
    assert desk == replace(plain.config.places[0], room="living")
    assert model.config.sensors == plain.config.sensors
    assert model.names == plain.names
    assert model.invalid == ()
    assert plain.rooms == ()


async def test_a_broken_room_is_invalid_not_dropped_silently(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        room("none", "No boxes", []),
        room("missing", "Missing key", None),
        {**room("bad", "Bad box", [{CONF_X_FROM: 1.0}])},
        room("ok", "Study", [_box(0.0, 0.0, 1.0, 1.0)]),
    )
    model = build(entry)

    assert [r.id for r in model.rooms] == ["ok"]
    assert [(i.subentry_id, i.name) for i in model.invalid] == [
        ("none", "No boxes"),
        ("missing", "Missing key"),
        ("bad", "Bad box"),
    ]
    assert model.invalid[0].error == "no box"
