"""A room made of signals: occupied, empty or unknown (docs/engine.md, 8)."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from enum import Enum, StrEnum
from typing import Any

from .saved import is_time

HOLD_CAP_S = 4 * 3600.0
STUCK_AFTER_S = 24 * 3600.0
START_WAIT_S = 90.0
MINUTES_MAX = 240
SIGNALS_MAX = 20

Value = bool | float | None


class Count(Enum):
    """How a signal counts: while it is on, at the time it says, or on a change."""

    WHILE_ON = "while_on"
    AT_TIME = "at_time"
    ON_CHANGE = "on_change"


class Role(StrEnum):
    """A present signal starts and keeps a room; a holds signal only keeps it."""

    PRESENT = "present"
    HOLDS = "holds"


class Reason(StrEnum):
    SIGNAL = "signal"
    SIGNAL_RECENT = "signal_recent"
    SIGNAL_HELD = "signal_held"
    QUIET = "quiet"
    UNKNOWN = "unknown"


@dataclass(frozen=True)
class Kind:
    count: Count
    detector: bool
    role: Role
    minutes: int


_DETECTORS = frozenset({"motion", "occupancy", "presence", "moving"})
_OPENINGS = frozenset({"door", "window", "opening", "garage_door"})
_TIMED = frozenset({"event", "button", "input_button"})
_SWITCHES = frozenset({"light", "switch", "input_boolean", "fan"})


def kind_of(domain: str, device_class: str | None) -> Kind | None:
    """What a signal of this domain and device class is, or None if it is none."""
    if domain == "binary_sensor":
        if device_class in _DETECTORS:
            return Kind(Count.WHILE_ON, True, Role.PRESENT, 5)
        if device_class in _OPENINGS:
            return Kind(Count.ON_CHANGE, False, Role.PRESENT, 5)
        return Kind(Count.WHILE_ON, False, Role.HOLDS, 0)
    if domain in _TIMED:
        return Kind(Count.AT_TIME, False, Role.PRESENT, 30)
    if domain == "media_player":
        role = Role.HOLDS if device_class in ("tv", "receiver") else Role.PRESENT
        return Kind(Count.WHILE_ON, False, role, 10)
    if domain in _SWITCHES:
        return Kind(Count.WHILE_ON, False, Role.HOLDS, 0)
    return None


_ISO = re.compile(
    r"(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(\.\d+)?"
    r"(Z|[+-]\d\d:?\d\d)?$"
)


def _iso_seconds(text: str) -> float | None:
    """Seconds since 1970 of an ISO time; no offset means UTC.

    Plain arithmetic: the engine imports no date or time module (ADR-0003).
    """
    found = _ISO.match(text)
    if found is None:
        return None
    year, month, day, hour, minute, second = (int(found[i]) for i in range(1, 7))
    if not (1 <= month <= 12 and 1 <= day <= 31 and hour < 24 and minute < 60):
        return None
    # Days since 1970 (proleptic Gregorian, after Howard Hinnant's days_from_civil).
    y = year - (month <= 2)
    era = y // 400
    yoe = y - era * 400
    doy = (153 * (month + (-3 if month > 2 else 9)) + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    days = era * 146097 + doe - 719468
    total = days * 86400.0 + hour * 3600 + minute * 60 + second
    if found[7]:
        total += float(found[7])
    zone = found[8]
    if zone and zone != "Z":
        digits = zone[1:].replace(":", "")
        offset = int(digits[:2]) * 3600 + int(digits[2:]) * 60
        total -= offset if zone[0] == "+" else -offset
    return total


def value_of(domain: str, state: str | None) -> Value:
    """The value of a state for `SignalRoom.set`; None when it is not known."""
    if state is None or state == "unavailable":
        return None
    if domain == "media_player":
        if state == "unknown":
            return None
        return state in ("playing", "on")
    if domain in _TIMED:
        if state == "unknown":
            return False
        return _iso_seconds(state)
    if state == "on":
        return True
    if state == "off":
        return False
    return None


@dataclass(frozen=True)
class Signal:
    id: str
    kind: Kind
    role: Role
    hold_s: float


@dataclass(frozen=True)
class State:
    occupied: bool | None
    reason: Reason
    since: float | None
    last_seen: float | None
    missing: int
    stuck: frozenset[str]


@dataclass(frozen=True)
class SignalState:
    counts: bool
    stuck: bool
    missing: bool


class _Tracked:
    """What the room keeps about one signal."""

    def __init__(self, signal: Signal) -> None:
        self.signal = signal
        self.value: Value = None
        self.got = False
        # While on: the start of the run of True and the start of the hold.
        self.on_since: float | None = None
        self.off_since: float | None = None
        # At time: the time. On change: the last change and the last known value.
        self.at: float | None = None
        self.changed: float | None = None
        self.known: bool | None = None
        # The snapshot said this one was on.
        self.was_on = False

    def stuck(self, now: float) -> bool:
        return (
            self.signal.kind.detector
            and self.value is True
            and self.on_since is not None
            and now >= self.on_since + STUCK_AFTER_S
        )

    def _stuck_at(self, moment: float) -> bool:
        """Was this detector, restored as on, stuck at `moment`?"""
        return (
            self.signal.kind.detector
            and self.on_since is not None
            and moment >= self.on_since + STUCK_AFTER_S
        )

    def set(self, now: float, value: Value, saved_at: float) -> None:
        count = self.signal.kind.count
        first = not self.got
        previous = self.value
        self.got = True
        if count is Count.AT_TIME:
            if isinstance(value, float | int) and not isinstance(value, bool):
                # A time in the future is now: the hold runs from the event.
                self.at = min(float(value), now)
            elif value is False:
                self.at = None
            self.value = value
            return
        if value is not None and not isinstance(value, bool):
            value = None
        if count is Count.ON_CHANGE:
            if value is None:
                self.known = None
            else:
                if self.known is not None and value != self.known:
                    self.changed = now
                self.known = value
            self.value = value
            return
        stuck = self.stuck(now)
        self.value = value
        if value is True:
            self.off_since = None
            if self.on_since is None:
                self.on_since = now
            return
        if previous is True:
            self.off_since = None if stuck else now
        elif first and self.was_on and self.off_since is None:
            # A detector stuck at the snapshot has no hold either (engine.md, "Stuck").
            if not self._stuck_at(saved_at):
                self.off_since = saved_at
        if value is False:
            self.on_since = None

    def counts(self, now: float) -> tuple[bool, bool]:
        """(counts, is on)."""
        count = self.signal.kind.count
        hold = self.signal.hold_s
        if count is Count.WHILE_ON:
            if self.value is True:
                on = not self.stuck(now)
                return on, on
            return self.off_since is not None and now < self.off_since + hold, False
        moment = self.at if count is Count.AT_TIME else self.changed
        return moment is not None and now < moment + hold, False

    def last_counted(self, now: float) -> float | None:
        """The last moment, up to now, at which this signal counted."""
        count = self.signal.kind.count
        hold = self.signal.hold_s
        if count is Count.WHILE_ON:
            if self.value is True and self.on_since is not None:
                if self.signal.kind.detector:
                    return min(now, self.on_since + STUCK_AFTER_S)
                return now
            if self.off_since is not None:
                return min(now, self.off_since + hold)
            return None
        moment = self.at if count is Count.AT_TIME else self.changed
        return None if moment is None else min(now, moment + hold)

    def ends(self, now: float) -> list[float]:
        """Future moments at which this signal's answer could change."""
        found: list[float] = []
        count = self.signal.kind.count
        hold = self.signal.hold_s
        if count is Count.WHILE_ON:
            if self.off_since is not None:
                found.append(self.off_since + hold)
            if self.signal.kind.detector and self.value is True:
                if self.on_since is not None:
                    found.append(self.on_since + STUCK_AFTER_S)
        else:
            moment = self.at if count is Count.AT_TIME else self.changed
            if moment is not None:
                found.append(moment + hold)
        return [t for t in found if t > now]

    def snapshot(self) -> dict[str, Any]:
        return {
            "on": self.value is True,
            "on_since": self.on_since,
            "off_since": self.off_since,
            "changed": self.changed,
        }

    @staticmethod
    def valid(snapshot: Any) -> bool:
        return (
            isinstance(snapshot, Mapping)
            and isinstance(snapshot.get("on"), bool)
            and is_time(snapshot.get("on_since"))
            and is_time(snapshot.get("off_since"))
            and is_time(snapshot.get("changed"))
        )


