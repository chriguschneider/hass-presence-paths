"""Rooms from signals (docs/engine.md, 8)."""

from __future__ import annotations

import pytest

from custom_components.silly_walks.engine.signals import (
    HOLD_CAP_S,
    START_WAIT_S,
    STUCK_AFTER_S,
    Count,
    Kind,
    Reason,
    Role,
    Signal,
    SignalRoom,
    kind_of,
    timeline,
    value_of,
)

MIN = 60.0
T0 = 1_000_000.0


def _sig(sid: str, domain: str, device_class: str | None = None) -> Signal:
    kind = kind_of(domain, device_class)
    assert kind is not None
    return Signal(sid, kind, kind.role, kind.minutes * MIN)


def _room(*signals: Signal, snapshot=None, saved_at=None) -> SignalRoom:
    return SignalRoom(signals, T0, snapshot, saved_at)


@pytest.mark.parametrize(
    ("domain", "device_class", "expected"),
    [
        *[
            ("binary_sensor", c, Kind(Count.WHILE_ON, True, Role.PRESENT, 5))
            for c in ("motion", "occupancy", "presence", "moving")
        ],
        *[
            (d, None, Kind(Count.AT_TIME, False, Role.PRESENT, 30))
            for d in ("event", "button", "input_button")
        ],
        *[
            ("binary_sensor", c, Kind(Count.ON_CHANGE, False, Role.PRESENT, 5))
            for c in ("door", "window", "opening", "garage_door")
        ],
        *[
            ("media_player", c, Kind(Count.WHILE_ON, False, Role.HOLDS, 10))
            for c in ("tv", "receiver")
        ],
        ("media_player", "speaker", Kind(Count.WHILE_ON, False, Role.PRESENT, 10)),
        ("media_player", None, Kind(Count.WHILE_ON, False, Role.PRESENT, 10)),
        *[
            (d, None, Kind(Count.WHILE_ON, False, Role.HOLDS, 0))
            for d in ("light", "switch", "input_boolean", "fan")
        ],
        ("binary_sensor", "plug", Kind(Count.WHILE_ON, False, Role.HOLDS, 0)),
        ("binary_sensor", None, Kind(Count.WHILE_ON, False, Role.HOLDS, 0)),
        ("sensor", None, None),
        ("climate", "tv", None),
    ],
)
def test_kind_of(domain, device_class, expected) -> None:
    assert kind_of(domain, device_class) == expected


@pytest.mark.parametrize(
    ("domain", "state", "expected"),
    [
        ("binary_sensor", "on", True),
        ("binary_sensor", "off", False),
        ("binary_sensor", "unavailable", None),
        ("binary_sensor", None, None),
        ("binary_sensor", "unknown", None),
        ("light", "on", True),
        ("light", "off", False),
        ("light", "unavailable", None),
        ("media_player", "playing", True),
        ("media_player", "on", True),
        ("media_player", "paused", False),
        ("media_player", "off", False),
        ("media_player", "idle", False),
        ("media_player", "unknown", None),
        ("media_player", "unavailable", None),
        ("event", "1970-01-01T00:01:40+00:00", 100.0),
        ("button", "1970-01-01T00:01:40.500+00:00", 100.5),
        ("input_button", "1970-01-01T01:00:00+01:00", 0.0),
        ("event", "unknown", False),
        ("button", "unavailable", None),
        ("button", None, None),
        ("event", "garbage", None),
    ],
)
def test_value_of(domain, state, expected) -> None:
    assert value_of(domain, state) == expected


# --- the rule ---------------------------------------------------------------


def test_present_on_is_signal() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"))
    room.set(T0, "m", True)
    state = room.step(T0 + 1)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL)


def test_present_recent_after_off() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"))
    room.set(T0, "m", True)
    room.set(T0 + 10, "m", False)
    state = room.step(T0 + 10 + 4 * MIN)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_RECENT)
    state = room.step(T0 + 10 + 5 * MIN)
    assert (state.occupied, state.reason) == (False, Reason.QUIET)
    assert state.since == T0 + 10 + 5 * MIN


def test_holds_never_starts() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "m", False)
    room.set(T0, "l", True)
    state = room.step(T0 + 100)
    assert (state.occupied, state.reason) == (False, Reason.QUIET)


def test_holds_keeps_after_present_ran_out() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "l", True)
    room.set(T0, "m", True)
    assert room.step(T0 + 1).occupied is True
    room.set(T0 + 100, "m", False)
    state = room.step(T0 + 100 + 6 * MIN)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_HELD)
    assert room.holding(T0 + 100 + 6 * MIN)


