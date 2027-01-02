"""Places are subentries of a floor: add, change, the errors, rooms, a removed
sensor."""

from __future__ import annotations

import math
from typing import Any

import pytest
from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    SOURCE_USER,
    ConfigEntryState,
)
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, section
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.silly_walks import model
from custom_components.silly_walks.const import (
    CONF_ADVANCED,
    CONF_BOX,
    CONF_CAPACITY,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_EXIT_AFTER,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_KIND,
    CONF_RELEASE_DELAY_S,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    PLACE_KIND_DEFAULTS,
    PLACE_TIMES,
    SUBENTRY_PLACE,
)
from custom_components.silly_walks.model import build

from .test_model import _box, floor, place, room, sensor


def _kind_place(subentry_id: str, title: str, kind: str, **data: Any):
    """A place as stored with a kind: only the times that differ from it."""
    stored = place(subentry_id, title, **{CONF_KIND: kind, **data})
    for key in PLACE_TIMES:
        if key not in data:
            del stored["data"][key]
    return stored


BOX = {CONF_X_FROM: 3.0, CONF_Y_FROM: 2.0, CONF_X_TO: 4.0, CONF_Y_TO: 3.0}
# The study, around BOX.
STUDY = room("study_room", "Study", [_box(0.0, 0.0, 8.0, 6.0)])


def _form(**changes: Any) -> dict[str, Any]:
    """What the details form sends for a desk in the study."""
    return {
        CONF_NAME: "Desk",
        CONF_KIND: "desk",
        **BOX,
        CONF_CAPACITY: 1,
        CONF_EXIT_AFTER: {"hours": 0, "minutes": 15, "seconds": 0},
        CONF_ADVANCED: {
            CONF_ENTER_S: 15,
            CONF_ENTER_WINDOW_S: 30,
            CONF_RELEASE_DELAY_S: 0,
        },
        **changes,
    }


async def _setup(hass: HomeAssistant, entry: MockConfigEntry) -> MockConfigEntry:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


@pytest.fixture
async def two_sensors(hass: HomeAssistant, mock_upstream) -> MockConfigEntry:
    return await _setup(
        hass, floor(hass, STUDY, sensor("study", "Study"), sensor("hall", "Hall"))
    )


async def _start(hass: HomeAssistant, entry: MockConfigEntry, kind: str = "desk"):
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_PLACE), context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "user"
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {CONF_KIND: kind}
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    return result


async def _reconfigure(hass: HomeAssistant, entry: MockConfigEntry, subentry_id: str):
    return await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_PLACE),
        context={"source": SOURCE_RECONFIGURE, "subentry_id": subentry_id},
    )


def _suggested(result) -> dict[str, Any]:
    """Every suggested value of the form, sections as nested dicts."""
    values: dict[str, Any] = {}
    for key, value in result["data_schema"].schema.items():
        if isinstance(value, section):
            values[key.schema] = {
                inner.schema: (inner.description or {}).get("suggested_value")
                for inner in value.schema.schema
            }
        else:
            values[key.schema] = (key.description or {}).get("suggested_value")
    return values


def _place_data(subentry) -> dict[str, Any]:
    return dict(subentry.data)


