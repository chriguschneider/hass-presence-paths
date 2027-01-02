"""The household with what was set by hand (ADR-0010), with invented people.

Alex and Robin have phones, whose signal cannot stay behind; Sam's is a key
fob that can.
"""

from __future__ import annotations

import json

import pytest

from custom_components.silly_walks.household.home import HomeReason, HomeStatus
from custom_components.silly_walks.household.household import (
    LEAVE_CHECK_S,
    SAVED_PEOPLE_MAX_AGE_S,
    Household,
)
from custom_components.silly_walks.household.person import (
    START_WAIT_S,
    PersonConfig,
    PersonReason,
    Status,
)

AWAY_AFTER = 600.0
T0 = 10_000.0
PEOPLE = (
    PersonConfig("alex"),
    PersonConfig("robin"),
    PersonConfig("sam", can_stay_behind=True),
)


def make(home=("alex", "robin", "sam"), saved=None, started=0.0) -> Household:
    h = Household(PEOPLE, AWAY_AFTER, started, saved)
    for cfg in PEOPLE:
        h.set_home(0.0, cfg.id, cfg.id in home)
    h.step(0.0)
    return h


def home_of(h: Household, t: float):
    v = h.step(t).home
    return v.status, v.reason


def person(h: Household, t: float, pid: str):
    return next(p for p in h.step(t).people if p.id == pid)


def everybody_leaves(h: Household, t: float, who=("alex", "robin", "sam")) -> None:
    for pid in who:
        h.set_home(t, pid, False)


# -- leave(mode="away") -----------------------------------------------------


def test_leave_away_at_once_and_stays_after_a_check_that_finds_nobody() -> None:
    h = make()
    h.leave(T0, "away")
    assert home_of(h, T0) == (HomeStatus.AWAY, HomeReason.LEFT)
    # Robin and Sam are still seen during the first minutes: no matter.
    h.set_home(T0 + 10, "alex", False)
    h.set_home(T0 + 20, "robin", False)
    assert home_of(h, T0 + 60) == (HomeStatus.AWAY, HomeReason.LEFT)
    assert h.next_change() == T0 + LEAVE_CHECK_S
    # Sam's key fob stays behind: it does not count at the check.
    assert home_of(h, T0 + LEAVE_CHECK_S) == (HomeStatus.AWAY, HomeReason.LEFT)
    assert home_of(h, T0 + 5000) == (HomeStatus.AWAY, HomeReason.LEFT)


def test_leave_away_check_finds_a_phone_still_here() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10, who=("alex", "sam"))
    v = h.step(T0 + LEAVE_CHECK_S).home
    assert (v.status, v.reason, v.person) == (
        HomeStatus.HOME,
        HomeReason.STILL_HERE,
        "robin",
    )


def test_still_here_names_the_one_the_somebody_rule_names() -> None:
    h = Household(PEOPLE, AWAY_AFTER, 0.0)
    h.set_home(0.0, "alex", True)
    h.set_home(0.0, "sam", False)
    h.step(0.0)
    h.set_home(50.0, "robin", True)
    h.step(50.0)
    h.leave(T0, "away")
    v = h.step(T0 + LEAVE_CHECK_S).home
    assert (v.reason, v.person) == (HomeReason.STILL_HERE, "robin")


def test_still_here_ends_when_that_person_leaves() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10, who=("alex",))
    assert h.step(T0 + LEAVE_CHECK_S).home.reason is HomeReason.STILL_HERE
    h.set_home(T0 + 400, "robin", False)
    h.set_home(T0 + 400, "sam", False)
    # Robin is away: Alex and Robin and Sam are gone, the computed status holds.
    assert home_of(h, T0 + 400 + AWAY_AFTER) == (HomeStatus.AWAY, HomeReason.NOBODY)


