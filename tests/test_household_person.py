"""Rules of one person (ADR-0010), with invented people."""

from __future__ import annotations

from custom_components.silly_walks.household.person import (
    START_WAIT_S,
    Person,
    PersonConfig,
    PersonReason,
    Status,
)

AWAY_AFTER = 300.0


def make(saved=None, started=0.0) -> Person:
    return Person(PersonConfig("alex"), AWAY_AFTER, started, saved)


def test_home_at_once() -> None:
    p = make()
    p.set_home(100, True)
    v = p.step(100)
    assert (v.status, v.reason, v.since, v.at_home) == (
        Status.HOME,
        PersonReason.HOME,
        100,
        True,
    )


def test_away_only_after_full_time_and_since_is_signal_turn() -> None:
    p = make()
    p.set_home(0, True)
    p.step(0)
    p.set_home(1000, False)
    v = p.step(1000 + AWAY_AFTER - 1)
    assert (v.status, v.reason, v.since) == (Status.HOME, PersonReason.LEAVING, 0)
    assert p.next_change() == 1000 + AWAY_AFTER
    v = p.step(1000 + AWAY_AFTER)
    assert (v.status, v.reason, v.since) == (Status.AWAY, PersonReason.AWAY, 1000)
    assert p.next_change() is None


def test_return_restarts_the_count() -> None:
    p = make()
    p.set_home(0, True)
    p.set_home(100, False)
    p.set_home(200, True)
    p.set_home(250, False)
    assert p.step(100 + AWAY_AFTER).status is Status.HOME
    assert p.step(250 + AWAY_AFTER).status is Status.AWAY


def test_unusable_signal_restarts_the_count() -> None:
    p = make()
    p.set_home(0, True)
    p.set_home(100, False)
    p.set_home(200, None)
    assert p.step(210).status is None
    p.set_home(250, False)
    v = p.step(250 + AWAY_AFTER - 1)
    assert (v.status, v.reason) == (Status.HOME, PersonReason.LEAVING)
    assert p.step(250 + AWAY_AFTER).status is Status.AWAY


def test_never_known_then_false_is_away_at_once() -> None:
    p = make(started=0)
    p.set_home(500, False)
    v = p.step(500)
    assert (v.status, v.reason, v.since) == (Status.AWAY, PersonReason.AWAY, 500)


def test_away_before_unknown_stays_away_at_once() -> None:
    p = make()
    p.set_home(0, True)
    p.set_home(10, False)
    p.set_home(10 + AWAY_AFTER + 50, None)  # away was reached before this
    p.set_home(1000, False)
    assert p.step(1000).status is Status.AWAY


def test_home_before_unknown_is_leaving_again() -> None:
    p = make()
    p.set_home(0, True)
    p.set_home(10, None)
    p.set_home(20, False)
    v = p.step(20)
    assert (v.status, v.reason) == (Status.HOME, PersonReason.LEAVING)
    assert p.step(20 + AWAY_AFTER).status is Status.AWAY


def test_unknown() -> None:
    p = make(started=0)
    v = p.step(START_WAIT_S + 1)
    assert (v.status, v.reason, v.at_home) == (None, PersonReason.NO_DATA, None)
    p.set_home(200, True)
    p.set_home(210, None)
    assert p.step(211).status is None


def test_saved_status_kept_for_first_90_s_only() -> None:
    saved = {"status": "home", "since": 5.0}
    p = make(saved, started=1000)
    v = p.step(1000 + START_WAIT_S - 1)
    assert (v.status, v.since, v.reason) == (Status.HOME, 5.0, PersonReason.HOME)
    assert p.next_change() == 1000 + START_WAIT_S
    assert p.step(1000 + START_WAIT_S).status is None

    p = make(saved, started=1000)
    p.set_home(1010, None)
    assert p.step(1020).status is Status.HOME
    assert p.step(1000 + START_WAIT_S + 1).status is None


def test_saved_status_yields_to_a_real_signal() -> None:
    p = make({"status": "home", "since": 5.0}, started=1000)
    p.set_home(1010, False)
    v = p.step(1010)
    assert (v.status, v.reason) == (Status.HOME, PersonReason.LEAVING)
    assert v.since == 5.0


def test_saved_away_then_false_is_away_at_once() -> None:
    p = make({"status": "away", "since": 5.0}, started=1000)
    p.set_home(1010, False)
    assert p.step(1010).status is Status.AWAY


def test_asleep_only_at_home() -> None:
    p = make()
    p.set_sleep(0, True)
    assert p.step(0).status is None
    p.set_home(1, True)
    v = p.step(1)
    assert (v.status, v.reason, v.sleeping) == (
        Status.ASLEEP,
        PersonReason.ASLEEP,
        True,
    )
    p.set_sleep(2, None)
    assert p.step(2).status is Status.HOME
    p.set_sleep(3, False)
    assert p.step(3).status is Status.HOME
    p.set_sleep(4, True)
    assert p.step(4).status is Status.ASLEEP
    assert p.step(4).since == 4


def test_not_asleep_while_leaving_or_away() -> None:
    p = make()
    p.set_home(0, True)
    p.set_sleep(0, True)
    assert p.step(0).status is Status.ASLEEP
    p.set_home(10, False)
    v = p.step(11)
    assert (v.status, v.reason) == (Status.HOME, PersonReason.LEAVING)
    assert p.step(10 + AWAY_AFTER).status is Status.AWAY


def test_since_changes_only_with_status() -> None:
    p = make()
    p.set_home(10, True)
    assert p.step(10).since == 10
    assert p.step(500).since == 10
    p.set_home(600, True)
    assert p.step(700).since == 10


def test_saved_round_trip() -> None:
    p = make()
    p.set_home(10, True)
    p.set_sleep(10, True)
    p.step(20)
    data = p.saved()
    assert data == {"status": "asleep", "since": 20}
    q = make(data, started=1000)
    v = q.step(1001)
    assert (v.status, v.since) == (Status.ASLEEP, 20)
    assert q.saved() == data


def test_broken_saved_is_ignored() -> None:
    for broken in (
        None,
        "x",
        [],
        {},
        {"status": "dancing", "since": 1},
        {"status": "home", "since": "yesterday"},
        {"status": "home", "since": True},
    ):
        p = make(broken, started=0)  # type: ignore[arg-type]
        assert p.step(10).status is None
        assert p.saved() == {}