def test_cap_ends_after_four_hours_from_last_seen() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "l", True)
    room.set(T0, "m", True)
    room.step(T0 + 1)
    room.set(T0 + 100, "m", False)
    last = T0 + 100 + 5 * MIN
    assert room.step(last + MIN).last_seen == last
    assert room.step(last + HOLD_CAP_S - 1).occupied is True
    state = room.step(last + HOLD_CAP_S)
    assert (state.occupied, state.reason) == (False, Reason.QUIET)
    assert room.step(last + HOLD_CAP_S + 3600).occupied is False


def test_present_starts_cap_anew() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "l", True)
    room.set(T0, "m", True)
    room.step(T0 + 1)
    room.set(T0 + 100, "m", False)
    room.step(T0 + 3 * 3600)
    room.set(T0 + 3 * 3600, "m", True)
    room.step(T0 + 3 * 3600 + 1)
    room.set(T0 + 3 * 3600 + 60, "m", False)
    last = T0 + 3 * 3600 + 60 + 5 * MIN
    assert room.step(last + HOLD_CAP_S - 1).occupied is True
    assert room.step(last + HOLD_CAP_S).occupied is False


def test_start_wait_held_when_was_occupied() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "m", True)
    room.step(T0)
    # the second signal has no value yet and the hold of motion is over
    room.set(T0 + 1, "m", False)
    state = room.step(T0 + 1 + 5 * MIN - 1)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_RECENT)
    long_room = SignalRoom(
        list(_pair()),
        T0,
        {"occupied": True, "since": T0, "last_seen": T0, "signals": {}},
        T0,
    )
    state = long_room.step(T0 + 30)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_HELD)
    assert long_room.step(T0 + START_WAIT_S).occupied is None


def test_start_wait_unknown_when_was_not_occupied() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "m", False)
    state = room.step(T0 + 10)
    assert (state.occupied, state.reason) == (None, Reason.UNKNOWN)
    assert state.missing == 1
    room.set(T0 + 20, "l", False)
    assert room.step(T0 + 30).occupied is False


def test_quiet_after_start_wait_with_missing_signal() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"), _sig("l", "light"))
    room.set(T0, "m", False)
    state = room.step(T0 + START_WAIT_S)
    assert (state.occupied, state.reason) == (False, Reason.QUIET)


def test_room_without_detector_is_never_empty() -> None:
    room = _room(_sig("l", "light"), _sig("b", "event"))
    room.set(T0, "l", False)
    room.set(T0, "b", False)
    state = room.step(T0 + 10 * 3600)
    assert (state.occupied, state.reason) == (None, Reason.UNKNOWN)


def test_two_detectors() -> None:
    room = _room(
        _sig("a", "binary_sensor", "motion"), _sig("b", "binary_sensor", "presence")
    )
    room.set(T0, "a", False)
    room.set(T0, "b", None)
    assert room.step(T0 + START_WAIT_S).occupied is False
    room.set(T0 + 100, "a", None)
    state = room.step(T0 + 200)
    assert (state.occupied, state.reason) == (None, Reason.UNKNOWN)
    assert state.missing == 2


# --- door, button, media player --------------------------------------------


def test_door_change_counts() -> None:
    room = _room(_sig("d", "binary_sensor", "door"))
    room.set(T0, "d", False)
    assert room.step(T0 + START_WAIT_S).occupied is None
    room.set(T0 + 100, "d", True)
    state = room.step(T0 + 101)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_RECENT)
    assert room.step(T0 + 100 + 5 * MIN).occupied is None


def test_door_through_unavailable_does_not_count() -> None:
    room = _room(_sig("d", "binary_sensor", "door"))
    room.set(T0, "d", False)
    room.set(T0 + 10, "d", None)
    room.set(T0 + 20, "d", True)
    assert room.step(T0 + 30).occupied is None
    assert not room.holding(T0 + 30)


def test_door_first_value_does_not_count() -> None:
    room = _room(_sig("d", "binary_sensor", "door"))
    room.set(T0, "d", True)
    assert not room.holding(T0 + 1)


def test_button_counts_for_thirty_minutes() -> None:
    room = _room(_sig("b", "button"))
    room.set(T0, "b", T0 - 60)
    assert room.step(T0).occupied is True
    assert room.holding(T0 + 28 * MIN)
    assert not room.holding(T0 + 30 * MIN)


def test_button_old_time_counts_nothing() -> None:
    room = _room(_sig("b", "button"))
    room.set(T0, "b", T0 - 3 * 3600)
    assert not room.holding(T0)
    assert room.step(T0).occupied is None


def test_button_future_time_is_now() -> None:
    room = _room(_sig("b", "button"))
    room.set(T0, "b", T0 + 3600)
    assert room.holding(T0 + 29 * MIN)
    assert not room.holding(T0 + 31 * MIN)


