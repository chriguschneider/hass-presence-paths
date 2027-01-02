"""Config flow for Silly Walks: one entry per floor (ADR-0005).

Sensors and places are subentries of the floor. Exits (ADR-0005) are not
built. Beside the floors there is at most one "Rooms" entry, made by code
only (ADR-0012).
"""

from __future__ import annotations

import asyncio
import logging
import math
from collections.abc import Iterable, Mapping
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import (
    SOURCE_RECONFIGURE,
    SOURCE_SYSTEM,
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    SubentryFlowResult,
)
from homeassistant.const import CONF_HOST, CONF_NAME
from homeassistant.core import HomeAssistant, callback
from homeassistant.data_entry_flow import section
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    BooleanSelector,
    DurationSelector,
    DurationSelectorConfig,
    EntitySelector,
    EntitySelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    ObjectSelector,
    ObjectSelectorConfig,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
)

from .const import (
    AWAY_MINUTES_DEFAULT,
    BOX_FIELDS,
    CAPACITY_MAX,
    CONF_ADVANCED,
    CONF_AWAY_MINUTES,
    CONF_BOX,
    CONF_BOXES,
    CONF_CAPACITY,
    CONF_DOOR,
    CONF_DX,
    CONF_DY,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_ENTRY_TYPE,
    CONF_EXIT_AFTER,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_GUESTS,
    CONF_HEADING,
    CONF_HEAT_MAP,
    CONF_IGNORE,
    CONF_KIND,
    CONF_PEOPLE,
    CONF_RELEASE_DELAY_S,
    CONF_ROOMS,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    DOMAIN,
    ENTRY_HOUSEHOLD,
    ENTRY_ROOMS,
    HOUSEHOLD_TITLE,
    HOUSEHOLD_UNIQUE_ID,
    PLACE_KIND_DEFAULTS,
    ROOMS_TITLE,
    ROOMS_UNIQUE_ID,
    SUBENTRY_PLACE,
    SUBENTRY_ROOM,
    SUBENTRY_SENSOR,
    WITNESS_DOMAINS,
    is_floor_entry,
)
from .model import (
    Room,
    is_inside,
    kind_defaults,
    place_data,
    place_values,
    room_of,
    to_box,
)
from .sources.shelly import (
    AuthenticationRequired,
    CannotConnect,
    DeviceInfo,
    LiveTrackNotSupported,
    NotPresenceGen4,
    async_probe,
)

_LOGGER = logging.getLogger(__name__)

# hassfest rejects URLs inside translation strings; they come in as placeholders.
_SETUP_URL = (
    "https://github.com/chriguschneider/hass-silly-walks/blob/master/docs/setup.md"
)

_METRES = NumberSelector(
    NumberSelectorConfig(
        mode=NumberSelectorMode.BOX, step="any", unit_of_measurement="m"
    )
)
_DEGREES = NumberSelector(
    NumberSelectorConfig(
        mode=NumberSelectorMode.BOX,
        min=-360,
        max=360,
        step="any",
        unit_of_measurement="°",
    )
)
_BOXES = ObjectSelector(
    ObjectSelectorConfig(
        fields={
            field: {"selector": _METRES.serialize()["selector"], "required": True}
            for field in BOX_FIELDS
        },
        multiple=True,
        translation_key="box",
    )
)

_FLOOR_SCHEMA = vol.Schema(
    {
        **{vol.Optional(field): _METRES for field in BOX_FIELDS},
        vol.Optional(CONF_DOOR): EntitySelector(
            EntitySelectorConfig(domain="binary_sensor")
        ),
        vol.Optional(CONF_PEOPLE): EntitySelector(
            EntitySelectorConfig(domain="person", multiple=True)
        ),
        vol.Optional(CONF_GUESTS): EntitySelector(
            EntitySelectorConfig(domain=["input_boolean", "binary_sensor"])
        ),
        vol.Optional(CONF_HEAT_MAP, default=False): BooleanSelector(),
    }
)


class BoxError(ValueError):
    """A box the user entered cannot be used; the message is an error key."""


