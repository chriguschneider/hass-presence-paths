"""The home: which state it is in, and why (ADR-0010).

Pure Python: no Home Assistant, no clock.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum

from .person import PersonConfig, PersonView, Status


class HomeStatus(StrEnum):
    """What the home is."""

    HOME = "home"
    ASLEEP = "asleep"
    AWAY = "away"
    HOLIDAYS = "holidays"


class HomeReason(StrEnum):
    """Why the home has the status."""

    SOMEBODY = "somebody"
    VISITORS = "visitors"
    PERHAPS_EMPTY = "perhaps_empty"
    ALL_ASLEEP = "all_asleep"
    NOBODY = "nobody"
    HOLIDAYS = "holidays"
    LEFT = "left"
    STILL_HERE = "still_here"
    BY_HAND = "by_hand"
    NO_DATA = "no_data"


@dataclass(frozen=True)
class HomeView:
    """The home at one moment. ``person`` is the one that made the reason."""

    status: HomeStatus | None
    since: float | None
    reason: HomeReason
    person: str | None
    perhaps_empty: bool


def _latest(views: Sequence[PersonView]) -> PersonView:
    # max keeps the first of equal keys; an unknown time counts as the oldest.
    return max(views, key=lambda v: float("-inf") if v.since is None else v.since)


def computed_home(
    people: Sequence[tuple[PersonConfig, PersonView]], visitors: bool
) -> tuple[HomeStatus | None, HomeReason, str | None, bool]:
    """The first rule that fits: (status, reason, person, perhaps_empty)."""
    present = [
        (cfg, view)
        for cfg, view in people
        if view.status in (Status.HOME, Status.ASLEEP)
    ]
    if present and all(view.status is Status.ASLEEP for _, view in present):
        last = _latest([view for _, view in present])
        return HomeStatus.ASLEEP, HomeReason.ALL_ASLEEP, last.id, False
    if present or visitors:
        sure = [view for cfg, view in present if not cfg.can_stay_behind]
        if sure:
            return HomeStatus.HOME, HomeReason.SOMEBODY, _latest(sure).id, False
        if visitors:
            return HomeStatus.HOME, HomeReason.VISITORS, None, False
        return HomeStatus.HOME, HomeReason.PERHAPS_EMPTY, None, True
    if not people or any(view.status is None for _, view in people):
        return None, HomeReason.NO_DATA, None, False
    return HomeStatus.AWAY, HomeReason.NOBODY, None, False
