"""The Silly Walks integration, with its own dashboard card."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.components.frontend import add_extra_js_url, remove_extra_js_url
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

from . import page, pictures
from .const import CONF_HEAT_MAP, DOMAIN, is_household_entry, is_rooms_entry
from .coordinator import (
    HEAT_MAP_STORAGE_VERSION,
    STORAGE_VERSION,
    IntegrationConfigEntry,
    IntegrationCoordinator,
    IntegrationData,
    heat_map_storage_key,
    recording_full_issue,
    storage_key,
)
from .entity import create_devices
from .household_commands import async_setup_household_commands
from .household_runtime import HouseholdCoordinator, household_store
from .household_setup import async_setup_household_setup
from .model import FloorModel, build
from .overview import async_setup_overview
from .services import async_setup_services
from .setup_commands import async_setup_setup_commands
from .sidebar import async_setup_sidebar, async_sync, async_unhide_all
from .signal_rooms import SignalRooms, async_take_over, rooms_of, rooms_store
from .timeline import async_setup_timeline
from .viewers import async_setup_viewers
from .websocket import async_setup_websocket

_LOGGER = logging.getLogger(__name__)

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR, Platform.BUTTON, Platform.SENSOR]
# Rooms from signals have an *Occupied* only, no number of people (ADR-0012).
ROOMS_PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR]
HOUSEHOLD_PLATFORMS: list[Platform] = [
    Platform.BUTTON,
    Platform.SENSOR,
    Platform.SWITCH,
]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

CARD_FILENAME = "silly-walks-card.js"
# The card's address has the fingerprint of frontend/ in its path and no query:
# the page (ADR-0011) imports the card by its relative path, and only the same
# address is the same module. Not the version number, because a build on a test
# system keeps the number of the last release.
# The ids of the floors that are set up: the card goes with the last one.
_CARD_USERS = f"{DOMAIN}_card_users"


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the recording actions, the card's live subscription and the
    page's overview, whether a floor is loaded or not."""
    await page.async_serve_frontend(hass)
    async_setup_services(hass)
    async_setup_websocket(hass)
    async_setup_overview(hass)
    async_setup_setup_commands(hass)
    async_setup_household_commands(hass)
    async_setup_household_setup(hass)
    async_setup_timeline(hass)
    async_setup_viewers(hass)
    async_setup_sidebar(hass)
    pictures.async_setup_pictures(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: IntegrationConfigEntry) -> bool:
    """Set up Silly Walks from a config entry."""
    if is_rooms_entry(entry):
        return await _async_setup_rooms_entry(hass, entry)
    if is_household_entry(entry):
        return await _async_setup_household_entry(hass, entry)
    # First, so the card and the page can say what is wrong when the setup
    # fails. async_on_unload also runs when setup is retried. The page is not
    # released at unload (see page.async_remove_page).
    await _async_register_card(hass, entry)
    entry.async_on_unload(lambda: _async_release_card(hass, entry))
    await page.async_register_page(hass)
    await async_sync(hass)
    # The overview tells at once whether the floor has a picture.
    await pictures.async_load(hass, entry.entry_id)

    model = build(entry)
    _async_update_issues(hass, entry, model)
    store = _store(hass, entry)
    heat_map_store: Store[dict[str, Any]] | None = _heat_map_store(hass, entry)
    heat_map_stored = None
    if entry.data.get(CONF_HEAT_MAP):
        heat_map_stored = await heat_map_store.async_load()
    else:
        # Switching the heat map off deletes it (ADR-0007).
        await heat_map_store.async_remove()
        heat_map_store = None
    coordinator = IntegrationCoordinator(
        hass,
        entry,
        model,
        store,
        await store.async_load(),
        heat_map_store,
        heat_map_stored,
    )
    # A sensor that is offline must not block setup, so there is no first
    # refresh to wait for. Until it answers, its places are never published
    # as empty: an empty one is unknown at once, an occupied one stays
    # occupied for the 90 s after a start (START_WAIT_S, ADR-0004).
    try:
        await coordinator.async_start()
        entry.runtime_data = IntegrationData(coordinator=coordinator, model=model)

        entry.async_on_unload(entry.add_update_listener(_async_update_listener))
        create_devices(hass, entry)
        # Before the platforms, so the drawn room finds the area's entity.
        await async_take_over(hass, entry, model)
        await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    except BaseException:
        # Home Assistant never unloads an entry whose setup failed: without
        # this its sensors and its timer would go on, and every retry would
        # add another set. A cancelled setup is cleaned up the same way.
        try:
            await coordinator.async_stop()
        except Exception:
            _LOGGER.exception(
                "Could not stop floor %s after its setup failed", entry.title
            )
        raise
    return True


