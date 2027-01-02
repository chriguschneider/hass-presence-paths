"""Places, floor and sensors as entities.

The plan and the scenes are those of ``test_coordinator.py``: Alex sits at a
desk in a study, and the positions have odd digits so a leak is easy to find.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er

from custom_components.silly_walks.const import (
    CONF_BOX,
    DOMAIN,
    SUBENTRY_PLACE,
)
from custom_components.silly_walks.engine.places import Reason

from .conftest import FakeUpstream
from .test_coordinator import (
    AT_DESK,
    AWAY,
    _box,
    _desk,
    _run,
    _setup,
    _study,
    whole_second,
)
from .test_model import place

COMPONENT = Path(__file__).parent.parent / "custom_components" / "silly_walks"

DESK = "binary_sensor.desk_occupied"
FLOOR = "binary_sensor.top_floor_occupied"


def _state(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state.state


async def test_occupied_empty_and_unknown(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _study(hass, _desk()))
    # The desk is new: unknown itself, but the floor says what it sees
    # (ADR-0004, amendment of 2027-01-01).
    assert _state(hass, DESK) == STATE_UNKNOWN
    assert _state(hass, "sensor.desk_people") == STATE_UNKNOWN
    assert _state(hass, FLOOR) == STATE_OFF
    assert _state(hass, "sensor.top_floor_people") == "0"

    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    assert _state(hass, DESK) == STATE_ON
    assert _state(hass, FLOOR) == STATE_ON
    assert _state(hass, "sensor.desk_people") == "1"
    assert _state(hass, "sensor.top_floor_people") == "1"
    assert _state(hass, "sensor.desk_reason") == "seen"
    assert hass.states.get(DESK).attributes["reason"] == "seen"

    await _run(hass, freezer, 30, mock_upstream, AWAY)
    assert _state(hass, DESK) == STATE_OFF
    assert _state(hass, "sensor.desk_people") == "0"
    assert _state(hass, "sensor.desk_reason") == "path_out"
    assert hass.states.get(DESK).attributes["reason"] == "path_out"


async def test_connected(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _study(hass, _desk()))
    assert _state(hass, "binary_sensor.study_connected") == STATE_ON
    entry = er.async_get(hass).async_get("binary_sensor.study_connected")
    assert entry.entity_category is er.EntityCategory.DIAGNOSTIC
    assert entry.original_device_class == "connectivity"

    mock_upstream["Study"].set_connected(False)
    await _run(hass, freezer, 1)
    assert _state(hass, "binary_sensor.study_connected") == STATE_OFF


async def test_attributes_are_reason_last_seen_and_sensors_missing_only(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    await _setup(hass, _study(hass, _desk()))
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    await _run(hass, freezer, 10)

    for entity_id in (DESK, FLOOR):
        attributes = hass.states.get(entity_id).attributes
        extra = set(attributes) - {"device_class", "friendly_name"}
        assert extra == {"reason", "last_seen", "sensors_missing"}
        assert attributes["last_seen"] is not None


async def test_no_attribute_holds_a_coordinate(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    # Whole seconds: a random fraction could spell a coordinate.
    freezer.move_to(whole_second())
    await _setup(hass, _study(hass, _desk()))
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    await _run(hass, freezer, 10, mock_upstream, AWAY)

    states = [
        state
        for state in hass.states.async_all()
        if state.entity_id.startswith(("binary_sensor.", "sensor."))
    ]
    # Floor: 3, place: 3, sensor: 1.
    assert len(states) == 7
    dumped = json.dumps([state.as_dict() for state in states], default=str)
    for value in (*AT_DESK, *AWAY):
        assert str(value) not in dumped
    for state in states:
        assert not {"x", "y", "position", "positions", "track", "tracks"} & set(
            state.attributes
        )


async def test_rename_keeps_the_entity_and_remove_removes_it(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, mock_upstream: FakeUpstream
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    await _run(hass, freezer, 8, mock_upstream, AT_DESK)
    registry = er.async_get(hass)
    before = registry.async_get(DESK)
    assert before.unique_id == "desk_occupied"

    subentry = entry.subentries["desk"]
    hass.config_entries.async_update_subentry(entry, subentry, title="Standing desk")
    await hass.async_block_till_done()

    after = registry.async_get(DESK)
    assert after.id == before.id
    assert hass.states.get(DESK) is not None
    assert registry.async_get("binary_sensor.standing_desk_occupied") is None
    devices = dr.async_get(hass)
    device = devices.async_get_device_by_identifier((DOMAIN, "desk"), entry.entry_id)
    assert device.name == "Standing desk"

    hass.config_entries.async_remove_subentry(entry, "desk")
    await hass.async_block_till_done()

    assert registry.async_get(DESK) is None
    assert hass.states.get(DESK) is None
    assert registry.async_get("sensor.desk_people") is None
    assert registry.async_get("sensor.desk_reason") is None
    assert (
        devices.async_get_device_by_identifier((DOMAIN, "desk"), entry.entry_id) is None
    )
    # The floor and the sensor stay.
    assert hass.states.get(FLOOR) is not None
    assert hass.states.get("binary_sensor.study_connected") is not None


async def test_added_place_appears_without_a_restart(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    assert hass.states.get("binary_sensor.bed_occupied") is None

    bed = place("bed", "Bed", **{CONF_BOX: _box(3.0, 2.0, 4.0, 3.0)})
    hass.config_entries.async_add_subentry(
        entry,
        ConfigSubentry(
            data=bed["data"],
            subentry_id="bed",
            subentry_type=SUBENTRY_PLACE,
            title="Bed",
            unique_id=None,
        ),
    )
    await hass.async_block_till_done()

    assert hass.states.get("binary_sensor.bed_occupied") is not None
    assert hass.states.get("sensor.bed_people") is not None
    assert hass.states.get("sensor.bed_reason") is not None


async def test_place_without_sensor_is_unknown_not_unavailable(
    hass: HomeAssistant, mock_upstream: FakeUpstream
) -> None:
    entry = _study(hass, _desk())
    await _setup(hass, entry)
    hass.config_entries.async_remove_subentry(entry, "study")
    await hass.async_block_till_done()

    assert _state(hass, DESK) == STATE_UNKNOWN
    assert hass.states.get("binary_sensor.study_connected") is None


def _entity_names(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))["entity"]["sensor"]["reason"]


@pytest.mark.parametrize(
    "path",
    [
        COMPONENT / "strings.json",
        COMPONENT / "translations" / "en.json",
        COMPONENT / "translations" / "de.json",
    ],
    ids=["strings", "en", "de"],
)
def test_every_reason_is_translated(path: Path) -> None:
    states = _entity_names(path)["state"]
    assert set(states) == {reason.value for reason in Reason}
    assert all(text.strip() for text in states.values())


def test_translations_name_every_entity() -> None:
    def names(path: Path) -> dict:
        entity = json.loads(path.read_text(encoding="utf-8"))["entity"]
        return {
            (platform, key): value["name"]
            for platform, keys in entity.items()
            for key, value in keys.items()
        }

    keys = set(names(COMPONENT / "strings.json"))
    assert keys == {
        ("binary_sensor", "occupied"),
        ("binary_sensor", "connected"),
        ("button", "delete_heat_map"),
        ("sensor", "people"),
        ("sensor", "reason"),
        ("sensor", "recording"),
        ("sensor", "status"),
        ("sensor", "home_status"),
        ("switch", "holidays"),
        ("switch", "visitors"),
        ("switch", "asleep"),
        ("button", "leaving"),
    }
    for language in ("en", "de"):
        assert set(names(COMPONENT / "translations" / f"{language}.json")) == keys
