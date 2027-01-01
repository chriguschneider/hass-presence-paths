"""Rooms, sensors and places come together in the model (ADR-0008).

The floor is invented: a study on the left and a bedroom on the right, each
4 x 4 m, with a sensor on the study's wall looking up the plan, so its
coordinates are the plan's.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_HEADING,
    CONF_ROOMS,
    CONF_SENSORS,
    DOMAIN,
    SUBENTRY_ROOM,
)
from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.geometry import Box, Sighting
from custom_components.silly_walks.engine.places import Reason
from custom_components.silly_walks.engine.rooms import RoomConfig, RoomReason
from custom_components.silly_walks.model import Room, build, is_inside, room_of

from .test_coordinator import AT_DESK, _desk, _desk_state, _occupy_desk, _run, _setup
from .test_model import _box, floor, place, room, sensor

STUDY = [_box(0.0, 0.0, 4.0, 4.0)]
BEDROOM = [_box(4.0, 0.0, 8.0, 4.0)]
UP = {CONF_HEADING: 90.0}


def _without_sensors(subentry: dict[str, Any]) -> dict[str, Any]:
    """A place as the forms of rooms will store it: no `sensors` key."""
    data = {k: v for k, v in subentry["data"].items() if k != CONF_SENSORS}
    return {**subentry, "data": data}


def _desk_place(**data: Any) -> dict[str, Any]:
    return place("desk", "Desk", **{CONF_BOX: _box(1.0, 2.0, 2.0, 3.0), **data})


def _bed_place(**data: Any) -> dict[str, Any]:
    return place("bed", "Bed", **{CONF_BOX: _box(5.0, 1.0, 7.0, 3.0), **data})


# ---------------------------------------------------------------- geometry


def test_a_place_across_an_l_shaped_room_is_inside() -> None:
    living = Room("living", "Living", (Box(0, 0, 4, 2), Box(0, 2, 2, 4)))
    assert is_inside(Box(1, 1, 2, 3), living)
    assert is_inside(Box(0, 0, 4, 2), living)
    assert not is_inside(Box(1, 1, 3, 3), living)
    assert not is_inside(Box(5, 5, 6, 6), living)


def test_room_of_takes_the_larger_part_and_the_first_on_a_tie() -> None:
    study = Room("study", "Study", (Box(0, 0, 4, 4),))
    bedroom = Room("bedroom", "Bedroom", (Box(4, 0, 8, 4),))
    rooms = (study, bedroom)
    assert room_of(Box(3, 1, 6, 2), rooms) is bedroom
    assert room_of(Box(2, 1, 5, 2), rooms) is study
    assert room_of(Box(3, 1, 5, 2), rooms) is study
    assert room_of(Box(3, 1, 5, 2), (bedroom, study)) is bedroom
    assert room_of(Box(9, 1, 10, 2), rooms) is None
    # Touching an edge is no overlap.
    assert room_of(Box(8, 1, 9, 2), rooms) is None
    assert room_of(Box(1, 1, 2, 2), ()) is None


def test_two_boxes_of_one_room_are_counted_once() -> None:
    twice = Room("a", "A", (Box(0, 0, 2, 2), Box(0, 0, 2, 2)))
    once = Room("b", "B", (Box(1, 0, 4, 2),))
    # `twice` covers 1 m2 of the box, `once` 2 m2: overlaps add nothing.
    assert room_of(Box(1, 0, 3, 1), (twice, once)) is once


# ------------------------------------------------------ floors before rooms


async def test_a_floor_without_rooms_is_as_before(hass: HomeAssistant) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP),
        sensor("hall", "Hall"),
        _desk_place(**{CONF_SENSORS: ["study", "hall"]}),
        _bed_place(**{CONF_SENSORS: ["hall"]}),
    )
    model = build(entry)

    assert model.config.rooms == ()
    assert all(not s.rooms for s in model.config.sensors.values())
    desk, bed = model.config.places
    assert (desk.sensors, desk.room) == (frozenset({"study", "hall"}), None)
    assert (bed.sensors, bed.room) == (frozenset({"hall"}), None)
    assert model.rooms_without_sensor == {}
    assert model.outside_rooms == {}
    assert model.without_sensor == {}


async def test_the_first_room_changes_no_sensor_and_no_sighting(
    hass: HomeAssistant,
) -> None:
    subentries = (
        sensor("study", "Study", **UP),
        sensor("hall", "Hall", **UP),
        _desk_place(**{CONF_SENSORS: ["study"]}),
        _bed_place(**{CONF_SENSORS: ["hall"]}),
    )
    before = build(floor(hass, *subentries))
    after = build(floor(hass, *subentries, room("study-room", "Study", STUDY)))

    assert after.config.sensors == before.config.sensors
    desk, bed = after.config.places
    assert desk == replace(before.config.places[0], room="study-room")
    assert bed == before.config.places[1]
    assert after.config.rooms == (
        RoomConfig(
            "study-room", (Box(0, 0, 4, 4),), sensors=frozenset({"study", "hall"})
        ),
    )
    # The bed lies in no room of a floor that has one.
    assert after.outside_rooms == {"bed": "Bed"}

    plain, with_room = Engine(before.config), Engine(after.config)
    for now in range(120):
        x = 1.5 if now < 40 else (6.0 if now < 80 else 9.0)
        seen = [Sighting("study", x, 2.5), Sighting("hall", x, 2.5)]
        a = plain.step(float(now), seen)
        b = with_room.step(float(now), seen)
        assert a.places == b.places
        assert a.floor == b.floor
        assert [(t.x, t.y) for t in a.tracks] == [(t.x, t.y) for t in b.tracks]


# ------------------------------------------------- which sensors cover what


async def test_a_sensor_that_names_the_room_alone_covers_its_places(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"]}),
        sensor("hall", "Hall"),
        _desk_place(**{CONF_SENSORS: ["hall"]}),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    model = build(entry)

    (desk,) = model.config.places
    assert desk.room == "study-room"
    assert desk.sensors == frozenset({"study"})
    assert model.config.sensors["study"].rooms == frozenset({"study-room"})
    rooms = {r.id: r.sensors for r in model.config.rooms}
    # The hall names no room, so it sees the bedroom that nobody names.
    assert rooms == {
        "study-room": frozenset({"study"}),
        "bedroom": frozenset({"hall"}),
    }


async def test_places_across_rooms_outside_rooms_and_without_stored_sensors(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"]}),
        sensor("bed-wall", "Bed wall", **{CONF_ROOMS: ["bedroom"]}),
        # Mostly in the bedroom.
        place("sofa", "Sofa", **{CONF_BOX: _box(3.0, 1.0, 6.0, 2.0)}),
        # Outside every room, with stored sensors.
        place(
            "balcony",
            "Balcony",
            **{CONF_BOX: _box(9.0, 0.0, 10.0, 1.0), CONF_SENSORS: ["study"]},
        ),
        # Outside every room, without stored sensors.
        _without_sensors(
            place("shed", "Shed", **{CONF_BOX: _box(9.0, 2.0, 10.0, 3.0)})
        ),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    model = build(entry)

    places = {p.id: p for p in model.config.places}
    assert places["sofa"].room == "bedroom"
    assert places["sofa"].sensors == frozenset({"bed-wall"})
    # Balcony and shed lie more than 0.5 m from every room: a sensor with rooms
    # drops what it sees there, so they are unknown (amendment of 2027-01-01).
    assert places["balcony"].room is None
    assert places["balcony"].sensors == frozenset({"balcony"})
    assert places["shed"].room is None
    assert places["shed"].sensors == frozenset({"shed"})
    assert model.outside_rooms == {}
    assert model.without_sensor == {"balcony": "Balcony", "shed": "Shed"}
    assert model.not_seen == {"balcony": "Balcony", "shed": "Shed"}
    assert model.offline == frozenset({"balcony", "shed"})


async def test_a_place_without_stored_sensors_gets_the_sensors_of_its_room(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP),
        sensor("bed-wall", "Bed wall", **{CONF_ROOMS: ["bedroom"]}),
        _without_sensors(_desk_place()),
        _without_sensors(_bed_place()),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    places = {p.id: p for p in build(entry).config.places}
    # Nobody names the study: the sensors without rooms see it.
    assert places["desk"].sensors == frozenset({"study"})
    assert places["bed"].sensors == frozenset({"bed-wall"})


async def test_unreadable_and_removed_rooms_of_a_sensor_are_left_out(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("a", "A", **{CONF_ROOMS: ["gone", 5, None, "study-room"]}),
        sensor("b", "B", **{CONF_ROOMS: "study-room"}),
        sensor("c", "C", **{CONF_ROOMS: ["gone"]}),
        sensor("d", "D", **{CONF_ROOMS: []}),
        room("study-room", "Study", STUDY),
        room("broken", "Broken", []),
    )
    sensors = build(entry).config.sensors
    assert sensors["a"].rooms == frozenset({"study-room"})
    assert sensors["b"].rooms == frozenset()
    assert sensors["c"].rooms == frozenset()
    assert sensors["d"].rooms == frozenset()


# ---------------------------------------------------------- removing rooms


async def test_removing_rooms(hass: HomeAssistant) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"]}),
        sensor("hall", "Hall", **{CONF_ROOMS: ["bedroom"]}),
        # Mostly in the study, partly in the bedroom.
        place("sofa", "Sofa", **{CONF_BOX: _box(2.0, 1.0, 5.0, 2.0)}),
        _desk_place(),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    model = build(entry)
    places = {p.id: p for p in model.config.places}
    assert (places["sofa"].room, places["desk"].room) == ("study-room", "study-room")

    # The study goes: the sofa goes to the bedroom, the desk to no room, and
    # the study sensor, which named only the study, sees everywhere again.
    hass.config_entries.async_remove_subentry(entry, "study-room")
    model = build(entry)
    places = {p.id: p for p in model.config.places}
    assert places["sofa"].room == "bedroom"
    # Up to 2 m of the sofa now lie in no room, beyond the 0.5 m the hall may
    # see around the bedroom (amendment of 2027-01-01).
    assert places["sofa"].sensors == frozenset({"sofa"})
    assert model.not_seen == {"sofa": "Sofa"}
    assert places["desk"].room is None
    assert places["desk"].sensors == frozenset({"study"})
    assert model.outside_rooms == {"desk": "Desk"}
    assert model.config.sensors["study"].rooms == frozenset()
    assert model.config.sensors["hall"].rooms == frozenset({"bedroom"})

    # The last room goes: no repair, everything as without rooms.
    hass.config_entries.async_remove_subentry(entry, "bedroom")
    model = build(entry)
    assert model.outside_rooms == {}
    assert model.rooms_without_sensor == {}
    assert model.config.rooms == ()
    assert all(not s.rooms for s in model.config.sensors.values())
    assert all(p.room is None for p in model.config.places)


# ------------------------------------------------------ unknown, not empty


async def test_a_room_and_a_place_that_no_sensor_covers_stay_unknown(
    hass: HomeAssistant,
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"]}),
        _without_sensors(_bed_place()),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    model = build(entry)

    assert model.rooms_without_sensor == {"bedroom": "Bedroom"}
    (bed,) = model.config.places
    assert bed.room == "bedroom"
    assert model.without_sensor == {"bed": "Bed"}
    assert bed.sensors & model.offline

    engine = Engine(model.config)
    for now in range(0, 3600, 10):
        state = engine.step(float(now), (), home=0, offline=model.offline)
    assert state.places["bed"].count is None
    assert state.places["bed"].reason is Reason.UNKNOWN
    assert state.rooms["bedroom"].count is None
    assert state.rooms["bedroom"].reason is RoomReason.UNKNOWN
    assert state.rooms["study-room"].occupied is False


async def test_a_place_on_a_floor_without_any_sensor_stays_unknown(
    hass: HomeAssistant,
) -> None:
    model = build(floor(hass, _without_sensors(_desk_place())))
    (desk,) = model.config.places
    assert desk.sensors
    assert desk.sensors <= model.offline
    assert model.without_sensor == {"desk": "Desk"}

    engine = Engine(model.config)
    for now in range(0, 3600, 10):
        state = engine.step(float(now), (), home=0, offline=model.offline)
    assert state.places["desk"].reason is Reason.UNKNOWN


# ----------------------------------------------------------------- repairs


def _issue(hass: HomeAssistant, entry, subentry_id: str, kind: str):
    return ir.async_get(hass).async_get_issue(
        DOMAIN, f"{entry.entry_id}_{subentry_id}_{kind}"
    )


def _room_subentry(subentry_id: str, title: str, boxes: Any) -> ConfigSubentry:
    raw = room(subentry_id, title, boxes)
    return ConfigSubentry(
        data=raw["data"],
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_ROOM,
        title=title,
        unique_id=None,
    )


async def test_repairs_come_and_go_with_their_cause(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"]}),
        _without_sensors(_bed_place()),
        place("shed", "Shed", **{CONF_BOX: _box(9.0, 2.0, 10.0, 3.0)}),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    await _setup(hass, entry)
    assert entry.state is ConfigEntryState.LOADED

    issue = _issue(hass, entry, "bedroom", "without_sensor")
    assert issue is not None
    assert issue.translation_key == "room_without_sensor"
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_placeholders == {"room": "Bedroom", "floor": "Top floor"}
    # The bed is unknown too, but its room's repair already says what to do.
    # The shed lies far from the study, the only room its sensor names.
    assert entry.runtime_data.model.without_sensor == {"bed": "Bed", "shed": "Shed"}
    assert _issue(hass, entry, "bed", "without_sensor") is None
    assert _issue(hass, entry, "shed", "outside_rooms") is None
    assert _issue(hass, entry, "shed", "without_sensor") is None
    issue = _issue(hass, entry, "shed", "not_seen")
    assert issue is not None
    assert issue.translation_key == "place_not_seen"
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_placeholders == {"place": "Shed", "floor": "Top floor"}

    # The study sensor sees the bedroom too: both repairs of it are gone.
    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries["study"],
        data={
            **entry.subentries["study"].data,
            CONF_ROOMS: ["study-room", "bedroom"],
        },
    )
    await hass.async_block_till_done()
    assert _issue(hass, entry, "bedroom", "without_sensor") is None
    assert _issue(hass, entry, "bed", "without_sensor") is None
    assert entry.runtime_data.model.without_sensor == {"shed": "Shed"}

    # A room drawn around the shed ends its repair.
    hass.config_entries.async_add_subentry(
        entry, _room_subentry("garden", "Garden", [_box(8.0, 0.0, 11.0, 4.0)])
    )
    await hass.async_block_till_done()
    assert _issue(hass, entry, "shed", "not_seen") is None
    assert _issue(hass, entry, "shed", "outside_rooms") is None
    # Nobody names the garden, and every sensor names a room.
    issue = _issue(hass, entry, "garden", "without_sensor")
    assert issue is not None
    assert issue.translation_key == "room_without_sensor"

    # Without rooms there is no room repair; the shed keeps its sensor.
    for room_id in ("garden", "bedroom", "study-room"):
        hass.config_entries.async_remove_subentry(entry, room_id)
        await hass.async_block_till_done()
    assert not [
        issue_id
        for domain, issue_id in ir.async_get(hass).issues
        if domain == DOMAIN and issue_id.startswith(entry.entry_id)
    ]

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()


async def test_a_place_in_a_seen_room_without_a_sensor_gets_the_place_repair(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = floor(
        hass,
        sensor("hall", "Hall"),
        _desk_place(**{CONF_SENSORS: ["gone"]}),
        room("study-room", "Study", STUDY),
    )
    await _setup(hass, entry)
    assert _issue(hass, entry, "study-room", "without_sensor") is None
    issue = _issue(hass, entry, "desk", "without_sensor")
    assert issue is not None
    assert issue.translation_key == "place_without_sensor"
    assert issue.translation_placeholders == {"place": "Desk", "floor": "Top floor"}

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()


# ------------------------------------------ a room rewrites no other subentry


def _stored(entry) -> dict[str, Any]:
    return {
        sid: (s.subentry_type, s.title, s.unique_id, dict(s.data))
        for sid, s in entry.subentries.items()
        if s.subentry_type != SUBENTRY_ROOM
    }


async def test_a_room_rewrites_nothing_else_and_keeps_the_place_occupied(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream
) -> None:
    entry = floor(hass, sensor("study", "Study", **UP), _desk())
    coordinator = await _setup(hass, entry)
    await _occupy_desk(hass, freezer, mock_upstream)
    assert _desk_state(coordinator)["occupied"] is True
    before = _stored(entry)

    hass.config_entries.async_add_subentry(
        entry, _room_subentry("study-room", "Study", STUDY)
    )
    await hass.async_block_till_done()
    assert _stored(entry) == before
    (desk,) = entry.runtime_data.model.config.places
    assert desk.room == "study-room"
    coordinator = entry.runtime_data.coordinator
    await _run(hass, freezer, 5)
    assert _desk_state(coordinator)["occupied"] is True
    assert _desk_state(coordinator)["count"] == 1

    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries["study-room"],
        title="Office",
        data={"boxes": [_box(0.0, 0.0, 3.0, 4.0)]},
    )
    await hass.async_block_till_done()
    assert _stored(entry) == before
    coordinator = entry.runtime_data.coordinator
    await _run(hass, freezer, 5)
    assert _desk_state(coordinator)["count"] == 1

    hass.config_entries.async_remove_subentry(entry, "study-room")
    await hass.async_block_till_done()
    assert _stored(entry) == before
    coordinator = entry.runtime_data.coordinator
    await _run(hass, freezer, 5)
    assert _desk_state(coordinator)["occupied"] is True
    assert _desk_state(coordinator)["count"] == 1
    assert _desk_state(coordinator)["reason"] == "held"
    # AT_DESK is where Alex sat; the place is the one from before rooms.
    assert entry.runtime_data.model.config.places[0].box.contains(AT_DESK)

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
