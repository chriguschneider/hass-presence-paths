"""The household in Home Assistant (ADR-0010): follows the states, keeps them.

One `HouseholdCoordinator` per "Household" entry, on ``entry.runtime_data``. It
feeds `household.Household` the states of each person's `person` entity and
sleep signal and steps it when a state changes, at a press or at its next
change; it never polls. ``data`` is the last `HouseholdView`. A changed setup
applies in place through `Household.update`, never by a reload.

The sleep signal (ADR-0014) is nothing, the person's sleep entity, or the result
of a `SleepRule` over their bed and signs. A rule reads whether its person is
there from the person's shown status, never whether they are asleep.

Logs say "person 1", never a name, an entity id, a state or a time.
"""

from __future__ import annotations

import copy
import logging
import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, time
from typing import Any, Literal

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import (
    EVENT_HOMEASSISTANT_STOP,
    STATE_HOME,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .const import (
    AWAY_MINUTES_DEFAULT,
    AWAY_MINUTES_MAX,
    CONF_AWAY_MINUTES,
    CONF_BED_ENTITY,
    CONF_CAN_STAY_BEHIND,
    CONF_EARLIEST_WAKE,
    CONF_LATEST_WAKE,
    CONF_NIGHT_END,
    CONF_NIGHT_START,
    CONF_PERSON,
    CONF_SLEEP_AGAINST,
    CONF_SLEEP_ENTITY,
    CONF_SLEEP_SIGNS,
    DOMAIN,
    HOUSEHOLD_UNIQUE_ID,
    SLEEP_ENTITY,
    SLEEP_SIGNS,
    SLEEP_TIMES_DEFAULT,
    SUBENTRY_PERSON,
    sleep_mode,
)
from .coordinator import SAVE_DELAY_S, storage_key
from .household.home import HomeStatus
from .household.household import Household, HouseholdView
from .household.person import PersonConfig, Status
from .sleep.rule import Inputs, SleepRule, SleepTimes, SleepView

_LOGGER = logging.getLogger(__name__)

HOUSEHOLD_STORAGE_VERSION = 1
KEY_SAVED_AT = "saved_at"
KEY_HOUSEHOLD = "household"
KEY_SLEEP = "sleep"

_UNKNOWN = frozenset({STATE_UNAVAILABLE, STATE_UNKNOWN})
_TIME = re.compile(r"([01]\d|2[0-3]):([0-5]\d)")
# The entity ids of a person that a rename is followed for.
_ONE_ENTITY_KEYS = (CONF_PERSON, CONF_SLEEP_ENTITY, CONF_BED_ENTITY)
_LIST_KEYS = (CONF_SLEEP_SIGNS, CONF_SLEEP_AGAINST)


@dataclass(frozen=True)
class _Signs:
    """What a rule reads, and its times: a change of any gives a new rule."""

    times: SleepTimes
    bed: str
    signs: tuple[str, ...]
    against: tuple[str, ...]

    def entity_ids(self) -> set[str]:
        return {self.bed, *self.signs, *self.against}


@dataclass(frozen=True)
class _Member:
    """One person as set up: the subentry id is the person's id.

    ``sleep`` is the sleep entity (mode *entity*), ``signs`` what the rule
    reads (mode *signs*); with mode *none* both are None.
    """

    config: PersonConfig
    person: str
    sleep: str | None
    signs: _Signs | None = None


@dataclass
class _Sleeper:
    """The rule of one person and what it was last given."""

    signs: _Signs
    rule: SleepRule
    inputs: Inputs | None = None
    view: SleepView | None = None


def at_home_of(state: str | None) -> bool | None:
    """``home`` is home; unavailable, unknown or missing is unknown; a zone
    or ``not_home`` is away."""
    if state is None or state in _UNKNOWN:
        return None
    return state == STATE_HOME


def sleeping_of(state: str | None) -> bool | None:
    """``on`` sleeps, ``off`` does not, anything else is unknown."""
    if state == STATE_ON:
        return True
    if state == STATE_OFF:
        return False
    return None


def away_after_s(data: Mapping[str, Any]) -> float:
    """The entry's minutes until somebody who left is away, in seconds."""
    minutes = data.get(CONF_AWAY_MINUTES)
    if (
        not isinstance(minutes, int | float)
        or isinstance(minutes, bool)
        or not 0 <= minutes <= AWAY_MINUTES_MAX
    ):
        minutes = AWAY_MINUTES_DEFAULT
    return float(minutes) * 60.0


def _entity_id(value: Any) -> str | None:
    return value if isinstance(value, str) and "." in value else None


def _entity_ids(value: Any) -> tuple[str, ...]:
    if not isinstance(value, list):
        return ()
    return tuple(dict.fromkeys(e for v in value if (e := _entity_id(v)) is not None))


def _time_of(value: Any) -> time | None:
    match = _TIME.fullmatch(value) if isinstance(value, str) else None
    return time(int(match[1]), int(match[2])) if match else None


def sleep_times_of(data: Mapping[str, Any]) -> SleepTimes:
    """The four times of the home; the defaults when one is broken or they are
    out of order."""
    parsed = {
        key: _time_of(data.get(key, default))
        for key, default in SLEEP_TIMES_DEFAULT.items()
    }
    night_start = parsed[CONF_NIGHT_START]
    night_end = parsed[CONF_NIGHT_END]
    earliest = parsed[CONF_EARLIEST_WAKE]
    latest = parsed[CONF_LATEST_WAKE]
    if night_start is None or night_end is None or earliest is None or latest is None:
        return SleepTimes()
    times = SleepTimes(night_start, night_end, earliest, latest)
    return times if times.valid() else SleepTimes()


def _local(now: float) -> datetime:
    """The rule counts times of day in the home's time zone (ADR-0014)."""
    return dt_util.as_local(dt_util.utc_from_timestamp(now))


def _without_time(saved: dict[str, Any]) -> dict[str, Any]:
    # The time of the last step alone is no change worth writing.
    saved.pop(KEY_SAVED_AT, None)
    return saved


def household_of(hass: HomeAssistant) -> HouseholdCoordinator | None:
    """The household, while its entry is loaded."""
    entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, HOUSEHOLD_UNIQUE_ID
    )
    if entry is None or entry.state is not ConfigEntryState.LOADED:
        return None
    data = getattr(entry, "runtime_data", None)
    return data if isinstance(data, HouseholdCoordinator) else None