async def async_unload_entry(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> bool:
    """Unload a config entry; stop every task and connection."""
    if is_household_entry(entry):
        # The page stays (see page.async_remove_page).
        unloaded = await hass.config_entries.async_unload_platforms(
            entry, HOUSEHOLD_PLATFORMS
        )
        household = getattr(entry, "runtime_data", None)
        if unloaded and isinstance(household, HouseholdCoordinator):
            await household.async_stop()
        return unloaded
    if is_rooms_entry(entry):
        # The page stays (see page.async_remove_page).
        unloaded = await hass.config_entries.async_unload_platforms(
            entry, ROOMS_PLATFORMS
        )
        if unloaded:
            await entry.runtime_data.async_stop()
        return unloaded
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.coordinator.async_stop()
        # A drawn room removed from this floor frees its area: the area makes
        # its entity again (ADR-0012).
        rooms = rooms_of(hass)
        if rooms is not None:
            await rooms.async_claims_changed()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Drop the repair issues, the saved state, the heat map and the pictures
    of a floor that is gone; the page goes with the last entry, floor or
    "Rooms"."""
    # The removed entry is not in the list any more; switched off ones are.
    last = not hass.config_entries.async_entries(DOMAIN)
    if last:
        page.async_remove_page(hass)
        await async_unhide_all(hass)
    if is_household_entry(entry):
        await household_store(hass, entry).async_remove()
        if last:
            await pictures.async_remove_empty_folders(hass)
        return
    if is_rooms_entry(entry):
        _async_delete_issues(hass, entry, keep=set())
        await rooms_store(hass, entry).async_remove()
        if last:
            await pictures.async_remove_empty_folders(hass)
        return
    _async_delete_issues(hass, entry, keep=set())
    await _store(hass, entry).async_remove()
    await _heat_map_store(hass, entry).async_remove()
    await pictures.async_remove_entry(hass, entry.entry_id, last)


async def _async_setup_rooms_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """The "Rooms" entry (ADR-0012): the page and the rooms from signals, with
    one *Occupied* each; no card."""
    await page.async_register_page(hass)
    await async_sync(hass)
    store = rooms_store(hass, entry)
    rooms = SignalRooms(hass, entry, store, await store.async_load())
    try:
        await rooms.async_start()
        entry.runtime_data = rooms
        entry.async_on_unload(entry.add_update_listener(_async_rooms_changed))
        await hass.config_entries.async_forward_entry_setups(entry, ROOMS_PLATFORMS)
    except BaseException:
        await rooms.async_stop()
        raise
    return True


async def _async_setup_household_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """The "Household" entry (ADR-0010): the page and the household that
    follows the states of its people; no card."""
    await page.async_register_page(hass)
    await async_sync(hass)
    store = household_store(hass, entry)
    household = HouseholdCoordinator(hass, entry, store, await store.async_load())
    try:
        await household.async_start()
        entry.runtime_data = household
        entry.async_on_unload(entry.add_update_listener(_async_household_changed))
        await hass.config_entries.async_forward_entry_setups(entry, HOUSEHOLD_PLATFORMS)
    except BaseException:
        await household.async_stop()
        raise
    return True


async def _async_household_changed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Changes apply in place: never a reload, neither of the entry nor of a
    floor."""
    household = getattr(entry, "runtime_data", None)
    if isinstance(household, HouseholdCoordinator):
        await household.async_apply()


async def _async_rooms_changed(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Changes of the "Rooms" entry apply in place: never a reload, neither of
    it nor of a floor, so no sensor connection closes (ADR-0012)."""
    rooms = getattr(entry, "runtime_data", None)
    if isinstance(rooms, SignalRooms):
        await rooms.async_apply()


async def _async_register_card(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Load the card on every dashboard while at least one floor is set up,
    so a reload neither loses nor doubles it. async_setup serves frontend/."""
    users: set[str] = hass.data.setdefault(_CARD_USERS, set())
    if not users:
        add_extra_js_url(hass, page.frontend_url(hass, CARD_FILENAME))
    users.add(entry.entry_id)


@callback
def _async_release_card(hass: HomeAssistant, entry: ConfigEntry) -> None:
    users: set[str] = hass.data[_CARD_USERS]
    users.discard(entry.entry_id)
    if not users:
        remove_extra_js_url(hass, page.frontend_url(hass, CARD_FILENAME))


def _store(hass: HomeAssistant, entry: ConfigEntry) -> Store[dict[str, Any]]:
    return Store(hass, STORAGE_VERSION, storage_key(entry))


def _heat_map_store(hass: HomeAssistant, entry: ConfigEntry) -> Store[dict[str, Any]]:
    return Store(hass, HEAT_MAP_STORAGE_VERSION, heat_map_storage_key(entry))


async def _async_update_listener(
    hass: HomeAssistant, entry: IntegrationConfigEntry
) -> None:
    """Reload the entry so a changed floor takes effect."""
    await hass.config_entries.async_reload(entry.entry_id)


@callback
def _async_update_issues(
    hass: HomeAssistant, entry: ConfigEntry, model: FloorModel
) -> None:
    """One repair issue per place or room without a sensor, per place outside
    every room and per unusable subentry (ADR-0008)."""
    # A full recording is not about the configuration; a new one clears it.
    keep: set[str] = {recording_full_issue(entry.entry_id)}
    for room_id, name in model.rooms_without_sensor.items():
        issue_id = f"{entry.entry_id}_{room_id}_without_sensor"
        keep.add(issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="room_without_sensor",
            translation_placeholders={"room": name, "floor": entry.title},
        )
    place_rooms = {place.id: place.room for place in model.config.places}
    for place_id, name in model.without_sensor.items():
        if place_id in model.not_seen:
            kind, key = "not_seen", "place_not_seen"
        elif place_rooms.get(place_id) in model.rooms_without_sensor:
            # The room's own repair already says what to do.
            continue
        else:
            kind, key = "without_sensor", "place_without_sensor"
        issue_id = f"{entry.entry_id}_{place_id}_{kind}"
        keep.add(issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key=key,
            translation_placeholders={"place": name, "floor": entry.title},
        )
    for place_id, name in model.outside_rooms.items():
        issue_id = f"{entry.entry_id}_{place_id}_outside_rooms"
        keep.add(issue_id)
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="place_outside_rooms",
            translation_placeholders={"place": name, "floor": entry.title},
        )
    for invalid in model.invalid:
        issue_id = f"{entry.entry_id}_{invalid.subentry_id}_invalid"
        keep.add(issue_id)
        _LOGGER.warning(
            "%s on floor %s cannot be used and is left out: %s",
            invalid.name,
            entry.title,
            invalid.error,
        )
        ir.async_create_issue(
            hass,
            DOMAIN,
            issue_id,
            is_fixable=False,
            severity=ir.IssueSeverity.ERROR,
            translation_key="invalid_subentry",
            translation_placeholders={
                "name": invalid.name,
                "floor": entry.title,
                "error": invalid.error,
            },
        )
    _async_delete_issues(hass, entry, keep)


@callback
def _async_delete_issues(
    hass: HomeAssistant, entry: ConfigEntry, keep: set[str]
) -> None:
    registry = ir.async_get(hass)
    prefix = f"{entry.entry_id}_"
    for domain, issue_id in list(registry.issues):
        if domain == DOMAIN and issue_id.startswith(prefix) and issue_id not in keep:
            ir.async_delete_issue(hass, DOMAIN, issue_id)
