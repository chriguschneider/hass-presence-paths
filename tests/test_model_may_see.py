"""A place that no sensor may see is unknown, never empty (ADR-0008,
amendment of 2027-01-01; issue #109).

The floor of `test_model_rooms.py`: a study on the left and a bedroom on the
right, each 4 x 4 m, with the study's sensor on its wall looking up the plan,
so its coordinates are the plan's. Alex is invented.
"""

from __future__ import annotations

from itertools import permutations
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir

from custom_components.silly_walks.const import (
    CONF_BOX,
    CONF_ROOMS,
    CONF_SENSORS,
    DOMAIN,
)
from custom_components.silly_walks.engine import Engine
from custom_components.silly_walks.engine.geometry import Box, Pose, Sensor, Sighting
from custom_components.silly_walks.engine.places import Reason
from custom_components.silly_walks.model import FloorModel, Room, build, may_see

from .test_coordinator import _setup
from .test_model import _box, floor, place, room, sensor
from .test_model_rooms import BEDROOM, STUDY, UP, _without_sensors

STUDY_ROOM = Room("study-room", "Study", (Box(0, 0, 4, 4),))
BEDROOM_ROOM = Room("bedroom", "Bedroom", (Box(4, 0, 8, 4),))
ROOMS = (STUDY_ROOM, BEDROOM_ROOM)


def _sees(*rooms: str) -> Sensor:
    return Sensor(Pose(0.0, 0.0, 90.0), rooms=frozenset(rooms))


def _study(**data: Any) -> dict[str, Any]:
    return sensor("study", "Study", **UP, **{CONF_ROOMS: ["study-room"], **data})


def _places(model: FloorModel) -> dict[str, Any]:
    return {p.id: p for p in model.config.places}


# ------------------------------------------------------------------ may_see


def test_a_sensor_without_rooms_may_see_every_place() -> None:
    assert may_see(_sees(), Box(20, 20, 21, 21), ROOMS)
    assert may_see(_sees(), Box(5, 1, 6, 2), ROOMS)


def test_a_place_in_a_room_needs_a_sensor_that_names_it() -> None:
    assert may_see(_sees("study-room"), Box(1, 1, 2, 2), ROOMS)
    assert not may_see(_sees("study-room"), Box(5, 1, 6, 2), ROOMS)
    assert may_see(_sees("study-room", "bedroom"), Box(5, 1, 6, 2), ROOMS)


def test_a_place_beside_a_room_is_seen_up_to_the_margin() -> None:
    study = _sees("study-room")
    # 0.2 m beside the study: 0.3 m deep is seen, 1 m deep is not.
    assert may_see(study, Box(0, 4.2, 1, 4.5), ROOMS)
    assert not may_see(study, Box(0, 4.2, 1, 5.2), ROOMS)
    # Touching, exactly 0.5 m deep: the far side is exactly at the margin.
    assert may_see(study, Box(0, 4, 1, 4.5), ROOMS)
    assert not may_see(study, Box(0, 4, 1, 4.51), ROOMS)
    # Beyond a corner the distance is diagonal: 0.4 x 0.4 m is 0.57 m.
    assert not may_see(study, Box(-0.4, -0.4, 0, 0), ROOMS)
    assert may_see(study, Box(-0.3, -0.3, 0, 0), ROOMS)
    # A sensor that names only the bedroom does not see beside the study.
    assert not may_see(_sees("bedroom"), Box(0, 4.2, 1, 4.5), ROOMS)


def test_a_part_in_another_room_does_not_matter() -> None:
    study = _sees("study-room")
    # Mostly in the study, 0.8 m into the bedroom: the study decides.
    assert may_see(study, Box(3, 1, 4.8, 2), ROOMS)
    # Mostly in the study, 0.3 m out of every room: seen; 0.8 m: not.
    assert may_see(study, Box(1, 3, 2, 4.3), ROOMS)
    assert not may_see(study, Box(1, 3, 2, 4.8), ROOMS)


def test_a_gap_between_two_rooms_is_seen_by_a_sensor_of_both() -> None:
    left = Room("left", "Left", (Box(0, 0, 4, 4),))
    right = Room("right", "Right", (Box(4.8, 0, 8.8, 4),))
    rooms = (left, right)
    gap = Box(4, 0, 4.8, 1)
    assert may_see(_sees("left", "right"), gap, rooms)
    assert not may_see(_sees("left"), gap, rooms)
    assert not may_see(_sees("right"), gap, rooms)