def test_still_here_ends_when_the_computed_status_is_no_longer_home() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10, who=("alex", "sam"))
    h.step(T0 + LEAVE_CHECK_S)
    t = T0 + 10 + AWAY_AFTER
    assert h.step(t).home.reason is HomeReason.STILL_HERE
    h.set_sleep(t, "robin", True)
    assert home_of(h, t) == (HomeStatus.ASLEEP, HomeReason.ALL_ASLEEP)
    h.set_sleep(t + 100, "robin", False)
    # Gone for good: Robin is home again, but the reason is the plain one.
    assert home_of(h, t + 100) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_still_here_ends_with_the_next_press() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10, who=("alex", "sam"))
    h.step(T0 + LEAVE_CHECK_S)
    h.set_visitors(T0 + 400, True)
    h.set_visitors(T0 + 410, False)
    assert home_of(h, T0 + 420) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_leave_away_check_finds_visitors() -> None:
    h = make()
    h.set_visitors(1.0, True)
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10)
    assert home_of(h, T0 + LEAVE_CHECK_S)[0] is HomeStatus.HOME
    # What leave set is dropped; once everybody is away, the visitors are why.
    v = h.step(T0 + 10 + AWAY_AFTER).home
    assert (v.status, v.reason, v.person) == (
        HomeStatus.HOME,
        HomeReason.VISITORS,
        None,
    )


def test_check_looks_at_the_signal_not_at_the_waiting_time() -> None:
    h = make()
    everybody_leaves(h, T0 - 60)
    h.leave(T0, "away")
    # At the check everybody's own waiting time still runs: the computed
    # status is home (leaving), but no signal says at home.
    assert person(h, T0 + LEAVE_CHECK_S, "alex").reason is PersonReason.LEAVING
    assert home_of(h, T0 + LEAVE_CHECK_S) == (HomeStatus.AWAY, HomeReason.LEFT)
    # Their waiting time ends: still away, and Alex coming home ends it.
    assert home_of(h, T0 + 1000) == (HomeStatus.AWAY, HomeReason.LEFT)
    h.set_home(T0 + 2000, "alex", True)
    assert home_of(h, T0 + 2000) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_check_counts_an_unknown_signal_as_nobody() -> None:
    h = make()
    h.leave(T0, "away")
    h.set_home(T0 + 10, "alex", None)
    h.set_home(T0 + 10, "robin", False)
    assert home_of(h, T0 + LEAVE_CHECK_S) == (HomeStatus.AWAY, HomeReason.LEFT)


def test_check_counts_a_person_set_by_hand_instead_of_the_signal() -> None:
    h = make()
    h.set_person(1.0, "robin", Status.HOME)
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10)
    v = h.step(T0 + LEAVE_CHECK_S).home
    assert (v.reason, v.person) == (HomeReason.STILL_HERE, "robin")


def test_leave_away_ends_when_somebody_comes_home() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10)
    h.step(T0 + LEAVE_CHECK_S)
    h.set_home(T0 + 3000, "sam", True)
    # Sam's key fob was gone at the check: it comes home.
    assert home_of(h, T0 + 3000) == (HomeStatus.HOME, HomeReason.PERHAPS_EMPTY)


def test_leave_away_ends_when_somebody_comes_home_before_the_check() -> None:
    h = make()
    everybody_leaves(h, T0 - AWAY_AFTER)
    h.leave(T0, "away")
    # Away before the press is gone too, later the same as at the check.
    h.set_home(T0 + 100, "robin", True)
    assert home_of(h, T0 + 100) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_leave_away_ends_when_visitors_are_switched_on() -> None:
    h = make()
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10)
    h.step(T0 + LEAVE_CHECK_S)
    h.set_visitors(T0 + 400, True)
    assert home_of(h, T0 + 400)[0] is HomeStatus.HOME
    assert home_of(h, T0 + 10 + AWAY_AFTER) == (HomeStatus.HOME, HomeReason.VISITORS)


@pytest.mark.parametrize("press", ["we_are_here", "set_status", "undo"])
def test_leave_away_ends_with_a_press(press: str) -> None:
    h = make()
    token = h.leave(T0, "away")
    if press == "we_are_here":
        h.we_are_here(T0 + 10)
        expected = (HomeStatus.HOME, HomeReason.SOMEBODY)
    elif press == "set_status":
        h.set_status(T0 + 10, HomeStatus.ASLEEP)
        expected = (HomeStatus.ASLEEP, HomeReason.BY_HAND)
    else:
        assert h.undo(T0 + 10, token)
        expected = (HomeStatus.HOME, HomeReason.SOMEBODY)
    assert home_of(h, T0 + 10) == expected
    assert h.next_change() is None