@pytest.mark.parametrize(
    ("kind", "capacity", "enter_s", "window_s", "release_s", "exit_after"),
    [
        ("bed", 2, 5, 10, 30, {"hours": 12, "minutes": 0, "seconds": 0}),
        ("desk", 1, 15, 30, 0, {"hours": 0, "minutes": 15, "seconds": 0}),
        ("shower", 1, 5, 10, 0, {"hours": 0, "minutes": 5, "seconds": 0}),
        ("other", 1, 5, 10, 0, {"hours": 0, "minutes": 15, "seconds": 0}),
    ],
)
async def test_add_each_kind(
    hass: HomeAssistant,
    two_sensors,
    kind,
    capacity,
    enter_s,
    window_s,
    release_s,
    exit_after,
) -> None:
    result = await _start(hass, two_sensors, kind)
    suggested = _suggested(result)
    assert suggested[CONF_KIND] == kind
    assert suggested[CONF_CAPACITY] == capacity
    assert suggested[CONF_EXIT_AFTER] == exit_after
    assert suggested[CONF_ADVANCED] == {
        CONF_ENTER_S: enter_s,
        CONF_ENTER_WINDOW_S: window_s,
        CONF_RELEASE_DELAY_S: release_s,
    }
    assert CONF_SENSORS not in suggested

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {
            CONF_NAME: kind.title(),
            CONF_KIND: kind,
            **BOX,
            CONF_CAPACITY: suggested[CONF_CAPACITY],
            CONF_WITNESSES: ["binary_sensor.steam", "input_boolean.reading"],
            CONF_EXIT_AFTER: suggested[CONF_EXIT_AFTER],
            CONF_ADVANCED: suggested[CONF_ADVANCED],
        },
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in two_sensors.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    assert created.title == kind.title()
    assert created.unique_id is None
    # The kind is stored, the times of the kind are not.
    assert _place_data(created) == {
        CONF_KIND: kind,
        CONF_BOX: BOX,
        CONF_CAPACITY: capacity,
        CONF_WITNESSES: ["binary_sensor.steam", "input_boolean.reading"],
    }
    # The model fills them in again.
    await hass.async_block_till_done()
    (config,) = build(two_sensors).config.places
    assert config.capacity == capacity
    hours, minutes = exit_after["hours"], exit_after["minutes"]
    assert config.exit_after_s == hours * 3600 + minutes * 60
    assert (config.enter_s, config.enter_window_s) == (enter_s, window_s)
    assert config.release_delay_s == release_s
    # No sensor names the study, so both see it and cover the place.
    assert config.room == "study_room"
    assert config.sensors == frozenset({"study", "hall"})


async def test_defaults_of_the_kind_can_be_changed(
    hass: HomeAssistant, two_sensors
) -> None:
    result = await _start(hass, two_sensors, "bed")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(
            **{
                CONF_NAME: "Guest bed",
                CONF_KIND: "bed",
                CONF_CAPACITY: 1,
                CONF_EXIT_AFTER: {"hours": 9, "minutes": 30, "seconds": 0},
                CONF_ADVANCED: {
                    CONF_ENTER_S: 8,
                    CONF_ENTER_WINDOW_S: 12,
                    CONF_RELEASE_DELAY_S: 0,
                },
            }
        ),
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in two_sensors.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    data = _place_data(created)
    assert data[CONF_KIND] == "bed"
    assert data[CONF_CAPACITY] == 1
    assert data[CONF_EXIT_AFTER_S] == 9.5 * 3600
    assert (data[CONF_ENTER_S], data[CONF_ENTER_WINDOW_S]) == (8, 12)
    assert data[CONF_RELEASE_DELAY_S] == 0.0
    assert data[CONF_WITNESSES] == []


async def test_only_what_differs_from_the_kind_is_stored(
    hass: HomeAssistant, two_sensors
) -> None:
    result = await _start(hass, two_sensors, "desk")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_EXIT_AFTER: {"hours": 0, "minutes": 30, "seconds": 0}}),
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in two_sensors.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    assert _place_data(created) == {
        CONF_KIND: "desk",
        CONF_BOX: BOX,
        CONF_CAPACITY: 1,
        CONF_WITNESSES: [],
        CONF_EXIT_AFTER_S: 1800.0,
    }


async def test_a_new_default_reaches_an_untouched_place_only(
    hass: HomeAssistant, mock_upstream, monkeypatch: pytest.MonkeyPatch
) -> None:
    entry = floor(
        hass,
        sensor("study", "Study"),
        _kind_place("untouched", "Desk", "desk"),
        _kind_place("chosen", "Writing desk", "desk", **{CONF_EXIT_AFTER_S: 1200.0}),
    )
    better = {
        **PLACE_KIND_DEFAULTS,
        "desk": {**PLACE_KIND_DEFAULTS["desk"], CONF_EXIT_AFTER_S: 25 * 60},
    }
    monkeypatch.setattr(model, "PLACE_KIND_DEFAULTS", better)
    places = {p.id: p for p in build(entry).config.places}
    assert places["untouched"].exit_after_s == 1500.0
    assert places["chosen"].exit_after_s == 1200.0
    assert places["untouched"].enter_s == places["chosen"].enter_s == 15