def test_a_room_of_two_boxes_and_a_degenerate_place() -> None:
    l_shape = Room("living", "Living", (Box(0, 0, 4, 2), Box(0, 2, 2, 4)))
    living = _sees("living")
    # The inner corner of the L: 0.4 m beside both boxes, 0.57 m from the
    # corner, but within the margin of one box at every corner of each piece.
    assert may_see(living, Box(2, 2, 2.4, 2.4), (l_shape,))
    assert not may_see(living, Box(2, 2, 3, 3), (l_shape,))
    # A place without area: a line or a point.
    assert may_see(living, Box(4.3, 1, 4.3, 1), (l_shape,))
    assert not may_see(living, Box(4.6, 1, 4.6, 1), (l_shape,))
    assert may_see(living, Box(1, 1, 1, 1), (l_shape,))


# ---------------------------------------------- a place beside the study


def _nook(y_to: float) -> dict[str, Any]:
    return place(
        "nook", "Nook", **{CONF_BOX: _box(0.0, 4.0, 1.0, y_to), CONF_SENSORS: ["study"]}
    )


async def test_a_place_beside_the_study_that_the_sensor_may_not_see(
    hass: HomeAssistant,
) -> None:
    model = build(
        floor(
            hass,
            _study(),
            _nook(5.0),
            room("study-room", "Study", STUDY),
            room("bedroom", "Bedroom", BEDROOM),
        )
    )
    (nook,) = model.config.places
    assert nook.room is None
    assert nook.sensors == frozenset({"nook"})
    assert "study" not in model.offline
    assert model.offline == frozenset({"nook"})
    assert model.not_seen == {"nook": "Nook"}
    assert model.without_sensor == {"nook": "Nook"}
    assert model.outside_rooms == {}

    # Alex stands at the far side of the nook for an hour; the sensor is
    # online and sees Alex, but the room rule drops it there.
    engine = Engine(model.config)
    for now in range(3600):
        state = engine.step(
            float(now), [Sighting("study", 0.5, 4.8)], offline=model.offline
        )
        assert state.places["nook"].occupied is not False
    assert state.places["nook"].count is None
    assert state.places["nook"].reason is Reason.UNKNOWN


async def test_a_shallow_place_touching_the_study_is_covered(
    hass: HomeAssistant,
) -> None:
    model = build(
        floor(
            hass,
            _study(),
            _nook(4.3),
            room("study-room", "Study", STUDY),
            room("bedroom", "Bedroom", BEDROOM),
        )
    )
    (nook,) = model.config.places
    assert nook.sensors == frozenset({"study"})
    assert model.offline == frozenset()
    assert model.without_sensor == {}
    assert model.not_seen == {}
    assert model.outside_rooms == {"nook": "Nook"}

    engine = Engine(model.config)
    for now in range(30):
        state = engine.step(
            float(now), [Sighting("study", 0.5, 4.2)], offline=model.offline
        )
    assert state.places["nook"].occupied is True


async def test_a_gap_between_two_rooms(hass: HomeAssistant) -> None:
    rooms = (
        room("left", "Left", [_box(0.0, 0.0, 4.0, 4.0)]),
        room("right", "Right", [_box(4.8, 0.0, 8.8, 4.0)]),
    )
    gap = place(
        "gap", "Gap", **{CONF_BOX: _box(4.0, 0.0, 4.8, 1.0), CONF_SENSORS: ["a", "b"]}
    )
    both = build(
        floor(
            hass,
            sensor("a", "A", **{CONF_ROOMS: ["left", "right"]}),
            sensor("b", "B", **{CONF_ROOMS: ["right"]}),
            gap,
            *rooms,
        )
    )
    assert _places(both)["gap"].sensors == frozenset({"a"})
    assert both.without_sensor == {}

    each = build(
        floor(
            hass,
            sensor("a", "A", **{CONF_ROOMS: ["left"]}),
            sensor("b", "B", **{CONF_ROOMS: ["right"]}),
            gap,
            *rooms,
        )
    )
    assert _places(each)["gap"].sensors == frozenset({"gap"})
    assert each.offline == frozenset({"gap"})
    assert each.not_seen == {"gap": "Gap"}