def test_media_player() -> None:
    tv = _sig("t", "media_player", "tv")
    speaker = _sig("s", "media_player", "speaker")
    room = _room(tv, speaker, _sig("m", "binary_sensor", "motion"))
    room.set(T0, "m", False)
    room.set(T0, "t", True)
    room.set(T0, "s", False)
    assert room.step(T0 + 1).occupied is False
    room.set(T0 + 2, "s", True)
    assert room.step(T0 + 3).reason is Reason.SIGNAL


# --- stuck ------------------------------------------------------------------


def _stuck_room() -> SignalRoom:
    room = _room(
        _sig("a", "binary_sensor", "motion"), _sig("b", "binary_sensor", "motion")
    )
    room.set(T0, "a", True)
    room.set(T0, "b", False)
    return room


def test_stuck_after_24_hours() -> None:
    room = _stuck_room()
    assert room.step(T0 + STUCK_AFTER_S - 1).occupied is True
    state = room.step(T0 + STUCK_AFTER_S)
    assert state.stuck == frozenset({"a"})
    # b is a detector that is not stuck and has a value
    assert (state.occupied, state.reason) == (False, Reason.QUIET)


def test_signals_tell_counts_stuck_and_missing() -> None:
    room = _stuck_room()
    room.set(T0, "c", None)  # not a signal of this room: ignored
    states = room.signals(T0 + 1)
    assert (states["a"].counts, states["a"].stuck) == (True, False)
    assert (states["b"].counts, states["b"].missing) == (False, False)
    later = room.signals(T0 + STUCK_AFTER_S)
    assert (later["a"].counts, later["a"].stuck) == (False, True)
    room.set(T0 + STUCK_AFTER_S, "b", None)
    assert room.signals(T0 + STUCK_AFTER_S)["b"].missing


def test_stuck_is_no_detector_for_empty() -> None:
    room = _room(_sig("a", "binary_sensor", "motion"))
    room.set(T0, "a", True)
    state = room.step(T0 + STUCK_AFTER_S)
    assert (state.occupied, state.reason) == (None, Reason.UNKNOWN)


def test_stuck_over_unavailable() -> None:
    room = _stuck_room()
    room.set(T0 + 3600, "a", None)
    room.set(T0 + 7200, "a", True)
    assert room.step(T0 + STUCK_AFTER_S).stuck == frozenset({"a"})


def test_stuck_over_snapshot() -> None:
    room = _stuck_room()
    room.step(T0 + 3600)
    snap = room.snapshot()
    again = _room(
        _sig("a", "binary_sensor", "motion"),
        _sig("b", "binary_sensor", "motion"),
        snapshot=snap,
        saved_at=T0 + 3600,
    )
    again.set(T0 + 7200, "a", True)
    again.set(T0 + 7200, "b", False)
    assert again.step(T0 + STUCK_AFTER_S).stuck == frozenset({"a"})


def test_stuck_off_holds_nothing_and_counts_again_after() -> None:
    room = _stuck_room()
    off = T0 + STUCK_AFTER_S + 100
    room.set(off, "a", False)
    assert not room.holding(off + 1)
    assert room.step(off + 1).occupied is False
    room.set(off + 10, "a", True)
    assert room.step(off + 11).reason is Reason.SIGNAL
    room.set(off + 20, "a", False)
    assert room.holding(off + 21)


# --- restart ----------------------------------------------------------------


def _pair() -> tuple[Signal, Signal]:
    return _sig("m", "binary_sensor", "motion"), _sig("l", "light")


def test_restart_keeps_occupied() -> None:
    room = _room(*_pair())
    room.set(T0, "m", True)
    room.set(T0, "l", True)
    room.step(T0 + 1)
    snap = room.snapshot()
    later = T0 + 600
    again = SignalRoom(_pair(), later, snap, T0 + 1)
    # no value yet: unknown values never empty the room
    state = again.step(later)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_HELD)
    assert state.since == T0 + 1
    again.set(later + 5, "m", False)
    again.set(later + 5, "l", True)
    # motion was on at the snapshot: its minutes run from saved_at, long over
    state = again.step(later + 10)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL_HELD)


def test_restart_off_since_saved_at() -> None:
    room = _room(_sig("m", "binary_sensor", "motion"))
    room.set(T0, "m", True)
    room.step(T0 + 1)
    snap = room.snapshot()
    again = SignalRoom([_sig("m", "binary_sensor", "motion")], T0 + 120, snap, T0 + 60)
    again.set(T0 + 120, "m", False)
    assert again.step(T0 + 121).reason is Reason.SIGNAL_RECENT
    assert again.step(T0 + 60 + 5 * MIN).reason is Reason.QUIET