async def test_reconfigure_shows_the_kind_and_changing_it_keeps_the_times(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            sensor("study", "Study"),
            _kind_place("desk", "Desk", "desk", **{CONF_BOX: BOX}),
        ),
    )
    result = await _reconfigure(hass, entry, "desk")
    suggested = _suggested(result)
    assert suggested[CONF_KIND] == "desk"
    assert suggested[CONF_EXIT_AFTER] == {"hours": 0, "minutes": 15, "seconds": 0}

    # The user changes the kind and submits the times as the form shows them.
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {**_form(), CONF_KIND: "bed", CONF_EXIT_AFTER: suggested[CONF_EXIT_AFTER]},
    )
    assert result["reason"] == "reconfigure_successful"
    data = _place_data(entry.subentries["desk"])
    assert data[CONF_KIND] == "bed"
    # The desk's times differ from a bed's, so they are stored now.
    assert data[CONF_EXIT_AFTER_S] == 900.0
    assert (data[CONF_ENTER_S], data[CONF_ENTER_WINDOW_S]) == (15, 30)
    assert CONF_RELEASE_DELAY_S in data and data[CONF_RELEASE_DELAY_S] == 0.0
    (config,) = build(entry).config.places
    assert (config.exit_after_s, config.release_delay_s) == (900.0, 0.0)


@pytest.mark.parametrize(
    ("subentries", "reason"),
    [
        ((), "no_rooms"),
        ((sensor("study", "Study"),), "no_rooms"),
        ((STUDY,), "no_sensors"),
    ],
    ids=["nothing", "a_sensor_but_no_room", "a_room_but_no_sensor"],
)
async def test_adding_needs_a_room_then_a_sensor(
    hass: HomeAssistant, mock_upstream, subentries, reason
) -> None:
    entry = await _setup(hass, floor(hass, *subentries))
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_PLACE), context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == reason


@pytest.mark.parametrize(
    ("changes", "errors"),
    [
        ({CONF_X_TO: 3.0}, {"base": "box_no_area"}),
        ({CONF_Y_FROM: 3.0}, {"base": "box_no_area"}),
        (
            {CONF_EXIT_AFTER: {"hours": 0, "minutes": 0, "seconds": 0}},
            {CONF_EXIT_AFTER: "no_exit_time"},
        ),
        (
            {
                CONF_ADVANCED: {
                    CONF_ENTER_S: 20,
                    CONF_ENTER_WINDOW_S: 10,
                    CONF_RELEASE_DELAY_S: 0,
                }
            },
            {"base": "stay_longer_than_window"},
        ),
    ],
)
async def test_errors(hass: HomeAssistant, two_sensors, changes, errors) -> None:
    result = await _start(hass, two_sensors)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**changes)
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    assert result["errors"] == errors
    # What the user typed stays in the form.
    assert _suggested(result)[CONF_NAME] == "Desk"

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form()
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_box_is_stored_from_low_to_high(hass: HomeAssistant, two_sensors) -> None:
    result = await _start(hass, two_sensors)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 4.0, CONF_X_TO: 3.0, CONF_Y_FROM: 3.0, CONF_Y_TO: 2.0}),
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in two_sensors.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    assert created.data[CONF_BOX] == BOX


async def test_box_outside_the_floor_warns(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            room("wide", "Study", [_box(0.0, 0.0, 10.0, 6.0)]),
            sensor("study", "Study"),
            **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
        ),
    )
    result = await _start(hass, entry)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**{CONF_X_TO: 9.0})
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "outside_floor"
    assert result["description_placeholders"] == {"place": "Desk"}
    assert not [
        s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    ]

    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    assert created.data[CONF_BOX][CONF_X_TO] == 9.0


