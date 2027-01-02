"""The household in Home Assistant (ADR-0010): follows the states, keeps them.

One `HouseholdCoordinator` per "Household" entry, on ``entry.runtime_data``. It
feeds `household.Household` the states of each person's `person` entity and
sleep entity and steps it when a state changes, at a press or at its next
change; it never polls. ``data`` is the last `HouseholdView`. A changed setup
applies in place through `Household.update`, never by a reload.

Logs say "person 1", never a name, an entity id, a state or a time.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime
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
    CONF_CAN_STAY_BEHIND,
    CONF_PERSON,
    CONF_SLEEP_ENTITY,
    DOMAIN,
    HOUSEHOLD_UNIQUE_ID,
    SUBENTRY_PERSON,
)
from .coordinator import SAVE_DELAY_S, storage_key
from .household.home import HomeStatus
from .household.household import Household, HouseholdView
from .household.person import PersonConfig, Status

_LOGGER = logging.getLogger(__name__)

HOUSEHOLD_STORAGE_VERSION = 1
KEY_SAVED_AT = "saved_at"
KEY_HOUSEHOLD = "household"

_UNKNOWN = frozenset({STATE_UNAVAILABLE, STATE_UNKNOWN})


@dataclass(frozen=True)
class _Member:
    """One person as set up: the subentry id is the person's id."""

    config: PersonConfig
    person: str
    sleep: str | None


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
            members.append(
                _Member(
                    PersonConfig(
                        subentry_id,
                        subentry.data.get(CONF_CAN_STAY_BEHIND) is True,
                    ),
                    person,
                    _entity_id(subentry.data.get(CONF_SLEEP_ENTITY)),
                )
            )
        return members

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
        # Feeding the same value again changes nothing; an entity that was
        # swapped for another is read at once.
        self._feed_all(now)
        self._subscribe()
        self._step(now)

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
            changed = {
                key: new
                for key in (CONF_PERSON, CONF_SLEEP_ENTITY)
                if subentry.data.get(key) == old
            }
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
        self.household.set_sleep(now, pid, sleeping_of(self._state(member.sleep)))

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

    def _step(self, now: float) -> None:
        view = self.household.step(now)
        if view != self.data:
            self.async_set_updated_data(view)
        self._cancel_timer()
        change = self.household.next_change()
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
        one that is not in the household. Returns the token for undo."""
        now = dt_util.utcnow().timestamp()
        token = self.household.set_person(now, person_id, status)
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
        await self._pressed(now)
        return done

    # -- saving ----------------------------------------------------------

    def _schedule_save(self) -> None:
        if self._save_scheduled or self._snapshot() == self._saved:
            return
        self._save_scheduled = True
        self._store.async_delay_save(self._to_store, SAVE_DELAY_S)

    def _snapshot(self) -> dict[str, Any]:
        snapshot = self.household.saved()
        # The time of the last step alone is no change worth writing.
        snapshot.pop(KEY_SAVED_AT, None)
        return snapshot

    @callback
    def _to_store(self) -> dict[str, Any]:
        self._save_scheduled = False
        self._saved = self._snapshot()
        return {
            KEY_SAVED_AT: dt_util.utcnow().timestamp(),
            KEY_HOUSEHOLD: self.household.saved(),
        }

    async def _save_now(self) -> None:
        # async_save drops a delayed save that is still pending.
        await self._store.async_save(self._to_store())
