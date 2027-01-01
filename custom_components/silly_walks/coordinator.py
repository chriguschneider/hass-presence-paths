"""Coordinator for Silly Walks: one per config entry, one entry per floor.

The sensors push positions; once per second the coordinator hands the newest
of them to the engine together with what Home Assistant knows (who is home,
witnesses, the door). Nothing is polled (``update_interval`` is None), and
listeners are only called when a published value changed.

``coordinator.data`` never contains a position (ADR-0002), and neither does
the stored snapshot.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    CONF_HOST,
    EVENT_HOMEASSISTANT_STOP,
    STATE_HOME,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .areas import area_of
from .const import (
    CONF_DOOR,
    CONF_GUESTS,
    CONF_PEOPLE,
    DOMAIN,
    SUBENTRY_SENSOR,
)
from .engine import Engine, EngineState, Step, known_places
from .engine.geometry import Pose
from .engine.geometry import Sighting as PlanSighting
from .engine.heatmap import HeatMap
from .model import FloorModel
from .recorder import MAX_BYTES, Recording
from .sources import Sighting, Source
from .sources.shelly import ShellySource

_LOGGER = logging.getLogger(__name__)

STEP_INTERVAL = timedelta(seconds=1)
# docs/engine.md, "Unknown": a sensor counts as offline 60 s after its
# connection was lost.
OFFLINE_AFTER_S = 60.0
# ADR-0004 (amendment of 2026-12-31): a sensor that has not connected since the
# start is waited for this long, then the others go on without it. Connection
# attempts start at 0, about 20 and about 60 s and take up to 10 s each, so
# after 90 s three of them are certain.
START_WAIT_S = 90.0
# Issue #12: after a restart the door contact often needs a minute, and an
# unknown door ends the floor's hold, so its last state is kept this long.
DOOR_KEEP_S = 10 * 60.0
# Issue #12: the snapshot is written 30 s after it changed, and one older than
# 12 h is not restored.
SAVE_DELAY_S = 30.0
SNAPSHOT_MAX_AGE_S = 12 * 3600.0
STORAGE_VERSION = 1
# Issue #56: the heat map is written at most every 30 minutes, and when the
# floor or Home Assistant stops.
HEAT_MAP_SAVE_DELAY_S = 30 * 60.0
HEAT_MAP_STORAGE_VERSION = 1

_UNKNOWN_STATES = frozenset({STATE_UNKNOWN, STATE_UNAVAILABLE})


@dataclass
class IntegrationData:
    """Everything a loaded entry needs, stored on ``entry.runtime_data``."""

    coordinator: IntegrationCoordinator
    model: FloorModel


type IntegrationConfigEntry = ConfigEntry[IntegrationData]


@dataclass(frozen=True)
class LiveState:
    """One step as an open card sees it: the engine's state and which sensors
    count as offline. Holds positions, so it only goes to live subscribers
    (ADR-0007), never into ``coordinator.data``.
    """

    state: EngineState
    offline: frozenset[str]


# Called with every step, and once with None when the floor is unloaded.
type LiveCallback = Callable[[LiveState | None], None]


def storage_key(entry: ConfigEntry) -> str:
    """The file in ``.storage`` that keeps a floor's snapshot."""
    return f"{DOMAIN}.{entry.entry_id}"


def heat_map_storage_key(entry: ConfigEntry) -> str:
    """The file in ``.storage`` that keeps a floor's heat map (ADR-0007)."""
    return f"{DOMAIN}.{entry.entry_id}.heat_map"


def _today() -> str:
    """The local date, the only date a heat map keeps."""
    return dt_util.now().date().isoformat()


def _stored_heat_map(
    stored: Any,
) -> tuple[Mapping[str, Any] | None, str | None]:
    """The map and the date it started from a stored heat map; a broken part
    is None."""
    if not isinstance(stored, Mapping):
        return None, None
    raw_map = stored.get("map")
    raw_since = stored.get("since")
    since: str | None = None
    if isinstance(raw_since, str):
        try:
            since = date.fromisoformat(raw_since).isoformat()
        except ValueError:
            since = None
    return (raw_map if isinstance(raw_map, Mapping) else None), since


def recording_full_issue(entry_id: str) -> str:
    """The repair issue of a recording that stopped at the size limit."""
    return f"{entry_id}_recording_full"


def people_home(
    hass: HomeAssistant, people: Sequence[str], guests: str | None
) -> int | None:
    """How many configured people are home, or None when it cannot be known.

    Unknown without people, while one of them is unknown or unavailable, or
    while "people without a phone are here" is on (docs/engine.md, 4).
    """
    if not people:
        return None
    if guests:
        state = hass.states.get(guests)
        if state is not None and state.state == STATE_ON:
            return None
    home = 0
    for entity_id in people:
        state = hass.states.get(entity_id)
        if state is None or state.state in _UNKNOWN_STATES:
            return None
        home += state.state == STATE_HOME
    return home