@pytest.mark.parametrize(
    ("changes", "asks"),
    [
        ({CONF_X_FROM: -1.0}, True),
        ({CONF_X_TO: 9.0}, True),
        ({CONF_Y_FROM: -1.0}, True),
        ({CONF_Y_TO: 7.0}, True),
        # Touching every edge is inside.
        ({CONF_X_FROM: 0.0, CONF_X_TO: 8.0, CONF_Y_FROM: 0.0, CONF_Y_TO: 6.0}, False),
    ],
    ids=["left", "right", "top", "bottom", "touches_all_four"],
)
async def test_box_sticking_out_on_one_side_asks(
    hass: HomeAssistant, mock_upstream, changes: dict[str, float], asks: bool
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            room("wide", "Study", [_box(-2.0, -2.0, 10.0, 8.0)]),
            sensor("study", "Study"),
            **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
        ),
    )
    result = await _start(hass, entry)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**changes)
    )
    if asks:
        assert result["type"] is FlowResultType.FORM
        assert result["step_id"] == "outside_floor"
    else:
        assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_places_may_overlap(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            STUDY,
            sensor("study", "Study"),
            place("desk", "Desk", **{CONF_BOX: BOX}),
            **{CONF_FLOOR_BOX: _box(0.0, 0.0, 8.0, 6.0)},
        ),
    )
    result = await _start(hass, entry)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**{CONF_NAME: "Desk chair"})
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_reconfigure(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            sensor("study", "Study"),
            sensor("hall", "Hall"),
            place(
                "desk",
                "Desk",
                **{
                    CONF_BOX: BOX,
                    CONF_WITNESSES: ["binary_sensor.pc_in_use"],
                    CONF_ENTER_S: 15,
                    CONF_ENTER_WINDOW_S: 30,
                },
            ),
        ),
    )
    result = await _reconfigure(hass, entry, "desk")
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    # Stored before kinds were stored: no kind to show, the user picks one.
    assert _suggested(result) == {
        CONF_NAME: "Desk",
        CONF_KIND: None,
        **BOX,
        CONF_CAPACITY: 1,
        CONF_WITNESSES: ["binary_sensor.pc_in_use"],
        CONF_EXIT_AFTER: {"hours": 0, "minutes": 15, "seconds": 0},
        CONF_ADVANCED: {
            CONF_ENTER_S: 15,
            CONF_ENTER_WINDOW_S: 30,
            CONF_RELEASE_DELAY_S: 0.0,
        },
    }

    # Witnesses emptied: the form leaves them out.
    form = _form(
        **{
            CONF_NAME: "Writing desk",
            CONF_CAPACITY: 2,
            CONF_EXIT_AFTER: {"hours": 0, "minutes": 20, "seconds": 0},
        }
    )
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], form
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    changed = entry.subentries["desk"]
    assert changed.title == "Writing desk"
    # Saved again, it has a kind, and only what differs from a desk. The
    # sensors it stored before rooms stay as they were.
    assert _place_data(changed) == {
        CONF_KIND: "desk",
        CONF_BOX: BOX,
        CONF_CAPACITY: 2,
        CONF_SENSORS: ["study"],
        CONF_WITNESSES: [],
        CONF_EXIT_AFTER_S: 1200.0,
    }


async def test_a_place_without_a_kind_keeps_its_values(
    hass: HomeAssistant, mock_upstream
) -> None:
    stored = place(
        "bed",
        "Bed",
        **{CONF_CAPACITY: 2, CONF_EXIT_AFTER_S: 3600.0, CONF_RELEASE_DELAY_S: 12.0},
    )
    entry = await _setup(hass, floor(hass, sensor("study", "Study"), stored))
    assert entry.state is ConfigEntryState.LOADED
    assert not ir.async_get(hass).issues
    (config,) = entry.runtime_data.model.config.places
    assert (config.capacity, config.exit_after_s) == (2, 3600.0)
    assert (config.enter_s, config.enter_window_s) == (5, 10)
    assert config.release_delay_s == 12.0
    assert CONF_KIND not in entry.subentries["bed"].data


async def test_reconfigure_shows_errors(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(
        hass, floor(hass, sensor("study", "Study"), place("desk", "Desk"))
    )
    result = await _reconfigure(hass, entry, "desk")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_EXIT_AFTER: {"hours": 0, "minutes": 0, "seconds": 0}}),
    )
    assert result["errors"] == {CONF_EXIT_AFTER: "no_exit_time"}
    assert entry.subentries["desk"].data[CONF_EXIT_AFTER_S] == 900.0


async def test_removed_sensor_leaves_the_place_unknown_with_a_repair(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            STUDY,
            sensor("study", "Study"),
            sensor("hall", "Hall"),
            place("desk", "Desk"),
        ),
    )
    issues = ir.async_get(hass)
    issue_id = f"{entry.entry_id}_desk_without_sensor"
    assert issues.async_get_issue(DOMAIN, issue_id) is None

    hass.config_entries.async_remove_subentry(entry, "study")
    await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.LOADED
    model = entry.runtime_data.model
    assert model.without_sensor == {"desk": "Desk"}
    assert model.offline == frozenset({"study"})
    issue = issues.async_get_issue(DOMAIN, issue_id)
    assert issue is not None
    assert issue.translation_key == "place_without_sensor"
    assert issue.translation_placeholders == {"place": "Desk", "floor": "Top floor"}

    # Another sensor that names the desk's room covers it from now on.
    hall = entry.subentries["hall"]
    hass.config_entries.async_update_subentry(
        entry, hall, data={**hall.data, CONF_ROOMS: ["study_room"]}
    )
    await hass.async_block_till_done()
    assert entry.runtime_data.model.without_sensor == {}
    assert issues.async_get_issue(DOMAIN, issue_id) is None
    # The desk itself was not touched.
    assert entry.subentries["desk"].data[CONF_SENSORS] == ["study"]

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()