async def test_an_old_place_in_a_room_that_no_sensor_names(
    hass: HomeAssistant,
) -> None:
    rooms = (room("study-room", "Study", STUDY), room("bedroom", "Bedroom", BEDROOM))
    bed_box = {CONF_BOX: _box(5.0, 1.0, 7.0, 3.0)}

    model = build(
        floor(
            hass,
            _study(),
            sensor("hall", "Hall"),
            place("bed", "Bed", **bed_box, **{CONF_SENSORS: ["study"]}),
            *rooms,
        )
    )
    (bed,) = model.config.places
    assert bed.room == "bedroom"
    assert bed.sensors == frozenset({"bed"})
    assert model.offline == frozenset({"bed"})
    assert model.without_sensor == {"bed": "Bed"}
    assert model.not_seen == {}
    # The hall sees the bedroom, so the room has a sensor.
    assert model.rooms_without_sensor == {}

    model = build(
        floor(
            hass,
            _study(),
            sensor("hall", "Hall"),
            place("bed", "Bed", **bed_box, **{CONF_SENSORS: ["study", "hall"]}),
            *rooms,
        )
    )
    assert _places(model)["bed"].sensors == frozenset({"hall"})
    assert model.without_sensor == {}

    model = build(
        floor(
            hass,
            _study(),
            sensor("hall", "Hall"),
            sensor("bed-wall", "Bed wall", **{CONF_ROOMS: ["bedroom"]}),
            place("bed", "Bed", **bed_box, **{CONF_SENSORS: ["study"]}),
            *rooms,
        )
    )
    assert _places(model)["bed"].sensors == frozenset({"bed-wall"})
    assert model.without_sensor == {}
    assert model.offline == frozenset()


async def test_a_place_that_reaches_out_of_the_study(hass: HomeAssistant) -> None:
    def build_with(box: dict[str, float]) -> FloorModel:
        return build(
            floor(
                hass,
                _study(),
                place("sofa", "Sofa", **{CONF_BOX: box, CONF_SENSORS: ["study"]}),
                room("study-room", "Study", STUDY),
                room("bedroom", "Bedroom", BEDROOM),
            )
        )

    model = build_with(_box(1.0, 3.0, 2.0, 4.3))
    assert _places(model)["sofa"].sensors == frozenset({"study"})
    assert model.outside_rooms == {}

    model = build_with(_box(1.0, 3.0, 2.0, 4.8))
    assert _places(model)["sofa"].room == "study-room"
    assert _places(model)["sofa"].sensors == frozenset({"sofa"})
    assert model.not_seen == {"sofa": "Sofa"}

    model = build_with(_box(3.0, 1.0, 4.8, 2.0))
    assert _places(model)["sofa"].room == "study-room"
    assert _places(model)["sofa"].sensors == frozenset({"study"})
    assert model.without_sensor == {}


async def test_a_place_without_stored_sensors_outside_every_room(
    hass: HomeAssistant,
) -> None:
    shed = _without_sensors(place("shed", "Shed", **{CONF_BOX: _box(9, 0, 10, 1)}))
    rooms = (room("study-room", "Study", STUDY), room("bedroom", "Bedroom", BEDROOM))

    model = build(floor(hass, _study(), sensor("hall", "Hall"), shed, *rooms))
    assert _places(model)["shed"].sensors == frozenset({"hall"})
    assert model.outside_rooms == {"shed": "Shed"}

    model = build(floor(hass, _study(), shed, *rooms))
    assert _places(model)["shed"].sensors == frozenset({"shed"})
    assert model.offline == frozenset({"shed"})
    assert model.not_seen == {"shed": "Shed"}
    assert model.outside_rooms == {}


# ------------------------------------------- converting a floor step by step


def _covered_or_unknown(model: FloorModel) -> None:
    sensors = model.config.sensors
    for p in model.config.places:
        if p.sensors == frozenset({p.id}):
            assert p.id in model.offline
            assert p.id in model.without_sensor
            continue
        assert p.sensors <= sensors.keys(), p.id
        assert all(may_see(sensors[s], p.box, model.rooms) for s in p.sensors), p.id
        assert not p.sensors & model.offline


async def test_converting_a_floor_in_every_order(hass: HomeAssistant) -> None:
    places = (
        place(
            "desk",
            "Desk",
            **{CONF_BOX: _box(1.0, 2.0, 2.0, 3.0), CONF_SENSORS: ["study", "bed-wall"]},
        ),
        place(
            "bed",
            "Bed",
            **{CONF_BOX: _box(5.0, 1.0, 7.0, 3.0), CONF_SENSORS: ["bed-wall"]},
        ),
    )
    steps = {
        "study-room": ("room", room("study-room", "Study", STUDY)),
        "bedroom": ("room", room("bedroom", "Bedroom", BEDROOM)),
        "study": ("sensor", "study-room"),
        "bed-wall": ("sensor", "bedroom"),
    }
    orders = [
        order
        for order in permutations(steps)
        if order.index("study") > order.index("study-room")
        and order.index("bed-wall") > order.index("bedroom")
    ]
    assert len(orders) == 6
    for order in orders:
        rooms: list[dict[str, Any]] = []
        named: dict[str, list[str]] = {"study": [], "bed-wall": []}
        for name in order:
            kind, value = steps[name]
            if kind == "room":
                rooms.append(value)
            else:
                named[name] = [value]
            model = build(
                floor(
                    hass,
                    sensor("study", "Study", **UP, **{CONF_ROOMS: named["study"]}),
                    sensor("bed-wall", "Bed wall", **{CONF_ROOMS: named["bed-wall"]}),
                    *places,
                    *rooms,
                )
            )
            _covered_or_unknown(model)
        # At the end every place is covered by the sensor of its room.
        assert _places(model)["desk"].sensors == frozenset({"study"})
        assert _places(model)["bed"].sensors == frozenset({"bed-wall"})