def test_set_holidays_off_does_nothing_to_leave_away() -> None:
    h = make()
    h.leave(T0, "away")
    h.set_holidays(T0 + 10, False)
    assert home_of(h, T0 + 10) == (HomeStatus.AWAY, HomeReason.LEFT)
    assert h.next_change() == T0 + LEAVE_CHECK_S


# -- leave(mode="holidays") -------------------------------------------------


def test_leave_holidays_with_a_check() -> None:
    h = make()
    h.leave(T0, "holidays")
    assert home_of(h, T0) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)
    everybody_leaves(h, T0 + 10, who=("alex", "sam"))
    v = h.step(T0 + LEAVE_CHECK_S).home
    assert (v.status, v.reason, v.person) == (
        HomeStatus.HOME,
        HomeReason.STILL_HERE,
        "robin",
    )


def test_leave_holidays_stays_over_visitors_and_ends_when_somebody_comes_home() -> None:
    h = make()
    h.leave(T0, "holidays")
    everybody_leaves(h, T0 + 10)
    assert home_of(h, T0 + LEAVE_CHECK_S) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)
    h.set_visitors(T0 + 1000, True)
    assert home_of(h, T0 + 1000) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)
    h.set_visitors(T0 + 1100, False)
    # Days later Alex comes home.
    h.set_home(T0 + 500_000, "alex", True)
    assert home_of(h, T0 + 500_000) == (HomeStatus.HOME, HomeReason.SOMEBODY)


@pytest.mark.parametrize("press", ["we_are_here", "set_status", "holidays_off", "undo"])
def test_leave_holidays_ends_with_a_press(press: str) -> None:
    h = make()
    token = h.leave(T0, "holidays")
    if press == "we_are_here":
        h.we_are_here(T0 + 10)
    elif press == "set_status":
        h.set_status(T0 + 10, HomeStatus.HOME)
    elif press == "holidays_off":
        h.set_holidays(T0 + 10, False)
    else:
        assert h.undo(T0 + 10, token)
    assert home_of(h, T0 + 10)[0] is HomeStatus.HOME


# -- set_status(holidays) / set_holidays(True) ------------------------------


@pytest.mark.parametrize("how", ["set_status", "set_holidays"])
def test_holidays_by_hand_has_no_check(how: str) -> None:
    h = make(home=())
    if how == "set_status":
        h.set_status(T0, HomeStatus.HOLIDAYS)
    else:
        h.set_holidays(T0, True)
    # Robin's phone is still home when the switch is flipped, and stays there.
    assert h.next_change() is None
    assert home_of(h, T0 + LEAVE_CHECK_S) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)


def test_holidays_end_when_somebody_comes_home() -> None:
    h = make(home=())
    h.step(T0)
    h.set_holidays(T0, True)
    h.set_visitors(T0 + 100, True)
    assert home_of(h, T0 + 100) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)
    h.set_home(T0 + 900_000, "robin", True)
    assert home_of(h, T0 + 900_000) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_holidays_a_phone_that_lay_there_all_along_never_comes_home() -> None:
    h = make(home=("robin",))
    h.set_holidays(T0, True)
    h.set_home(T0 + 100, "robin", False)
    h.set_home(T0 + 100 + AWAY_AFTER - 1, "robin", True)
    assert home_of(h, T0 + 2000) == (HomeStatus.HOLIDAYS, HomeReason.HOLIDAYS)


# -- set_status(away) -------------------------------------------------------


def test_away_by_hand_ends_when_somebody_comes_home() -> None:
    h = make(home=("sam",))
    h.set_status(T0, HomeStatus.AWAY)
    assert home_of(h, T0) == (HomeStatus.AWAY, HomeReason.BY_HAND)
    assert h.next_change() is None
    h.set_home(T0 + 100, "alex", True)
    assert home_of(h, T0 + 100) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_away_by_hand_ends_when_visitors_are_switched_on() -> None:
    h = make(home=("sam",))
    h.set_status(T0, HomeStatus.AWAY)
    h.set_visitors(T0 + 100, True)
    assert home_of(h, T0 + 100) == (HomeStatus.HOME, HomeReason.VISITORS)


