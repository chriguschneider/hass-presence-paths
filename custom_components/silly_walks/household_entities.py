"""Entities of the household (ADR-0010): a status per person and for the home,
switches for holidays and visitors, and the button *We are leaving*.

Each one shows a part of the `HouseholdCoordinator`'s view. Unknown is ``None``,
never an option; no attribute holds the name of a person.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Any

from homeassistant.components.button import ButtonEntity
from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.components.switch import SwitchEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN, SUBENTRY_PERSON
from .household.home import HomeReason, HomeStatus
from .household.person import PersonReason, PersonView, Status
from .household_runtime import HouseholdCoordinator

# The coordinator publishes; entities never poll.
PARALLEL_UPDATES = 0

MODEL_PERSON = "Person"
MODEL_HOME = "Home"
HOME_DEVICE_KEY = "home"

KEY_STATUS = "status"
KEY_HOME_STATUS = "home_status"
KEY_HOLIDAYS = "holidays"
KEY_VISITORS = "visitors"
KEY_LEAVING = "leaving"
KEY_ASLEEP = "asleep"

PERSON_OPTIONS = [status.value for status in Status]
HOME_OPTIONS = [status.value for status in HomeStatus]
PERSON_REASONS = [reason.value for reason in PersonReason]
HOME_REASONS = [reason.value for reason in HomeReason]


def _time(since: float | None) -> datetime | None:
    return None if since is None else dt_util.utc_from_timestamp(since)


class HouseholdEntity(CoordinatorEntity[HouseholdCoordinator]):
    """The base of the household's entities; the ids are never names."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: HouseholdCoordinator, key: str, owner: str) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{owner}_{key}"
        self._attr_translation_key = key

    @property
    def available(self) -> bool:
        """Available while the household has a view to show."""
        return self.coordinator.data is not None


class _HomeEntity(HouseholdEntity):
    """An entity of the home's device."""

    def __init__(
        self, coordinator: HouseholdCoordinator, key: str, entry_id: str
    ) -> None:
        super().__init__(coordinator, key, entry_id)
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry_id)},
            translation_key=HOME_DEVICE_KEY,
            model=MODEL_HOME,
            entry_type=DeviceEntryType.SERVICE,
        )


class PersonStatusSensor(HouseholdEntity, SensorEntity):
    """Home, asleep or away for one person; unknown is no state."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = PERSON_OPTIONS

    def __init__(
        self, coordinator: HouseholdCoordinator, subentry_id: str, title: str
    ) -> None:
        super().__init__(coordinator, KEY_STATUS, subentry_id)
        self._person_id = subentry_id
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, subentry_id)},
            name=title,
            model=MODEL_PERSON,
            entry_type=DeviceEntryType.SERVICE,
        )

    def _view(self) -> PersonView | None:
        data = self.coordinator.data
        if data is None:
            return None
        return next((p for p in data.people if p.id == self._person_id), None)

    @property
    def available(self) -> bool:
        return self._view() is not None

    @property
    def native_value(self) -> str | None:
        view = self._view()
        return None if view is None or view.status is None else view.status.value

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        view = self._view()
        if view is None:
            return {}
        return {"reason": view.reason.value, "since": _time(view.since)}


class HomeStatusSensor(_HomeEntity, SensorEntity):
    """Home, asleep, away or holidays for the whole home; unknown is no state."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = HOME_OPTIONS

    def __init__(self, coordinator: HouseholdCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, KEY_HOME_STATUS, entry_id)
        # The key picks the translation; the unique id is the issue's.
        self._attr_unique_id = f"{entry_id}_status"

    @property
    def native_value(self) -> str | None:
        data = self.coordinator.data
        if data is None or data.home.status is None:
            return None
        return data.home.status.value

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        data = self.coordinator.data
        if data is None:
            return {}
        home = data.home
        return {
            "reason": home.reason.value,
            "since": _time(home.since),
            "perhaps_empty": home.perhaps_empty,
        }


