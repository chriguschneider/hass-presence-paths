"""Constants for Silly Walks."""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from homeassistant.config_entries import ConfigEntry

DOMAIN = "silly_walks"
# Keep in sync with manifest.json (guarded by tests/test_metadata.py).
VERSION = "0.1.0-beta.1"

# The kind of an entry: a floor has no key, the one "Rooms" entry has
# ENTRY_ROOMS (ADR-0012). Not CONF_KIND: places use that.
CONF_ENTRY_TYPE = "entry_type"
ENTRY_ROOMS = "rooms"
ROOMS_UNIQUE_ID = "silly_walks_rooms"
ROOMS_TITLE = "Rooms"
# Subentries and data of the "Rooms" entry (ADR-0012): one room from signals
# per area, and which floors and areas are hidden or outdoors.
SUBENTRY_SIGNAL_ROOM = "signal_room"
CONF_AREA = "area"
CONF_SIGNALS = "signals"
CONF_HIDDEN_FLOORS = "hidden_floors"
# "I have no sense of humour": the page shows plain words only (ADR-0011).
CONF_PLAIN = "plain"
CONF_HIDDEN_AREAS = "hidden_areas"
# Where *Step by step* stands: {"step", "left_out", "done"} (ADR-0015).
CONF_SETUP = "setup"
SETUP_STEPS = ("rooms", "people", "house", "picture", "viewers")
CONF_OUTDOOR_AREAS = "outdoor_areas"
# The ids of the users who are switched off for Silly Walks (ADR-0015).
CONF_HIDDEN_USERS = "hidden_users"


def is_rooms_entry(entry: ConfigEntry) -> bool:
    """Whether `entry` is the "Rooms" entry, not a floor."""
    return entry.data.get(CONF_ENTRY_TYPE) == ENTRY_ROOMS


# The "Household" entry (ADR-0010): the people of the home, one subentry each.
ENTRY_HOUSEHOLD = "household"
HOUSEHOLD_UNIQUE_ID = "silly_walks_household"
HOUSEHOLD_TITLE = "Household"
SUBENTRY_PERSON = "person"
CONF_PERSON = "person"  # the `person.*` entity id
CONF_COLOR = "color"
CONF_CAN_STAY_BEHIND = "can_stay_behind"
CONF_SLEEP_ENTITY = "sleep_entity"
CONF_AWAY_MINUTES = "away_minutes"
AWAY_MINUTES_DEFAULT = 5
AWAY_MINUTES_MAX = 60
# How a person's sleep is known (ADR-0014), per person; read by household_runtime.
CONF_SLEEP_MODE = "sleep_mode"
CONF_BED_ENTITY = "bed_entity"
CONF_SLEEP_SIGNS = "sleep_signs"
CONF_SLEEP_AGAINST = "sleep_against"
CONF_SLEEP_ROOM = "sleep_room"
SLEEP_NONE = "none"
SLEEP_ENTITY = "entity"
SLEEP_SIGNS = "signs"
SLEEP_MODES = (SLEEP_NONE, SLEEP_ENTITY, SLEEP_SIGNS)
SLEEP_LIST_MAX = 5
# The four times of the home (ADR-0014), "HH:MM", in the home's local time.
CONF_NIGHT_START = "night_start"
CONF_NIGHT_END = "night_end"
CONF_EARLIEST_WAKE = "earliest_wake"
CONF_LATEST_WAKE = "latest_wake"
SLEEP_TIMES_DEFAULT = {
    CONF_NIGHT_START: "20:00",
    CONF_NIGHT_END: "08:00",
    CONF_EARLIEST_WAKE: "05:30",
    CONF_LATEST_WAKE: "12:00",
}
PERSON_COLORS = (
    "#c2185b",
    "#c62828",
    "#d84315",
    "#b26a00",
    "#2e7d32",
    "#00796b",
    "#1565c0",
    "#5e4bb5",
    "#6d4c41",
    "#546e7a",
)


def sleep_mode(data: Mapping[str, Any]) -> str:
    """How a person's sleep is known; old subentries have no mode (ADR-0014)."""
    mode = data.get(CONF_SLEEP_MODE)
    if mode in SLEEP_MODES:
        return mode
    return SLEEP_ENTITY if data.get(CONF_SLEEP_ENTITY) else SLEEP_NONE


def is_household_entry(entry: ConfigEntry) -> bool:
    """Whether `entry` is the "Household" entry, not a floor."""
    return entry.data.get(CONF_ENTRY_TYPE) == ENTRY_HOUSEHOLD


