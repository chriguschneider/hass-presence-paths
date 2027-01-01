"""Rooms from signals (ADR-0012): the "Rooms" entry follows its signals.

One `SignalRooms` per "Rooms" entry, on ``entry.runtime_data``. It keeps one
`engine.signals.SignalRoom` per `signal_room` subentry, feeds it the states of
its signals and steps it when a state changes or at its next change; it never
polls. A changed subentry applies in place, never by a reload.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from homeassistant.components.binary_sensor import ENTITY_ID_FORMAT
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntry,
    ConfigEntryChange,
    ConfigEntryState,
    ConfigSubentry,
)
from homeassistant.const import EVENT_HOMEASSISTANT_STOP, Platform
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
)
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util
from homeassistant.util import slugify

from .areas import area_of
from .binary_sensor import OccupiedBinarySensor
from .const import (
    CONF_AREA,
    CONF_SIGNALS,
    DOMAIN,
    ROOMS_UNIQUE_ID,
    SUBENTRY_SIGNAL_ROOM,
    is_rooms_entry,
)
from .coordinator import SAVE_DELAY_S, SNAPSHOT_MAX_AGE_S, storage_key
from .engine.signals import (
    MINUTES_MAX,
    SIGNALS_MAX,
    Count,
    Kind,
    Role,
    Signal,
    SignalRoom,
    State,
    kind_of,
    value_of,
)
from .entity import MODEL_ROOM, SECTION_ROOMS, device_fields
from .model import FloorModel, build

_LOGGER = logging.getLogger(__name__)

ROOMS_STORAGE_VERSION = 1
KEY_ENTITY_ID = "entity_id"
KEY_ROLE = "role"
KEY_MINUTES = "minutes"

# What an entity that is no signal any more is fed: always None, so it only
# counts as missing.
_NO_SIGNAL = Kind(Count.WHILE_ON, False, Role.HOLDS, 0)


@dataclass(frozen=True)
class SignalView:
    """One signal as the page shows it."""

    entity_id: str
    on: bool
    stuck: bool
    missing: bool
    since: float | None
    # Of the kind, so the page can rank a room from the setup alone.
    detector: bool = False


@dataclass(frozen=True)
class RoomView:
    subentry_id: str
    signals: tuple[SignalView, ...]


@dataclass(frozen=True)
class _Stored:
    """One stored signal; role and minutes None when not given or not valid."""

    entity_id: str
    role: Role | None
    minutes: int | None


def parse_signals(data: Mapping[str, Any]) -> tuple[_Stored, ...]:
    """The signals of a subentry; broken items and repeats are left out."""
    raw = data.get(CONF_SIGNALS)
    if not isinstance(raw, list | tuple):
        return ()
    found: list[_Stored] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        entity_id = item.get(KEY_ENTITY_ID)
        if not isinstance(entity_id, str) or "." not in entity_id:
            continue
        if entity_id in seen:
            continue
        seen.add(entity_id)
        role = item.get(KEY_ROLE)
        minutes = item.get(KEY_MINUTES)
        found.append(
            _Stored(
                entity_id,
                Role(role) if role in tuple(Role) else None,
                minutes
                if isinstance(minutes, int)
                and not isinstance(minutes, bool)
                and 0 <= minutes <= MINUTES_MAX
                else None,
            )
        )
        if len(found) >= SIGNALS_MAX:
            break
    return tuple(found)


def _domain(entity_id: str) -> str:
    return entity_id.split(".", 1)[0]


def _device_class(hass: HomeAssistant, entity_id: str, entry: Any) -> str | None:
    state = hass.states.get(entity_id)
    device_class = state.attributes.get("device_class") if state else None
    if device_class is None and entry is not None:
        device_class = entry.device_class or entry.original_device_class
    return device_class


def signal_class(hass: HomeAssistant, entity_id: str) -> dict[str, Any]:
    """What the page needs to draw the symbol of a signal: the kind, never the
    entity (ADR-0011)."""
    entry = er.async_get(hass).async_get(entity_id)
    return {
        "domain": _domain(entity_id),
        "device_class": _device_class(hass, entity_id, entry),
    }


def signal_kind(hass: HomeAssistant, entity_id: str) -> Kind | None:
    """The kind from the domain and the device class (the state's, else the
    registry's); None for what is no signal, and for this integration's own
    entities (ADR-0012)."""
    entry = er.async_get(hass).async_get(entity_id)
    if entry is not None and entry.platform == DOMAIN:
        return None
    return kind_of(_domain(entity_id), _device_class(hass, entity_id, entry))


def _signal(stored: _Stored, kind: Kind | None) -> Signal:
    real = kind or _NO_SIGNAL
    role = stored.role or real.role
    minutes = real.minutes if stored.minutes is None else stored.minutes
    if real.count is not Count.WHILE_ON:
        # What counts from a moment counts at least a minute (ADR-0012).
        minutes = max(1, minutes)
    return Signal(stored.entity_id, real, role, minutes * 60.0)


class _Room:
    """One room from signals and what it was built from."""

    def __init__(
        self,
        subentry: ConfigSubentry,
        stored: tuple[_Stored, ...],
        kinds: dict[str, Kind | None],
        engine: SignalRoom,
    ) -> None:
        self.subentry_id = subentry.subentry_id
        self.area_id: str | None = subentry.data.get(CONF_AREA)
        self.title = subentry.title
        self.stored = stored
        self.kinds = kinds
        self.signals = tuple(_signal(s, kinds[s.entity_id]) for s in stored)
        self.engine = engine
        self.state: State | None = None


def rooms_of(hass: HomeAssistant) -> SignalRooms | None:
    """The rooms from signals, while the "Rooms" entry is loaded."""
    entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    if entry is None or entry.state is not ConfigEntryState.LOADED:
        return None
    data = getattr(entry, "runtime_data", None)
    return data if isinstance(data, SignalRooms) else None


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _occupied_id(subject_id: str) -> str:
    return f"{subject_id}_occupied"


def claimed_areas(hass: HomeAssistant) -> set[str]:
    """The areas the drawn rooms of every floor claim (ADR-0012).

    From the configuration, not from what is loaded: a floor that is switched
    off, not yet set up or just reloading still claims its areas, so the area's
    entity is never made twice, whatever loads first.
    """
    claimed: set[str] = set()
    for entry in hass.config_entries.async_entries(DOMAIN):
        if is_rooms_entry(entry):
            continue
        for room in build(entry).rooms:
            area = area_of(hass, entry.entry_id, room.id, room.name)
            if area is not None:
                claimed.add(area.id)
    return claimed


async def async_take_over(
    hass: HomeAssistant, entry: ConfigEntry, model: FloorModel
) -> None:
    """Move the *Occupied* of an area to the drawn room that claims it.

    Called at the setup of a floor, after its devices and before its
    platforms: the platform then finds the moved registry entry, so entity id,
    name, area and history stay (ADR-0012). A drawn room that has its own
    *Occupied* keeps it; nothing moves.
    """
    rooms_entry = hass.config_entries.async_entry_for_domain_unique_id(
        DOMAIN, ROOMS_UNIQUE_ID
    )
    if rooms_entry is None:
        return
    by_area = {
        subentry.data.get(CONF_AREA): subentry.subentry_id
        for subentry in rooms_entry.subentries.values()
        if subentry.subentry_type == SUBENTRY_SIGNAL_ROOM
    }
    rooms = rooms_of(hass)
    if rooms is not None:
        # Its entity objects of claimed areas go first: a registry entry must
        # not change under a running entity.
        await rooms.async_claims_changed()
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    for room in model.rooms:
        area = area_of(hass, entry.entry_id, room.id, room.name)
        if area is None or area.id not in by_area:
            continue
        signal_id = by_area[area.id]
        entity_id = entities.async_get_entity_id(
            Platform.BINARY_SENSOR, DOMAIN, _occupied_id(signal_id)
        )
        if entity_id is None or entities.async_get_entity_id(
            Platform.BINARY_SENSOR, DOMAIN, _occupied_id(room.id)
        ):
            continue
        device = devices.async_get_device_by_identifier(
            (DOMAIN, room.id), entry.entry_id
        )
        if device is None:
            continue
        registered = entities.async_get(entity_id)
        assert registered is not None
        area_id = registered.area_id
        if area_id is None and device.area_id != area.id:
            # It followed the area's device; the drawn room's is elsewhere.
            area_id = area.id
        entities.async_update_entity(
            entity_id,
            new_unique_id=_occupied_id(room.id),
            config_entry_id=entry.entry_id,
            config_subentry_id=room.id,
            device_id=device.id,
            area_id=area_id,
        )
        old = devices.async_get_device_by_identifier(
            (DOMAIN, signal_id), rooms_entry.entry_id
        )
        if old is not None:
            devices.async_remove_device(old.id)
        _LOGGER.debug("A drawn room took over the entity of its area")


class SignalRooms(DataUpdateCoordinator[dict[str, Any]]):
    """Follows the signals of every room of the "Rooms" entry.

    ``data["rooms"][subentry_id]`` has what a drawn room publishes, so
    `OccupiedBinarySensor` shows it unchanged. Listeners are called when a
    published value or a view changes.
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
            name=f"{DOMAIN} rooms",
            update_interval=None,
        )
        self._store = store
        self._started = dt_util.utcnow().timestamp()
        self._saved_rooms: Mapping[str, Any] = {}
        self._saved_at: float | None = None
        if isinstance(stored, Mapping):
            saved_at = stored.get("saved_at")
            rooms = stored.get("rooms")
            if (
                _is_number(saved_at)
                and self._started - saved_at <= SNAPSHOT_MAX_AGE_S
                and isinstance(rooms, Mapping)
            ):
                self._saved_rooms, self._saved_at = rooms, float(saved_at)
        self._rooms: dict[str, _Room] = {}
        self._views: dict[str, RoomView] = {}
        self._add_entities: AddConfigEntryEntitiesCallback | None = None
        self._added: set[str] = set()
        self._entities: dict[str, OccupiedBinarySensor] = {}
        # Areas a drawn room claims: followed, but without an entity here.
        self._claimed: set[str] = set()
        # Old entity id -> new, until the rooms that had it are rebuilt.
        self._renamed: dict[str, str] = {}
        self._unsub_states: Callable[[], None] | None = None
        self._unsub_timer: Callable[[], None] | None = None
        self._unsubs: list[Callable[[], None]] = []
        self._unsub_stop: Callable[[], None] | None = None
        self._saved_snapshot: dict[str, Any] | None = None
        self._save_scheduled = False
        self._running = False
        self.data = {"rooms": {}}

    # -- lifecycle -------------------------------------------------------

    async def async_start(self) -> None:
        """Build every room, listen to its signals and the registries, step."""
        now = dt_util.utcnow().timestamp()
        self._claimed = claimed_areas(self.hass)
        for subentry in self._signal_subentries().values():
            stored = parse_signals(subentry.data)
            if not stored:
                # Emptied while unloaded: its entity may still be registered.
                self._remove_entity(subentry.subentry_id)
                continue
            snapshot = self._saved_rooms.get(subentry.subentry_id)
            self._rooms[subentry.subentry_id] = self._build(
                subentry,
                stored,
                snapshot if isinstance(snapshot, Mapping) else None,
                self._saved_at,
                now,
            )
        self._saved_rooms = {}
        self._running = True
        self._unsubs.append(
            self.hass.bus.async_listen(
                ar.EVENT_AREA_REGISTRY_UPDATED, self._on_area_registry
            )
        )
        self._unsubs.append(
            self.hass.bus.async_listen(
                er.EVENT_ENTITY_REGISTRY_UPDATED, self._on_entity_registry
            )
        )
        self._unsubs.append(
            async_dispatcher_connect(
                self.hass, SIGNAL_CONFIG_ENTRY_CHANGED, self._on_entry_changed
            )
        )
        self._unsub_stop = self.hass.bus.async_listen_once(
            EVENT_HOMEASSISTANT_STOP, self._async_on_hass_stop
        )
        self._subscribe()
        self._step(now)

    async def async_stop(self) -> None:
        """Stop every listener and the timer, then save now."""
        if not self._running:
            return
        self._running = False
        for unsub in self._unsubs:
            unsub()
        self._unsubs = []
        if self._unsub_stop is not None:
            self._unsub_stop()
            self._unsub_stop = None
        if self._unsub_states is not None:
            self._unsub_states()
            self._unsub_states = None
        self._cancel_timer()
        self._add_entities = None
        await self._store.async_save(self._to_store())

    async def _async_on_hass_stop(self, _event: Event) -> None:
        # Fired once: it must not be removed again at unload.
        self._unsub_stop = None
        await self._store.async_save(self._to_store())

    # -- entities --------------------------------------------------------

    @callback
    def async_set_add_entities(
        self, add_entities: AddConfigEntryEntitiesCallback
    ) -> None:
        """The platform's callback, kept to add entities later."""
        self._add_entities = add_entities
        for subentry_id in self._rooms:
            self._ensure_entity(subentry_id)

    def _ensure_entity(self, subentry_id: str) -> None:
        if self._add_entities is None or subentry_id in self._added:
            return
        room = self._rooms[subentry_id]
        if room.area_id in self._claimed:
            # The drawn room shows it; the signals only hold (ADR-0012).
            return
        self._update_device(room)
        self._added.add(subentry_id)
        entity = OccupiedBinarySensor(self, subentry_id, room.title, SECTION_ROOMS)
        self._entities[subentry_id] = entity
        # The device is named like the area and lies in it, so Home Assistant
        # would put the name in the id twice. This is a suggestion for a new
        # registry entry only; an existing entry keeps its id. An empty slug
        # leaves the choice to Home Assistant.
        if slug := slugify(room.title):
            entity.entity_id = ENTITY_ID_FORMAT.format(f"{slug}_occupied")
        self._add_entities([entity], config_subentry_id=subentry_id)

    async def async_claims_changed(self) -> None:
        """Look again which areas a drawn room claims: release the entity
        object of one that is claimed now, add the entity of one that is not
        any more. The registry entry of a released one stays for the move."""
        if not self._running:
            return
        self._claimed = claimed_areas(self.hass)
        for subentry_id, room in list(self._rooms.items()):
            if room.area_id not in self._claimed:
                self._ensure_entity(subentry_id)
                continue
            self._added.discard(subentry_id)
            entity = self._entities.pop(subentry_id, None)
            if entity is not None and entity.hass is not None:
                await entity.async_remove(force_remove=True)

    @callback
    def _on_entry_changed(self, change: ConfigEntryChange, entry: ConfigEntry) -> None:
        # A removed floor frees its areas only after its entities left the
        # registry, which is when this is sent; setup and unload call
        # `async_claims_changed` themselves.
        if change is ConfigEntryChange.REMOVED and not is_rooms_entry(entry):
            self.hass.async_create_task(self.async_claims_changed())

    def _update_device(self, room: _Room) -> None:
        """The room's device, named after its area and put into it."""
        assert self.config_entry is not None
        registry = dr.async_get(self.hass)
        device = registry.async_get_or_create(
            config_entry_id=self.config_entry.entry_id,
            config_subentry_id=room.subentry_id,
            **device_fields(room.subentry_id, room.title, MODEL_ROOM),
        )
        area = (
            ar.async_get(self.hass).async_get_area(room.area_id)
            if isinstance(room.area_id, str)
            else None
        )
        registry.async_update_device(
            device.id,
            name=room.title,
            area_id=area.id if area is not None else None,
        )

    def _remove_entity(self, subentry_id: str) -> None:
        self._added.discard(subentry_id)
        self._entities.pop(subentry_id, None)
        entities = er.async_get(self.hass)
        entity_id = entities.async_get_entity_id(
            Platform.BINARY_SENSOR, DOMAIN, f"{subentry_id}_occupied"
        )
        if entity_id is not None:
            entities.async_remove(entity_id)
        assert self.config_entry is not None
        devices = dr.async_get(self.hass)
        device = devices.async_get_device_by_identifier(
            (DOMAIN, subentry_id), self.config_entry.entry_id
        )
        if device is not None:
            devices.async_remove_device(device.id)

    # -- configuration ---------------------------------------------------

    def _signal_subentries(self) -> dict[str, ConfigSubentry]:
        assert self.config_entry is not None
        return {
            subentry_id: subentry
            for subentry_id, subentry in self.config_entry.subentries.items()
            if subentry.subentry_type == SUBENTRY_SIGNAL_ROOM
        }

    def _build(
        self,
        subentry: ConfigSubentry,
        stored: tuple[_Stored, ...],
        snapshot: Mapping[str, Any] | None,
        saved_at: float | None,
        now: float,
    ) -> _Room:
        kinds = {s.entity_id: signal_kind(self.hass, s.entity_id) for s in stored}
        signals = tuple(_signal(s, kinds[s.entity_id]) for s in stored)
        engine = SignalRoom(signals, self._started, snapshot, saved_at)
        room = _Room(subentry, stored, kinds, engine)
        for s in stored:
            engine.set(now, s.entity_id, self._value(s.entity_id, kinds[s.entity_id]))
        return room

    def _rebuild(self, room: _Room, subentry: ConfigSubentry, now: float) -> _Room:
        """A new room that goes on from the old one's snapshot."""
        snapshot = room.engine.snapshot()
        signals = snapshot["signals"]
        for old, new in self._renamed.items():
            if old in signals:
                signals[new] = signals.pop(old)
        stored = parse_signals(subentry.data)
        return self._build(subentry, stored, snapshot, now, now)

    def _value(self, entity_id: str, kind: Kind | None) -> bool | float | None:
        if kind is None:
            return None
        state = self.hass.states.get(entity_id)
        return value_of(_domain(entity_id), state.state if state else None)

    async def async_apply(self) -> None:
        """Add, rebuild or drop rooms and entities as the subentries say."""
        if not self._running:
            return
        now = dt_util.utcnow().timestamp()
        subentries = self._signal_subentries()
        for subentry_id in list(self._rooms):
            subentry = subentries.get(subentry_id)
            if subentry is None or not parse_signals(subentry.data):
                del self._rooms[subentry_id]
                self._remove_entity(subentry_id)
        for subentry_id, subentry in subentries.items():
            stored = parse_signals(subentry.data)
            if not stored:
                continue
            room = self._rooms.get(subentry_id)
            if room is None:
                room = self._build(subentry, stored, None, None, now)
                self._rooms[subentry_id] = room
                self._ensure_entity(subentry_id)
                continue
            renamed = room.title != subentry.title or room.area_id != subentry.data.get(
                CONF_AREA
            )
            if room.stored != stored or renamed:
                self._rooms[subentry_id] = self._rebuild(room, subentry, now)
            if renamed and subentry_id in self._added:
                self._update_device(self._rooms[subentry_id])
        self._renamed = {}
        self._subscribe()
        self._step(now)

    # -- registries ------------------------------------------------------

    @callback
    def _on_area_registry(self, event: Event[ar.EventAreaRegistryUpdatedData]) -> None:
        entry = self.config_entry
        assert entry is not None
        action = event.data["action"]
        area_id = event.data["area_id"]
        matching = [
            subentry
            for subentry in self._signal_subentries().values()
            if subentry.data.get(CONF_AREA) == area_id
        ]
        if action == "remove":
            for subentry in matching:
                self.hass.config_entries.async_remove_subentry(
                    entry, subentry.subentry_id
                )
        elif action == "update":
            area = ar.async_get(self.hass).async_get_area(area_id)
            if area is None:
                return
            for subentry in matching:
                self.hass.config_entries.async_update_subentry(
                    entry, subentry, title=area.name
                )

    @callback
    def _on_entity_registry(
        self, event: Event[er.EventEntityRegistryUpdatedData]
    ) -> None:
        data = event.data
        if data["action"] != "update" or "old_entity_id" not in data:
            return
        old, new = data["old_entity_id"], data["entity_id"]
        entry = self.config_entry
        assert entry is not None
        for subentry in self._signal_subentries().values():
            raw = subentry.data.get(CONF_SIGNALS)
            if not isinstance(raw, list | tuple):
                continue
            if not any(
                isinstance(item, Mapping) and item.get(KEY_ENTITY_ID) == old
                for item in raw
            ):
                continue
            self._renamed[old] = new
            signals = [
                {**item, KEY_ENTITY_ID: new}
                if isinstance(item, Mapping) and item.get(KEY_ENTITY_ID) == old
                else item
                for item in raw
            ]
            self.hass.config_entries.async_update_subentry(
                entry, subentry, data={**subentry.data, CONF_SIGNALS: signals}
            )

    # -- states and steps ------------------------------------------------

    def _subscribe(self) -> None:
        if self._unsub_states is not None:
            self._unsub_states()
            self._unsub_states = None
        entity_ids = {s.entity_id for room in self._rooms.values() for s in room.stored}
        if entity_ids:
            self._unsub_states = async_track_state_change_event(
                self.hass, sorted(entity_ids), self._on_state
            )

    @callback
    def _on_state(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        now = dt_util.utcnow().timestamp()
        subentries = self._signal_subentries()
        for subentry_id, room in list(self._rooms.items()):
            if entity_id not in room.kinds:
                continue
            kind = signal_kind(self.hass, entity_id)
            if kind != room.kinds[entity_id] and subentry_id in subentries:
                # Its device class came or changed: the room goes on as the
                # other kind.
                self._rooms[subentry_id] = self._rebuild(
                    room, subentries[subentry_id], now
                )
                continue
            room.engine.set(now, entity_id, self._value(entity_id, kind))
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
        rooms: dict[str, Any] = {}
        views: dict[str, RoomView] = {}
        changes: list[float] = []
        for subentry_id, room in self._rooms.items():
            state = room.engine.step(now)
            room.state = state
            rooms[subentry_id] = {
                "occupied": state.occupied,
                "reason": state.reason.value,
                "since": state.since,
                "last_seen": state.last_seen,
                "sensors_missing": state.missing,
            }
            if isinstance(room.area_id, str):
                views[room.area_id] = self._view(room, now)
            change = room.engine.next_change(now)
            if change is not None:
                changes.append(change)
        data = {"rooms": rooms}
        if data != self.data or views != self._views:
            self._views = views
            self.async_set_updated_data(data)
        self._cancel_timer()
        if changes and self._running:
            self._unsub_timer = async_track_point_in_utc_time(
                self.hass, self._on_timer, dt_util.utc_from_timestamp(min(changes))
            )
        self._schedule_save()
        self._update_issues(now)

    def _update_issues(self, now: float) -> None:
        """One warning per stuck signal; gone when it reports off, is removed
        from the room or the room goes. Not touched while unloaded: a restart
        keeps the signal stuck, so the issue stays."""
        entry = self.config_entry
        assert entry is not None
        entities = er.async_get(self.hass)
        keep: set[str] = set()
        for subentry_id, room in self._rooms.items():
            states = room.engine.signals(now)
            for s in room.stored:
                if not states[s.entity_id].stuck:
                    continue
                registered = entities.async_get(s.entity_id)
                ident = registered.id if registered is not None else s.entity_id
                issue_id = f"{entry.entry_id}_{subentry_id}_{ident}_stuck"
                keep.add(issue_id)
                state = self.hass.states.get(s.entity_id)
                name = state.name if state is not None else None
                if not name and registered is not None:
                    name = registered.name or registered.original_name
                ir.async_create_issue(
                    self.hass,
                    DOMAIN,
                    issue_id,
                    is_fixable=False,
                    severity=ir.IssueSeverity.WARNING,
                    translation_key="detector_stuck",
                    translation_placeholders={
                        "detector": name or s.entity_id,
                        "room": room.title,
                    },
                )
        prefix = f"{entry.entry_id}_"
        registry = ir.async_get(self.hass)
        for domain, issue_id in list(registry.issues):
            if (
                domain == DOMAIN
                and issue_id.startswith(prefix)
                and issue_id.endswith("_stuck")
                and issue_id not in keep
            ):
                ir.async_delete_issue(self.hass, DOMAIN, issue_id)

    def _view(self, room: _Room, now: float) -> RoomView:
        states = room.engine.signals(now)
        shown: list[SignalView] = []
        for s in room.stored:
            signal = states[s.entity_id]
            kind = room.kinds.get(s.entity_id)
            state = self.hass.states.get(s.entity_id)
            shown.append(
                SignalView(
                    s.entity_id,
                    signal.counts,
                    signal.stuck,
                    signal.missing,
                    state.last_changed.timestamp() if state is not None else None,
                    kind is not None and kind.detector,
                )
            )
        return RoomView(room.subentry_id, tuple(shown))

    # -- saving ----------------------------------------------------------

    def _snapshots(self) -> dict[str, Any]:
        return {sid: room.engine.snapshot() for sid, room in self._rooms.items()}

    def _schedule_save(self) -> None:
        if self._save_scheduled or self._snapshots() == self._saved_snapshot:
            return
        self._save_scheduled = True
        self._store.async_delay_save(self._to_store, SAVE_DELAY_S)

    @callback
    def _to_store(self) -> dict[str, Any]:
        self._save_scheduled = False
        snapshots = self._snapshots()
        self._saved_snapshot = snapshots
        return {"saved_at": dt_util.utcnow().timestamp(), "rooms": snapshots}

    # -- for the page ----------------------------------------------------

    def views(self) -> dict[str, RoomView]:
        """Per area id: the room's subentry and its signals."""
        return dict(self._views)

    def holding(self, area_id: str) -> bool:
        """Whether any signal of the area's room counts, whatever its role."""
        now = dt_util.utcnow().timestamp()
        return any(
            room.engine.holding(now)
            for room in self._rooms.values()
            if room.area_id == area_id
        )

    def diagnostics(self) -> list[dict[str, Any]]:
        """Per room: domain, role and minutes of each signal, and the state.

        No name, area or entity id.
        """
        shown: list[dict[str, Any]] = []
        for subentry_id, subentry in self._signal_subentries().items():
            room = self._rooms.get(subentry_id)
            signals: Iterable[Signal] = (
                room.signals
                if room is not None
                else (_signal(s, None) for s in parse_signals(subentry.data))
            )
            state = room.state if room is not None else None
            shown.append(
                {
                    "signals": sorted(
                        (
                            {
                                "domain": _domain(s.id),
                                "role": s.role.value,
                                "minutes": round(s.hold_s / 60),
                                "signal": s.kind is not _NO_SIGNAL,
                            }
                            for s in signals
                        ),
                        key=lambda item: tuple(item.values()),
                    ),
                    "state": None
                    if state is None
                    else {
                        "occupied": state.occupied,
                        "reason": state.reason.value,
                        "sensors_missing": state.missing,
                        "stuck": len(state.stuck),
                    },
                }
            )
        return shown


def rooms_store(hass: HomeAssistant, entry: ConfigEntry) -> Store[dict[str, Any]]:
    """The file that keeps the rooms over a restart: `silly_walks.<entry_id>`."""
    return Store(hass, ROOMS_STORAGE_VERSION, storage_key(entry))