def test_a_flickering_key_fob_does_not_come_home() -> None:
    h = make(home=("sam",))
    h.set_status(T0, HomeStatus.AWAY)
    h.set_home(T0 + 10, "sam", False)
    h.set_home(T0 + 20, "sam", True)
    h.set_home(T0 + 30, "sam", False)
    h.set_home(T0 + 30 + AWAY_AFTER - 1, "sam", True)
    assert home_of(h, T0 + 2000) == (HomeStatus.AWAY, HomeReason.BY_HAND)


def test_a_key_fob_that_was_away_comes_home() -> None:
    h = make(home=("sam",))
    h.set_status(T0, HomeStatus.AWAY)
    h.set_home(T0 + 10, "sam", False)
    assert home_of(h, T0 + 10 + AWAY_AFTER) == (HomeStatus.AWAY, HomeReason.BY_HAND)
    h.set_home(T0 + 2000, "sam", True)
    assert home_of(h, T0 + 2000) == (HomeStatus.HOME, HomeReason.PERHAPS_EMPTY)


# -- set_status(home) / set_status(asleep) ----------------------------------


@pytest.mark.parametrize("status", [HomeStatus.HOME, HomeStatus.ASLEEP])
def test_home_by_hand_ends_when_a_person_changes(status: HomeStatus) -> None:
    h = make(home=())
    h.step(T0)
    h.set_status(T0, status)
    assert home_of(h, T0 + 100) == (status, HomeReason.BY_HAND)
    h.set_home(T0 + 200, "alex", True)
    assert home_of(h, T0 + 200) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_home_by_hand_ends_when_a_person_falls_asleep() -> None:
    h = make(home=("alex",))
    h.set_status(T0, HomeStatus.ASLEEP)
    h.set_sleep(T0 + 100, "alex", True)
    assert home_of(h, T0 + 100) == (HomeStatus.ASLEEP, HomeReason.ALL_ASLEEP)


def test_home_by_hand_unknown_is_no_change() -> None:
    h = make(home=())
    h.set_status(T0, HomeStatus.HOME)
    h.set_home(T0 + 100, "alex", None)
    assert home_of(h, T0 + 100) == (HomeStatus.HOME, HomeReason.BY_HAND)
    h.set_home(T0 + 200, "alex", False)
    assert home_of(h, T0 + 200) == (HomeStatus.HOME, HomeReason.BY_HAND)


@pytest.mark.parametrize("before", [False, True])
def test_home_by_hand_ends_when_visitors_are_switched(before: bool) -> None:
    h = make(home=())
    h.set_visitors(1.0, before)
    h.set_status(T0, HomeStatus.ASLEEP)
    h.set_visitors(T0 + 10, not before)
    status, reason = home_of(h, T0 + 10)
    assert reason is not HomeReason.BY_HAND


def test_home_by_hand_ends_when_a_person_is_set_by_hand() -> None:
    h = make(home=())
    h.set_status(T0, HomeStatus.HOME)
    h.set_person(T0 + 10, "robin", Status.HOME)
    assert home_of(h, T0 + 10) == (HomeStatus.HOME, HomeReason.SOMEBODY)


# -- we_are_here and set_holidays(False) ------------------------------------


def test_we_are_here_sets_home_when_the_computed_status_is_not() -> None:
    h = make(home=())
    h.leave(T0, "away")
    h.we_are_here(T0 + 10)
    assert home_of(h, T0 + 10) == (HomeStatus.HOME, HomeReason.BY_HAND)


def test_we_are_here_when_unknown_sets_home() -> None:
    h = Household(PEOPLE, AWAY_AFTER, 0.0)
    h.we_are_here(T0)
    assert home_of(h, T0) == (HomeStatus.HOME, HomeReason.BY_HAND)


def test_set_holidays_off_drops_holidays_only() -> None:
    h = make(home=())
    h.set_holidays(T0, True)
    h.set_holidays(T0 + 10, False)
    assert home_of(h, T0 + 10) == (HomeStatus.AWAY, HomeReason.NOBODY)
    h.set_status(T0 + 20, HomeStatus.HOME)
    h.set_holidays(T0 + 30, False)
    assert home_of(h, T0 + 30) == (HomeStatus.HOME, HomeReason.BY_HAND)


# -- a person set by hand ---------------------------------------------------