def parse_box(raw: Mapping[str, Any]) -> dict[str, float]:
    """A box as stored: from <= to on both axes, never without area."""
    try:
        x_a, y_a, x_b, y_b = (float(raw[field]) for field in BOX_FIELDS)
    except (KeyError, TypeError, ValueError) as err:
        raise BoxError("box_incomplete") from err
    if x_a == x_b or y_a == y_b:
        raise BoxError("box_no_area")
    return {
        CONF_X_FROM: min(x_a, x_b),
        CONF_Y_FROM: min(y_a, y_b),
        CONF_X_TO: max(x_a, x_b),
        CONF_Y_TO: max(y_a, y_b),
    }


def _probe_error(err: Exception) -> str:
    if isinstance(err, AuthenticationRequired):
        return "auth_enabled"
    if isinstance(err, NotPresenceGen4):
        return "not_presence_gen4"
    if isinstance(err, LiveTrackNotSupported):
        return "no_live_track"
    if isinstance(err, CannotConnect):
        return "cannot_connect"
    # The form promises details in the log for this one.
    _LOGGER.error("Unexpected error while probing a sensor", exc_info=err)
    return "unknown"


def _sensor_taken(hass: HomeAssistant, device_id: str) -> bool:
    """Whether a sensor with this device id is on any floor already."""
    return any(
        subentry.subentry_type == SUBENTRY_SENSOR and subentry.unique_id == device_id
        for entry in hass.config_entries.async_entries(DOMAIN)
        for subentry in entry.subentries.values()
    )


_ROOMS_LOCK = f"{DOMAIN}_rooms_lock"
_HOUSEHOLD_LOCK = f"{DOMAIN}_household_lock"


async def async_ensure_rooms_entry(hass: HomeAssistant) -> ConfigEntry:
    """The "Rooms" entry, created by the first call (ADR-0012).

    The lock keeps two saves at the same time from starting two flows: the
    second would abort while the first is still in progress.
    """
    lock: asyncio.Lock = hass.data.setdefault(_ROOMS_LOCK, asyncio.Lock())
    async with lock:
        entry = hass.config_entries.async_entry_for_domain_unique_id(
            DOMAIN, ROOMS_UNIQUE_ID
        )
        if entry is None:
            await hass.config_entries.flow.async_init(
                DOMAIN, context={"source": SOURCE_SYSTEM}
            )
            entry = hass.config_entries.async_entry_for_domain_unique_id(
                DOMAIN, ROOMS_UNIQUE_ID
            )
        if entry is None:
            raise RuntimeError("the Rooms entry could not be created")
        return entry


async def async_ensure_household_entry(hass: HomeAssistant) -> ConfigEntry:
    """The "Household" entry, created by the first call (ADR-0010); the page
    uses it. The lock works as for the "Rooms" entry."""
    lock: asyncio.Lock = hass.data.setdefault(_HOUSEHOLD_LOCK, asyncio.Lock())
    async with lock:
        entry = hass.config_entries.async_entry_for_domain_unique_id(
            DOMAIN, HOUSEHOLD_UNIQUE_ID
        )
        if entry is None:
            await hass.config_entries.flow.async_init(
                DOMAIN,
                context={"source": SOURCE_SYSTEM},
                data={CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD},
            )
            entry = hass.config_entries.async_entry_for_domain_unique_id(
                DOMAIN, HOUSEHOLD_UNIQUE_ID
            )
        if entry is None:
            raise RuntimeError("the Household entry could not be created")
        return entry


