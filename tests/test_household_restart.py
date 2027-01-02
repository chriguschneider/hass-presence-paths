"""A restart or a reload of the household changes nothing that the states do not
say (ADR-0010, ADR-0014, #361).

Every person, entity and time in here is invented.
"""

from __future__ import annotations

from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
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
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_MODE,
    CONF_SLEEP_SIGNS,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_TITLE,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SLEEP_ENTITY,
    SLEEP_SIGNS,
    SUBENTRY_PERSON,
)
from custom_components.silly_walks.coordinator import storage_key
from custom_components.silly_walks.household.home import HomeReason, HomeStatus
from custom_components.silly_walks.household.household import (
    SAVED_PEOPLE_MAX_AGE_S,
    Household,
)
from custom_components.silly_walks.household.person import (
    Person,
    PersonConfig,
    PersonReason,
    PersonView,
    Status,
)
from custom_components.silly_walks.household_runtime import (
    HouseholdCoordinator,
    household_of,
)

ALEX = "person.alex"
ROBIN = "person.robin"
ALEX_SLEEP = "input_boolean.alex_sleeping"
ALEX_BED = "binary_sensor.alex_bed"
ALEX_PHONE = "binary_sensor.alex_phone_charging"
STUDY_LIGHT = "light.study"

# Any winter day: no change of daylight saving time in the night.
DAY = datetime(2027, 1, 11).date()


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _at(hour: int, minute: int = 0) -> datetime:
    """A moment of the home's local time."""
    return datetime.combine(
        DAY, time(hour, minute), tzinfo=dt_util.get_default_time_zone()
    )


def _person(entity_id: str, title: str, **data: Any) -> dict[str, Any]:
    return {
        "data": {
            CONF_PERSON: entity_id,
            CONF_COLOR: PERSON_COLORS[0],
            CONF_CAN_STAY_BEHIND: False,
            **data,
        },
        "subentry_type": SUBENTRY_PERSON,
        "title": title,
        "unique_id": entity_id,
    }


def _entry(hass: HomeAssistant, *people: dict[str, Any]) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=HOUSEHOLD_TITLE,
        unique_id=HOUSEHOLD_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD, CONF_AWAY_MINUTES: 5},
        subentries_data=list(people),
    )
    entry.add_to_hass(hass)
    return entry


async def _start(hass: HomeAssistant, entry: MockConfigEntry) -> HouseholdCoordinator:
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    household = household_of(hass)
    assert household is not None
    return household


async def _stop(hass: HomeAssistant, entry: MockConfigEntry) -> None:
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()


async def _wait(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, seconds: float
) -> None:
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


async def _set(hass: HomeAssistant, **states: str) -> None:
    for entity_id, state in states.items():
        hass.states.async_set(entity_id, state)
    await hass.async_block_till_done()


def _pid(entry: MockConfigEntry, entity_id: str = ALEX) -> str:
    return next(
        s.subentry_id for s in entry.subentries.values() if s.unique_id == entity_id
    )


def _view(
    household: HouseholdCoordinator, entry: MockConfigEntry, entity_id: str = ALEX
) -> PersonView:
    pid = _pid(entry, entity_id)
    assert household.data is not None
    return next(p for p in household.data.people if p.id == pid)


def _home(household: HouseholdCoordinator) -> HomeStatus | None:
    assert household.data is not None
    return household.data.home.status


# --- 1. asleep by entity, the entity not there yet ---------------------------