def test_a_person_set_by_hand_holds_until_the_signal_changes() -> None:
    h = make(home=("alex",))
    h.set_person(T0, "alex", Status.AWAY)
    p = person(h, T0, "alex")
    assert (p.status, p.reason, p.since, p.at_home) == (
        Status.AWAY,
        PersonReason.BY_HAND,
        T0,
        True,
    )
    # The home rules see the shown status.
    assert home_of(h, T0) == (HomeStatus.AWAY, HomeReason.NOBODY)
    # Unknown in between is no change.
    h.set_home(T0 + 100, "alex", None)
    h.set_home(T0 + 200, "alex", True)
    assert person(h, T0 + 200, "alex").reason is PersonReason.BY_HAND
    h.set_sleep(T0 + 300, "alex", True)
    p = person(h, T0 + 300, "alex")
    assert (p.status, p.reason) == (Status.ASLEEP, PersonReason.ASLEEP)


def test_a_person_set_by_hand_while_unknown_holds_until_a_real_change() -> None:
    h = Household(PEOPLE, AWAY_AFTER, 0.0)
    h.set_person(T0, "robin", Status.HOME)
    h.set_home(T0 + 10, "robin", False)
    # From unknown to away is no change; away to home is one.
    assert person(h, T0 + 10, "robin").reason is PersonReason.BY_HAND
    h.set_home(T0 + 20, "robin", True)
    assert person(h, T0 + 20, "robin").reason is PersonReason.HOME


def test_set_person_unknown_id_raises() -> None:
    h = make()
    with pytest.raises(KeyError):
        h.set_person(T0, "nobody", Status.HOME)


# -- visitors ---------------------------------------------------------------


def test_visitors_stay_as_switched() -> None:
    h = make(home=())
    h.set_visitors(T0, True)
    v = h.step(T0 + 100_000)
    assert v.visitors is True
    assert (v.home.status, v.home.reason) == (HomeStatus.HOME, HomeReason.VISITORS)


# -- undo -------------------------------------------------------------------


def test_undo_once_and_a_stale_token() -> None:
    h = make(home=())
    first = h.set_visitors(T0, True)
    second = h.set_person(T0 + 10, "alex", Status.HOME)
    assert second == first + 1
    assert h.undo(T0 + 20, first) is False
    assert h.undo(T0 + 20, second) is True
    v = h.step(T0 + 20)
    assert v.visitors is True
    assert next(p for p in v.people if p.id == "alex").status is Status.AWAY
    assert h.undo(T0 + 30, second) is False


def test_undo_restores_the_check_of_leave() -> None:
    h = make()
    h.leave(T0, "away")
    token = h.we_are_here(T0 + 10)
    h.undo(T0 + 20, token)
    assert home_of(h, T0 + 20) == (HomeStatus.AWAY, HomeReason.LEFT)
    assert h.next_change() == T0 + LEAVE_CHECK_S


# -- home since -------------------------------------------------------------


def test_home_since_is_when_status_or_perhaps_empty_changed() -> None:
    h = make(home=("alex", "sam"))
    assert h.step(T0).home.since == 0.0
    h.set_home(T0, "alex", False)
    v = h.step(T0 + AWAY_AFTER).home
    assert (v.status, v.perhaps_empty, v.since) == (
        HomeStatus.HOME,
        True,
        T0 + AWAY_AFTER,
    )
    h.leave(T0 + 1000, "away")
    assert h.step(T0 + 1000).home.since == T0 + 1000


# -- setup ------------------------------------------------------------------


def test_update_keeps_the_state_of_people_who_stay() -> None:
    h = make(home=("alex",))
    h.set_person(T0, "robin", Status.HOME)
    h.set_home(T0 + 10, "alex", False)
    h.update((PersonConfig("alex"), PersonConfig("kim")), 60.0, T0 + 20)
    v = h.step(T0 + 80)
    assert [p.id for p in v.people] == ["alex", "kim"]
    # Alex's new waiting time of 60 s counts from when the signal turned.
    assert v.people[0].status is Status.AWAY
    assert v.people[1].status is None
    assert "robin" not in h.saved()["by_hand"]


# -- saving and restart -----------------------------------------------------