def witnesses_on(
    hass: HomeAssistant, witnesses: Mapping[str, Iterable[str]]
) -> frozenset[str]:
    """The places with a witness that is on; unknown counts as off."""
    on = set()
    for place_id, entity_ids in witnesses.items():
        for entity_id in entity_ids:
            state = hass.states.get(entity_id)
            if state is not None and state.state == STATE_ON:
                on.add(place_id)
                break
    return frozenset(on)


def door_state(hass: HomeAssistant, entity_id: str) -> bool | None:
    """True when the door contact says closed, None when it does not know."""
    state = hass.states.get(entity_id)
    if state is None:
        return None
    if state.state == STATE_OFF:
        return True
    if state.state == STATE_ON:
        return False
    return None


def _create_source(
    hass: HomeAssistant,
    data: Mapping[str, Any],
    name: str,
    on_sightings: Callable[[Sequence[Sighting]], None],
    on_connection: Callable[[bool], None],
) -> Source:
    return ShellySource(
        async_get_clientsession(hass),
        data[CONF_HOST],
        name,
        on_sightings,
        on_connection,
    )


class IntegrationCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Run the engine of one floor once per second and publish its state."""

    config_entry: IntegrationConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: IntegrationConfigEntry,
        model: FloorModel,
        store: Store[dict[str, Any]],
        stored: Mapping[str, Any] | None = None,
        heat_map_store: Store[dict[str, Any]] | None = None,
        heat_map_stored: Mapping[str, Any] | None = None,
    ) -> None:
        """`heat_map_store` is given only while the floor's heat map is on."""
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} {entry.title}",
            update_interval=None,
        )
        self.model = model
        self._store = store
        now = dt_util.utcnow().timestamp()
        saved = _fresh(stored, now)
        # Also a snapshot too old to restore says which places are not new.
        raw = stored.get("engine") if isinstance(stored, Mapping) else None
        self.engine = Engine(
            model.config,
            saved.get("engine"),
            known_places(raw, model.config.places),
        )
        self._door_entity: str | None = entry.data.get(CONF_DOOR) or None
        self._people: tuple[str, ...] = tuple(entry.data.get(CONF_PEOPLE) or ())
        self._guests: str | None = entry.data.get(CONF_GUESTS) or None
        self._door_closed: bool | None = None
        self._door_at: float | None = None
        door = saved.get("door")
        if isinstance(door, Mapping) and self._door_entity:
            closed, at = door.get("closed"), door.get("at")
            if isinstance(closed, bool) and _is_number(at):
                self._door_closed, self._door_at = closed, float(at)
        self._sources: dict[str, Source] = {}
        # The newest sighting per sensor and person since the last step.
        self._pending: dict[tuple[str, int], Sighting] = {}
        self._unsub_step: Callable[[], None] | None = None
        self._unsub_stop: Callable[[], None] | None = None
        self._saved_snapshot: dict[str, Any] | None = None
        self._save_scheduled = False
        self._last_state: EngineState | None = None
        self._last_offline: frozenset[str] = frozenset()
        # Open cards (ADR-0007); empty while none is open.
        self._live: list[LiveCallback] = []
        # Only while the user asked for one (ADR-0002); a restart ends it.
        self.recording: Recording | None = None
        # Only while the user switched it on (ADR-0007). No rule reads it.
        self.heat_map: HeatMap | None = None
        self.heat_map_since: str | None = None
        self._heat_map_store = heat_map_store
        self._heat_map_changed = False
        self._heat_map_save_scheduled = False
        if heat_map_store is not None:
            raw_map, since = _stored_heat_map(heat_map_stored)
            self.heat_map = HeatMap(self._poses(), raw_map)
            if self.heat_map.moved and (raw_map or {}).get("moved") is not True:
                # Just noticed: written at the next save, even if nobody is
                # seen before it.
                self._heat_map_changed = True
            if since is None:
                # The first start: the date is written at the next save.
                since = _today()
                self._heat_map_changed = True
            self.heat_map_since = since
        self.data = None  # type: ignore[assignment]

    def _poses(self) -> dict[str, Pose]:
        return {
            sensor_id: sensor.pose
            for sensor_id, sensor in self.model.config.sensors.items()
        }

    @property
    def sources(self) -> Mapping[str, Source]:
        """The running sources by sensor id."""
        return self._sources

    @property
    def live_state(self) -> LiveState | None:
        """The last step, or None before the first one."""
        if self._last_state is None:
            return None
        return LiveState(self._last_state, self._last_offline)

    @callback
    def async_subscribe_live(self, on_live: LiveCallback) -> Callable[[], None]:
        """Call `on_live` after every step until the returned function is
        called; once with None when the floor is unloaded, which also ends
        the subscription.
        """
        self._live.append(on_live)

        @callback
        def unsubscribe() -> None:
            # The floor may have ended it already.
            if on_live in self._live:
                self._live.remove(on_live)

        return unsubscribe

    @callback
    def _async_end_live(self) -> None:
        live, self._live = self._live, []
        for on_live in live:
            on_live(None)

    async def async_start(self) -> None:
        """Start one source per sensor, publish a first state, start stepping.

        A sensor that does not answer does not block: its source reconnects
        in the background. Until it connected once, none of its places is
        published as empty; an occupied one stays occupied for the 90 s
        after a start (``START_WAIT_S``, ADR-0004), then turns unknown.

        May raise half way, with some sources started; ``async_stop`` stops
        them.
        """
        entry = self.config_entry
        for subentry in entry.subentries.values():
            sensor_id = subentry.subentry_id
            if (
                subentry.subentry_type != SUBENTRY_SENSOR
                or sensor_id not in self.model.config.sensors
            ):
                continue
            source = _create_source(
                self.hass,
                subentry.data,
                subentry.title,
                self._sightings_callback(sensor_id),
                # Connections are read in every step; nothing to do in between.
                lambda _connected: None,
            )
            self._sources[sensor_id] = source
            await source.async_start()
        self._unsub_stop = self.hass.bus.async_listen_once(
            EVENT_HOMEASSISTANT_STOP, self._async_on_hass_stop
        )
        self.async_step()
        self._unsub_step = async_track_time_interval(
            self.hass,
            self._async_timer,
            STEP_INTERVAL,
            name=f"{DOMAIN} step {entry.title}",
            cancel_on_shutdown=True,
        )

    async def async_stop(self) -> None:
        """Stop the timer and every source, then save the snapshot now.

        Before the first step nothing was decided, so the stored snapshot is
        left as it is: a new ``saved_at`` would make an old state fresh.
        """
        self._async_end_live()
        if self._unsub_step is not None:
            self._unsub_step()
            self._unsub_step = None
        if self._unsub_stop is not None:
            self._unsub_stop()
            self._unsub_stop = None
        await self._async_stop_sources()
        self._pending.clear()
        await self.async_stop_recording()
        if self._last_state is None:
            return
        await self._store.async_save(self._to_store())
        await self._async_save_heat_map()

    async def _async_on_hass_stop(self, _event: Event) -> None:
        self._unsub_stop = None
        await self._async_stop_sources()
        await self.async_stop_recording()
        # A delayed save that is still pending is written by the Store itself
        # when Home Assistant stops; this one also catches the last steps.
        await self._store.async_save(self._to_store())
        await self._async_save_heat_map()

    async def _async_save_heat_map(self) -> None:
        """Write the heat map now, if it changed since it was last written."""
        if self._heat_map_store is not None and self._heat_map_changed:
            await self._heat_map_store.async_save(self._heat_map_to_store())

    async def async_delete_heat_map(self) -> None:
        """Empty the heat map, start it again today and write that at once."""
        if self._heat_map_store is None:
            return
        self.heat_map = HeatMap(self._poses())
        self.heat_map_since = _today()
        self._heat_map_changed = True
        await self._async_save_heat_map()
        _LOGGER.info("Heat map of %s deleted", self.config_entry.title)

    async def _async_stop_sources(self) -> None:
        sources, self._sources = self._sources, {}
        for source in sources.values():
            await source.async_stop()

    async def async_start_recording(self, duration: timedelta) -> Recording:
        """Start recording every step for `duration`.

        The caller checks that none runs. Raises OSError when the file
        cannot be created.
        """
        assert self.recording is None
        assert self._last_state is not None
        entry_id = self.config_entry.entry_id
        self.recording = await Recording.async_create(
            self.hass,
            entry_id,
            self.model.config,
            self.engine.snapshot(),
            self._last_state,
            dt_util.utcnow().timestamp(),
            duration,
            max_bytes=MAX_BYTES,
        )
        ir.async_delete_issue(self.hass, DOMAIN, recording_full_issue(entry_id))
        self.async_update_listeners()
        _LOGGER.info("Recording of %s started", self.config_entry.title)
        return self.recording

    async def async_stop_recording(self) -> None:
        """End the running recording, if any, once its last line is written."""
        recording, self.recording = self.recording, None
        if recording is None:
            return
        self.async_update_listeners()
        await recording.async_close()
        _LOGGER.info("Recording of %s ended", self.config_entry.title)

    @callback
    def _async_end_recording(self) -> None:
        # Detached at once, so the next step records nothing more.
        self.hass.async_create_task(self.async_stop_recording(), eager_start=True)

    @callback
    def _async_record(self, step: Step, state: EngineState) -> None:
        recording = self.recording
        assert recording is not None
        if recording.failed:
            self._async_end_recording()
            return
        if not recording.add(step, state):
            _LOGGER.warning(
                "Recording of %s stopped at the size limit", self.config_entry.title
            )
            ir.async_create_issue(
                self.hass,
                DOMAIN,
                recording_full_issue(self.config_entry.entry_id),
                is_fixable=False,
                severity=ir.IssueSeverity.WARNING,
                translation_key="recording_full",
                translation_placeholders={
                    "floor": self.config_entry.title,
                    "size": f"{recording.max_bytes / 1_000_000:g} MB",
                },
            )
            self._async_end_recording()
        elif step.now >= recording.until:
            self._async_end_recording()

    def _sightings_callback(
        self, sensor_id: str
    ) -> Callable[[Sequence[Sighting]], None]:
        @callback
        def on_sightings(sightings: Sequence[Sighting]) -> None:
            for sighting in sightings:
                self._pending[(sensor_id, sighting.track_id)] = sighting

        return on_sightings

    @callback
    def _async_timer(self, _now: datetime) -> None:
        self.async_step()

    @callback
    def async_step(self) -> None:
        """Run one engine step and publish when something changed."""
        now = dt_util.utcnow().timestamp()
        pending, self._pending = self._pending, {}
        sightings = [
            PlanSighting(sensor_id, s.x, s.y)
            for (sensor_id, _track), s in sorted(pending.items())
        ]
        offline = self._offline(now)
        waiting = frozenset(
            sensor_id
            for sensor_id, source in self._sources.items()
            if not source.ever_connected and sensor_id not in offline
        )
        step = Step(
            now,
            tuple(sightings),
            home=people_home(self.hass, self._people, self._guests),
            witnesses=witnesses_on(self.hass, self.model.witnesses),
            offline=offline,
            door_closed=self._door(now),
            waiting=waiting,
            held=self._held(),
        )
        state = self.engine.step(
            step.now,
            step.sightings,
            home=step.home,
            witnesses=step.witnesses,
            offline=step.offline,
            door_closed=step.door_closed,
            waiting=step.waiting,
            held=step.held,
        )
        self._last_state = state
        self._last_offline = offline
        if self.recording is not None:
            self._async_record(step, state)
        if self.heat_map is not None:
            self.heat_map.step(step.now, state.tracks)
            # Without a track nothing is counted.
            if state.tracks:
                self._schedule_heat_map_save()
        if self._live:
            live = LiveState(state, offline)
            # A copy: a subscriber may unsubscribe while it is called.
            for on_live in list(self._live):
                on_live(live)
        data = self._publishable(state, offline, waiting)
        if self.data is None or _without_last_seen(data) != _without_last_seen(
            self.data
        ):
            self.async_set_updated_data(data)
        self._schedule_save()

    def _held(self) -> frozenset[str]:
        """The drawn rooms whose area's signals hold them (ADR-0012).

        Read in every step, so saved signals apply without a reload.
        """
        if not self.model.rooms:
            return frozenset()
        # Imported here: signal_rooms builds on this module.
        from .signal_rooms import rooms_of

        rooms = rooms_of(self.hass)
        if rooms is None:
            return frozenset()
        entry_id = self.config_entry.entry_id
        held: set[str] = set()
        for room in self.model.rooms:
            area = area_of(self.hass, entry_id, room.id, room.name)
            if area is not None and rooms.holding(area.id):
                held.add(room.id)
        return frozenset(held)

    def _offline(self, now: float) -> frozenset[str]:
        offline = set(self.model.offline)
        for sensor_id, source in self._sources.items():
            # A sensor whose data cannot be read has had its minute already.
            # `last_change` is the start for one that never connected.
            limit = OFFLINE_AFTER_S if source.ever_connected else START_WAIT_S
            if source.unreadable or (
                not source.connected and now - source.last_change.timestamp() > limit
            ):
                offline.add(sensor_id)
        return frozenset(offline)

    def _door(self, now: float) -> bool | None:
        if self._door_entity is None:
            return None
        closed = door_state(self.hass, self._door_entity)
        if closed is not None:
            self._door_closed, self._door_at = closed, now
            return closed
        if self._door_at is not None and now - self._door_at <= DOOR_KEEP_S:
            return self._door_closed
        return None

    def _sensors_missing(self, sensors: Iterable[str], missing: frozenset[str]) -> int:
        """How many of `sensors` are offline or waiting; the floor's sensors
        when a place has none of its own."""
        ids = frozenset(sensors) or frozenset(self.model.config.sensors)
        return len(ids & missing)

    def _publishable(
        self,
        state: EngineState,
        offline: frozenset[str],
        waiting: frozenset[str] = frozenset(),
    ) -> dict[str, Any]:
        """What entities and diagnostics see: no track, no position.

        ``last_seen`` changes every second while someone is seen, so it never
        wakes listeners on its own: it is published together with another
        change (see ``_without_last_seen``).
        """
        floor = state.floor
        missing = offline | waiting
        places = {place.id: place for place in self.model.config.places}
        room_sensors = {room.id: room.sensors for room in self.model.config.rooms}
        return {
            "floor": {
                "count": floor.count,
                "occupied": floor.occupied,
                "reason": floor.reason.value,
                "since": floor.since,
                "last_seen": floor.last_seen,
                "sensors_missing": self._sensors_missing((), missing),
            },
            "places": {
                place_id: {
                    "count": place.count,
                    "occupied": place.occupied,
                    "reason": place.reason.value,
                    "since": place.since,
                    "last_seen": place.last_seen,
                    # Only the sensors that cover the place (docs/engine.md).
                    "sensors_missing": self._sensors_missing(
                        self.engine.covering(place_id) if place_id in places else (),
                        missing,
                    ),
                }
                for place_id, place in state.places.items()
            },
            # Only the rooms the model could read; none on a floor without rooms.
            "rooms": {
                room_id: {
                    "count": room.count,
                    "occupied": room.occupied,
                    "reason": room.reason.value,
                    "since": room.since,
                    "last_seen": room.last_seen,
                    # Only the sensors that see the room, none when none does.
                    "sensors_missing": len(
                        frozenset(room_sensors.get(room_id, ())) & missing
                    ),
                }
                for room_id, room in state.rooms.items()
                if room_id in room_sensors
            },
            "connections": {
                sensor_id: {
                    "connected": source.connected,
                    "offline": sensor_id in offline,
                }
                for sensor_id, source in self._sources.items()
            },
        }

    def _schedule_save(self) -> None:
        if self._save_scheduled:
            return
        snapshot = self.engine.snapshot()
        if snapshot == self._saved_snapshot:
            return
        self._save_scheduled = True
        self._store.async_delay_save(self._to_store, SAVE_DELAY_S)

    def _schedule_heat_map_save(self) -> None:
        self._heat_map_changed = True
        if self._heat_map_save_scheduled:
            return
        assert self._heat_map_store is not None
        self._heat_map_save_scheduled = True
        self._heat_map_store.async_delay_save(
            self._heat_map_to_store, HEAT_MAP_SAVE_DELAY_S
        )

    @callback
    def _heat_map_to_store(self) -> dict[str, Any]:
        assert self.heat_map is not None
        self._heat_map_save_scheduled = False
        self._heat_map_changed = False
        return {"since": self.heat_map_since, "map": self.heat_map.snapshot()}

    @callback
    def _to_store(self) -> dict[str, Any]:
        self._save_scheduled = False
        snapshot = self.engine.snapshot()
        self._saved_snapshot = snapshot
        stored: dict[str, Any] = {
            "saved_at": dt_util.utcnow().timestamp(),
            "engine": snapshot,
        }
        if self._door_at is not None:
            stored["door"] = {"closed": self._door_closed, "at": self._door_at}
        return stored


def _without_last_seen(data: Mapping[str, Any]) -> dict[str, Any]:
    """`data` as compared for changes: every ``last_seen`` dropped."""

    def strip(item: Mapping[str, Any]) -> dict[str, Any]:
        return {key: value for key, value in item.items() if key != "last_seen"}

    return {
        "floor": strip(data["floor"]),
        "places": {pid: strip(place) for pid, place in data["places"].items()},
        "rooms": {rid: strip(room) for rid, room in data["rooms"].items()},
        "connections": data["connections"],
    }


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _fresh(stored: Mapping[str, Any] | None, now: float) -> Mapping[str, Any]:
    """The stored data, or nothing when it is missing, broken or too old."""
    if not isinstance(stored, Mapping):
        return {}
    saved_at = stored.get("saved_at")
    if not _is_number(saved_at) or now - saved_at > SNAPSHOT_MAX_AGE_S:
        return {}
    return stored