class SignalRoom:
    """One room made of signals; the caller feeds values and asks for steps."""

    def __init__(
        self,
        signals: Sequence[Signal],
        started: float,
        snapshot: Mapping[str, Any] | None = None,
        saved_at: float | None = None,
    ) -> None:
        self._started = started
        self._tracked = {s.id: _Tracked(s) for s in signals}
        self._saved_at = started if saved_at is None else saved_at
        self._occupied: bool | None = None
        self._since: float | None = started
        self._last_seen: float | None = None
        if snapshot is not None and self._valid(snapshot, saved_at):
            self._restore(snapshot)

    def _valid(self, snapshot: Mapping[str, Any], saved_at: float | None) -> bool:
        if not isinstance(snapshot, Mapping) or not is_time(saved_at):
            return False
        occupied = snapshot.get("occupied")
        if occupied is not None and not isinstance(occupied, bool):
            return False
        if not is_time(snapshot.get("since")) or not is_time(snapshot.get("last_seen")):
            return False
        signals = snapshot.get("signals")
        if not isinstance(signals, Mapping):
            return False
        return all(
            _Tracked.valid(signals[sid]) for sid in self._tracked if sid in signals
        )

    def _restore(self, snapshot: Mapping[str, Any]) -> None:
        self._occupied = snapshot.get("occupied")
        self._since = snapshot.get("since")
        self._last_seen = snapshot.get("last_seen")
        signals = snapshot["signals"]
        for sid, tracked in self._tracked.items():
            saved = signals.get(sid)
            if saved is None:
                continue
            tracked.was_on = saved["on"]
            tracked.on_since = saved["on_since"]
            tracked.off_since = saved["off_since"]
            tracked.changed = saved["changed"]

    def set(self, now: float, signal_id: str, value: Value) -> None:
        tracked = self._tracked.get(signal_id)
        if tracked is not None:
            tracked.set(now, value, self._saved_at)

    def holding(self, now: float) -> bool:
        """Any signal counts, whatever its role."""
        return any(t.counts(now)[0] for t in self._tracked.values())

    def signals(self, now: float) -> dict[str, SignalState]:
        """Per signal: whether it counts, is stuck or has no value."""
        return {
            sid: SignalState(t.counts(now)[0], t.stuck(now), t.value is None)
            for sid, t in self._tracked.items()
        }

    def step(self, now: float) -> State:
        present = False
        on = False
        holds = False
        missing = 0
        quiet = False
        stuck: set[str] = set()
        for sid, t in self._tracked.items():
            counts, is_on = t.counts(now)
            if t.value is None:
                missing += 1
            if t.stuck(now):
                stuck.add(sid)
            elif t.signal.kind.detector and t.value is not None:
                quiet = True
            if t.signal.role is Role.PRESENT:
                present = present or counts
                on = on or is_on
                seen = t.last_counted(now)
                if seen is not None and (
                    self._last_seen is None or seen > self._last_seen
                ):
                    self._last_seen = seen
            elif counts:
                holds = True

        was = self._occupied is True
        last = self._last_seen
        waiting = now < self._started + START_WAIT_S and missing > 0
        occupied: bool | None
        if present and on:
            occupied, reason = True, Reason.SIGNAL
        elif present:
            occupied, reason = True, Reason.SIGNAL_RECENT
        elif was and holds and last is not None and now < last + HOLD_CAP_S:
            occupied, reason = True, Reason.SIGNAL_HELD
        elif waiting and was:
            occupied, reason = True, Reason.SIGNAL_HELD
        elif waiting:
            occupied, reason = None, Reason.UNKNOWN
        elif quiet:
            occupied, reason = False, Reason.QUIET
        else:
            occupied, reason = None, Reason.UNKNOWN

        if occupied != self._occupied:
            self._since = now
        self._occupied = occupied
        return State(occupied, reason, self._since, last, missing, frozenset(stuck))

    def next_change(self, now: float) -> float | None:
        """The earliest future moment at which `step` may answer differently."""
        found: list[float] = []
        missing = False
        holds = False
        for t in self._tracked.values():
            found.extend(t.ends(now))
            missing = missing or t.value is None
            if t.signal.role is Role.HOLDS and t.counts(now)[0]:
                holds = True
        if missing and now < self._started + START_WAIT_S:
            found.append(self._started + START_WAIT_S)
        if holds and self._last_seen is not None:
            found.append(self._last_seen + HOLD_CAP_S)
        later = [t for t in found if t > now]
        return min(later) if later else None

    def snapshot(self) -> dict[str, Any]:
        return {
            "occupied": self._occupied,
            "since": self._since,
            "last_seen": self._last_seen,
            "signals": {sid: t.snapshot() for sid, t in self._tracked.items()},
        }