def _left_and_checked() -> dict:
    h = make()
    h.set_visitors(1.0, True)
    h.set_visitors(2.0, False)
    h.set_person(3.0, "robin", Status.AWAY)
    h.leave(T0, "away")
    everybody_leaves(h, T0 + 10, who=("alex", "sam"))
    h.step(T0 + LEAVE_CHECK_S)
    return json.loads(json.dumps(h.saved()))


def test_restart_with_a_fresh_snapshot() -> None:
    saved = _left_and_checked()
    started = T0 + LEAVE_CHECK_S + 60
    h = Household(PEOPLE, AWAY_AFTER, started, saved)
    v = h.step(started)
    assert (v.home.status, v.home.reason, v.home.since) == (
        HomeStatus.AWAY,
        HomeReason.LEFT,
        T0,
    )
    alex = next(p for p in v.people if p.id == "alex")
    assert alex.status is Status.HOME  # kept during the start wait
    robin = next(p for p in v.people if p.id == "robin")
    assert robin.reason is PersonReason.BY_HAND


def test_restart_with_an_old_snapshot_keeps_only_what_was_set_by_hand() -> None:
    saved = _left_and_checked()
    started = T0 + SAVED_PEOPLE_MAX_AGE_S + LEAVE_CHECK_S
    h = Household(PEOPLE, AWAY_AFTER, started, saved)
    v = h.step(started)
    assert (v.home.status, v.home.reason, v.home.since) == (
        HomeStatus.AWAY,
        HomeReason.LEFT,
        started,
    )
    assert next(p for p in v.people if p.id == "alex").status is None
    assert next(p for p in v.people if p.id == "robin").reason is PersonReason.BY_HAND
    # Gone is kept: Alex coming home ends it.
    h.set_home(started + 10, "alex", True)
    assert home_of(h, started + 10) == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_restart_check_fell_due_during_the_downtime_waits_for_signals() -> None:
    h = make()
    h.leave(T0, "away")
    saved = json.loads(json.dumps(h.saved()))
    started = T0 + 1000
    h = Household(PEOPLE, AWAY_AFTER, started, saved)
    # No signal yet: the check waits.
    assert home_of(h, started) == (HomeStatus.AWAY, HomeReason.LEFT)
    assert h.next_change() == started + START_WAIT_S
    h.set_home(started + 5, "alex", False)
    h.set_home(started + 5, "sam", False)
    assert home_of(h, started + 5) == (HomeStatus.AWAY, HomeReason.LEFT)
    h.set_home(started + 10, "robin", True)
    v = h.step(started + 10).home
    assert (v.reason, v.person) == (HomeReason.STILL_HERE, "robin")


def test_restart_check_runs_at_the_end_of_the_start_wait() -> None:
    h = make()
    h.leave(T0, "away")
    saved = json.loads(json.dumps(h.saved()))
    started = T0 + 1000
    h = Household(PEOPLE, AWAY_AFTER, started, saved)
    h.set_home(started + 5, "alex", False)
    h.step(started + 5)
    # Robin's and Sam's signals never come: they count as nobody.
    assert home_of(h, started + START_WAIT_S) == (HomeStatus.AWAY, HomeReason.LEFT)
    # Only Alex's own waiting time is left.
    assert h.next_change() == started + 5 + AWAY_AFTER


@pytest.mark.parametrize(
    "saved",
    [
        None,
        [],
        {"saved_at": "x", "home": {"status": "moon"}, "by_hand": {"alex": 3}},
        {"home": {"status": "away", "reason": "left", "check_at": "soon"}},
        {"home": {"status": "away", "reason": "left", "gone": "alex"}},
        {"visitors": "yes", "still_here": 4, "by_hand": []},
        {"saved_at": 0, "shown": {"status": "moon", "perhaps_empty": True}},
        {"saved_at": 0, "people": {"alex": "home"}, "shown": []},
    ],
)
def test_broken_snapshot_is_ignored(saved) -> None:
    h = Household(PEOPLE, AWAY_AFTER, 0.0, saved)
    v = h.step(1.0)
    assert (v.home.status, v.home.reason, v.visitors) == (
        None,
        HomeReason.NO_DATA,
        False,
    )


def test_saved_round_trip() -> None:
    saved = _left_and_checked()
    h = Household(PEOPLE, AWAY_AFTER, T0 + LEAVE_CHECK_S, saved)
    assert json.loads(json.dumps(h.saved())) == saved