class HolidaysSwitch(_HomeEntity, SwitchEntity):
    """On while the home's status is holidays."""

    def __init__(self, coordinator: HouseholdCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, KEY_HOLIDAYS, entry_id)

    @property
    def is_on(self) -> bool | None:
        data = self.coordinator.data
        return None if data is None else data.home.status is HomeStatus.HOLIDAYS

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.set_holidays(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.set_holidays(False)


class VisitorsSwitch(_HomeEntity, SwitchEntity):
    """Whether visitors are in the home."""

    def __init__(self, coordinator: HouseholdCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, KEY_VISITORS, entry_id)

    @property
    def is_on(self) -> bool | None:
        data = self.coordinator.data
        return None if data is None else data.visitors

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.coordinator.set_visitors(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.coordinator.set_visitors(False)


class PersonAsleepSwitch(HouseholdEntity, SwitchEntity):
    """On while the person's status is asleep. What an automation reads, and
    what is set by hand: the same as *That is wrong*."""

    def __init__(
        self, coordinator: HouseholdCoordinator, subentry_id: str, title: str
    ) -> None:
        super().__init__(coordinator, KEY_ASLEEP, subentry_id)
        self._person_id = subentry_id
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, subentry_id)},
            name=title,
            model=MODEL_PERSON,
            entry_type=DeviceEntryType.SERVICE,
        )

    def _view(self) -> PersonView | None:
        data = self.coordinator.data
        if data is None:
            return None
        return next((p for p in data.people if p.id == self._person_id), None)

    @property
    def available(self) -> bool:
        return self._view() is not None

    @property
    def is_on(self) -> bool | None:
        view = self._view()
        if view is None or view.status is None:
            return None
        return view.status is Status.ASLEEP

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        view = self._view()
        if view is None:
            return {}
        attributes: dict[str, Any] = {"since": _time(view.since)}
        sleep = self.coordinator.sleep_view(self._person_id)
        if sleep is not None:
            attributes["sleep_reason"] = sleep.reason.value
        return attributes

    async def async_turn_on(self, **kwargs: Any) -> None:
        view = self._view()
        if view is not None and view.status is Status.AWAY:
            raise ServiceValidationError(
                translation_domain=DOMAIN, translation_key="away_cannot_sleep"
            )
        await self.coordinator.set_person(self._person_id, Status.ASLEEP)

    async def async_turn_off(self, **kwargs: Any) -> None:
        view = self._view()
        if view is None or view.status is not Status.ASLEEP:
            return
        await self.coordinator.set_person(self._person_id, Status.HOME)


class LeavingButton(_HomeEntity, ButtonEntity):
    """*We are leaving*: the same as the page's button. An automation may press
    it, for example from a wall button by the door."""

    def __init__(self, coordinator: HouseholdCoordinator, entry_id: str) -> None:
        super().__init__(coordinator, KEY_LEAVING, entry_id)
        # A suggestion for a new registry entry only: the name would make
        # `button.home_we_are_leaving`. An existing entry keeps its id.
        self.entity_id = f"button.{HOME_DEVICE_KEY}_{KEY_LEAVING}"

    @property
    def available(self) -> bool:
        return True

    async def async_press(self) -> None:
        await self.coordinator.leave("away")


@callback
def async_setup_people(
    entry: ConfigEntry,
    coordinator: HouseholdCoordinator,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> Callable[[], None]:
    """Add the status of every person now and of every person who comes later.

    Those who go are removed by Home Assistant with their subentry. Returns the
    function that stops listening.
    """
    added: set[str] = set()

    @callback
    def add_new() -> None:
        data = coordinator.data
        if data is None:
            return
        for view in data.people:
            subentry = entry.subentries.get(view.id)
            if (
                subentry is None
                or subentry.subentry_type != SUBENTRY_PERSON
                or view.id in added
            ):
                continue
            added.add(view.id)
            async_add_entities(
                [PersonStatusSensor(coordinator, view.id, subentry.title)],
                config_subentry_id=view.id,
            )
        # A person who was removed and is added again needs a new entity.
        added.intersection_update(entry.subentries)

    add_new()
    return coordinator.async_add_listener(add_new)


async def async_setup_sensors(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The sensor platform of the household entry."""
    coordinator: HouseholdCoordinator = entry.runtime_data
    async_add_entities([HomeStatusSensor(coordinator, entry.entry_id)])
    entry.async_on_unload(async_setup_people(entry, coordinator, async_add_entities))


async def async_setup_switches(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The switch platform of the household entry."""
    coordinator: HouseholdCoordinator = entry.runtime_data
    async_add_entities(
        [
            HolidaysSwitch(coordinator, entry.entry_id),
            VisitorsSwitch(coordinator, entry.entry_id),
        ]
    )
    entry.async_on_unload(
        async_setup_asleep(hass, entry, coordinator, async_add_entities)
    )


@callback
def async_setup_asleep(
    hass: HomeAssistant,
    entry: ConfigEntry,
    coordinator: HouseholdCoordinator,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> Callable[[], None]:
    """The switch *Asleep* of everyone whose sleep is known, added and removed
    with the mode and the subentry, without a reload. Returns the function that
    stops listening."""
    added: set[str] = set()

    @callback
    def sync() -> None:
        data = coordinator.data
        if data is None:
            return
        wanted = {
            view.id
            for view in data.people
            if (subentry := entry.subentries.get(view.id)) is not None
            and subentry.subentry_type == SUBENTRY_PERSON
            and coordinator.sleep_known(view.id)
        }
        registry = er.async_get(hass)
        for person_id in added - wanted:
            entity_id = registry.async_get_entity_id(
                "switch", DOMAIN, f"{person_id}_{KEY_ASLEEP}"
            )
            if entity_id is not None:
                registry.async_remove(entity_id)
        for person_id in sorted(wanted - added):
            async_add_entities(
                [
                    PersonAsleepSwitch(
                        coordinator, person_id, entry.subentries[person_id].title
                    )
                ],
                config_subentry_id=person_id,
            )
        added.clear()
        added.update(wanted)

    sync()
    return coordinator.async_add_listener(sync)


async def async_setup_buttons(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The button platform of the household entry."""
    coordinator: HouseholdCoordinator = entry.runtime_data
    async_add_entities([LeavingButton(coordinator, entry.entry_id)])
