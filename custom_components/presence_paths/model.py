"""A floor's config entry and its subentries as the engine's `FloorConfig`.

Nothing is dropped silently: a subentry that cannot be used is reported with
its name, and a place whose sensors were all removed stays in the config as
unknown (ADR-0004) instead of being covered by every sensor.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from homeassistant.config_entries import ConfigEntry, ConfigSubentry

from .const import (
    CONF_BOX,
    CONF_CAPACITY,
    CONF_DX,
    CONF_DY,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_EXIT_AFTER_S,
    CONF_FLOOR_BOX,
    CONF_HEADING,
    CONF_IGNORE,
    CONF_RELEASE_DELAY_S,
    CONF_SENSORS,
    CONF_WITNESSES,
    CONF_X,
    CONF_X_FROM,
    CONF_X_TO,
    CONF_Y,
    CONF_Y_FROM,
    CONF_Y_TO,
    SUBENTRY_PLACE,
    SUBENTRY_SENSOR,
)
from .engine.floor import FloorConfig
from .engine.geometry import Box, Pose, Sensor
from .engine.places import PlaceConfig


@dataclass(frozen=True)
class Invalid:
    """A subentry that could not be used, and why."""

    subentry_id: str
    name: str
    error: str


@dataclass(frozen=True)
class FloorModel:
    """Everything the engine and the coordinator need from one entry.

    Sensor and place ids are subentry ids, so renaming keeps them. `offline`
    are sensor ids that places still refer to but that are no longer on the
    floor: the caller reports them offline in every step, which keeps those
    places unknown. `without_sensor` names the places that have no sensor
    left, `witnesses` lists the witness entities of each place.
    """

    config: FloorConfig
    names: Mapping[str, str] = field(default_factory=dict)
    witnesses: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    offline: frozenset[str] = frozenset()
    without_sensor: Mapping[str, str] = field(default_factory=dict)
    invalid: tuple[Invalid, ...] = ()


def to_box(raw: Mapping[str, Any]) -> Box:
    """A box as stored by the config flow."""
    return Box(
        float(raw[CONF_X_FROM]),
        float(raw[CONF_Y_FROM]),
        float(raw[CONF_X_TO]),
        float(raw[CONF_Y_TO]),
    )


def _sensor(data: Mapping[str, Any]) -> Sensor:
    pose = Pose(
        float(data[CONF_X]),
        float(data[CONF_Y]),
        float(data[CONF_HEADING]),
        float(data.get(CONF_DX, 0.0)),
        float(data.get(CONF_DY, 0.0)),
    )
    return Sensor(pose, tuple(to_box(box) for box in data.get(CONF_IGNORE) or ()))


def _place(subentry: ConfigSubentry, sensors: frozenset[str]) -> PlaceConfig:
    data = subentry.data
    return PlaceConfig(
        id=subentry.subentry_id,
        box=to_box(data[CONF_BOX]),
        exit_after_s=float(data[CONF_EXIT_AFTER_S]),
        capacity=int(data[CONF_CAPACITY]),
        enter_s=int(data[CONF_ENTER_S]),
        enter_window_s=int(data[CONF_ENTER_WINDOW_S]),
        release_delay_s=float(data[CONF_RELEASE_DELAY_S]),
        sensors=sensors,
    )


def _error(err: Exception) -> str:
    if isinstance(err, KeyError):
        return f"missing {err.args[0]}"
    return str(err) or type(err).__name__


def build(entry: ConfigEntry) -> FloorModel:
    """Turn `entry` and its subentries into a `FloorModel`."""
    invalid: list[Invalid] = []
    sensors: dict[str, Sensor] = {}
    place_subentries: list[ConfigSubentry] = []
    for subentry in entry.subentries.values():
        if subentry.subentry_type == SUBENTRY_SENSOR:
            try:
                sensors[subentry.subentry_id] = _sensor(subentry.data)
            except (KeyError, TypeError, ValueError) as err:
                invalid.append(
                    Invalid(subentry.subentry_id, subentry.title, _error(err))
                )
        elif subentry.subentry_type == SUBENTRY_PLACE:
            place_subentries.append(subentry)

    places: list[PlaceConfig] = []
    names: dict[str, str] = {}
    witnesses: dict[str, tuple[str, ...]] = {}
    offline: set[str] = set()
    without_sensor: dict[str, str] = {}
    for subentry in place_subentries:
        try:
            wanted = frozenset(subentry.data[CONF_SENSORS])
            if not wanted:
                raise ValueError("no sensor")
            present = wanted & sensors.keys()
            # An empty set would mean "every sensor of the floor"; keeping the
            # removed ids lets the caller report them offline.
            place = _place(subentry, present or wanted)
            place_witnesses = tuple(subentry.data.get(CONF_WITNESSES) or ())
        except (KeyError, TypeError, ValueError) as err:
            invalid.append(Invalid(subentry.subentry_id, subentry.title, _error(err)))
            continue
        if not present:
            offline |= wanted
            without_sensor[place.id] = subentry.title
        places.append(place)
        names[place.id] = subentry.title
        witnesses[place.id] = place_witnesses

    floor_box = entry.data.get(CONF_FLOOR_BOX)
    config = FloorConfig(
        box=to_box(floor_box) if floor_box else None,
        sensors=sensors,
        places=tuple(places),
    )
    return FloorModel(
        config=config,
        names=names,
        witnesses=witnesses,
        offline=frozenset(offline),
        without_sensor=without_sensor,
        invalid=tuple(invalid),
    )