def timeline(
    signals: Sequence[Signal],
    events: Iterable[tuple[float, str, Value]],
    start: float,
    end: float,
) -> list[tuple[float, float, bool | None]]:
    """The room from `start` to `end` as joined segments (from, to, occupied).

    Values at or before `start` build the state at `start`; there is no wait at
    the start of a replay.
    """
    if end <= start:
        return []
    pending = [e for e in events if e[0] < end]
    begin = min([start] + [e[0] for e in pending])
    room = SignalRoom(signals, begin - START_WAIT_S)
    index = 0
    now = begin
    segments: list[tuple[float, float, bool | None]] = []
    while True:
        while index < len(pending) and pending[index][0] <= now:
            _, sid, value = pending[index]
            room.set(pending[index][0], sid, value)
            index += 1
        state = room.step(now)
        following: list[float] = [end]
        if index < len(pending):
            following.append(pending[index][0])
        change = room.next_change(now)
        if change is not None:
            following.append(change)
        upcoming = min(following)
        if upcoming > start:
            low = max(now, start)
            if segments and segments[-1][2] == state.occupied:
                segments[-1] = (segments[-1][0], upcoming, state.occupied)
            else:
                segments.append((low, upcoming, state.occupied))
        if upcoming >= end:
            return segments
        now = upcoming