async def test_invalid_subentry_gets_a_repair_and_the_entry_loads(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            sensor("study", "Study"),
            place("shower", "Shower", **{CONF_EXIT_AFTER_S: 0.0}),
        ),
    )
    assert entry.state is ConfigEntryState.LOADED
    issue_id = f"{entry.entry_id}_shower_invalid"
    issue = ir.async_get(hass).async_get_issue(DOMAIN, issue_id)
    assert issue is not None
    assert issue.translation_key == "invalid_subentry"
    assert issue.translation_placeholders["name"] == "Shower"

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is None


async def test_a_floor_box_that_leaves_places_out_asks_first(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            sensor("study", "Study"),
            place("desk", "Desk", **{CONF_BOX: _box(1.0, 1.0, 2.0, 2.0)}),
            place("bed", "Bed", **{CONF_BOX: _box(5.0, 1.0, 7.0, 3.0)}),
            place("shower", "Shower", **{CONF_BOX: _box(9.0, 1.0, 10.0, 2.0)}),
        ),
    )
    floor_box = {CONF_X_FROM: 0.0, CONF_Y_FROM: 0.0, CONF_X_TO: 6.0, CONF_Y_TO: 5.0}
    result = await entry.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], floor_box
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "floor_outside"
    assert result["description_placeholders"] == {"places": "Bed, Shower"}
    assert CONF_FLOOR_BOX not in entry.data

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    assert entry.data[CONF_FLOOR_BOX] == floor_box
    await hass.async_block_till_done()

    # The same box again does not ask again.
    result = await entry.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], floor_box
    )
    assert result["reason"] == "reconfigure_successful"


async def test_a_floor_box_around_every_place_does_not_ask(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass, floor(hass, sensor("study", "Study"), place("desk", "Desk"))
    )
    result = await entry.start_reconfigure_flow(hass)
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"],
        {CONF_X_FROM: -1.0, CONF_Y_FROM: -1.0, CONF_X_TO: 6.0, CONF_Y_TO: 5.0},
    )
    assert result["reason"] == "reconfigure_successful"


# Rooms (ADR-0008): a place lies in a room and its sensors cover it.
# Study 0..4 x 0..4, bedroom 4..8 x 0..4; an L-shaped hall of two boxes.
_ROOMS = (
    room("study_room", "Study", [_box(0.0, 0.0, 4.0, 4.0)]),
    room("bedroom_room", "Bedroom", [_box(4.0, 0.0, 8.0, 4.0)]),
    room("hall_room", "Hall", [_box(0.0, 4.0, 8.0, 5.0), _box(8.0, 0.0, 9.0, 5.0)]),
)


@pytest.fixture
async def rooms(hass: HomeAssistant, mock_upstream) -> MockConfigEntry:
    return await _setup(
        hass,
        floor(
            hass,
            *_ROOMS,
            sensor("study", "Study", **{CONF_ROOMS: ["study_room"]}),
            sensor("bedroom", "Bedroom", **{CONF_ROOMS: ["bedroom_room"]}),
        ),
    )


def _places(entry: MockConfigEntry) -> list:
    return [s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_PLACE]


async def test_a_box_in_a_room_is_covered_by_the_sensors_of_the_room(
    hass: HomeAssistant, rooms
) -> None:
    result = await _start(hass, rooms)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form()
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = _places(rooms)
    # Neither the room nor the sensors are stored.
    assert CONF_SENSORS not in created.data
    assert "room" not in created.data
    await hass.async_block_till_done()
    (config,) = build(rooms).config.places
    assert config.room == "study_room"
    assert config.sensors == frozenset({"study"})


