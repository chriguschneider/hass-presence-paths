"""The entities of the household (ADR-0010, #282): a status per person and for
the home, the switches and the button.

Every person and entity in here is invented.
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.silly_walks.const import (
    CONF_AWAY_MINUTES,
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_ENTRY_TYPE,
    CONF_PERSON,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_TITLE,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SUBENTRY_PERSON,
)
from custom_components.silly_walks.household.home import HomeReason
from custom_components.silly_walks.household.person import PersonReason

COMPONENT = Path(__file__).parents[1] / "custom_components" / "silly_walks"

ALEX = "person.alex"
ROBIN = "person.robin"
ALEX_STATUS = "sensor.alex_status"
HOME_STATUS = "sensor.home_status"
HOLIDAYS = "switch.home_holidays"
VISITORS = "switch.home_visitors"
LEAVING = "button.home_leaving"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _person(entity_id: str, title: str) -> dict[str, Any]:
    return {
        "data": {
            CONF_PERSON: entity_id,
            CONF_COLOR: PERSON_COLORS[0],
            CONF_CAN_STAY_BEHIND: False,
        },
        "subentry_type": SUBENTRY_PERSON,
        "title": title,
        "unique_id": entity_id,
    }


async def _start(hass: HomeAssistant, *people: dict[str, Any]) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=HOUSEHOLD_TITLE,
        unique_id=HOUSEHOLD_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD, CONF_AWAY_MINUTES: 5},
        subentries_data=list(people),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _state(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    assert state is not None, entity_id
    return state.state


async def test_unknown_stays_unknown(hass: HomeAssistant) -> None:
    await _start(hass, _person(ALEX, "Alex"))

    assert _state(hass, ALEX_STATUS) == STATE_UNKNOWN
    assert _state(hass, HOME_STATUS) == STATE_UNKNOWN
    assert hass.states.get(HOME_STATUS).attributes["reason"] == "no_data"


async def test_statuses_and_attributes(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))

    person = hass.states.get(ALEX_STATUS)
    assert person.state == "home"
    assert person.attributes["reason"] in {r.value for r in PersonReason}
    assert person.attributes["since"] is not None
    assert "friendly_name" in person.attributes
    assert set(person.attributes) >= {"reason", "since", "options"}
    assert "perhaps_empty" not in person.attributes

    home = hass.states.get(HOME_STATUS)
    assert home.state == "home"
    assert home.attributes["reason"] in {r.value for r in HomeReason}
    assert home.attributes["perhaps_empty"] is False
    # No name of a person in any attribute.
    assert "Alex" not in json.dumps(home.attributes, default=str)
    assert "alex" not in json.dumps(home.attributes, default=str)

    hass.states.async_set(ALEX, "not_home")
    await hass.async_block_till_done()
    assert _state(hass, ALEX_STATUS) in ("home", "away")


async def test_person_leaves_and_home_follows(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))
    assert _state(hass, HOME_STATUS) == "home"

    hass.states.async_set(ALEX, "not_home")
    await hass.async_block_till_done()
    freezer.tick(timedelta(minutes=10))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()

    assert _state(hass, ALEX_STATUS) == "away"
    assert _state(hass, HOME_STATUS) == "away"


async def test_devices_and_ids(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    entry = await _start(hass, _person(ALEX, "Alex"))
    pid = next(iter(entry.subentries))

    entities = er.async_get(hass)
    assert entities.async_get(ALEX_STATUS).unique_id == f"{pid}_status"
    assert entities.async_get(HOME_STATUS).unique_id == f"{entry.entry_id}_status"
    assert entities.async_get(HOLIDAYS).unique_id == f"{entry.entry_id}_holidays"
    assert entities.async_get(VISITORS).unique_id == f"{entry.entry_id}_visitors"
    assert entities.async_get(LEAVING).unique_id == f"{entry.entry_id}_leaving"

    devices = dr.async_get(hass)
    person = devices.async_get_device_by_identifier((DOMAIN, pid), entry.entry_id)
    assert person.name == "Alex"
    assert person.model == "Person"
    home = devices.async_get_device_by_identifier(
        (DOMAIN, entry.entry_id), entry.entry_id
    )
    assert home.model == "Home"
    assert home.name == "Home"
    # The card looks for floors and rooms by model.
    assert {person.model, home.model}.isdisjoint({"Floor", "Room"})


async def test_switches_change_the_home(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))
    assert _state(hass, HOLIDAYS) == STATE_OFF
    assert _state(hass, VISITORS) == STATE_OFF

    await hass.services.async_call(
        "switch", "turn_on", {"entity_id": HOLIDAYS}, blocking=True
    )
    assert _state(hass, HOME_STATUS) == "holidays"
    assert _state(hass, HOLIDAYS) == STATE_ON

    await hass.services.async_call(
        "switch", "turn_off", {"entity_id": HOLIDAYS}, blocking=True
    )
    assert _state(hass, HOME_STATUS) == "home"
    assert _state(hass, HOLIDAYS) == STATE_OFF

    await hass.services.async_call(
        "switch", "turn_on", {"entity_id": VISITORS}, blocking=True
    )
    assert _state(hass, VISITORS) == STATE_ON
    await hass.services.async_call(
        "switch", "turn_off", {"entity_id": VISITORS}, blocking=True
    )
    assert _state(hass, VISITORS) == STATE_OFF


async def test_pressing_we_are_leaving_makes_the_home_away(
    hass: HomeAssistant,
) -> None:
    hass.states.async_set(ALEX, "home")
    await _start(hass, _person(ALEX, "Alex"))
    assert _state(hass, HOME_STATUS) == "home"

    # An automation calls this: no user stands behind the call.
    await hass.services.async_call(
        "button", "press", {"entity_id": LEAVING}, blocking=True, context=None
    )

    assert _state(hass, HOME_STATUS) == "away"
    assert hass.states.get(HOME_STATUS).attributes["reason"] == "left"


async def test_a_person_added_and_removed_without_a_reload(
    hass: HomeAssistant,
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ROBIN, "home")
    entry = await _start(hass, _person(ALEX, "Alex"))
    assert hass.states.get("sensor.robin_status") is None
    loaded = hass.config_entries.async_get_entry(entry.entry_id)

    hass.config_entries.async_add_subentry(
        entry,
        ConfigSubentry(
            data=_person(ROBIN, "Robin")["data"],
            subentry_type=SUBENTRY_PERSON,
            title="Robin",
            unique_id=ROBIN,
        ),
    )
    await hass.async_block_till_done()

    assert loaded is entry
    assert _state(hass, "sensor.robin_status") == "home"
    assert _state(hass, ALEX_STATUS) == "home"
    robin_id = next(
        s.subentry_id for s in entry.subentries.values() if s.title == "Robin"
    )
    devices = dr.async_get(hass)
    assert (
        devices.async_get_device_by_identifier((DOMAIN, robin_id), entry.entry_id)
        is not None
    )

    hass.config_entries.async_remove_subentry(entry, robin_id)
    await hass.async_block_till_done()

    assert hass.states.get("sensor.robin_status") is None
    assert (
        devices.async_get_device_by_identifier((DOMAIN, robin_id), entry.entry_id)
        is None
    )
    assert _state(hass, ALEX_STATUS) == "home"


async def test_unload_and_reload(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    entry = await _start(hass, _person(ALEX, "Alex"))

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    assert _state(hass, ALEX_STATUS) == "home"
    assert _state(hass, HOME_STATUS) == "home"


# -- translations --------------------------------------------------------

_FILES = [
    COMPONENT / "strings.json",
    COMPONENT / "translations" / "en.json",
    COMPONENT / "translations" / "de.json",
]


def _sensor(path: Path, key: str) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))["entity"]["sensor"][key]


@pytest.mark.parametrize("path", _FILES, ids=["strings", "en", "de"])
def test_every_reason_is_translated(path: Path) -> None:
    person = _sensor(path, "status")["state_attributes"]["reason"]["state"]
    home = _sensor(path, "home_status")["state_attributes"]["reason"]["state"]
    assert set(person) == {r.value for r in PersonReason}
    assert set(home) == {r.value for r in HomeReason}
    assert all(text.strip() for text in (*person.values(), *home.values()))


@pytest.mark.parametrize("path", _FILES, ids=["strings", "en", "de"])
def test_every_status_is_translated(path: Path) -> None:
    assert set(_sensor(path, "status")["state"]) == {"home", "asleep", "away"}
    assert set(_sensor(path, "home_status")["state"]) == {
        "home",
        "asleep",
        "away",
        "holidays",
    }
    device = json.loads(path.read_text(encoding="utf-8"))["device"]
    assert device["home"]["name"].strip()
