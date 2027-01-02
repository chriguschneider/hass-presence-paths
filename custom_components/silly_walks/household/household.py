"""The household: all people and the home, with what was set by hand (ADR-0010).

Pure Python: no Home Assistant, no clock. ``docs/household.md`` is the
specification of these rules.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from .home import HomeReason, HomeStatus, HomeView, computed_home
from .person import (
    START_WAIT_S,
    Person,
    PersonConfig,
    PersonReason,
    PersonView,
    Status,
)

LEAVE_CHECK_S = 300.0
# The state of the people is read back only from a snapshot younger than this.
SAVED_PEOPLE_MAX_AGE_S = 12 * 3600.0

_PRESENT = (Status.HOME, Status.ASLEEP)


@dataclass(frozen=True)
class HouseholdView:
    """The household at one moment."""

    home: HomeView
    people: tuple[PersonView, ...]
    visitors: bool


@dataclass
class _HomeHand:
    """What was set for the home by hand, and what ends it."""

    status: HomeStatus
    reason: HomeReason
    # The pending check of "We are leaving"; None when there is none (any more).
    check_at: float | None = None
    # Who is gone: their coming home ends away and holidays.
    gone: set[str] = field(default_factory=set)
    # Home and asleep: the shown status of each person when set.
    ref: dict[str, Status | None] = field(default_factory=dict)


@dataclass
class _PersonHand:
    status: Status
    # The computed status when set; None while it was unknown.
    ref: Status | None


def _is_time(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _status(value: Any) -> Status | None:
    try:
        return Status(value)
    except ValueError:
        return None


def _drifted(ref: Status | None, now: Status | None) -> tuple[bool, Status | None]:
    """(changed, new ref). A change to or from unknown is none."""
    if now is None:
        return False, ref
    if ref is None:
        return False, now
    return now != ref, ref


def _latest(views: Sequence[PersonView]) -> PersonView:
    # The same choice as the rule "somebody" of the home.
    return max(views, key=lambda v: float("-inf") if v.since is None else v.since)


class Household:
    """All people of the household and the home."""

    def __init__(
        self,
        people: Sequence[PersonConfig],
        away_after_s: float,
        started: float,
        saved: Mapping[str, Any] | None = None,
    ) -> None:
        self._started = started
        self._away_after_s = away_after_s
        self._configs: list[PersonConfig] = []
        self._people: dict[str, Person] = {}
        self._by_hand: dict[str, _PersonHand] = {}
        self._shown: dict[str, tuple[Status | None, float | None]] = {}
        self._home: _HomeHand | None = None
        self._still_here: str | None = None
        self._visitors = False
        self._home_shown: tuple[HomeStatus | None, bool] | None = None
        self._home_since: float | None = None
        self._saved_home: tuple[HomeStatus | None, bool, float | None] | None = None
        self._saved_at: float | None = None
        self._token = 0
        self._undo: tuple[int, dict[str, Any]] | None = None
        self._last_t: float | None = None
        self._last_rows: list[tuple[PersonConfig, PersonView, PersonView]] = []
        saved_people = self._restore(saved)
        for cfg in people:
            self._configs.append(cfg)
            self._people[cfg.id] = Person(
                cfg, away_after_s, started, saved_people.get(cfg.id)
            )
        self._forget_missing()

    # -- saving ---------------------------------------------------------

    def _restore(self, saved: Mapping[str, Any] | None) -> dict[str, Mapping]:
        """Read back what is usable; returns the saved people if fresh."""
        if not isinstance(saved, Mapping):
            return {}
        visitors = saved.get("visitors")
        if isinstance(visitors, bool):
            self._visitors = visitors
        still = saved.get("still_here")
        if isinstance(still, str):
            self._still_here = still
        hands = saved.get("by_hand")
        if isinstance(hands, Mapping):
            for pid, raw in hands.items():
                if not isinstance(pid, str) or not isinstance(raw, Mapping):
                    continue
                status = _status(raw.get("status"))
                if status is None:
                    continue
                self._by_hand[pid] = _PersonHand(status, _status(raw.get("ref")))
        self._home = self._restore_home(saved.get("home"))
        at = saved.get("saved_at")
        if not _is_time(at) or self._started - at >= SAVED_PEOPLE_MAX_AGE_S:
            return {}
        self._saved_at = float(at)
        shown = saved.get("shown")
        if isinstance(shown, Mapping):
            status_raw = shown.get("status")
            pe = shown.get("perhaps_empty")
            since = shown.get("since")
            try:
                status = None if status_raw is None else HomeStatus(status_raw)
            except ValueError:
                status = None
                pe = None
            if isinstance(pe, bool) and (since is None or _is_time(since)):
                self._saved_home = (
                    status,
                    pe,
                    None if since is None else float(since),
                )
        people = saved.get("people")
        if not isinstance(people, Mapping):
            return {}
        return {k: v for k, v in people.items() if isinstance(v, Mapping)}

    @staticmethod
    def _restore_home(raw: Any) -> _HomeHand | None:
        if not isinstance(raw, Mapping):
            return None
        try:
            status = HomeStatus(raw.get("status"))
            reason = HomeReason(raw.get("reason"))
        except ValueError:
            return None
        check_at = raw.get("check_at")
        if check_at is not None and not _is_time(check_at):
            return None
        gone = raw.get("gone", [])
        ref = raw.get("ref", {})
        if not isinstance(gone, list) or not isinstance(ref, Mapping):
            return None
        return _HomeHand(
            status,
            reason,
            None if check_at is None else float(check_at),
            {g for g in gone if isinstance(g, str)},
            {k: _status(v) for k, v in ref.items() if isinstance(k, str)},
        )

    def saved(self, t: float | None = None) -> dict[str, Any]:
        """A JSON snapshot of the household, saved at ``t``. Without ``t`` the
        time of the last step stands in."""
        if t is None:
            t = self._last_t if self._last_t is not None else self._saved_at
        out: dict[str, Any] = {
            "saved_at": t,
            "people": {pid: p.saved() for pid, p in self._people.items()},
            "by_hand": {
                pid: {
                    "status": str(h.status),
                    "ref": None if h.ref is None else str(h.ref),
                }
                for pid, h in self._by_hand.items()
            },
            "home": None,
            "still_here": self._still_here,
            "visitors": self._visitors,
        }
        if self._home_shown is not None:
            status, pe = self._home_shown
            out["shown"] = {
                "status": None if status is None else str(status),
                "perhaps_empty": pe,
                "since": self._home_since,
            }
        elif self._saved_home is not None:
            status, pe, since = self._saved_home
            out["shown"] = {
                "status": None if status is None else str(status),
                "perhaps_empty": pe,
                "since": since,
            }
        if self._home is not None:
            h = self._home
            out["home"] = {
                "status": str(h.status),
                "reason": str(h.reason),
                "check_at": h.check_at,
                "gone": sorted(h.gone),
                "ref": {k: None if v is None else str(v) for k, v in h.ref.items()},
            }
        return out

    # -- setup and signals ----------------------------------------------

    def _forget_missing(self) -> None:
        ids = set(self._people)
        self._by_hand = {k: v for k, v in self._by_hand.items() if k in ids}
        self._shown = {k: v for k, v in self._shown.items() if k in ids}
        if self._still_here not in ids:
            self._still_here = None
        if self._home is not None:
            self._home.gone &= ids
            self._home.ref = {k: v for k, v in self._home.ref.items() if k in ids}

    def update(
        self, people: Sequence[PersonConfig], away_after_s: float, t: float
    ) -> None:
        """A changed setup, in place; the state of people who stay is kept."""
        self._away_after_s = away_after_s
        old = self._people
        self._configs = list(people)
        self._people = {}
        for cfg in self._configs:
            person = old.get(cfg.id)
            if person is None:
                person = Person(cfg, away_after_s, self._started)
            else:
                person.reconfigure(cfg, away_after_s)
            self._people[cfg.id] = person
        self._forget_missing()

    def set_home(self, t: float, person_id: str, at_home: bool | None) -> None:
        """Set whether a person's signal says they are home."""
        person = self._people.get(person_id)
        if person is not None:
            person.set_home(t, at_home)

    def set_sleep(
        self,
        t: float,
        person_id: str,
        sleeping: bool | None,
        *,
        has_signal: bool = True,
    ) -> None:
        """Set whether a person's sleep signal is on; ``has_signal`` False: the
        person has none."""
        person = self._people.get(person_id)
        if person is not None:
            person.set_sleep(t, sleeping, has_signal=has_signal)

    # -- presses --------------------------------------------------------

    def _snapshot(self) -> dict[str, Any]:
        return {
            "home": copy.deepcopy(self._home),
            "by_hand": copy.deepcopy(self._by_hand),
            "still_here": self._still_here,
            "visitors": self._visitors,
        }

    def _press(self, t: float, *, changes: bool = True) -> int:
        """Bring the state up to ``t``, remember it for undo, count the token."""
        self.step(t)
        self._token += 1
        self._undo = (self._token, self._snapshot())
        if changes:
            self._still_here = None
        return self._token

    def _after(self, t: float, token: int) -> int:
        """Step once more, so that ``since`` is the time of the press."""
        self.step(t)
        return token

    def _there(self, pid: str, computed: PersonView) -> bool:
        """At home by signal; a status set by hand counts instead."""
        hand = self._by_hand.get(pid)
        if hand is not None:
            return hand.status in _PRESENT
        return computed.at_home is True

    def _not_there_now(self) -> set[str]:
        return {
            cfg.id for cfg, comp, _ in self._last_rows if not self._there(cfg.id, comp)
        }

    def _shown_ref(self) -> dict[str, Status | None]:
        return {cfg.id: shown.status for cfg, _, shown in self._last_rows}

    def leave(self, t: float, mode: Literal["away", "holidays"]) -> int:
        """We are leaving: whoever presses is the last to go."""
        token = self._press(t)
        if mode == "holidays":
            status, reason = HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS
        else:
            status, reason = HomeStatus.AWAY, HomeReason.LEFT
        # Away already at the press is gone; the others are at the check.
        away = {c.id for c, _, s in self._last_rows if s.status is Status.AWAY}
        self._home = _HomeHand(status, reason, check_at=t + LEAVE_CHECK_S, gone=away)
        return self._after(t, token)

    def we_are_here(self, t: float) -> int:
        """Drop what was set for the home; set home by hand if still needed."""
        token = self._press(t)
        self._home = None
        status, *_ = computed_home(
            [(cfg, shown) for cfg, _, shown in self._last_rows], self._visitors
        )
        if status not in (HomeStatus.HOME, HomeStatus.ASLEEP):
            self._home = _HomeHand(
                HomeStatus.HOME, HomeReason.BY_HAND, ref=self._shown_ref()
            )
        return self._after(t, token)

    def set_status(self, t: float, status: HomeStatus) -> int:
        """That is wrong: set the status of the home."""
        status = HomeStatus(status)
        token = self._press(t)
        if status is HomeStatus.HOLIDAYS:
            self._home = _HomeHand(
                status, HomeReason.HOLIDAYS, gone=self._not_there_now()
            )
        elif status is HomeStatus.AWAY:
            self._home = _HomeHand(
                status, HomeReason.BY_HAND, gone=self._not_there_now()
            )
        else:
            self._home = _HomeHand(status, HomeReason.BY_HAND, ref=self._shown_ref())
        return self._after(t, token)

    def set_holidays(self, t: float, on: bool) -> int:
        """Switch holidays; off drops holidays only."""
        if on:
            return self.set_status(t, HomeStatus.HOLIDAYS)
        self.step(t)
        holidays = self._home is not None and self._home.status is HomeStatus.HOLIDAYS
        token = self._press(t, changes=holidays)
        if holidays:
            self._home = None
        return self._after(t, token)

    def set_person(self, t: float, person_id: str, status: Status) -> int:
        """That is wrong: set the status of a person."""
        if person_id not in self._people:
            raise KeyError(person_id)
        status = Status(status)
        token = self._press(t)
        computed = next(c for cfg, c, _ in self._last_rows if cfg.id == person_id)
        self._by_hand[person_id] = _PersonHand(status, computed.status)
        return self._after(t, token)

    def set_visitors(self, t: float, on: bool) -> int:
        """Switch the visitors."""
        token = self._press(t)
        if on != self._visitors:
            self._visitors = on
            home = self._home
            if home is not None and (
                home.status in (HomeStatus.HOME, HomeStatus.ASLEEP)
                or (on and home.status is HomeStatus.AWAY)
            ):
                self._home = None
        return self._after(t, token)

    def undo(self, t: float, token: int) -> bool:
        """Take back the last press; any other token returns False."""
        if self._undo is None or self._undo[0] != token:
            return False
        self.step(t)
        snap = self._undo[1]
        self._undo = None
        self._home = snap["home"]
        self._by_hand = snap["by_hand"]
        self._still_here = snap["still_here"]
        self._visitors = snap["visitors"]
        self._forget_missing()
        self.step(t)
        return True

    # -- the step -------------------------------------------------------

    def _rows(self, t: float) -> list[tuple[PersonConfig, PersonView, PersonView]]:
        rows = []
        for cfg in self._configs:
            computed = self._people[cfg.id].step(t)
            hand = self._by_hand.get(cfg.id)
            if hand is not None:
                changed, hand.ref = _drifted(hand.ref, computed.status)
                if changed:
                    del self._by_hand[cfg.id]
                    hand = None
            if hand is None:
                shown = computed
            else:
                before = self._shown.get(cfg.id)
                since = (
                    before[1] if before is not None and before[0] == hand.status else t
                )
                shown = PersonView(
                    id=cfg.id,
                    status=hand.status,
                    since=since,
                    reason=PersonReason.BY_HAND,
                    at_home=computed.at_home,
                    sleeping=computed.sleeping,
                )
            self._shown[cfg.id] = (shown.status, shown.since)
            rows.append((cfg, computed, shown))
        return rows

    def _waiting(self, t: float) -> bool:
        """After a start the check waits for unknown signals, at most 90 s."""
        if t >= self._started + START_WAIT_S:
            return False
        return any(
            comp.at_home is None and cfg.id not in self._by_hand
            for cfg, comp, _ in self._last_rows
        )

    def _check(self, t: float) -> None:
        home = self._home
        assert home is not None
        home.check_at = None
        sure = [
            shown
            for cfg, comp, shown in self._last_rows
            if not cfg.can_stay_behind and self._there(cfg.id, comp)
        ]
        if sure:
            self._home = None
            self._still_here = _latest(sure).id
        elif self._visitors:
            self._home = None
        else:
            home.gone |= self._not_there_now()

    def _apply_home_hand(self, t: float) -> None:
        home = self._home
        if home is None:
            return
        if home.status in (HomeStatus.HOME, HomeStatus.ASLEEP):
            for cfg, _, shown in self._last_rows:
                changed, home.ref[cfg.id] = _drifted(home.ref.get(cfg.id), shown.status)
                if changed:
                    self._home = None
                    return
            return
        for cfg, _, shown in self._last_rows:
            if shown.status is Status.AWAY:
                home.gone.add(cfg.id)
        if home.check_at is not None and t >= home.check_at and not self._waiting(t):
            self._check(t)
            if self._home is None:
                return
        if any(
            cfg.id in home.gone and self._there(cfg.id, comp)
            for cfg, comp, _ in self._last_rows
        ):
            self._home = None

    def step(self, t: float) -> HouseholdView:
        """Compute the household at time ``t``."""
        self._last_t = t
        self._last_rows = self._rows(t)
        self._apply_home_hand(t)
        shown_people = [(cfg, shown) for cfg, _, shown in self._last_rows]
        status, reason, person, pe = computed_home(shown_people, self._visitors)
        if self._home is not None:
            status, reason, person, pe = (
                self._home.status,
                self._home.reason,
                None,
                False,
            )
        elif self._still_here is not None:
            held = next((s for c, s in shown_people if c.id == self._still_here), None)
            if (
                status is HomeStatus.HOME
                and held is not None
                and held.status is Status.HOME
            ):
                reason, person = HomeReason.STILL_HERE, self._still_here
            else:
                self._still_here = None
        key = (status, pe)
        if key != self._home_shown:
            saved = self._saved_home
            if self._home_shown is None and saved is not None and saved[:2] == key:
                self._home_since = saved[2]
            else:
                self._home_since = t
            self._home_shown = key
            self._saved_home = None
        home = HomeView(
            status=status,
            since=self._home_since,
            reason=reason,
            person=person,
            perhaps_empty=pe,
        )
        return HouseholdView(
            home=home,
            people=tuple(shown for _, shown in shown_people),
            visitors=self._visitors,
        )

    def next_change(self) -> float | None:
        """When the household changes without a new input, or None."""
        t = self._last_t
        if t is None:
            return None
        due = [d for p in self._people.values() if (d := p.next_change()) is not None]
        home = self._home
        if home is not None and home.check_at is not None:
            if home.check_at > t:
                due.append(home.check_at)
            elif self._waiting(t):
                due.append(self._started + START_WAIT_S)
        due = [d for d in due if d > t]
        return min(due) if due else None
