"""Whether one person is asleep by their signs (ADR-0014, docs/sleep.md).

The caller passes ``now``, an aware datetime in the home's time zone. ``None``
is always *unknown*: it starts no sleep and ends none.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, tzinfo
from enum import StrEnum
from typing import Any

BED_ON_S = 300
BED_GAP_S = 600
SIGNS_GONE_S = 120
AGAINST_S = 120
BED_GONE_S = 1800
CONFIRM_S = 2700
SAVED_MAX_AGE_S = 12 * 3600


@dataclass(frozen=True)
class SleepTimes:
    """The four times of day of a home."""

    night_start: time = time(20, 0)
    night_end: time = time(8, 0)
    earliest_wake: time = time(5, 30)
    latest_wake: time = time(12, 0)

    def valid(self) -> bool:
        return (
            self.earliest_wake < self.night_end <= self.latest_wake < self.night_start
        )


@dataclass(frozen=True)
class Inputs:
    at_home: bool | None
    bed: bool | None
    signs: tuple[bool | None, ...]
    against: tuple[bool | None, ...]


class SleepReason(StrEnum):
    SIGNS = "signs"
    BY_HAND = "by_hand"
    LEFT = "left"
    GOT_UP = "got_up"
    SIGNS_OFF = "signs_off"
    BED_EMPTY = "bed_empty"
    AGAINST = "against"
    LATEST = "latest"
    NONE = "none"


@dataclass(frozen=True)
class SleepView:
    asleep: bool
    since: datetime | None
    reason: SleepReason
    bed: bool | None
    signs_on: int
    signs: int
    against_on: int


def _ts(moment: datetime) -> float:
    # Aware datetimes of one zone compare by wall clock; seconds must not.
    return moment.timestamp()


def _at(day: date, at: time, zone: tzinfo | None) -> datetime:
    return datetime.combine(day, at, tzinfo=zone)


def _next_after(moment: datetime, at: time, zone: tzinfo | None) -> datetime:
    """The first moment of day-time ``at`` that lies after ``moment``."""
    day = moment.astimezone(zone).date()
    found = _at(day, at, zone)
    if _ts(found) <= _ts(moment):
        found = _at(day + timedelta(days=1), at, zone)
    return found


def _last_at_or_before(moment: datetime, at: time, zone: tzinfo | None) -> datetime:
    day = moment.astimezone(zone).date()
    found = _at(day, at, zone)
    if _ts(found) > _ts(moment):
        found = _at(day - timedelta(days=1), at, zone)
    return found


def _parse(value: Any, zone: tzinfo | None) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return None
    return parsed.astimezone(zone)


class SleepRule:
    """One person: asleep or awake, and why."""

    def __init__(
        self,
        times: SleepTimes,
        saved: Mapping[str, Any] | None = None,
        *,
        now: datetime,
    ) -> None:
        self._times = times if times.valid() else SleepTimes()
        self._now = now
        self._inputs: Inputs | None = None
        self._asleep = False
        self._since: datetime | None = None
        self._reason = SleepReason.NONE
        self._confirmed = False
        self._sign_seen = False
        self._bed_seen = False
        self._against_seen = False
        self._woken_at: datetime | None = None
        self._held_awake = False
        # Running counts: the moment each began, None when not running.
        self._bed_on_since: datetime | None = None
        self._bed_off_since: datetime | None = None
        self._signs_off_since: datetime | None = None
        self._against_since: datetime | None = None
        if saved:
            self._load(saved, now)

    # ---- input -----------------------------------------------------------

    def set(self, now: datetime, inputs: Inputs) -> None:
        self._now = now
        self._settle(now)
        bed = inputs.bed
        if bed is None:
            self._bed_on_since = None
            self._bed_off_since = None
        elif bed:
            if self._bed_on_since is None:
                self._bed_on_since = now
            self._bed_off_since = None
        elif self._bed_off_since is None:
            self._bed_off_since = now
        gone = bool(inputs.signs) and all(s is False for s in inputs.signs)
        if not gone:
            self._signs_off_since = None
        elif self._signs_off_since is None:
            self._signs_off_since = now
        if any(a is True for a in inputs.against):
            if self._against_since is None:
                self._against_since = now
                # The first input after a start says nothing about a change.
                if self._asleep and self._inputs is not None:
                    self._against_seen = True
        else:
            self._against_since = None
        self._inputs = inputs
        if self._asleep and any(s is True for s in inputs.signs):
            self._sign_seen = True
        if self._asleep and self._held_bed(now) is True:
            self._bed_seen = True
        self._release_hold(now)

    def force(self, now: datetime, asleep: bool) -> None:
        self._now = now
        self._settle(now)
        if asleep:
            if not self._asleep:
                self._since = now
            self._asleep = True
            self._reason = SleepReason.BY_HAND
            self._confirmed = True
            self._sign_seen = False
            # Only a bed left, or an against turned on, after the press counts.
            self._bed_seen = self._held_bed(now) is True
            self._against_seen = False
            self._held_awake = False
            return
        if self._asleep:
            self._asleep = False
            self._since = now
            self._reason = SleepReason.BY_HAND
        self._held_awake = True
        if self._morning(now):
            self._woken_at = now
        self._release_hold(now)

    def step(self, now: datetime) -> SleepView:
        self._now = now
        self._settle(now)
        self._release_hold(now)
        if self._asleep:
            self._maybe_wake(now)
        else:
            self._maybe_sleep(now)
        inputs = self._inputs
        return SleepView(
            asleep=self._asleep,
            since=self._since,
            reason=self._reason,
            bed=self._held_bed(now),
            signs_on=sum(1 for s in inputs.signs if s is True) if inputs else 0,
            signs=len(inputs.signs) if inputs else 0,
            against_on=sum(1 for a in inputs.against if a is True) if inputs else 0,
        )

    # ---- the rule --------------------------------------------------------

    def _settle(self, now: datetime) -> None:
        """Forget the occupied stretch once the held bed turned empty."""
        if (
            self._bed_on_since is not None
            and self._bed_off_since is not None
            and _ts(now) - _ts(self._bed_off_since) >= BED_GAP_S
        ):
            self._bed_on_since = None

    def _held_bed(self, now: datetime) -> bool | None:
        off = self._bed_off_since
        if self._bed_on_since is not None:
            if off is not None and _ts(now) - _ts(off) >= BED_GAP_S:
                return False
            return True
        if off is not None and _ts(now) - _ts(off) >= BED_GAP_S:
            return False
        return None

    def _bed_empty_since(self) -> datetime | None:
        if self._bed_off_since is None:
            return None
        return self._bed_off_since + timedelta(seconds=BED_GAP_S)

    def _in_night(self, now: datetime) -> bool:
        at = now.time()
        return at >= self._times.night_start or at < self._times.night_end

    def _morning(self, now: datetime) -> bool:
        return self._times.earliest_wake <= now.time() < self._times.night_start

    def _conditions_met(self, now: datetime) -> bool:
        inputs = self._inputs
        if inputs is None or self._held_bed(now) is not True:
            return False
        on = self._bed_on_since
        if on is None or _ts(now) - _ts(on) < BED_ON_S:
            return False
        if not any(s is True for s in inputs.signs):
            return False
        return not any(a is True for a in inputs.against)

    def _release_hold(self, now: datetime) -> None:
        if self._held_awake and not self._conditions_met(now):
            self._held_awake = False

    def _woken_this_night(self, now: datetime) -> bool:
        if self._woken_at is None:
            return False
        began = _last_at_or_before(now, self._times.night_start, now.tzinfo)
        return _ts(self._woken_at) >= _ts(began)

    def _maybe_sleep(self, now: datetime) -> None:
        inputs = self._inputs
        if (
            inputs is None
            or inputs.at_home is not True
            or self._held_awake
            or not self._in_night(now)
            or self._woken_this_night(now)
            or not self._conditions_met(now)
        ):
            return
        self._asleep = True
        self._since = now
        self._reason = SleepReason.SIGNS
        self._confirmed = False
        self._sign_seen = True
        self._bed_seen = True
        self._against_seen = True

    def _wake(self, now: datetime, reason: SleepReason, woken: bool) -> None:
        self._asleep = False
        self._since = now
        self._reason = reason
        if woken:
            self._woken_at = now

    def _ran(self, start: datetime | None, seconds: int, now: datetime) -> bool:
        return start is not None and _ts(now) - _ts(start) >= seconds

    def _maybe_wake(self, now: datetime) -> None:
        inputs = self._inputs
        since = self._since or now
        if inputs is not None and inputs.at_home is False:
            self._wake(now, SleepReason.LEFT, woken=False)
            return
        latest = _next_after(since, self._times.latest_wake, now.tzinfo)
        if _ts(latest) <= _ts(now):
            self._wake(now, SleepReason.LATEST, woken=True)
            return
        signs_gone = self._ran(self._signs_off_since, SIGNS_GONE_S, now)
        against = self._ran(self._against_since, AGAINST_S, now)
        against_counts = against and self._against_seen
        morning = self._morning(now)
        if (
            not self._confirmed
            and not morning
            and _ts(now) < _ts(since) + CONFIRM_S
            and (signs_gone or against)
        ):
            self._wake(now, SleepReason.GOT_UP, woken=False)
            return
        if not morning:
            return
        if signs_gone and self._sign_seen:
            self._wake(now, SleepReason.SIGNS_OFF, woken=True)
        elif (
            self._bed_seen
            and self._held_bed(now) is False
            and self._ran(
                self._bed_empty_since(), BED_GONE_S, now
            )
        ):
            self._wake(now, SleepReason.BED_EMPTY, woken=True)
        elif against_counts:
            self._wake(now, SleepReason.AGAINST, woken=True)

    # ---- when something changes without input ------------------------------

    def next_change(self) -> datetime | None:
        now = self._now
        zone = now.tzinfo
        found: list[datetime] = []
        for at in (
            self._times.night_start,
            self._times.night_end,
            self._times.earliest_wake,
            self._times.latest_wake,
        ):
            found.append(_next_after(now, at, zone))
        if self._asleep and self._since is not None:
            found.append(_next_after(self._since, self._times.latest_wake, zone))
            if not self._confirmed:
                found.append(self._since + timedelta(seconds=CONFIRM_S))
        for start, seconds in (
            (self._signs_off_since, SIGNS_GONE_S),
            (self._against_since, AGAINST_S),
            (self._bed_on_since, BED_ON_S),
            (self._bed_off_since, BED_GAP_S),
        ):
            if start is not None:
                found.append(start + timedelta(seconds=seconds))
        empty = self._bed_empty_since()
        if empty is not None:
            found.append(empty + timedelta(seconds=BED_GONE_S))
        future = [moment for moment in found if _ts(moment) > _ts(now)]
        return min(future, key=_ts) if future else None

    # ---- saved -------------------------------------------------------------

    def saved(self) -> dict[str, Any]:
        def iso(moment: datetime | None) -> str | None:
            return moment.isoformat() if moment else None

        return {
            "asleep": self._asleep,
            "since": iso(self._since),
            "reason": str(self._reason),
            "confirmed": self._confirmed,
            "sign_seen": self._sign_seen,
            "bed_seen": self._bed_seen,
            "against_seen": self._against_seen,
            "woken_at": iso(self._woken_at),
            "held_awake": self._held_awake,
            "saved_at": iso(self._now),
        }

    def _load(self, saved: Mapping[str, Any], now: datetime) -> None:
        """Take a snapshot over; anything broken or too old is ignored."""
        try:
            zone = now.tzinfo
            at = _parse(saved.get("saved_at"), zone)
            if at is None:
                return
            age = _ts(now) - _ts(at)
            if age < 0 or age > SAVED_MAX_AGE_S:
                return
            flags = [
                saved.get(key)
                for key in ("asleep", "confirmed", "sign_seen", "held_awake")
            ]
            if not all(isinstance(flag, bool) for flag in flags):
                return
            reason = SleepReason(saved.get("reason"))
            since = _parse(saved.get("since"), zone)
            woken = _parse(saved.get("woken_at"), zone)
            if saved.get("woken_at") is not None and woken is None:
                return
            if saved.get("since") is not None and since is None:
                return
            if flags[0] and since is None:
                return
            # Older snapshots lack these: only a hand-set sleep is strict.
            extra = [
                saved.get(key)
                if isinstance(saved.get(key), bool)
                else reason != SleepReason.BY_HAND
                for key in ("bed_seen", "against_seen")
            ]
        except TypeError, ValueError, AttributeError:
            return
        self._asleep, self._confirmed, self._sign_seen, self._held_awake = flags
        self._bed_seen, self._against_seen = extra
        self._reason = reason
        self._since = since
        self._woken_at = woken
