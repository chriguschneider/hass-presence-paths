"""The household in Home Assistant (ADR-0010, #281): follows the states of its
people and keeps what must survive a restart.

Every person and entity in here is invented.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.config_entries import ConfigEntryState, ConfigSubentry
from homeassistant.core import HomeAssistant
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
    CONF_SLEEP_ENTITY,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    HOUSEHOLD_TITLE,
    HOUSEHOLD_UNIQUE_ID,
    PERSON_COLORS,
    SUBENTRY_PERSON,
)
from custom_components.silly_walks.coordinator import storage_key
from custom_components.silly_walks.household.home import HomeReason, HomeStatus
from custom_components.silly_walks.household.person import Status
from custom_components.silly_walks.household_runtime import (
    HouseholdCoordinator,
    at_home_of,
    away_after_s,
    household_of,
    sleeping_of,
)

ALEX = "person.alex"
ROBIN = "person.robin"
SAM = "person.sam"
ALEX_SLEEP = "input_boolean.alex_sleeping"


@pytest.fixture(autouse=True)
def config_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    hass.config.config_dir = str(tmp_path)
    return tmp_path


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


def _entry(
    hass: HomeAssistant, *people: dict[str, Any], **data: Any
) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=HOUSEHOLD_TITLE,
        unique_id=HOUSEHOLD_UNIQUE_ID,
        data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD, CONF_AWAY_MINUTES: 5, **data},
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


async def _wait(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, seconds: float
) -> None:
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()


def _pid(entry: MockConfigEntry, entity_id: str) -> str:
    return next(
        s.subentry_id for s in entry.subentries.values() if s.unique_id == entity_id
    )


def _status(household: HouseholdCoordinator, entry, entity_id: str):
    pid = _pid(entry, entity_id)
    assert household.data is not None
    return next(p for p in household.data.people if p.id == pid).status


def _home(household: HouseholdCoordinator) -> HomeStatus | None:
    assert household.data is not None
    return household.data.home.status


# --- inputs -----------------------------------------------------------------


def test_inputs() -> None:
    assert at_home_of("home") is True
    assert at_home_of("not_home") is False
    assert at_home_of("Work") is False
    for state in ("unavailable", "unknown", None):
        assert at_home_of(state) is None
    assert sleeping_of("on") is True
    assert sleeping_of("off") is False
    for state in ("unavailable", "unknown", None, "home"):
        assert sleeping_of(state) is None
    assert away_after_s({CONF_AWAY_MINUTES: 10}) == 600
    for broken in ({}, {CONF_AWAY_MINUTES: "5"}, {CONF_AWAY_MINUTES: True}):
        assert away_after_s(broken) == 300
    assert away_after_s({CONF_AWAY_MINUTES: 61}) == 300


# --- following the states ---------------------------------------------------


async def test_home_away_after_the_time_unknown(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ROBIN, "home")
    entry = _entry(hass, _person(ALEX, "Alex"), _person(ROBIN, "Robin"))
    household = await _start(hass, entry)
    assert _status(household, entry, ALEX) is Status.HOME
    assert _home(household) is HomeStatus.HOME

    hass.states.async_set(ALEX, "Work")
    await hass.async_block_till_done()
    # Leaving counts after 5 minutes without a break.
    assert _status(household, entry, ALEX) is Status.HOME
    await _wait(hass, freezer, 299)
    assert _status(household, entry, ALEX) is Status.HOME
    await _wait(hass, freezer, 2)
    assert _status(household, entry, ALEX) is Status.AWAY
    assert _home(household) is HomeStatus.HOME

    hass.states.async_set(ROBIN, "not_home")
    await _wait(hass, freezer, 301)
    assert _home(household) is HomeStatus.AWAY

    hass.states.async_set(ALEX, "unavailable")
    hass.states.async_set(ROBIN, "unknown")
    await hass.async_block_till_done()
    assert _status(household, entry, ALEX) is None
    assert _home(household) is None

    hass.states.async_set(ROBIN, "home")
    await hass.async_block_till_done()
    # Coming home counts at once.
    assert _status(household, entry, ROBIN) is Status.HOME
    assert _home(household) is HomeStatus.HOME


async def test_a_missing_entity_is_unknown(hass: HomeAssistant) -> None:
    entry = _entry(hass, _person(ALEX, "Alex"))
    household = await _start(hass, entry)
    assert _status(household, entry, ALEX) is None
    assert household.data is not None
    assert household.data.home.reason is HomeReason.NO_DATA


async def test_asleep(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ALEX_SLEEP, "off")
    entry = _entry(hass, _person(ALEX, "Alex", **{CONF_SLEEP_ENTITY: ALEX_SLEEP}))
    household = await _start(hass, entry)
    assert _status(household, entry, ALEX) is Status.HOME

    hass.states.async_set(ALEX_SLEEP, "on")
    await hass.async_block_till_done()
    assert _status(household, entry, ALEX) is Status.ASLEEP
    assert _home(household) is HomeStatus.ASLEEP

    hass.states.async_set(ALEX_SLEEP, "unavailable")
    await hass.async_block_till_done()
    assert _status(household, entry, ALEX) is Status.HOME


async def test_listeners_only_when_the_view_changes(hass: HomeAssistant) -> None:
    hass.states.async_set(ALEX, "home")
    entry = _entry(hass, _person(ALEX, "Alex"))
    household = await _start(hass, entry)
    calls: list[None] = []
    household.async_add_listener(lambda: calls.append(None))

    hass.states.async_set(ALEX, "home", {"source": "phone"})
    await hass.async_block_till_done()
    assert calls == []

    hass.states.async_set(ALEX, "not_home")
    await hass.async_block_till_done()
    # Leaving: the status stays home, the reason changes.
    assert len(calls) == 1


async def test_a_renamed_entity_is_followed(hass: HomeAssistant) -> None:
    registry = er.async_get(hass)
    registered = registry.async_get_or_create("person", "test", "alex")
    hass.states.async_set(registered.entity_id, "home")
    entry = _entry(hass, _person(registered.entity_id, "Alex"))
    household = await _start(hass, entry)
    pid = next(iter(entry.subentries))

    registry.async_update_entity(registered.entity_id, new_entity_id="person.alex_b")
    await hass.async_block_till_done()
    assert entry.subentries[pid].data[CONF_PERSON] == "person.alex_b"

    hass.states.async_set("person.alex_b", "home")
    await hass.async_block_till_done()
    assert household.data is not None
    assert household.data.people[0].status is Status.HOME
    assert household.data.people[0].at_home is True


# --- presses ----------------------------------------------------------------


async def test_presses_step_save_at_once_and_undo(
    hass: HomeAssistant, hass_storage: dict[str, Any]
) -> None:
    hass.states.async_set(ALEX, "home")
    entry = _entry(hass, _person(ALEX, "Alex"))
    household = await _start(hass, entry)

    token = await household.leave("away")
    assert isinstance(token, int)
    assert _home(household) is HomeStatus.AWAY
    saved = hass_storage[storage_key(entry)]["data"]
    assert saved["household"]["home"]["status"] == "away"
    assert isinstance(saved["saved_at"], float)
    # Nobody's sleep is known by signs: no rule to keep.
    assert saved["sleep"] == {}

    assert await household.undo(token) is True
    assert _home(household) is HomeStatus.HOME
    assert hass_storage[storage_key(entry)]["data"]["household"]["home"] is None
    assert await household.undo(token) is False

    await household.set_visitors(True)
    assert household.data is not None and household.data.visitors is True
    await household.set_holidays(True)
    assert _home(household) is HomeStatus.HOLIDAYS
    await household.set_holidays(False)
    await household.set_status(HomeStatus.AWAY)
    assert _home(household) is HomeStatus.AWAY
    await household.we_are_here()
    assert _home(household) is HomeStatus.HOME
    await household.set_person(_pid(entry, ALEX), Status.ASLEEP)
    assert _status(household, entry, ALEX) is Status.ASLEEP
    with pytest.raises(KeyError):
        await household.set_person("no-such-person", Status.HOME)


# --- restart ----------------------------------------------------------------


async def test_a_restart_keeps_holidays_visitors_and_nobody_is_away(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ROBIN, "home")
    entry = _entry(hass, _person(ALEX, "Alex"), _person(ROBIN, "Robin"))
    household = await _start(hass, entry)
    await household.set_visitors(True)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    # Home Assistant starts again: the people are not there yet.
    hass.states.async_remove(ALEX)
    hass.states.async_set(ROBIN, "unknown")
    await _wait(hass, freezer, 60)
    household = await _start(hass, entry)
    assert household.data is not None
    assert household.data.visitors is True
    assert _status(household, entry, ALEX) is Status.HOME
    assert _status(household, entry, ROBIN) is Status.HOME
    await _wait(hass, freezer, 89)
    assert _status(household, entry, ALEX) is Status.HOME
    await _wait(hass, freezer, 2)
    # After 90 s an unusable signal is unknown, never away.
    assert _status(household, entry, ALEX) is None

    await household.set_holidays(True)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    household = await _start(hass, entry)
    assert _home(household) is HomeStatus.HOLIDAYS
    assert household.data is not None and household.data.visitors is True


async def test_saved_later_on_a_change_and_removed_with_the_entry(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    hass.states.async_set(ALEX, "home")
    entry = _entry(hass, _person(ALEX, "Alex"))
    await _start(hass, entry)
    await _wait(hass, freezer, 31)
    assert storage_key(entry) in hass_storage

    assert await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert storage_key(entry) not in hass_storage


# --- setup in place ---------------------------------------------------------


async def test_adding_and_removing_a_person_applies_without_reload(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ROBIN, "not_home")
    entry = _entry(hass, _person(ALEX, "Alex"))
    household = await _start(hass, entry)
    await household.set_visitors(True)

    with patch.object(
        hass.config_entries, "async_reload", wraps=hass.config_entries.async_reload
    ) as reload:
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
        assert household_of(hass) is household
        assert household.data is not None
        assert len(household.data.people) == 2
        assert _status(household, entry, ROBIN) is Status.AWAY

        hass.config_entries.async_update_entry(
            entry, data={**entry.data, CONF_AWAY_MINUTES: 10}
        )
        await hass.async_block_till_done()
        hass.states.async_set(ALEX, "not_home")
        await _wait(hass, freezer, 301)
        assert _status(household, entry, ALEX) is Status.HOME
        await _wait(hass, freezer, 300)
        assert _status(household, entry, ALEX) is Status.AWAY

        hass.config_entries.async_remove_subentry(entry, _pid(entry, ALEX))
        await hass.async_block_till_done()
        assert len(household.data.people) == 1

    reload.assert_not_called()
    assert entry.state is ConfigEntryState.LOADED
    # What was kept stays.
    assert household.data.visitors is True

    # A state of a removed person is no input any more.
    hass.states.async_set(ALEX, "home")
    await hass.async_block_till_done()
    assert len(household.data.people) == 1


# --- unload -----------------------------------------------------------------


async def test_unload_removes_every_listener_and_timer(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    hass.states.async_set(ALEX, "home")
    hass.states.async_set(ALEX_SLEEP, "off")
    entry = _entry(hass, _person(ALEX, "Alex", **{CONF_SLEEP_ENTITY: ALEX_SLEEP}))
    # Once, so that what the integration itself registers is in `before`.
    await _start(hass, entry)
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    before = hass.bus.async_listeners()
    household = await _start(hass, entry)
    hass.states.async_set(ALEX, "not_home")
    await hass.async_block_till_done()
    assert household._unsub_timer is not None

    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert household_of(hass) is None
    assert household._unsub_timer is None
    assert household._unsub_states is None
    assert household._unsub_registry is None
    assert household._unsub_stop is None

    after = hass.bus.async_listeners()
    for event, count in after.items():
        assert count <= before.get(event, 0), event

    with patch.object(household, "_step") as step:
        hass.states.async_set(ALEX, "home")
        await _wait(hass, freezer, 600)
    step.assert_not_called()


# --- logs -------------------------------------------------------------------


async def test_no_log_line_holds_a_name_or_entity_id(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG, logger="custom_components.silly_walks")
    hass.states.async_set(ALEX, "home")
    entry = _entry(
        hass,
        _person(ALEX, "Alex", **{CONF_SLEEP_ENTITY: ALEX_SLEEP}),
        _person(SAM, "Sam"),
        # Broken: no person entity.
        {
            "data": {CONF_PERSON: None},
            "subentry_type": SUBENTRY_PERSON,
            "title": "Robin",
            "unique_id": "robin",
        },
    )
    household = await _start(hass, entry)
    hass.states.async_set(ALEX, "not_home")
    await _wait(hass, freezer, 400)
    await household.leave("holidays")
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()

    # Only the integration's own lines; the test harness logs what it stores.
    text = "\n".join(
        record.getMessage()
        for record in caplog.records
        if record.name.startswith("custom_components.silly_walks")
    ).lower()
    assert "person 3" in text
    for word in ("alex", "robin", "sam", "person.", "input_boolean.", "holidays"):
        assert word not in text, word