async def test_a_box_across_two_rooms_asks_and_names_its_room(
    hass: HomeAssistant, rooms
) -> None:
    result = await _start(hass, rooms)
    # 3..6 x 1..2: 2 m² in the bedroom, 1 m² in the study.
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 3.0, CONF_Y_FROM: 1.0, CONF_X_TO: 6.0, CONF_Y_TO: 2.0}),
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "across_rooms"
    assert result["description_placeholders"] == {"place": "Desk", "room": "Bedroom"}
    assert not _places(rooms)

    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    (config,) = build(rooms).config.places
    assert config.room == "bedroom_room"
    assert config.sensors == frozenset({"bedroom"})


async def test_a_box_across_the_two_boxes_of_one_room_does_not_ask(
    hass: HomeAssistant, rooms
) -> None:
    result = await _start(hass, rooms)
    # The corner of the L-shaped hall, half in each of its boxes.
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 7.5, CONF_Y_FROM: 4.0, CONF_X_TO: 8.5, CONF_Y_TO: 5.0}),
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    (config,) = build(rooms).config.places
    assert config.room == "hall_room"


async def test_a_box_outside_every_room_is_an_error(hass: HomeAssistant, rooms) -> None:
    result = await _start(hass, rooms)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 10.0, CONF_Y_FROM: 1.0, CONF_X_TO: 11.0, CONF_Y_TO: 2.0}),
    )
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    assert result["errors"] == {"base": "not_in_a_room"}
    assert not _places(rooms)

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form()
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_across_rooms_and_outside_the_floor_asks_both(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            *_ROOMS,
            sensor("study", "Study"),
            **{CONF_FLOOR_BOX: _box(0.0, 0.0, 6.0, 5.0)},
        ),
    )
    result = await _start(hass, entry)
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 3.0, CONF_Y_FROM: 1.0, CONF_X_TO: 7.0, CONF_Y_TO: 2.0}),
    )
    assert result["step_id"] == "across_rooms"
    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["step_id"] == "outside_floor"
    result = await hass.config_entries.subentries.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY


async def test_a_place_from_before_rooms_can_be_changed_without_sensors(
    hass: HomeAssistant, mock_upstream
) -> None:
    """A place of v0.1.0-beta.1 on a floor without rooms, its sensor gone."""
    entry = await _setup(
        hass, floor(hass, place("desk", "Desk", **{CONF_SENSORS: ["gone"]}))
    )
    result = await _reconfigure(hass, entry, "desk")
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    assert CONF_SENSORS not in _suggested(result)

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(
            **{
                CONF_NAME: "Writing desk",
                CONF_KIND: "other",
                CONF_EXIT_AFTER: {"hours": 0, "minutes": 40, "seconds": 0},
            }
        ),
    )
    assert result["reason"] == "reconfigure_successful"
    changed = entry.subentries["desk"]
    assert changed.title == "Writing desk"
    assert changed.data[CONF_KIND] == "other"
    assert changed.data[CONF_EXIT_AFTER_S] == 2400.0
    assert changed.data[CONF_SENSORS] == ["gone"]


async def test_changing_a_place_on_a_floor_with_rooms_checks_its_room(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
            *_ROOMS,
            sensor("study", "Study"),
            place("desk", "Desk", **{CONF_BOX: BOX}),
        ),
    )
    result = await _reconfigure(hass, entry, "desk")
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        _form(**{CONF_X_FROM: 10.0, CONF_Y_FROM: 1.0, CONF_X_TO: 11.0, CONF_Y_TO: 2.0}),
    )
    assert result["errors"] == {"base": "not_in_a_room"}
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form()
    )
    assert result["reason"] == "reconfigure_successful"
    assert entry.subentries["desk"].data[CONF_SENSORS] == ["study"]


