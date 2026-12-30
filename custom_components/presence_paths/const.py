"""Constants for Presence Paths."""

from __future__ import annotations

DOMAIN = "presence_paths"
# Keep in sync with manifest.json (guarded by tests/test_metadata.py).
VERSION = "0.0.1"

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