def household_store(hass: HomeAssistant, entry: ConfigEntry) -> Store[dict[str, Any]]:
    """The file that keeps the household over a restart: `silly_walks.<entry_id>`."""
    return Store(hass, HOUSEHOLD_STORAGE_VERSION, storage_key(entry))


class HouseholdCoordinator(DataUpdateCoordinator[HouseholdView | None]):
    """Follows the people of the "Household" entry.

    Listeners are called only when the view changes.
    """

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        store: Store[dict[str, Any]],
        stored: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} household",
            update_interval=None,
        )
        self._store = store
        self._started = dt_util.utcnow().timestamp()
        self._members = self._read_members()
        self._away_after_s = away_after_s(entry.data)
        saved = stored.get(KEY_HOUSEHOLD) if isinstance(stored, Mapping) else None
        self.household = Household(
            [m.config for m in self._members],
            self._away_after_s,
            self._started,
            saved if isinstance(saved, Mapping) else None,
        )
        self._sleepers: dict[str, _Sleeper] = {}
        self._shown_sleep: dict[str, SleepView | None] = {}
        saved_sleep = stored.get(KEY_SLEEP) if isinstance(stored, Mapping) else None
        self._sync_sleepers(
            self._started, saved_sleep if isinstance(saved_sleep, Mapping) else None
        )
        # The rule of the person set by the last press, as it was before it.
        self._sleep_undo: tuple[int, str, _Sleeper] | None = None
        self._unsub_states: Callable[[], None] | None = None
        self._unsub_timer: Callable[[], None] | None = None
        self._unsub_registry: Callable[[], None] | None = None
        self._unsub_stop: Callable[[], None] | None = None
        self._saved: dict[str, Any] | None = None
        self._save_scheduled = False
        self._running = False
        self.data = None

    # -- lifecycle -------------------------------------------------------

    async def async_start(self) -> None:
        """Feed the states, listen to them and the registry, step."""
        now = dt_util.utcnow().timestamp()
        self._running = True
        self._unsub_registry = self.hass.bus.async_listen(
            er.EVENT_ENTITY_REGISTRY_UPDATED, self._on_entity_registry
        )
        self._unsub_stop = self.hass.bus.async_listen_once(
            EVENT_HOMEASSISTANT_STOP, self._async_on_hass_stop
        )
        self._feed_all(now)
        self._subscribe()
        self._step(now)
        _LOGGER.debug("The household follows %d people", len(self._members))

    async def async_stop(self) -> None:
        """Stop every listener and the timer, then save now."""
        if not self._running:
            return
        self._running = False
        for name in ("_unsub_registry", "_unsub_stop", "_unsub_states"):
            unsub = getattr(self, name)
            if unsub is not None:
                unsub()
                setattr(self, name, None)
        self._cancel_timer()
        await self._save_now()

    async def _async_on_hass_stop(self, _event: Event) -> None:
        # Fired once: it must not be removed again at unload.
        self._unsub_stop = None
        await self._save_now()

    # -- configuration ---------------------------------------------------

    def _read_members(self) -> list[_Member]:
        entry = self.config_entry
        assert entry is not None
        times = sleep_times_of(entry.data)
        members: list[_Member] = []
        seen: set[str] = set()
        number = 0
        for subentry_id, subentry in entry.subentries.items():
            if subentry.subentry_type != SUBENTRY_PERSON:
                continue
            number += 1
            person = _entity_id(subentry.data.get(CONF_PERSON))
            if person is None or person in seen:
                _LOGGER.warning(
                    "Person %d has no usable person entity and is left out", number
                )
                continue
            seen.add(person)
            mode = sleep_mode(subentry.data)
            sleep: str | None = None
            signs: _Signs | None = None
            if mode == SLEEP_ENTITY:
                sleep = _entity_id(subentry.data.get(CONF_SLEEP_ENTITY))
            elif mode == SLEEP_SIGNS:
                signs = self._signs_of(number, subentry.data, times)
            members.append(
                _Member(
                    PersonConfig(
                        subentry_id,
                        subentry.data.get(CONF_CAN_STAY_BEHIND) is True,
                    ),
                    person,
                    sleep,
                    signs,
                )
            )
        return members

    @staticmethod
    def _signs_of(
        number: int, data: Mapping[str, Any], times: SleepTimes
    ) -> _Signs | None:
        bed = _entity_id(data.get(CONF_BED_ENTITY))
        signs = _entity_ids(data.get(CONF_SLEEP_SIGNS))
        if bed is None or not signs:
            _LOGGER.warning(
                "Person %d has no bed or no sign; their sleep is unknown", number
            )
            return None
        return _Signs(times, bed, signs, _entity_ids(data.get(CONF_SLEEP_AGAINST)))

    def _sync_sleepers(
        self, now: float, saved: Mapping[str, Any] | None = None
    ) -> None:
        """One rule per person with signs. A changed one keeps its state and
        reads its inputs again; one that is no longer needed is dropped."""
        local = _local(now)
        sleepers: dict[str, _Sleeper] = {}
        for member in self._members:
            signs = member.signs
            if signs is None:
                continue
            pid = member.config.id
            old = self._sleepers.get(pid)
            if old is not None and old.signs == signs:
                sleepers[pid] = old
                continue
            if old is not None:
                state: Any = old.rule.saved()
            else:
                state = saved.get(pid) if saved is not None else None
            rule = SleepRule(
                signs.times,
                state if isinstance(state, Mapping) else None,
                now=local,
            )
            sleepers[pid] = _Sleeper(signs, rule)
            # What the rule held so far, before any step: the first step of the
            # household must not see a sleeper awake (#361).
            self.household.set_sleep(now, pid, rule.saved().get("asleep") is True)
        self._sleepers = sleepers

    def sleep_known(self, person_id: str) -> bool:
        """Whether a person's sleep is known: a sleep entity, or usable signs."""
        return any(
            m.config.id == person_id and (m.sleep is not None or m.signs is not None)
            for m in self._members
        )

    def sleep_view(self, person_id: str) -> SleepView | None:
        """Why a person with signs counts as asleep or not (ADR-0014); None for
        a person without signs."""
        sleeper = self._sleepers.get(person_id)
        return sleeper.view if sleeper is not None else None

    async def async_apply(self) -> None:
        """A changed setup, in place: people added, removed or changed, and
        the minutes until away."""
        if not self._running:
            return
        assert self.config_entry is not None
        now = dt_util.utcnow().timestamp()
        self._members = self._read_members()
        self._away_after_s = away_after_s(self.config_entry.data)
        self.household.update(
            [m.config for m in self._members], self._away_after_s, now
        )
        self._sync_sleepers(now)
        # Feeding the same value again changes nothing; an entity that was
        # swapped for another is read at once.
        self._feed_all(now)
        self._subscribe()
        self._step(now)
        # Whose sleep is known can change while the view stays the same; the
        # entities of the sleep follow it.
        self.async_update_listeners()

    @callback
    def _on_entity_registry(
        self, event: Event[er.EventEntityRegistryUpdatedData]
    ) -> None:
        """Follow a renamed entity: its subentry gets the new id."""
        data = event.data
        if data["action"] != "update" or "old_entity_id" not in data:
            return
        old, new = data["old_entity_id"], data["entity_id"]
        entry = self.config_entry
        assert entry is not None
        for subentry in list(entry.subentries.values()):
            if subentry.subentry_type != SUBENTRY_PERSON:
                continue
            changed: dict[str, Any] = {
                key: new for key in _ONE_ENTITY_KEYS if subentry.data.get(key) == old
            }
            for key in _LIST_KEYS:
                value = subentry.data.get(key)
                if isinstance(value, list) and old in value:
                    changed[key] = [new if v == old else v for v in value]
            if changed:
                # The update listener applies it.
                self.hass.config_entries.async_update_subentry(
                    entry, subentry, data={**subentry.data, **changed}
                )

    # -- states and steps ------------------------------------------------

    def _state(self, entity_id: str | None) -> str | None:
        if entity_id is None:
            return None
        state = self.hass.states.get(entity_id)
        return state.state if state is not None else None

    def _feed(self, now: float, member: _Member) -> None:
        pid = member.config.id
        self.household.set_home(now, pid, at_home_of(self._state(member.person)))
        if member.signs is None:
            # With signs the rule gives the signal, in `_step`.
            self.household.set_sleep(
                now,
                pid,
                sleeping_of(self._state(member.sleep)),
                has_signal=member.sleep is not None,
            )

    def _feed_all(self, now: float) -> None:
        for member in self._members:
            self._feed(now, member)

    def _subscribe(self) -> None:
        if self._unsub_states is not None:
            self._unsub_states()
            self._unsub_states = None
        entity_ids = {m.person for m in self._members} | {
            m.sleep for m in self._members if m.sleep is not None
        }
        for member in self._members:
            if member.signs is not None:
                entity_ids |= member.signs.entity_ids()
        if entity_ids:
            self._unsub_states = async_track_state_change_event(
                self.hass, sorted(entity_ids), self._on_state
            )

    @callback
    def _on_state(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        now = dt_util.utcnow().timestamp()
        for member in self._members:
            if entity_id in (member.person, member.sleep):
                self._feed(now, member)
        self._step(now)

    @callback
    def _on_timer(self, _now: datetime) -> None:
        self._unsub_timer = None
        self._step(dt_util.utcnow().timestamp())

    def _cancel_timer(self) -> None:
        if self._unsub_timer is not None:
            self._unsub_timer()
            self._unsub_timer = None

    def _run_rules(self, now: float, view: HouseholdView) -> bool:
        """Give every rule its inputs and the household its result; True if
        there was a rule."""
        if not self._sleepers:
            return False
        local = _local(now)
        shown = {person.id: person.status for person in view.people}
        for pid, sleeper in self._sleepers.items():
            self._give(now, local, pid, sleeper, shown.get(pid))
        return True

    def _give(
        self,
        now: float,
        local: datetime,
        pid: str,
        sleeper: _Sleeper,
        status: Status | None,
    ) -> None:
        """One rule: its inputs for the person's shown ``status``, one step, the
        result to the household."""
        signs = sleeper.signs
        inputs = Inputs(
            # Leaving is still home. Asleep counts as there and nothing more:
            # the person's own sleep is never an input.
            at_home=None if status is None else status is not Status.AWAY,
            bed=sleeping_of(self._state(signs.bed)),
            signs=tuple(sleeping_of(self._state(e)) for e in signs.signs),
            against=tuple(sleeping_of(self._state(e)) for e in signs.against),
        )
        if inputs != sleeper.inputs:
            sleeper.rule.set(local, inputs)
            sleeper.inputs = inputs
        sleeper.view = sleeper.rule.step(local)
        self.household.set_sleep(now, pid, sleeper.view.asleep)

    def _next_change(self) -> float | None:
        due = [
            change.timestamp()
            for sleeper in self._sleepers.values()
            if (change := sleeper.rule.next_change()) is not None
        ]
        change = self.household.next_change()
        if change is not None:
            due.append(change)
        return min(due) if due else None

    def _step(self, now: float) -> None:
        view = self.household.step(now)
        # The rules read who is there from this view; what they give is the
        # sleep signal of a second step at the same time.
        if self._run_rules(now, view):
            view = self.household.step(now)
        sleep = {pid: s.view for pid, s in self._sleepers.items()}
        if view != self.data:
            self.async_set_updated_data(view)
        elif sleep != self._shown_sleep:
            # The page shows why somebody sleeps; the counts of signs are not
            # part of the household's view.
            self.async_update_listeners()
        self._shown_sleep = sleep
        self._cancel_timer()
        change = self._next_change()
        if change is not None and self._running:
            self._unsub_timer = async_track_point_in_utc_time(
                self.hass, self._on_timer, dt_util.utc_from_timestamp(change)
            )
        self._schedule_save()

    # -- presses ---------------------------------------------------------

    async def _pressed(self, now: float) -> None:
        self._step(now)
        await self._save_now()

    async def leave(self, mode: Literal["away", "holidays"]) -> int:
        """We are leaving; returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.leave(now, mode)
        await self._pressed(now)
        return token

    async def we_are_here(self) -> int:
        """We are here; returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.we_are_here(now)
        await self._pressed(now)
        return token

    async def set_status(self, status: HomeStatus) -> int:
        """That is wrong, for the home; returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.set_status(now, status)
        await self._pressed(now)
        return token

    async def set_holidays(self, on: bool) -> int:
        """Switch holidays; returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.set_holidays(now, on)
        await self._pressed(now)
        return token

    async def set_person(self, person_id: str, status: Status) -> int:
        """That is wrong, for a person (by subentry id); raises KeyError for
        one that is not in the household. Returns the token for undo.

        For a person with signs, asleep and home set the rule too, so that the
        two never disagree. Away is the household's alone: the rule only sees
        it, as it would after the press.
        """
        now = dt_util.utcnow().timestamp()
        status = Status(status)
        sleeper = self._sleepers.get(person_id)
        before: _Sleeper | None = None
        if sleeper is not None:
            before = copy.deepcopy(sleeper)
            local = _local(now)
            if status is Status.AWAY:
                # Before the press: what the rule makes of it must not count
                # as a change that ends the status set by hand.
                self._give(now, local, person_id, sleeper, status)
            else:
                sleeper.rule.force(local, status is Status.ASLEEP)
                sleeper.view = sleeper.rule.step(local)
                self.household.set_sleep(now, person_id, sleeper.view.asleep)
        token = self.household.set_person(now, person_id, status)
        self._sleep_undo = None if before is None else (token, person_id, before)
        await self._pressed(now)
        return token

    async def set_visitors(self, on: bool) -> int:
        """Switch the visitors; returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.set_visitors(now, on)
        await self._pressed(now)
        return token

    async def undo(self, token: int) -> bool:
        """Take back the last press; False for any other token."""
        now = dt_util.utcnow().timestamp()
        done = self.household.undo(now, token)
        kept = self._sleep_undo
        if done and kept is not None and kept[0] == token:
            _, pid, sleeper = kept
            current = self._sleepers.get(pid)
            # Only while the setup of the rule is still the same.
            if current is not None and current.signs == sleeper.signs:
                self._sleepers[pid] = sleeper
        if done:
            self._sleep_undo = None
        await self._pressed(now)
        return done

    # -- saving ----------------------------------------------------------

    def _schedule_save(self) -> None:
        if self._save_scheduled or self._snapshot() == self._saved:
            return
        self._save_scheduled = True
        self._store.async_delay_save(self._to_store, SAVE_DELAY_S)

    def _snapshot(self) -> dict[str, Any]:
        return {
            KEY_HOUSEHOLD: _without_time(self.household.saved()),
            KEY_SLEEP: {
                pid: _without_time(sleeper.rule.saved())
                for pid, sleeper in self._sleepers.items()
            },
        }

    @callback
    def _to_store(self) -> dict[str, Any]:
        self._save_scheduled = False
        self._saved = self._snapshot()
        now = dt_util.utcnow().timestamp()
        return {
            KEY_SAVED_AT: now,
            # The age of the snapshot is counted from here, not from the last
            # step: a quiet day must not drop the people at a restart.
            KEY_HOUSEHOLD: self.household.saved(now),
            KEY_SLEEP: {
                pid: sleeper.rule.saved() for pid, sleeper in self._sleepers.items()
            },
        }

    async def _save_now(self) -> None:
        # async_save drops a delayed save that is still pending.
        await self._store.async_save(self._to_store())
