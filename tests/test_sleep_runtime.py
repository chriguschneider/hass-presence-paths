"""Sleep by signs in Home Assistant (ADR-0014, #305): the household coordinator
runs one `SleepRule` per person with signs and couples it to the household.

Every person, entity and time in here is invented.
"""

from __future__ import annotations

import logging
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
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
    CONF_EARLIEST_WAKE,
    CONF_ENTRY_TYPE,
    CONF_LATEST_WAKE,
    CONF_NIGHT_END,
    CONF_NIGHT_START,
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
    SLEEP_NONE,
    SLEEP_SIGNS,
    SUBENTRY_PERSON,
)
from custom_components.silly_walks.coordinator import storage_key
from custom_components.silly_walks.household.home import HomeStatus
from custom_components.silly_walks.household.person import Status
from custom_components.silly_walks.household_runtime import (
    HouseholdCoordinator,
    household_of,
    sleep_times_of,
)
from custom_components.silly_walks.sleep.rule import SleepReason, SleepTimes

ALEX = "person.alex"
ROBIN = "person.robin"
SAM = "person.sam"
ALEX_BED = "binary_sensor.alex_bed"
ALEX_PHONE = "binary_sensor.alex_phone_charging"
ALEX_SLEEP = "input_boolean.alex_sleeping"
STUDY_LIGHT = "light.study"

# Any winter day: no change of daylight saving time in the night.
DAY = datetime(2027, 1, 11).date()


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


def _at(hour: int, minute: int = 0, days: int = 0) -> datetime:
    """A moment of the home's local time."""
    return datetime.combine(
        DAY + timedelta(days=days),
        time(hour, minute),
        tzinfo=dt_util.get_default_time_zone(),
    )


def _signs(**data: Any) -> dict[str, Any]:
    return {
        CONF_SLEEP_MODE: SLEEP_SIGNS,
        CONF_BED_ENTITY: ALEX_BED,
        CONF_SLEEP_SIGNS: [ALEX_PHONE],
        CONF_SLEEP_AGAINST: [STUDY_LIGHT],
        **data,
    }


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


async def _move(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, moment: datetime
) -> None:
    freezer.move_to(moment)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


async def _set(hass: HomeAssistant, **states: str) -> None:
    names = {
        "alex": ALEX,
        "bed": ALEX_BED,
        "phone": ALEX_PHONE,
        "light": STUDY_LIGHT,
        "sleep": ALEX_SLEEP,
    }
    for key, state in states.items():
        hass.states.async_set(names[key], state)
    await hass.async_block_till_done()


def _pid(entry: MockConfigEntry, entity_id: str = ALEX) -> str:
    return next(
        s.subentry_id for s in entry.subentries.values() if s.unique_id == entity_id
    )


def _status(household: HouseholdCoordinator, entry, entity_id: str = ALEX):
    pid = _pid(entry, entity_id)
    assert household.data is not None
    return next(p for p in household.data.people if p.id == pid).status


def _home(household: HouseholdCoordinator) -> HomeStatus | None:
    assert household.data is not None
    return household.data.home.status


async def _evening(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, **signs: Any
) -> tuple[MockConfigEntry, HouseholdCoordinator]:
    """Alex at home at 21:00, not in bed yet."""
    freezer.move_to(_at(21))
    await _set(hass, alex="home", bed="off", phone="off", light="off")
    entry = _entry(hass, _person(ALEX, "Alex", **_signs(**signs)))
    return entry, await _start(hass, entry)


