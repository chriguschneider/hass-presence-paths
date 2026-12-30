"""Constants for Presence Paths."""

from __future__ import annotations

DOMAIN = "presence_paths"
# Keep in sync with manifest.json (guarded by tests/test_metadata.py).
VERSION = "0.0.1"

# Subentries of a floor (ADR-0005).
SUBENTRY_SENSOR = "sensor"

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

# Shelly Presence Gen4, measured in docs/upstream.md unless noted.
SHELLY_RPC_SRC = "presence_paths"
SHELLY_MODEL = "S4SN-0U61X"
SHELLY_APP = "PresenceG4"
# Live tracking runs 60 s per call; renewing every 45 s ran for ten days.
SHELLY_LIVE_TRACK_RENEW = 45.0
# Issue #9: no answer within 10 s counts as a lost connection.
SHELLY_ANSWER_TIMEOUT = 10.0
# Waiting 10 s worked at the first or second try in all 12 recorded
# interruptions; 30 s and 60 s for longer outages come from issue #9.
SHELLY_RECONNECT_DELAYS = (10.0, 30.0, 60.0)
