"""One person: home, asleep, away or unknown, and why (ADR-0010).

Pure Python: no Home Assistant, no clock. Times are seconds passed in by the
caller; ``None`` always means unknown.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Any

START_WAIT_S = 90.0


class Status(StrEnum):
    """What a person is."""

    HOME = "home"
    ASLEEP = "asleep"
    AWAY = "away"


class PersonReason(StrEnum):
    """Why a person has the status."""

    HOME = "home"
    LEAVING = "leaving"
    AWAY = "away"
    ASLEEP = "asleep"
    BY_HAND = "by_hand"
    NO_DATA = "no_data"


@dataclass(frozen=True)
class PersonConfig:
    """A person of the household. ``can_stay_behind``: a key fob, a tablet."""

    id: str
    can_stay_behind: bool = False


@dataclass(frozen=True)
class PersonView:
    """The result of one step. ``at_home`` and ``sleeping`` are the inputs."""

    id: str
    status: Status | None
    since: float | None
    reason: PersonReason
    at_home: bool | None
    sleeping: bool | None


_REASON_OF = {
    Status.HOME: PersonReason.HOME,
    Status.ASLEEP: PersonReason.ASLEEP,
    Status.AWAY: PersonReason.AWAY,
}


def _is_time(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class Person:
    """The rules of one person."""

    def __init__(
        self,
        config: PersonConfig,
        away_after_s: float,
        started: float,
        saved: Mapping[str, Any] | None = None,
    ) -> None:
        self.config = config
        self._away_after_s = away_after_s
        self._started = started
        self._at_home: bool | None = None
        self._sleeping: bool | None = None
        # Whether the person has a sleep signal at all: without one, None is
        # no sign of an outage.
        self._has_sleep = True
        self._false_since: float | None = None
        # True: home was the last usable status; False: away; None: never known.
        self._was_home: bool | None = None
        self._status: Status | None = None
        self._since: float | None = None
        self._kept: tuple[Status, float | None] | None = None
        self._last_t: float | None = None
        self._restore(saved)

    def _restore(self, saved: Mapping[str, Any] | None) -> None:
        if not isinstance(saved, Mapping):
            return
        try:
            status = Status(saved.get("status"))
        except ValueError:
            return
        since = saved.get("since")
        if since is not None and not _is_time(since):
            return
        self._kept = (status, None if since is None else float(since))
        self._was_home = status is not Status.AWAY
        # Carried over, so that a status which stays the same keeps its time.
        self._status, self._since = self._kept

    def reconfigure(self, config: PersonConfig, away_after_s: float) -> None:
        """A changed setup; the signals and the status are kept."""
        self.config = config
        self._away_after_s = away_after_s

    def _settle(self, t: float) -> None:
        """Remember that away was reached, before the signal changes."""
        if (
            self._at_home is False
            and self._was_home
            and self._false_since is not None
            and t - self._false_since >= self._away_after_s
        ):
            self._was_home = False

    def set_home(self, t: float, value: bool | None) -> None:
        """Set whether the person's signal says they are home."""
        self._settle(t)
        if value is False:
            if self._at_home is not False:
                self._false_since = t
        else:
            self._false_since = None
        if value is True:
            self._was_home = True
        self._at_home = value

    def set_sleep(
        self, t: float, value: bool | None, *, has_signal: bool = True
    ) -> None:
        """Set whether the person's sleep signal is on; ``has_signal`` False:
        the person has none, so ``None`` is no outage."""
        self._sleeping = value
        self._has_sleep = has_signal

    def _keeping(self, t: float) -> bool:
        return (
            self._kept is not None
            and self._at_home is None
            and t < self._started + START_WAIT_S
        )

    def _keeping_sleep(self, t: float) -> bool:
        """At home with a sleep signal that is still unusable after a start:
        a saved *asleep* stays until the start wait ends."""
        return (
            self._kept is not None
            and self._kept[0] is Status.ASLEEP
            and self._at_home is True
            and self._has_sleep
            and self._sleeping is None
            and t < self._started + START_WAIT_S
        )

    def step(self, t: float) -> PersonView:
        """Compute the person at time ``t``."""
        self._last_t = t
        self._settle(t)
        status: Status | None
        reason: PersonReason
        event = t
        if self._at_home is True:
            status, reason = Status.HOME, PersonReason.HOME
        elif self._at_home is False:
            fs = self._false_since if self._false_since is not None else t
            if self._was_home and t - fs < self._away_after_s:
                status, reason = Status.HOME, PersonReason.LEAVING
            else:
                status, reason, event = Status.AWAY, PersonReason.AWAY, fs
        elif self._keeping(t):
            assert self._kept is not None
            status = self._kept[0]
            reason = _REASON_OF[status]
            event = self._kept[1] if self._kept[1] is not None else t
        else:
            status, reason = None, PersonReason.NO_DATA
        if status is Status.HOME and reason is PersonReason.HOME:
            if self._sleeping is True:
                status, reason = Status.ASLEEP, PersonReason.ASLEEP
            elif self._keeping_sleep(t):
                assert self._kept is not None
                status, reason = Status.ASLEEP, PersonReason.ASLEEP
                event = self._kept[1] if self._kept[1] is not None else t
        if status != self._status:
            self._status = status
            self._since = event
        return PersonView(
            id=self.config.id,
            status=self._status,
            since=self._since,
            reason=reason,
            at_home=self._at_home,
            sleeping=self._sleeping,
        )

    def next_change(self) -> float | None:
        """When the status changes without a new input, or None."""
        t = self._last_t
        if t is None:
            return None
        if self._at_home is False and self._was_home and self._false_since is not None:
            due = self._false_since + self._away_after_s
            return due if due > t else None
        if self._keeping(t) or self._keeping_sleep(t):
            return self._started + START_WAIT_S
        return None

    def saved(self) -> dict[str, Any]:
        """A JSON snapshot; what was read back is returned until the first step."""
        if self._last_t is None:
            if self._kept is None:
                return {}
            return {"status": str(self._kept[0]), "since": self._kept[1]}
        if self._status is None:
            return {}
        return {"status": str(self._status), "since": self._since}
