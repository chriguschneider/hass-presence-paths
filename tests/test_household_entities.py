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
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.silly_walks.const import (
    CONF_AWAY_MINUTES,
    CONF_BED_ENTITY,
    CONF_CAN_STAY_BEHIND,
    CONF_COLOR,
    CONF_ENTRY_TYPE,
    CONF_PERSON,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_SLEEP_SIGNS,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_TITLE,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SLEEP_ENTITY,
    SLEEP_NONE,
    SLEEP_SIGNS,
    SUBENTRY_PERSON,
)
from custom_components.silly_walks.household.home import HomeReason
from custom_components.silly_walks.household.person import PersonReason
from custom_components.silly_walks.sleep.rule import SleepReason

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
    assert person.entry_type is dr.DeviceEntryType.SERVICE
    assert home.entry_type is dr.DeviceEntryType.SERVICE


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


# --- the switch Asleep (ADR-0014, #306) ----------------------------------------

ALEX_ASLEEP = "switch.alex_asleep"
ALEX_SLEEP = "input_boolean.alex_sleeping"
ALEX_BED = "binary_sensor.alex_bed"
ALEX_PHONE = "binary_sensor.alex_phone_charging"


def _sleeper(entity_id: str, title: str, mode: str) -> dict[str, Any]:
    person = _person(entity_id, title)
    person["data"][CONF_SLEEP_MODE] = mode
    if mode == SLEEP_ENTITY:
        person["data"][CONF_SLEEP_ENTITY] = ALEX_SLEEP
    if mode == SLEEP_SIGNS:
        person["data"][CONF_BED_ENTITY] = ALEX_BED
        person["data"][CONF_SLEEP_SIGNS] = [ALEX_PHONE]
    return person


async def _switch(hass: HomeAssistant, service: str) -> None:
    await hass.services.async_call(
        "switch", service, {"entity_id": ALEX_ASLEEP}, blocking=True
    )
    await hass.async_block_till_done()


async def test_asleep_switch_follows_a_sleep_entity_both_ways(
    hass: HomeAssistant,
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ALEX_SLEEP, "off")
    entry = await _start(hass, _sleeper(ALEX, "Alex", SLEEP_ENTITY))
    pid = next(iter(entry.subentries))

    assert er.async_get(hass).async_get(ALEX_ASLEEP).unique_id == f"{pid}_asleep"
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF

    hass.states.async_set(ALEX_SLEEP, "on")
    await hass.async_block_till_done()
    assert _state(hass, ALEX_ASLEEP) == STATE_ON
    assert _state(hass, ALEX_STATUS) == "asleep"
    attributes = hass.states.get(ALEX_ASLEEP).attributes
    assert attributes["since"] is not None
    assert "sleep_reason" not in attributes

    # Off by hand while the entity still says on: home wins until it changes.
    await _switch(hass, "turn_off")
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF
    assert _state(hass, ALEX_STATUS) == "home"
    # Off while not asleep does nothing.
    await _switch(hass, "turn_off")
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF

    await _switch(hass, "turn_on")
    assert _state(hass, ALEX_ASLEEP) == STATE_ON
    assert _state(hass, ALEX_STATUS) == "asleep"


async def test_asleep_switch_with_signs_is_set_by_hand(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ALEX_BED, "off")
    hass.states.async_set(ALEX_PHONE, "off")
    await _start(hass, _sleeper(ALEX, "Alex", SLEEP_SIGNS))
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF
    assert hass.states.get(ALEX_ASLEEP).attributes["sleep_reason"] == "none"

    await _switch(hass, "turn_on")
    assert _state(hass, ALEX_ASLEEP) == STATE_ON
    assert hass.states.get(ALEX_ASLEEP).attributes["sleep_reason"] == "by_hand"

    await _switch(hass, "turn_off")
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF
    assert _state(hass, ALEX_STATUS) == "home"


async def test_asleep_switch_is_unknown_with_the_status(hass: HomeAssistant) -> None:
    await _start(hass, _sleeper(ALEX, "Alex", SLEEP_ENTITY))
    assert _state(hass, ALEX_STATUS) == STATE_UNKNOWN
    assert _state(hass, ALEX_ASLEEP) == STATE_UNKNOWN


async def test_away_cannot_be_asleep(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ALEX_SLEEP, "off")
    await _start(hass, _sleeper(ALEX, "Alex", SLEEP_ENTITY))
    hass.states.async_set(ALEX, "not_home")
    await hass.async_block_till_done()
    freezer.tick(timedelta(minutes=10))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert _state(hass, ALEX_STATUS) == "away"
    assert _state(hass, ALEX_ASLEEP) == STATE_OFF

    with pytest.raises(ServiceValidationError) as error:
        await _switch(hass, "turn_on")
    assert error.value.translation_key == "away_cannot_sleep"
    assert _state(hass, ALEX_STATUS) == "away"


async def test_asleep_switch_comes_and_goes_with_the_mode(
    hass: HomeAssistant,
) -> None:
    hass.states.async_set(ALEX, "home")
    entry = await _start(hass, _sleeper(ALEX, "Alex", SLEEP_NONE))
    pid = next(iter(entry.subentries))
    assert hass.states.get(ALEX_ASLEEP) is None

    subentry = entry.subentries[pid]
    hass.config_entries.async_update_subentry(
        entry,
        subentry,
        data={
            **subentry.data,
            CONF_SLEEP_MODE: SLEEP_ENTITY,
            CONF_SLEEP_ENTITY: ALEX_SLEEP,
        },
    )
    await hass.async_block_till_done()
    assert hass.states.get(ALEX_ASLEEP) is not None

    subentry = entry.subentries[pid]
    hass.config_entries.async_update_subentry(
        entry, subentry, data={**subentry.data, CONF_SLEEP_MODE: SLEEP_NONE}
    )
    await hass.async_block_till_done()
    assert hass.states.get(ALEX_ASLEEP) is None
    assert er.async_get(hass).async_get(ALEX_ASLEEP) is None
    # The status sensor stays.
    assert hass.states.get(ALEX_STATUS) is not None


def test_every_sleep_reason_is_translated() -> None:
    for name in ("strings.json", "translations/en.json", "translations/de.json"):
        data = json.loads((COMPONENT / name).read_text(encoding="utf-8"))
        translated = data["entity"]["switch"]["asleep"]["state_attributes"][
            "sleep_reason"
        ]["state"]
        assert set(translated) == {r.value for r in SleepReason}, name
        assert data["exceptions"]["away_cannot_sleep"]["message"], name