@pytest.mark.parametrize("unknown_first", [False, True])
def test_restart_stuck_detector_starts_no_hold(unknown_first: bool) -> None:
    sig = [_sig("m", "binary_sensor", "motion")]
    room = _room(*sig)
    room.set(T0, "m", True)
    room.step(T0 + 1)
    snap = room.snapshot()
    saved = T0 + STUCK_AFTER_S + 60
    start = saved + 120
    again = SignalRoom(sig, start, snap, saved)
    if unknown_first:
        again.set(start, "m", None)
    again.set(start, "m", False)
    state = again.step(start + 1)
    assert (state.occupied, state.reason) == (False, Reason.QUIET)
    # the detector counts again with its next True
    again.set(start + 10, "m", True)
    state = again.step(start + 11)
    assert (state.occupied, state.reason) == (True, Reason.SIGNAL)


def test_never_empty_in_start_wait_while_missing() -> None:
    room = _room(*_pair())
    room.set(T0, "m", True)
    room.step(T0)
    snap = room.snapshot()
    again = SignalRoom(_pair(), T0 + 10 * MIN, snap, T0)
    again.set(T0 + 10 * MIN, "m", False)
    assert again.step(T0 + 10 * MIN + 30).occupied is not False


@pytest.mark.parametrize(
    "broken",
    [
        {"occupied": "yes", "since": None, "last_seen": None, "signals": {}},
        {"occupied": True, "since": True, "last_seen": None, "signals": {}},
        {"occupied": True, "since": None, "last_seen": "x", "signals": {}},
        {"occupied": True, "since": None, "last_seen": None, "signals": []},
        {
            "occupied": True,
            "since": None,
            "last_seen": T0,
            "signals": {"m": {"on": 1, "on_since": None}},
        },
        {
            "occupied": True,
            "since": None,
            "last_seen": T0,
            "signals": {"m": {"on": True, "on_since": "x"}},
        },
    ],
)
def test_broken_snapshot_is_ignored(broken) -> None:
    room = SignalRoom([_sig("m", "binary_sensor", "motion")], T0, broken, T0)
    state = room.step(T0)
    assert (state.occupied, state.reason) == (None, Reason.UNKNOWN)


def test_snapshot_is_json() -> None:
    import json

    room = _room(*_pair())
    room.set(T0, "m", True)
    room.step(T0)
    assert json.loads(json.dumps(room.snapshot())) == room.snapshot()


# --- next_change and timeline ----------------------------------------------


def test_next_change() -> None:
    room = _room(*_pair())
    room.set(T0, "m", True)
    room.set(T0, "l", True)
    room.step(T0 + 1)
    assert room.next_change(T0 + 1) == T0 + 1 + HOLD_CAP_S
    room.set(T0 + 100, "m", False)
    assert room.next_change(T0 + 101) == T0 + 100 + 5 * MIN
    room.step(T0 + 101)
    room.step(T0 + 100 + 5 * MIN)
    assert room.next_change(T0 + 100 + 5 * MIN) == T0 + 100 + 5 * MIN + HOLD_CAP_S
    assert room.next_change(T0 + 100 + 5 * MIN + HOLD_CAP_S) is None


def test_next_change_start_wait() -> None:
    room = _room(*_pair())
    assert room.next_change(T0) == T0 + START_WAIT_S


def test_timeline_detector_and_light() -> None:
    signals = list(_pair())
    events = [
        (T0 - 10, "m", False),
        (T0 - 10, "l", True),
        (T0 + 200, "m", True),
        (T0 + 300, "m", False),
    ]
    end = T0 + 6 * 3600
    last = T0 + 300 + 5 * MIN
    assert timeline(signals, events, T0, end) == [
        (T0, T0 + 200, False),
        (T0 + 200, last + HOLD_CAP_S, True),
        (last + HOLD_CAP_S, end, False),
    ]


def test_timeline_hold_ends_between_events() -> None:
    signals = [_sig("m", "binary_sensor", "motion")]
    events = [(T0 + 10, "m", True), (T0 + 20, "m", False), (T0 + 2000, "m", True)]
    end = T0 + 2100
    assert timeline(signals, events, T0, end) == [
        (T0, T0 + 10, None),
        (T0 + 10, T0 + 20 + 5 * MIN, True),
        (T0 + 20 + 5 * MIN, T0 + 2000, False),
        (T0 + 2000, end, True),
    ]


def test_timeline_state_before_start_has_no_wait() -> None:
    signals = [_sig("m", "binary_sensor", "motion")]
    events = [(T0 - 10, "m", False)]
    assert timeline(signals, events, T0, T0 + 50) == [(T0, T0 + 50, False)]


def test_timeline_empty_window() -> None:
    assert timeline([_sig("m", "binary_sensor", "motion")], [], T0, T0) == []