# ---------------------------------------- a restored place that lost its view


async def test_a_restored_occupied_place_that_is_not_covered_is_unknown(
    hass: HomeAssistant,
) -> None:
    rooms = (room("study-room", "Study", STUDY), room("bedroom", "Bedroom", BEDROOM))
    before = build(floor(hass, sensor("study", "Study", **UP), _nook(5.0), *rooms))
    engine = Engine(before.config)
    for now in range(30):
        state = engine.step(float(now), [Sighting("study", 0.5, 4.8)])
    assert state.places["nook"].occupied is True
    snapshot = engine.snapshot()

    after = build(floor(hass, _study(), _nook(5.0), *rooms))
    assert _places(after)["nook"].sensors == frozenset({"nook"})
    engine = Engine(after.config, snapshot)
    exit_after_s = _places(after)["nook"].exit_after_s
    for now in range(30, 30 + int(exit_after_s) + 600, 5):
        state = engine.step(
            float(now), [Sighting("study", 0.5, 4.8)], offline=after.offline
        )
        assert state.places["nook"].occupied is None
        assert state.places["nook"].reason is Reason.UNKNOWN


# --------------------------------------------- floors the rule does not touch


async def test_no_rooms_and_rooms_nobody_names_are_as_before(
    hass: HomeAssistant,
) -> None:
    subentries = (
        sensor("study", "Study", **UP),
        sensor("hall", "Hall"),
        place("desk", "Desk", **{CONF_SENSORS: ["study", "gone"]}),
        place("bed", "Bed", **{CONF_BOX: _box(5, 1, 7, 3), CONF_SENSORS: ["gone"]}),
        _without_sensors(place("shed", "Shed", **{CONF_BOX: _box(9, 0, 10, 1)})),
    )
    expected = {
        "desk": frozenset({"study"}),
        "bed": frozenset({"gone"}),
        "shed": frozenset({"study", "hall"}),
    }
    for rooms in ((), (room("study-room", "Study", STUDY),)):
        model = build(floor(hass, *subentries, *rooms))
        assert {p.id: p.sensors for p in model.config.places} == expected
        assert model.offline == frozenset({"gone"})
        assert model.not_seen == {}


# ------------------------------------------------------------------ repairs


def _issues(hass: HomeAssistant, entry) -> dict[str, str]:
    prefix = f"{entry.entry_id}_"
    return {
        issue_id.removeprefix(prefix): issue.translation_key
        for (domain, issue_id), issue in ir.async_get(hass).issues.items()
        if domain == DOMAIN and issue_id.startswith(prefix)
    }


async def test_one_repair_per_place_that_goes_with_its_cause(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = floor(
        hass,
        _study(),
        sensor("hall", "Hall"),
        _nook(5.0),
        place("ledge", "Ledge", **{CONF_BOX: _box(1.0, 4.0, 2.0, 4.3)}),
        place("bed", "Bed", **{CONF_BOX: _box(5, 1, 7, 3), CONF_SENSORS: ["study"]}),
        room("study-room", "Study", STUDY),
        room("bedroom", "Bedroom", BEDROOM),
    )
    await _setup(hass, entry)
    assert _issues(hass, entry) == {
        "nook_not_seen": "place_not_seen",
        "ledge_outside_rooms": "place_outside_rooms",
        "bed_without_sensor": "place_without_sensor",
    }
    issue = ir.async_get(hass).async_get_issue(
        DOMAIN, f"{entry.entry_id}_nook_not_seen"
    )
    assert issue.severity is ir.IssueSeverity.WARNING
    assert issue.translation_placeholders == {"place": "Nook", "floor": "Top floor"}

    # The study is drawn up to y = 5 and the study sensor names the bedroom:
    # every place is covered and in a room, no repair is left.
    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries["study-room"],
        data={"boxes": [_box(0.0, 0.0, 4.0, 5.0)]},
    )
    await hass.async_block_till_done()
    hass.config_entries.async_update_subentry(
        entry,
        entry.subentries["study"],
        data={**entry.subentries["study"].data, CONF_ROOMS: ["study-room", "bedroom"]},
    )
    await hass.async_block_till_done()
    assert _issues(hass, entry) == {}

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