@pytest.mark.parametrize(
    "damaged",
    [
        {
            CONF_CAPACITY: 1,
            CONF_EXIT_AFTER_S: 900.0,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
        },
        {
            CONF_BOX: [3.0, 2.0, 4.0, 3.0],
            CONF_CAPACITY: 1,
            CONF_EXIT_AFTER_S: 900.0,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
        },
        {
            CONF_BOX: {
                CONF_X_FROM: "bad",
                CONF_Y_FROM: float("nan"),
                CONF_X_TO: True,
                CONF_Y_TO: 3.0,
            },
            CONF_CAPACITY: 1,
            CONF_EXIT_AFTER_S: 900.0,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
        },
        {
            CONF_BOX: BOX,
            CONF_CAPACITY: 1,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
        },
        {
            CONF_BOX: BOX,
            CONF_CAPACITY: 1,
            CONF_EXIT_AFTER_S: 0.0,
            CONF_ENTER_S: 5,
            CONF_ENTER_WINDOW_S: 10,
            CONF_RELEASE_DELAY_S: 0.0,
        },
        {
            CONF_BOX: BOX,
            CONF_CAPACITY: 1,
            CONF_EXIT_AFTER_S: 900.0,
        },
        {
            CONF_KIND: ["bed"],
            CONF_BOX: None,
            CONF_CAPACITY: "two",
            CONF_WITNESSES: None,
            CONF_EXIT_AFTER_S: "bad",
            CONF_ENTER_S: 0,
            CONF_ENTER_WINDOW_S: "bad",
            CONF_RELEASE_DELAY_S: -1,
        },
        {},
    ],
    ids=[
        "no_box",
        "box_not_a_mapping",
        "box_with_bad_fields",
        "no_exit_after_s",
        "zero_exit_after_s",
        "no_advanced_keys",
        "wrong_types",
        "empty",
    ],
)
async def test_reconfigure_damaged_place_opens_with_defaults_and_saves(
    hass: HomeAssistant, mock_upstream, damaged: dict[str, Any]
) -> None:
    """Issue #233: invalid_subentry tells the user to change the place."""
    broken = {
        "data": damaged,
        "subentry_id": "desk",
        "subentry_type": SUBENTRY_PLACE,
        "title": "Desk",
        "unique_id": None,
    }
    entry = await _setup(hass, floor(hass, STUDY, sensor("study", "Study"), broken))
    issue_id = f"{entry.entry_id}_desk_invalid"
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is not None

    result = await _reconfigure(hass, entry, "desk")
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    suggested = _suggested(result)
    assert suggested[CONF_NAME] == "Desk"
    assert suggested[CONF_CAPACITY] == 1
    assert suggested[CONF_WITNESSES] == []
    assert suggested[CONF_EXIT_AFTER] == {"hours": 0, "minutes": 15, "seconds": 0}
    assert suggested[CONF_ADVANCED] == {
        CONF_ENTER_S: 5,
        CONF_ENTER_WINDOW_S: 10,
        CONF_RELEASE_DELAY_S: 0.0,
    }
    # Every readable coordinate of the box is kept, the others stay empty.
    box = damaged.get(CONF_BOX)
    readable = {
        key: value
        for key, value in (box.items() if isinstance(box, dict) else ())
        if type(value) in (int, float) and math.isfinite(value)
    }
    for key in (CONF_X_FROM, CONF_Y_FROM, CONF_X_TO, CONF_Y_TO):
        assert suggested[key] == readable.get(key)

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form()
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    assert build(entry).invalid == ()
    assert ir.async_get(hass).async_get_issue(DOMAIN, issue_id) is None


async def test_reconfigure_damaged_place_with_valid_kind_uses_kind_defaults(
    hass: HomeAssistant, mock_upstream
) -> None:
    broken = {
        "data": {
            CONF_KIND: "bed",
            CONF_BOX: "not-a-box",
            CONF_CAPACITY: 99,
            CONF_WITNESSES: [123, "binary_sensor.pc"],
            CONF_EXIT_AFTER_S: -5,
        },
        "subentry_id": "bed",
        "subentry_type": SUBENTRY_PLACE,
        "title": "Bed",
        "unique_id": None,
    }
    entry = await _setup(hass, floor(hass, STUDY, sensor("study", "Study"), broken))
    result = await _reconfigure(hass, entry, "bed")
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "details"
    suggested = _suggested(result)
    assert suggested[CONF_KIND] == "bed"
    assert suggested[CONF_CAPACITY] == 2
    assert suggested[CONF_WITNESSES] == ["binary_sensor.pc"]
    assert suggested[CONF_EXIT_AFTER] == {"hours": 12, "minutes": 0, "seconds": 0}
    assert suggested[CONF_ADVANCED] == {
        CONF_ENTER_S: 5,
        CONF_ENTER_WINDOW_S: 10,
        CONF_RELEASE_DELAY_S: 30,
    }
    assert suggested[CONF_X_FROM] is None

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**{CONF_NAME: "Bed", CONF_KIND: "bed"})
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "reconfigure_successful"