async def test_an_unusable_sleep_entity_keeps_asleep_for_the_start_wait(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    await _set(hass, **{ALEX: "home", ALEX_SLEEP: "on", ROBIN: "home"})
    entry = _entry(
        hass,
        _person(
            ALEX,
            "Alex",
            **{CONF_SLEEP_MODE: SLEEP_ENTITY, CONF_SLEEP_ENTITY: ALEX_SLEEP},
        ),
        _person(ROBIN, "Robin"),
    )
    household = await _start(hass, entry)
    assert _view(household, entry).status is Status.ASLEEP
    since = _view(household, entry).since
    await _stop(hass, entry)

    # Home Assistant starts again: the person is there, the switch is not yet.
    await _wait(hass, freezer, 60)
    await _set(hass, **{ALEX_SLEEP: "unavailable"})
    household = await _start(hass, entry)
    alex = _view(household, entry)
    assert alex.status is Status.ASLEEP
    assert alex.since == since
    # Robin has no sleep signal: home as before, nothing to wait for.
    assert _view(household, entry, ROBIN).status is Status.HOME
    await _wait(hass, freezer, 89)
    assert _view(household, entry).status is Status.ASLEEP

    # After 90 s the current rule applies: an unusable sleep entity is no sleep.
    await _wait(hass, freezer, 2)
    assert _view(household, entry).status is Status.HOME


async def test_a_usable_sleep_entity_counts_at_once(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    await _set(hass, **{ALEX: "home", ALEX_SLEEP: "on"})
    entry = _entry(
        hass,
        _person(
            ALEX,
            "Alex",
            **{CONF_SLEEP_MODE: SLEEP_ENTITY, CONF_SLEEP_ENTITY: ALEX_SLEEP},
        ),
    )
    await _start(hass, entry)
    await _stop(hass, entry)
    await _set(hass, **{ALEX_SLEEP: "off"})
    household = await _start(hass, entry)
    assert _view(household, entry).status is Status.HOME


def test_a_person_without_a_sleep_signal_is_not_kept_asleep() -> None:
    saved = {"status": "asleep", "since": 10.0}
    without = Person(PersonConfig("alex"), 300.0, 100.0, saved)
    without.set_home(100.0, True)
    without.set_sleep(100.0, None, has_signal=False)
    assert without.step(100.0).status is Status.HOME
    assert without.next_change() is None

    unusable = Person(PersonConfig("alex"), 300.0, 100.0, saved)
    unusable.set_home(100.0, True)
    unusable.set_sleep(100.0, None)
    view = unusable.step(100.0)
    assert (view.status, view.reason, view.since) == (
        Status.ASLEEP,
        PersonReason.ASLEEP,
        10.0,
    )
    assert unusable.next_change() == 190.0
    assert unusable.step(190.0).status is Status.HOME


# --- 2. asleep by signs ------------------------------------------------------


async def test_a_restart_with_signs_keeps_since_and_the_home_set_by_hand(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    freezer.move_to(_at(21))
    await _set(
        hass, **{ALEX: "home", ALEX_BED: "off", ALEX_PHONE: "off", STUDY_LIGHT: "off"}
    )
    entry = _entry(
        hass,
        _person(
            ALEX,
            "Alex",
            **{
                CONF_SLEEP_MODE: SLEEP_SIGNS,
                CONF_BED_ENTITY: ALEX_BED,
                CONF_SLEEP_SIGNS: [ALEX_PHONE],
                CONF_SLEEP_AGAINST: [STUDY_LIGHT],
            },
        ),
    )
    household = await _start(hass, entry)
    freezer.move_to(_at(22, 30))
    await _set(hass, **{ALEX_BED: "on", ALEX_PHONE: "on"})
    await _wait(hass, freezer, 301)
    assert _view(household, entry).status is Status.ASLEEP
    person_since = _view(household, entry).since
    # That is wrong: somebody is still up.
    await household.set_status(HomeStatus.HOME)
    assert household.data is not None
    home_since = household.data.home.since
    await _stop(hass, entry)

    await _wait(hass, freezer, 60)
    household = await _start(hass, entry)
    alex = _view(household, entry)
    assert alex.status is Status.ASLEEP
    assert alex.since == person_since
    assert household.data is not None
    assert household.data.home.status is HomeStatus.HOME
    assert household.data.home.reason is HomeReason.BY_HAND
    assert household.data.home.since == home_since
    saved = hass_storage[storage_key(entry)]["data"]["household"]
    assert saved["home"]["status"] == "home"


# --- 3. the age of the snapshot ----------------------------------------------


async def test_a_quiet_day_keeps_the_people_over_a_restart(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    await _set(hass, **{ALEX: "home"})
    entry = _entry(hass, _person(ALEX, "Alex"))
    await _start(hass, entry)
    await _wait(hass, freezer, 31)
    # Nothing changes for longer than the snapshot may be old.
    await _wait(hass, freezer, SAVED_PEOPLE_MAX_AGE_S + 3600)
    await _stop(hass, entry)
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["household"]["saved_at"] == pytest.approx(dt_util.utcnow().timestamp())

    await _wait(hass, freezer, 60)
    await _set(hass, **{ALEX: "not_home"})
    household = await _start(hass, entry)
    alex = _view(household, entry)
    # Home was restored, so leaving takes its time.
    assert (alex.status, alex.reason) == (Status.HOME, PersonReason.LEAVING)
    await _wait(hass, freezer, 301)
    assert _view(household, entry).status is Status.AWAY


def test_the_time_of_saving_is_passed_in() -> None:
    household = Household([PersonConfig("alex")], 300.0, 0.0)
    household.set_home(0.0, "alex", True)
    household.step(0.0)
    assert household.saved()["saved_at"] == 0.0
    assert household.saved(50_000.0)["saved_at"] == 50_000.0
    back = Household([PersonConfig("alex")], 300.0, 50_060.0, household.saved(50_000.0))
    back.set_home(50_060.0, "alex", False)
    view = back.step(50_060.0)
    assert view.people[0].reason is PersonReason.LEAVING