def is_floor_entry(entry: ConfigEntry) -> bool:
    """Whether `entry` is a floor: neither "Rooms" nor "Household"."""
    return not is_rooms_entry(entry) and not is_household_entry(entry)


# Subentries of a floor (ADR-0005).
SUBENTRY_SENSOR = "sensor"
SUBENTRY_PLACE = "place"
SUBENTRY_ROOM = "room"
CONF_BOXES = "boxes"
# A sensor's rooms: subentry ids of the rooms it sees (ADR-0008).
CONF_ROOMS = "rooms"

# A sensor's pose on the plan (docs/engine.md, section 1).
CONF_X = "x"
CONF_Y = "y"
CONF_HEADING = "heading"
CONF_DX = "dx"
CONF_DY = "dy"
CONF_IGNORE = "ignore"

# A box as the user enters it, x and y from/to, in metres.
CONF_X_FROM = "x_from"
CONF_Y_FROM = "y_from"
CONF_X_TO = "x_to"
CONF_Y_TO = "y_to"
BOX_FIELDS = (CONF_X_FROM, CONF_Y_FROM, CONF_X_TO, CONF_Y_TO)

# The optional parts of a floor (docs/engine.md, sections 4 and 5).
CONF_FLOOR_BOX = "floor_box"
CONF_DOOR = "door"
CONF_PEOPLE = "people"
CONF_GUESTS = "guests"
# Opt-in heat map of the floor (ADR-0007); stored only while it is on.
CONF_HEAT_MAP = "heat_map"

# A place (docs/engine.md, section 4). Times are stored in seconds.
CONF_KIND = "kind"
CONF_BOX = "box"
CONF_CAPACITY = "capacity"
CONF_SENSORS = "sensors"
CONF_WITNESSES = "witnesses"
CONF_EXIT_AFTER = "exit_after"
CONF_EXIT_AFTER_S = "exit_after_s"
CONF_ADVANCED = "advanced"
CONF_ENTER_S = "enter_s"
CONF_ENTER_WINDOW_S = "enter_window_s"
CONF_RELEASE_DELAY_S = "release_delay_s"
CAPACITY_MAX = 6
# Stored only when they differ from the kind's defaults (issue #37).
PLACE_TIMES = (
    CONF_EXIT_AFTER_S,
    CONF_ENTER_S,
    CONF_ENTER_WINDOW_S,
    CONF_RELEASE_DELAY_S,
)
WITNESS_DOMAINS = ("binary_sensor", "input_boolean", "switch")

# A place stores its kind and only the times that differ from the kind's
# defaults (issue #37), so a better default reaches every place that kept it.
# Values not listed are the engine's defaults. Desk stay and bed release delay
# are the measured ones in docs/engine.md; the other values are set by issue
# #11. docs/engine.md has them as a table.
PLACE_KIND_DEFAULTS: dict[str, dict[str, float]] = {
    "bed": {
        CONF_CAPACITY: 2,
        CONF_RELEASE_DELAY_S: 30,
        CONF_EXIT_AFTER_S: 12 * 3600,
    },
    "desk": {
        CONF_ENTER_S: 15,
        CONF_ENTER_WINDOW_S: 30,
        CONF_EXIT_AFTER_S: 15 * 60,
    },
    "shower": {CONF_EXIT_AFTER_S: 5 * 60},
    "other": {
        CONF_ENTER_S: 5,
        CONF_ENTER_WINDOW_S: 10,
        CONF_EXIT_AFTER_S: 15 * 60,
    },
}

# Shelly Presence Gen4, measured in docs/upstream.md unless noted.
SHELLY_RPC_SRC = "silly_walks"
SHELLY_MODEL = "S4SN-0U61X"
SHELLY_APP = "PresenceG4"
# Live tracking runs 60 s per call; renewing every 45 s ran for ten days.
SHELLY_LIVE_TRACK_RENEW = 45.0
# Issue #9: no answer within 10 s counts as a lost connection.
SHELLY_ANSWER_TIMEOUT = 10.0
# Waiting 10 s worked at the first or second try in all 12 recorded
# interruptions; 30 s and 60 s for longer outages come from issue #9.
SHELLY_RECONNECT_DELAYS = (10.0, 30.0, 60.0)
# Issue #36: position events arrive and none can be read for this long, and
# the sensor counts as offline; the same 60 s as a lost connection
# (docs/engine.md, "Unknown").
SHELLY_UNREADABLE_AFTER = 60.0