async def _asleep(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> None:
    """Into bed at 22:30 with the phone charging: asleep after 5 minutes."""
    await _move(hass, freezer, _at(22, 30))
    await _set(hass, bed="on", phone="on")
    await _wait(hass, freezer, 301)


# --- the times ----------------------------------------------------------------


def test_the_times_of_the_home() -> None:
    assert sleep_times_of({}) == SleepTimes()
    assert sleep_times_of(
        {
            CONF_NIGHT_START: "21:30",
            CONF_NIGHT_END: "07:00",
            CONF_EARLIEST_WAKE: "05:00",
            CONF_LATEST_WAKE: "11:00",
        }
    ) == SleepTimes(time(21, 30), time(7, 0), time(5, 0), time(11, 0))
    # Broken or out of order: the defaults, as a whole.
    assert sleep_times_of({CONF_NIGHT_START: "9pm"}) == SleepTimes()
    assert sleep_times_of({CONF_NIGHT_START: "10:00"}) == SleepTimes()


# --- a night ----------------------------------------------------------------


async def test_a_night_from_falling_asleep_to_waking(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    pid = _pid(entry)
    assert _status(household, entry) is Status.HOME
    view = household.sleep_view(pid)
    assert view is not None and view.asleep is False
    assert view.reason is SleepReason.NONE

    await _move(hass, freezer, _at(22, 30))
    await _set(hass, bed="on", phone="on")
    await _wait(hass, freezer, 299)
    # The bed counts after 5 minutes.
    assert _status(household, entry) is Status.HOME
    await _wait(hass, freezer, 2)
    assert _status(household, entry) is Status.ASLEEP
    assert _home(household) is HomeStatus.ASLEEP
    view = household.sleep_view(pid)
    assert view is not None
    assert view.asleep is True and view.reason is SleepReason.SIGNS
    assert (view.bed, view.signs_on, view.signs, view.against_on) == (True, 1, 1, 0)

    # A phone unplugged in the night wakes nobody before the earliest wake-up.
    await _move(hass, freezer, _at(3, 0, days=1))
    await _set(hass, phone="off")
    await _wait(hass, freezer, 600)
    assert _status(household, entry) is Status.ASLEEP

    # The earliest wake-up time: every sign has been off for longer than 2 min.
    await _move(hass, freezer, _at(5, 30, days=1))
    assert _status(household, entry) is Status.HOME
    assert _home(household) is HomeStatus.HOME
    view = household.sleep_view(pid)
    assert view is not None and view.reason is SleepReason.SIGNS_OFF

    # Woken: no sleep again before the next night.
    await _set(hass, phone="on")
    await _wait(hass, freezer, 600)
    assert _status(household, entry) is Status.HOME


async def test_leaving_home_wakes(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    await _asleep(hass, freezer)
    assert _status(household, entry) is Status.ASLEEP

    await _set(hass, alex="not_home")
    # While leaving the person is still there, and asleep is kept.
    view = household.sleep_view(_pid(entry))
    assert view is not None and view.asleep is True
    await _wait(hass, freezer, 301)
    assert _status(household, entry) is Status.AWAY
    view = household.sleep_view(_pid(entry))
    assert view is not None and view.reason is SleepReason.LEFT


async def test_something_against_it_stops_falling_asleep(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    await _set(hass, light="on")
    await _asleep(hass, freezer)
    assert _status(household, entry) is Status.HOME
    view = household.sleep_view(_pid(entry))
    assert view is not None and view.against_on == 1

    await _set(hass, light="off")
    assert _status(household, entry) is Status.ASLEEP


async def test_two_people_the_home_sleeps_when_both_do(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(_at(21))
    await _set(hass, alex="home", bed="off", phone="off", light="off", sleep="off")
    hass.states.async_set(ROBIN, "home")
    entry = _entry(
        hass,
        _person(ALEX, "Alex", **_signs()),
        _person(ROBIN, "Robin", **{CONF_SLEEP_ENTITY: ALEX_SLEEP}),
    )
    household = await _start(hass, entry)
    await _asleep(hass, freezer)
    assert _status(household, entry, ALEX) is Status.ASLEEP
    assert _home(household) is HomeStatus.HOME
    # By an entity, exactly as before.
    await _set(hass, sleep="on")
    assert _status(household, entry, ROBIN) is Status.ASLEEP
    assert _home(household) is HomeStatus.ASLEEP
    assert household.sleep_view(_pid(entry, ROBIN)) is None


# --- how sleep is known -------------------------------------------------------


async def test_none_is_no_sleep_signal_even_with_an_entity(
    hass: HomeAssistant,
) -> None:
    await _set(hass, alex="home", sleep="on")
    entry = _entry(
        hass,
        _person(
            ALEX, "Alex", **{CONF_SLEEP_MODE: SLEEP_NONE, CONF_SLEEP_ENTITY: ALEX_SLEEP}
        ),
    )
    household = await _start(hass, entry)
    assert _status(household, entry) is Status.HOME
    assert household.data is not None
    assert household.data.people[0].sleeping is None
    assert household.sleep_view(_pid(entry)) is None


async def test_switching_from_signs_to_entity_follows_the_entity_at_once(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    await _set(hass, sleep="off")
    await _asleep(hass, freezer)
    assert _status(household, entry) is Status.ASLEEP
    subentry = entry.subentries[_pid(entry)]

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
    assert household_of(hass) is household
    assert _status(household, entry) is Status.HOME
    assert household.sleep_view(_pid(entry)) is None
    # The signs are no input any more, the entity is.
    await _set(hass, phone="off", bed="off")
    await _set(hass, sleep="on")
    assert _status(household, entry) is Status.ASLEEP

    # Back to signs: a new rule starts from the current inputs.
    subentry = entry.subentries[_pid(entry)]
    hass.config_entries.async_update_subentry(
        entry, subentry, data={**subentry.data, CONF_SLEEP_MODE: SLEEP_SIGNS}
    )
    await hass.async_block_till_done()
    assert _status(household, entry) is Status.HOME
    await _set(hass, bed="on", phone="on")
    await _wait(hass, freezer, 301)
    assert _status(household, entry) is Status.ASLEEP


async def test_a_changed_rule_keeps_its_state(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    await _asleep(hass, freezer)
    subentry = entry.subentries[_pid(entry)]
    hass.config_entries.async_update_subentry(
        entry, subentry, data={**subentry.data, CONF_SLEEP_AGAINST: []}
    )
    hass.config_entries.async_update_entry(
        entry, data={**entry.data, CONF_NIGHT_START: "21:00"}
    )
    await hass.async_block_till_done()
    assert _status(household, entry) is Status.ASLEEP
    # The light is no input any more.
    await _set(hass, light="on")
    await _move(hass, freezer, _at(6, 0, days=1))
    assert _status(household, entry) is Status.ASLEEP


async def test_a_person_without_a_bed_or_sign_has_no_sleep_signal(
    hass: HomeAssistant,
) -> None:
    await _set(hass, alex="home", bed="on", phone="on")
    entry = _entry(hass, _person(ALEX, "Alex", **_signs(**{CONF_SLEEP_SIGNS: []})))
    household = await _start(hass, entry)
    assert _status(household, entry) is Status.HOME
    assert household.sleep_view(_pid(entry)) is None


async def test_a_renamed_bed_and_sign_are_followed(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    registry = er.async_get(hass)
    bed = registry.async_get_or_create("binary_sensor", "test", "bed")
    phone = registry.async_get_or_create("binary_sensor", "test", "phone")
    freezer.move_to(_at(22))
    hass.states.async_set(ALEX, "home")
    entry = _entry(
        hass,
        _person(
            ALEX,
            "Alex",
            **_signs(
                **{CONF_BED_ENTITY: bed.entity_id, CONF_SLEEP_SIGNS: [phone.entity_id]}
            ),
        ),
    )
    household = await _start(hass, entry)
    pid = _pid(entry)

    registry.async_update_entity(bed.entity_id, new_entity_id="binary_sensor.bed_b")
    registry.async_update_entity(phone.entity_id, new_entity_id="binary_sensor.ph_b")
    await hass.async_block_till_done()
    assert entry.subentries[pid].data[CONF_BED_ENTITY] == "binary_sensor.bed_b"
    assert entry.subentries[pid].data[CONF_SLEEP_SIGNS] == ["binary_sensor.ph_b"]

    hass.states.async_set("binary_sensor.bed_b", "on")
    hass.states.async_set("binary_sensor.ph_b", "on")
    await _wait(hass, freezer, 301)
    assert _status(household, entry) is Status.ASLEEP


# --- by hand ----------------------------------------------------------------


async def test_by_hand_asleep_and_awake_then_undo(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    pid = _pid(entry)

    token = await household.set_person(pid, Status.ASLEEP)
    assert _status(household, entry) is Status.ASLEEP
    view = household.sleep_view(pid)
    assert view is not None
    assert view.asleep is True and view.reason is SleepReason.BY_HAND
    # The rule agrees, so nothing drifts back.
    await _wait(hass, freezer, 600)
    assert _status(household, entry) is Status.ASLEEP

    assert await household.undo(token) is True
    assert _status(household, entry) is Status.HOME
    view = household.sleep_view(pid)
    assert view is not None and view.asleep is False

    await _asleep(hass, freezer)
    assert _status(household, entry) is Status.ASLEEP
    token = await household.set_person(pid, Status.HOME)
    assert _status(household, entry) is Status.HOME
    # Held awake although everything for sleep still holds.
    await _wait(hass, freezer, 600)
    assert _status(household, entry) is Status.HOME
    view = household.sleep_view(pid)
    assert view is not None and view.reason is SleepReason.BY_HAND

    assert await household.undo(token) is True
    assert _status(household, entry) is Status.ASLEEP
    view = household.sleep_view(pid)
    assert view is not None and view.reason is SleepReason.SIGNS


async def test_away_and_the_home_by_hand_leave_the_rule_alone(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    pid = _pid(entry)
    await _asleep(hass, freezer)

    await household.set_status(HomeStatus.HOME)
    assert _home(household) is HomeStatus.HOME
    view = household.sleep_view(pid)
    assert view is not None and view.reason is SleepReason.SIGNS

    token = await household.set_person(pid, Status.AWAY)
    assert _status(household, entry) is Status.AWAY
    view = household.sleep_view(pid)
    # Away by hand is not there: the rule sees somebody who left, and that
    # does not end the status set by hand.
    assert view is not None and view.reason is SleepReason.LEFT
    await _wait(hass, freezer, 600)
    assert _status(household, entry) is Status.AWAY
    assert await household.undo(token) is True
    # The rule is as it was before the press.
    assert _status(household, entry) is Status.ASLEEP


# --- restart and store ------------------------------------------------------


async def test_a_restart_in_the_night_keeps_a_sleeping_person_asleep(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    entry, household = await _evening(hass, freezer)
    await _asleep(hass, freezer)
    pid = _pid(entry)
    await _stop(hass, entry)
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["sleep"][pid]["asleep"] is True

    # Home Assistant starts again: the states are not there yet.
    for entity_id in (ALEX, ALEX_BED, ALEX_PHONE):
        hass.states.async_remove(entity_id)
    await _wait(hass, freezer, 60)
    household = await _start(hass, entry)
    assert _status(household, entry) is Status.ASLEEP
    await _wait(hass, freezer, 120)
    # Unknown wakes nobody.
    view = household.sleep_view(pid)
    assert view is not None and view.asleep is True

    await _set(hass, alex="home", bed="on", phone="on")
    # Asleep at once: without the stored rule it would take 5 minutes.
    assert _status(household, entry) is Status.ASLEEP


async def test_the_rules_are_stored_by_person(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    entry, household = await _evening(hass, freezer)
    await household.set_person(_pid(entry), Status.ASLEEP)
    saved = hass_storage[storage_key(entry)]["data"]
    assert set(saved["sleep"]) == {_pid(entry)}
    assert saved["sleep"][_pid(entry)]["reason"] == "by_hand"
    assert "household" in saved


# --- unload and logs ----------------------------------------------------------


async def test_unload_removes_every_listener_and_timer(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, _ = await _evening(hass, freezer)
    await _stop(hass, entry)
    before = hass.bus.async_listeners()
    household = await _start(hass, entry)
    # A rule always waits for the next time of day.
    assert household._unsub_timer is not None

    await _stop(hass, entry)
    assert household._unsub_timer is None
    assert household._unsub_states is None
    assert household._unsub_registry is None
    assert household._unsub_stop is None
    after = hass.bus.async_listeners()
    for event, count in after.items():
        assert count <= before.get(event, 0), event

    calls: list[None] = []
    household.async_add_listener(lambda: calls.append(None))
    await _set(hass, bed="on", phone="on")
    await _wait(hass, freezer, 3600)
    assert calls == []


async def test_no_log_line_holds_a_name_or_entity_id(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.silly_walks")
    freezer.move_to(_at(21))
    await _set(hass, alex="home", bed="off", phone="off", light="off")
    entry = _entry(
        hass,
        _person(ALEX, "Alex", **_signs()),
        # Broken: signs without a bed.
        _person(SAM, "Sam", **_signs(**{CONF_BED_ENTITY: None})),
    )
    household = await _start(hass, entry)
    await _asleep(hass, freezer)
    token = await household.set_person(_pid(entry), Status.HOME)
    await household.undo(token)
    await _move(hass, freezer, _at(7, 0, days=1))
    await _stop(hass, entry)

    text = "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("custom_components.silly_walks")
    ).lower()
    assert "person 2" in text
    for word in ("alex", "sam", "person.", "binary_sensor.", "light.", "22:"):
        assert word not in text, word


async def test_by_hand_asleep_after_the_earliest_wake_ends_at_the_latest(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    entry, household = await _evening(hass, freezer)
    pid = _pid(entry)
    # Bed empty all night, somebody sleeps on the sofa and is set asleep at 9.
    await _move(hass, freezer, _at(9, days=1))
    await household.set_person(pid, Status.ASLEEP)
    await _wait(hass, freezer, 3600)
    view = household.sleep_view(pid)
    assert view is not None and view.asleep is True
    assert _status(household, entry) is Status.ASLEEP

    await _move(hass, freezer, _at(12, 1, days=1))
    view = household.sleep_view(pid)
    assert view is not None and view.asleep is False
    assert _status(household, entry) is not Status.ASLEEP
