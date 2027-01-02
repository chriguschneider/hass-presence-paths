"""Rules of the home (ADR-0010), with invented people."""

from __future__ import annotations

from custom_components.silly_walks.household.home import (
    HomeReason,
    HomeStatus,
    computed_home,
)
from custom_components.silly_walks.household.person import (
    PersonConfig,
    PersonReason,
    PersonView,
    Status,
)


def person(pid, status, since=0.0, stay=False):
    reason = PersonReason.NO_DATA if status is None else PersonReason(status.value)
    return (
        PersonConfig(pid, stay),
        PersonView(pid, status, since, reason, None, None),
    )


def test_all_asleep_names_the_last_to_fall_asleep() -> None:
    people = [
        person("alex", Status.ASLEEP, 100),
        person("robin", Status.ASLEEP, 300),
        person("sam", Status.AWAY, 50),
    ]
    assert computed_home(people, False) == (
        HomeStatus.ASLEEP,
        HomeReason.ALL_ASLEEP,
        "robin",
        False,
    )


def test_all_asleep_with_a_visitor_is_still_asleep() -> None:
    people = [person("alex", Status.ASLEEP, 100)]
    assert computed_home(people, True)[:2] == (HomeStatus.ASLEEP, HomeReason.ALL_ASLEEP)


def test_one_awake_is_home_with_the_latest_person() -> None:
    people = [
        person("alex", Status.ASLEEP, 50),
        person("robin", Status.HOME, 100),
        person("sam", Status.HOME, 200),
    ]
    assert computed_home(people, False) == (
        HomeStatus.HOME,
        HomeReason.SOMEBODY,
        "sam",
        False,
    )


def test_prefers_people_who_cannot_stay_behind() -> None:
    people = [
        person("alex", Status.HOME, 100),
        person("robin", Status.HOME, 500, stay=True),
    ]
    assert computed_home(people, False)[2] == "alex"


def test_only_stay_behind_signals_is_home_with_a_note() -> None:
    people = [person("alex", Status.HOME, 1, stay=True), person("sam", Status.AWAY)]
    assert computed_home(people, False) == (
        HomeStatus.HOME,
        HomeReason.PERHAPS_EMPTY,
        None,
        True,
    )


def test_stay_behind_plus_visitor_has_no_note() -> None:
    people = [person("alex", Status.HOME, 1, stay=True)]
    assert computed_home(people, True) == (
        HomeStatus.HOME,
        HomeReason.VISITORS,
        None,
        False,
    )


def test_visitors_alone() -> None:
    people = [person("alex", Status.AWAY)]
    assert computed_home(people, True)[:2] == (HomeStatus.HOME, HomeReason.VISITORS)


def test_visitors_with_unknown_person_is_home() -> None:
    assert computed_home([person("alex", None)], True)[0] is HomeStatus.HOME


def test_one_unknown_and_nobody_home_is_unknown_not_away() -> None:
    people = [person("alex", None), person("robin", Status.AWAY)]
    assert computed_home(people, False) == (None, HomeReason.NO_DATA, None, False)


def test_one_unknown_and_one_home_is_home() -> None:
    people = [person("alex", None), person("robin", Status.HOME)]
    assert computed_home(people, False)[:2] == (HomeStatus.HOME, HomeReason.SOMEBODY)


def test_one_unknown_and_one_asleep_is_asleep() -> None:
    people = [person("alex", None), person("robin", Status.ASLEEP)]
    assert computed_home(people, False)[0] is HomeStatus.ASLEEP


def test_no_people_is_unknown() -> None:
    assert computed_home([], False) == (None, HomeReason.NO_DATA, None, False)


def test_everybody_away_is_away() -> None:
    people = [person("alex", Status.AWAY), person("robin", Status.AWAY)]
    assert computed_home(people, False) == (
        HomeStatus.AWAY,
        HomeReason.NOBODY,
        None,
        False,
    )