class IntegrationConfigFlow(ConfigFlow, domain=DOMAIN):
    """Create a floor, and change its optional parts later."""

    VERSION = 1

    def __init__(self) -> None:
        self._pending_floor: dict[str, Any] | None = None
        self._outside: list[str] = []

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls, config_entry: ConfigEntry
    ) -> dict[str, type[ConfigSubentryFlow]]:
        if not is_floor_entry(config_entry):
            # Rooms from signals (ADR-0012) and people (ADR-0010) have no
            # forms; the page sets them up.
            return {}
        # Home Assistant shows the buttons in this order (ADR-0008).
        return {
            SUBENTRY_ROOM: RoomSubentryFlow,
            SUBENTRY_SENSOR: SensorSubentryFlow,
            SUBENTRY_PLACE: PlaceSubentryFlow,
        }

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask what to add while there is no household, else go to the floor."""
        if self.hass.config_entries.async_entry_for_domain_unique_id(
            DOMAIN, HOUSEHOLD_UNIQUE_ID
        ):
            return await self.async_step_floor()
        return self.async_show_menu(step_id="user", menu_options=["floor", "household"])

    async def async_step_household(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Create the one "Household" entry (ADR-0010)."""
        await self.async_set_unique_id(HOUSEHOLD_UNIQUE_ID)
        self._abort_if_unique_id_configured()
        return self.async_create_entry(
            title=HOUSEHOLD_TITLE,
            data={
                CONF_ENTRY_TYPE: ENTRY_HOUSEHOLD,
                CONF_AWAY_MINUTES: AWAY_MINUTES_DEFAULT,
            },
        )

    async def async_step_floor(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        if user_input is not None:
            # The title, not data["name"]: a floor renamed in Home Assistant
            # keeps its old name in data.
            name = user_input[CONF_NAME]
            if any(
                entry.title == name and is_floor_entry(entry)
                for entry in self._async_current_entries()
            ):
                return self.async_abort(reason="already_configured")
            return self.async_create_entry(title=name, data=user_input)
        return self.async_show_form(
            step_id="floor", data_schema=vol.Schema({vol.Required(CONF_NAME): str})
        )

    async def async_step_system(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Create the one "Rooms" or "Household" entry; only code starts this.

        The data tell which (ADR-0012, ADR-0010); none means "Rooms".
        """
        if user_input and user_input.get(CONF_ENTRY_TYPE) == ENTRY_HOUSEHOLD:
            return await self.async_step_household()
        await self.async_set_unique_id(ROOMS_UNIQUE_ID)
        if self.hass.config_entries.async_entry_for_domain_unique_id(
            DOMAIN, ROOMS_UNIQUE_ID
        ):
            return self.async_abort(reason="rooms_exist")
        return self.async_create_entry(
            title=ROOMS_TITLE, data={CONF_ENTRY_TYPE: ENTRY_ROOMS}
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        if not is_floor_entry(entry):
            return self.async_abort(reason="nothing_to_configure")
        errors: dict[str, str] = {}
        if user_input is not None:
            # Everything here is optional: a field the user emptied is simply
            # missing from user_input and must disappear from the entry too.
            data = {CONF_NAME: entry.data[CONF_NAME]}
            if any(field in user_input for field in BOX_FIELDS):
                try:
                    data[CONF_FLOOR_BOX] = parse_box(user_input)
                except BoxError as err:
                    errors["base"] = str(err)
            for key in (CONF_DOOR, CONF_PEOPLE, CONF_GUESTS):
                if user_input.get(key):
                    data[key] = user_input[key]
            # Stored only when on: a floor without the key has it off.
            if user_input.get(CONF_HEAT_MAP):
                data[CONF_HEAT_MAP] = True
            if not errors:
                self._pending_floor = data
                box = data.get(CONF_FLOOR_BOX)
                if box and box != entry.data.get(CONF_FLOOR_BOX):
                    outside = places_outside(box, _place_boxes(entry))
                    if outside:
                        self._outside = outside
                        return await self.async_step_floor_outside()
                return self._async_save_floor()
        suggested = user_input
        if suggested is None:
            suggested = {**entry.data, **entry.data.get(CONF_FLOOR_BOX, {})}
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self.add_suggested_values_to_schema(_FLOOR_SCHEMA, suggested),
            errors=errors,
        )

    async def async_step_floor_outside(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Warn that places lie outside the new box; saving is allowed."""
        if user_input is not None:
            return self._async_save_floor()
        return self.async_show_form(
            step_id="floor_outside",
            data_schema=vol.Schema({}),
            description_placeholders={"places": ", ".join(self._outside)},
        )

    def _async_save_floor(self) -> ConfigFlowResult:
        assert self._pending_floor is not None
        # The entry's update listener reloads it; reloading here as well
        # would do it twice, and Home Assistant warns about that.
        return self.async_update_and_abort(
            self._get_reconfigure_entry(), data=self._pending_floor
        )


class SensorSubentryFlow(ConfigSubentryFlow):
    """Add or change one sensor of a floor: first the host, then the pose."""

    def __init__(self) -> None:
        self._host: str | None = None
        self._device: DeviceInfo | None = None
        self._pending: tuple[str, dict[str, Any]] | None = None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_host("user", user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_host("reconfigure", user_input)

    async def _async_step_host(
        self, step_id: str, user_input: dict[str, Any] | None
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        reconfiguring = self.source == SOURCE_RECONFIGURE
        if user_input is not None:
            host = user_input[CONF_HOST].strip()
            try:
                device = await async_probe(async_get_clientsession(self.hass), host)
            except Exception as err:  # noqa: BLE001 - every error is shown
                errors[CONF_HOST] = _probe_error(err)
            else:
                if reconfiguring:
                    if device.id != self._get_reconfigure_subentry().unique_id:
                        errors[CONF_HOST] = "wrong_device"
                elif _sensor_taken(self.hass, device.id):
                    return self.async_abort(reason="already_configured")
            if not errors:
                self._host, self._device = host, device
                return await self.async_step_details()
        suggested = user_input
        if suggested is None and reconfiguring:
            suggested = dict(self._get_reconfigure_subentry().data)
        schema = vol.Schema({vol.Required(CONF_HOST): TextSelector()})
        return self.async_show_form(
            step_id=step_id,
            data_schema=self.add_suggested_values_to_schema(schema, suggested or {}),
            errors=errors,
        )

    async def async_step_details(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        assert self._host is not None and self._device is not None
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                ignore = [parse_box(box) for box in user_input.get(CONF_IGNORE) or []]
            except BoxError as err:
                errors[CONF_IGNORE] = str(err)
            if not errors:
                data = {
                    CONF_HOST: self._host,
                    CONF_X: float(user_input[CONF_X]),
                    CONF_Y: float(user_input[CONF_Y]),
                    CONF_HEADING: float(user_input[CONF_HEADING]),
                    CONF_DX: float(user_input.get(CONF_DX, 0.0)),
                    CONF_DY: float(user_input.get(CONF_DY, 0.0)),
                    CONF_IGNORE: ignore,
                }
                self._pending = (user_input[CONF_NAME], data)
                if self._room_options():
                    return await self.async_step_rooms()
                return self._async_save()

        if user_input is not None:
            suggested: dict[str, Any] = user_input
        elif self.source == SOURCE_RECONFIGURE:
            subentry = self._get_reconfigure_subentry()
            suggested = {**subentry.data, CONF_NAME: subentry.title}
        else:
            suggested = {CONF_NAME: self._device.name} if self._device.name else {}
        schema = vol.Schema(
            {
                vol.Required(CONF_NAME): TextSelector(),
                vol.Required(CONF_X): _METRES,
                vol.Required(CONF_Y): _METRES,
                vol.Required(CONF_HEADING): _DEGREES,
                vol.Optional(CONF_DX, default=0.0): _METRES,
                vol.Optional(CONF_DY, default=0.0): _METRES,
                vol.Optional(CONF_IGNORE): _BOXES,
            }
        )
        return self.async_show_form(
            step_id="details",
            data_schema=self.add_suggested_values_to_schema(schema, suggested),
            errors=errors,
            description_placeholders={"setup_url": _SETUP_URL},
        )

    def _room_options(self) -> list[SelectOptionDict]:
        return [
            SelectOptionDict(value=subentry.subentry_id, label=subentry.title)
            for subentry in self._get_entry().subentries.values()
            if subentry.subentry_type == SUBENTRY_ROOM
        ]

    async def async_step_rooms(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """The rooms the sensor sees; optional, and only on a floor with rooms."""
        assert self._pending is not None
        options = self._room_options()
        existing = [option["value"] for option in options]
        if user_input is not None:
            chosen = [r for r in user_input.get(CONF_ROOMS) or [] if r in existing]
            title, data = self._pending
            data = {k: v for k, v in data.items() if k != CONF_ROOMS}
            if chosen:
                data[CONF_ROOMS] = chosen
            self._pending = (title, data)
            return self._async_save()
        if self.source == SOURCE_RECONFIGURE:
            stored = self._get_reconfigure_subentry().data.get(CONF_ROOMS) or []
            # A room that is gone is not offered and drops out at this save.
            suggested = [r for r in stored if r in existing]
        else:
            # Exactly one room is suggested; with several, the user chooses.
            suggested = existing if len(existing) == 1 else []
        schema = vol.Schema(
            {
                vol.Optional(CONF_ROOMS): SelectSelector(
                    SelectSelectorConfig(
                        options=options,
                        multiple=True,
                        mode=SelectSelectorMode.LIST,
                    )
                )
            }
        )
        return self.async_show_form(
            step_id="rooms",
            data_schema=self.add_suggested_values_to_schema(
                schema, {CONF_ROOMS: suggested}
            ),
        )

    def _async_save(self) -> SubentryFlowResult:
        assert self._pending is not None and self._device is not None
        title, data = self._pending
        if self.source == SOURCE_RECONFIGURE:
            return self.async_update_and_abort(
                self._get_entry(),
                self._get_reconfigure_subentry(),
                title=title,
                data=data,
            )
        return self.async_create_entry(
            title=title, data=data, unique_id=self._device.id
        )


_ADVANCED_MIN: dict[str, int] = {
    CONF_ENTER_S: 1,
    CONF_ENTER_WINDOW_S: 1,
    CONF_RELEASE_DELAY_S: 0,
}


def _finite_number(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    if not math.isfinite(value):
        return None
    return value


def _place_kind(value: Any) -> str | None:
    if isinstance(value, str) and value in PLACE_KIND_DEFAULTS:
        return value
    return None


_KIND_SELECTOR = SelectSelector(
    SelectSelectorConfig(
        options=list(PLACE_KIND_DEFAULTS),
        mode=SelectSelectorMode.DROPDOWN,
        translation_key=CONF_KIND,
    )
)


def _seconds_selector(minimum: int) -> NumberSelector:
    return NumberSelector(
        NumberSelectorConfig(
            mode=NumberSelectorMode.BOX, min=minimum, step=1, unit_of_measurement="s"
        )
    )


def _duration(seconds: float) -> dict[str, int]:
    hours, rest = divmod(int(seconds), 3600)
    minutes, secs = divmod(rest, 60)
    return {"hours": hours, "minutes": minutes, "seconds": secs}


def _box_inside(inner: Mapping[str, float], outer: Mapping[str, float]) -> bool:
    return (
        outer[CONF_X_FROM] <= inner[CONF_X_FROM]
        and outer[CONF_Y_FROM] <= inner[CONF_Y_FROM]
        and inner[CONF_X_TO] <= outer[CONF_X_TO]
        and inner[CONF_Y_TO] <= outer[CONF_Y_TO]
    )


def places_outside(
    floor_box: Mapping[str, float], places: Iterable[tuple[str, Mapping[str, Any]]]
) -> list[str]:
    """The names of the places whose box is not inside the floor's box.

    Places may overlap each other; only a box outside the floor is worth a
    second look, since sightings there are dropped.
    """
    return [name for name, box in places if not _box_inside(box, floor_box)]


def _place_boxes(entry: ConfigEntry) -> list[tuple[str, Mapping[str, Any]]]:
    """The name and stored box of every place of a floor."""
    boxes: list[tuple[str, Mapping[str, Any]]] = []
    for subentry in entry.subentries.values():
        if subentry.subentry_type != SUBENTRY_PLACE:
            continue
        try:
            boxes.append((subentry.title, parse_box(subentry.data[CONF_BOX])))
        except BoxError, KeyError, TypeError:
            continue  # model.py reports it as a repair already.
    return boxes


def _boxes_overlap(a: Mapping[str, Any], b: Mapping[str, Any]) -> bool:
    """Whether two boxes share area; touching edges share none."""
    return min(a[CONF_X_TO], b[CONF_X_TO]) > max(
        a[CONF_X_FROM], b[CONF_X_FROM]
    ) and min(a[CONF_Y_TO], b[CONF_Y_TO]) > max(a[CONF_Y_FROM], b[CONF_Y_FROM])


def rooms_overlapping(
    boxes: Iterable[Mapping[str, Any]],
    others: Iterable[tuple[str, Iterable[Mapping[str, Any]]]],
) -> list[str]:
    """The names of the rooms that share area with `boxes`."""
    boxes = list(boxes)
    found: list[str] = []
    for name, other_boxes in others:
        try:
            parsed = [parse_box(box) for box in other_boxes]
        except BoxError:
            continue  # model.py reports it as a repair already.
        if any(_boxes_overlap(a, b) for a in boxes for b in parsed):
            found.append(name)
    return found


def _floor_rooms(entry: ConfigEntry) -> list[Room]:
    """The rooms of a floor as the model reads them; broken ones are left out."""
    rooms: list[Room] = []
    for subentry in entry.subentries.values():
        if subentry.subentry_type != SUBENTRY_ROOM:
            continue
        try:
            boxes = tuple(to_box(box) for box in subentry.data[CONF_BOXES])
        except KeyError, TypeError, ValueError:
            continue  # model.py reports it as a repair already.
        if boxes:
            rooms.append(Room(subentry.subentry_id, subentry.title, boxes))
    return rooms


class PlaceSubentryFlow(ConfigSubentryFlow):
    """Add or change one place of a floor.

    A place stores its kind and only the times that differ from the kind's
    defaults (`model.place_data`). Changing the kind keeps the times shown.

    The place belongs to the room it lies in and is covered by the sensors
    that see that room (ADR-0008); neither is stored. Sensors stored by an
    older place are kept untouched.
    """

    def __init__(self) -> None:
        self._values: dict[str, Any] = {}
        self._pending: tuple[str, dict[str, Any]] | None = None
        self._room: str = ""

    def _has_subentry(self, subentry_type: str) -> bool:
        return any(
            subentry.subentry_type == subentry_type
            for subentry in self._get_entry().subentries.values()
        )

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        if not self._has_subentry(SUBENTRY_ROOM):
            return self.async_abort(reason="no_rooms")
        if not self._has_subentry(SUBENTRY_SENSOR):
            return self.async_abort(reason="no_sensors")
        if user_input is not None:
            kind = user_input[CONF_KIND]
            values = {**kind_defaults(kind), CONF_KIND: kind}
            self._values = self._form_values(values)
            return await self.async_step_details()
        schema = vol.Schema(
            {
                vol.Required(CONF_KIND): SelectSelector(
                    SelectSelectorConfig(
                        options=list(PLACE_KIND_DEFAULTS),
                        mode=SelectSelectorMode.LIST,
                        translation_key=CONF_KIND,
                    )
                )
            }
        )
        return self.async_show_form(step_id="user", data_schema=schema)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        subentry = self._get_reconfigure_subentry()
        self._values = self._form_values(subentry.data, subentry.title)
        return await self.async_step_details()

    def _form_values(
        self, values: Mapping[str, Any], name: str | None = None
    ) -> dict[str, Any]:
        """Stored values (or a kind's defaults) as the form shows them.

        Missing or wrong fields fall back to defaults so a damaged place can
        still be opened and saved.
        """
        kind = _place_kind(values.get(CONF_KIND))
        if kind is not None:
            values = place_values(values)
        defaults = kind_defaults(kind or "other")
        form: dict[str, Any] = {}
        box = values.get(CONF_BOX)
        if isinstance(box, Mapping):
            for key in BOX_FIELDS:
                num = _finite_number(box.get(key))
                if num is not None:
                    form[key] = num
        capacity = _finite_number(values.get(CONF_CAPACITY))
        form[CONF_CAPACITY] = (
            int(capacity)
            if capacity is not None and 1 <= capacity <= CAPACITY_MAX
            else defaults[CONF_CAPACITY]
        )
        if name is not None:
            form[CONF_NAME] = name
        # A place stored before kinds were stored has none: the user picks one.
        if kind is not None:
            form[CONF_KIND] = kind
        witnesses = values.get(CONF_WITNESSES)
        form[CONF_WITNESSES] = (
            [w for w in witnesses if isinstance(w, str)]
            if isinstance(witnesses, list | tuple)
            else []
        )
        exit_after_s = _finite_number(values.get(CONF_EXIT_AFTER_S))
        form[CONF_EXIT_AFTER] = _duration(
            exit_after_s
            if exit_after_s is not None and exit_after_s > 0
            else defaults[CONF_EXIT_AFTER_S]
        )
        form[CONF_ADVANCED] = {
            key: (
                num
                if (num := _finite_number(values.get(key))) is not None
                and num >= minimum
                else defaults[key]
            )
            for key, minimum in _ADVANCED_MIN.items()
        }
        return form

    def _schema(self) -> vol.Schema:
        return vol.Schema(
            {
                vol.Required(CONF_NAME): TextSelector(),
                vol.Required(CONF_KIND): _KIND_SELECTOR,
                **{vol.Required(field): _METRES for field in BOX_FIELDS},
                vol.Required(CONF_CAPACITY): NumberSelector(
                    NumberSelectorConfig(
                        mode=NumberSelectorMode.BOX, min=1, max=CAPACITY_MAX, step=1
                    )
                ),
                vol.Optional(CONF_WITNESSES): EntitySelector(
                    EntitySelectorConfig(domain=list(WITNESS_DOMAINS), multiple=True)
                ),
                vol.Required(CONF_EXIT_AFTER): DurationSelector(
                    DurationSelectorConfig(enable_day=True)
                ),
                vol.Required(CONF_ADVANCED): section(
                    vol.Schema(
                        {
                            vol.Required(CONF_ENTER_S): _seconds_selector(1),
                            vol.Required(CONF_ENTER_WINDOW_S): _seconds_selector(1),
                            vol.Required(CONF_RELEASE_DELAY_S): _seconds_selector(0),
                        }
                    ),
                    {"collapsed": True},
                ),
            }
        )

    async def async_step_details(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            self._values = user_input
            data: dict[str, Any] = {}
            try:
                data[CONF_BOX] = parse_box(user_input)
            except BoxError as err:
                errors["base"] = str(err)
            exit_after_s = cv.time_period_dict(
                user_input[CONF_EXIT_AFTER]
            ).total_seconds()
            if exit_after_s <= 0:
                errors[CONF_EXIT_AFTER] = "no_exit_time"
            advanced = user_input[CONF_ADVANCED]
            enter_s = int(advanced[CONF_ENTER_S])
            enter_window_s = int(advanced[CONF_ENTER_WINDOW_S])
            if enter_s > enter_window_s:
                errors["base"] = "stay_longer_than_window"
            room: Room | None = None
            if not errors:
                rooms = _floor_rooms(self._get_entry())
                # A floor without rooms checks none (ADR-0008).
                if rooms:
                    room = room_of(to_box(data[CONF_BOX]), rooms)
                    if room is None:
                        errors["base"] = "not_in_a_room"
            if not errors:
                if self.source == SOURCE_RECONFIGURE:
                    stored = self._get_reconfigure_subentry().data
                    # A place from before rooms keeps its sensors as stored,
                    # removed ones included: they keep it unknown (model.py).
                    if CONF_SENSORS in stored:
                        data[CONF_SENSORS] = stored[CONF_SENSORS]
                data.update(
                    {
                        CONF_CAPACITY: int(user_input[CONF_CAPACITY]),
                        CONF_WITNESSES: list(user_input.get(CONF_WITNESSES) or []),
                        CONF_EXIT_AFTER_S: exit_after_s,
                        CONF_ENTER_S: enter_s,
                        CONF_ENTER_WINDOW_S: enter_window_s,
                        CONF_RELEASE_DELAY_S: float(advanced[CONF_RELEASE_DELAY_S]),
                    }
                )
                name = user_input[CONF_NAME]
                self._pending = (name, place_data(user_input[CONF_KIND], data))
                if room is not None and not is_inside(to_box(data[CONF_BOX]), room):
                    self._room = room.name
                    return await self.async_step_across_rooms()
                return await self._async_check_floor()
        return self.async_show_form(
            step_id="details",
            data_schema=self.add_suggested_values_to_schema(
                self._schema(), self._values
            ),
            errors=errors,
        )

    async def _async_check_floor(self) -> SubentryFlowResult:
        assert self._pending is not None
        name, data = self._pending
        floor_box = self._get_entry().data.get(CONF_FLOOR_BOX)
        if floor_box and places_outside(floor_box, [(name, data[CONF_BOX])]):
            return await self.async_step_outside_floor()
        return self._async_save()

    async def async_step_across_rooms(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Warn that the box is not completely in its room; saving is allowed."""
        if user_input is not None:
            return await self._async_check_floor()
        assert self._pending is not None
        return self.async_show_form(
            step_id="across_rooms",
            data_schema=vol.Schema({}),
            description_placeholders={"place": self._pending[0], "room": self._room},
        )

    async def async_step_outside_floor(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Warn that the box is not inside the floor's box; saving is allowed."""
        if user_input is not None:
            return self._async_save()
        assert self._pending is not None
        return self.async_show_form(
            step_id="outside_floor",
            data_schema=vol.Schema({}),
            description_placeholders={"place": self._pending[0]},
        )

    def _async_save(self) -> SubentryFlowResult:
        assert self._pending is not None
        title, data = self._pending
        if self.source == SOURCE_RECONFIGURE:
            return self.async_update_and_abort(
                self._get_entry(),
                self._get_reconfigure_subentry(),
                title=title,
                data=data,
            )
        return self.async_create_entry(title=title, data=data)


class RoomSubentryFlow(ConfigSubentryFlow):
    """Add or change one room of a floor: a name and its boxes.

    Rooms decide what counts for a sensor (ADR-0008), so one that overlaps
    another asks before it is saved; one form serves adding and changing.
    """

    def __init__(self) -> None:
        self._pending: tuple[str, dict[str, Any]] | None = None
        self._overlapping: list[str] = []

    def _other_rooms(self, own_id: str | None) -> list[tuple[str, list[dict]]]:
        """The name and stored boxes of every room but the one being changed."""
        return [
            (subentry.title, list(subentry.data.get(CONF_BOXES) or []))
            for subentry in self._get_entry().subentries.values()
            if subentry.subentry_type == SUBENTRY_ROOM
            and subentry.subentry_id != own_id
        ]

    async def async_step_room_overlaps(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Warn that the room overlaps others; saving is allowed."""
        if user_input is not None:
            return self._async_save()
        return self.async_show_form(
            step_id="room_overlaps",
            data_schema=vol.Schema({}),
            description_placeholders={
                "room": self._pending[0] if self._pending else "",
                "rooms": ", ".join(self._overlapping),
            },
        )

    def _async_save(self) -> SubentryFlowResult:
        assert self._pending is not None
        title, data = self._pending
        if self.source == SOURCE_RECONFIGURE:
            return self.async_update_and_abort(
                self._get_entry(),
                self._get_reconfigure_subentry(),
                title=title,
                data=data,
            )
        return self.async_create_entry(title=title, data=data)

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_room("user", user_input)

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        return await self._async_step_room("reconfigure", user_input)

    async def _async_step_room(
        self, step_id: str, user_input: dict[str, Any] | None
    ) -> SubentryFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            boxes: list[dict[str, float]] = []
            try:
                boxes = [parse_box(box) for box in user_input.get(CONF_BOXES) or []]
            except BoxError as err:
                errors[CONF_BOXES] = str(err)
            else:
                if not boxes:
                    errors[CONF_BOXES] = "no_box"
            if not errors:
                self._pending = (user_input[CONF_NAME], {CONF_BOXES: boxes})
                own = (
                    self._get_reconfigure_subentry().subentry_id
                    if self.source == SOURCE_RECONFIGURE
                    else None
                )
                self._overlapping = rooms_overlapping(boxes, self._other_rooms(own))
                if self._overlapping:
                    return await self.async_step_room_overlaps()
                return self._async_save()
        if user_input is not None:
            suggested: dict[str, Any] = user_input
        elif self.source == SOURCE_RECONFIGURE:
            subentry = self._get_reconfigure_subentry()
            suggested = {**subentry.data, CONF_NAME: subentry.title}
        else:
            suggested = {}
        schema = vol.Schema(
            {
                vol.Required(CONF_NAME): TextSelector(),
                vol.Required(CONF_BOXES): _BOXES,
            }
        )
        return self.async_show_form(
            step_id=step_id,
            data_schema=self.add_suggested_values_to_schema(schema, suggested),
            errors=errors,
        )
