"""Places are subentries of a floor: add, change, the errors, a removed sensor."""

from __future__ import annotations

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

from .test_model import _box, floor, place, sensor


def _kind_place(subentry_id: str, title: str, kind: str, **data: Any):
    """A place as stored with a kind: only the times that differ from it."""
    stored = place(subentry_id, title, **{CONF_KIND: kind, **data})
    for key in PLACE_TIMES:
        if key not in data:
            del stored["data"][key]
    return stored

BOX = {CONF_X_FROM: 3.0, CONF_Y_FROM: 2.0, CONF_X_TO: 4.0, CONF_Y_TO: 3.0}


def _form(**changes: Any) -> dict[str, Any]:
    """What the details form sends for a desk covered by the study sensor."""
    return {
        CONF_NAME: "Desk",
        CONF_KIND: "desk",
        **BOX,
        CONF_CAPACITY: 1,
        CONF_SENSORS: ["study"],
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
        hass, floor(hass, sensor("study", "Study"), sensor("hall", "Hall"))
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
    # With two sensors on the floor the user picks.
    assert suggested[CONF_SENSORS] == []

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"],
        {
            CONF_NAME: kind.title(),
            CONF_KIND: kind,
            **BOX,
            CONF_CAPACITY: suggested[CONF_CAPACITY],
            CONF_SENSORS: ["study", "hall"],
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
        CONF_SENSORS: ["study", "hall"],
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
        CONF_SENSORS: ["study"],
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


async def test_only_sensor_is_suggested(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(hass, floor(hass, sensor("study", "Study")))
    result = await _start(hass, entry)
    assert _suggested(result)[CONF_SENSORS] == ["study"]


async def test_floor_without_sensor_aborts(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(hass, floor(hass))
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_PLACE), context={"source": SOURCE_USER}
    )
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_sensors"


@pytest.mark.parametrize(
    ("changes", "errors"),
    [
        ({CONF_X_TO: 3.0}, {"base": "box_no_area"}),
        ({CONF_Y_FROM: 3.0}, {"base": "box_no_area"}),
        ({CONF_SENSORS: []}, {CONF_SENSORS: "no_sensor"}),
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

    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    (created,) = (
        s for s in entry.subentries.values() if s.subentry_type == SUBENTRY_PLACE
    )
    assert created.data[CONF_BOX][CONF_X_TO] == 9.0


async def test_places_may_overlap(hass: HomeAssistant, mock_upstream) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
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
        CONF_SENSORS: ["study"],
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
            CONF_SENSORS: ["hall"],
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
    # Saved again, it has a kind, and only what differs from a desk.
    assert _place_data(changed) == {
        CONF_KIND: "desk",
        CONF_BOX: BOX,
        CONF_CAPACITY: 2,
        CONF_SENSORS: ["hall"],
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
        result["flow_id"], _form(**{CONF_SENSORS: []})
    )
    assert result["errors"] == {CONF_SENSORS: "no_sensor"}
    assert entry.subentries["desk"].data[CONF_SENSORS] == ["study"]


async def test_removed_sensor_leaves_the_place_unknown_with_a_repair(
    hass: HomeAssistant, mock_upstream
) -> None:
    entry = await _setup(
        hass,
        floor(
            hass,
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

    # The removed sensor is not offered; choosing another one fixes it.
    result = await _reconfigure(hass, entry, "desk")
    assert _suggested(result)[CONF_SENSORS] == []
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], _form(**{CONF_SENSORS: ["hall"]})
    )
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()
    assert issues.async_get_issue(DOMAIN, issue_id) is None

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
