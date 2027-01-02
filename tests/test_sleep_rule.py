"""The sleep rule (ADR-0014, docs/sleep.md), with invented scenes.

Alex sleeps in the bed of the study's guest room; Robin is the second person.
Every scene is built here, nothing comes from a home.
"""

from __future__ import annotations

from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from custom_components.silly_walks.sleep.rule import (
    Inputs,
    SleepReason,
    SleepRule,
    SleepTimes,
)

ZONE = ZoneInfo("Europe/Zurich")
MIN = timedelta(minutes=1)


def at(day: int, hour: int, minute: int = 0, month: int = 1) -> datetime:
    return datetime(2027, month, day, hour, minute, tzinfo=ZONE)


def inputs(
    home: bool | None = True,
    bed: bool | None = True,
    signs: tuple[bool | None, ...] = (True,),
    against: tuple[bool | None, ...] = (False,),
) -> Inputs:
    return Inputs(home, bed, signs, against)


def fresh(now: datetime | None = None, saved=None) -> SleepRule:
    return SleepRule(SleepTimes(), saved, now=now or at(10, 19))


def asleep_at_22(rule: SleepRule | None = None) -> SleepRule:
    """Alex in bed with the phone charging from 22:00; asleep at 22:05."""
    rule = rule or fresh()
    rule.set(at(10, 22), inputs())
    assert rule.step(at(10, 22, 5)).asleep
    return rule


# ---- falling asleep --------------------------------------------------------


def test_falls_asleep_when_all_hold() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs())
    assert not rule.step(at(10, 22, 4)).asleep
    view = rule.step(at(10, 22, 5))
    assert view.asleep
    assert view.reason is SleepReason.SIGNS
    assert view.since == at(10, 22, 5)
    assert view.bed is True
    assert (view.signs_on, view.signs, view.against_on) == (1, 1, 0)


def test_nothing_before_any_input() -> None:
    view = fresh().step(at(10, 23))
    assert not view.asleep
    assert view.reason is SleepReason.NONE
    assert view.since is None


def test_each_missing_condition_blocks() -> None:
    cases = {
        "day": (at(10, 14), inputs()),
        "not home": (at(10, 22), inputs(home=False)),
        "no bed": (at(10, 22), inputs(bed=False)),
        "no sign": (at(10, 22), inputs(signs=(False,))),
        "no sign configured": (at(10, 22), inputs(signs=())),
        "against": (at(10, 22), inputs(against=(True,))),
    }
    for name, (start, given) in cases.items():
        rule = fresh(start - MIN)
        rule.set(start, given)
        assert not rule.step(start + 20 * MIN).asleep, name


def test_bed_must_be_occupied_for_five_minutes() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs(bed=False))
    rule.set(at(10, 22, 10), inputs())
    assert not rule.step(at(10, 22, 14)).asleep
    assert rule.step(at(10, 22, 15)).asleep


def test_a_flickering_bed_still_counts() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs())
    rule.set(at(10, 22, 3), inputs(bed=False))
    rule.set(at(10, 22, 6), inputs())
    view = rule.step(at(10, 22, 6))
    assert view.asleep  # occupied since 22:00, the gap was only 3 minutes


def test_a_bed_off_for_the_gap_is_empty_and_restarts() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs(signs=(False,)))
    rule.set(at(10, 22, 2), inputs(bed=False, signs=(False,)))
    assert rule.step(at(10, 22, 11)).bed is True
    assert rule.step(at(10, 22, 12)).bed is False
    rule.set(at(10, 22, 13), inputs())
    assert not rule.step(at(10, 22, 17)).asleep
    assert rule.step(at(10, 22, 18)).asleep


def test_unknown_bed_starts_nothing_and_restarts_the_count() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs())
    rule.set(at(10, 22, 3), inputs(bed=None))
    assert rule.step(at(10, 22, 4)).bed is None
    rule.set(at(10, 22, 4), inputs())
    assert not rule.step(at(10, 22, 8)).asleep
    assert rule.step(at(10, 22, 9)).asleep


def test_unknown_home_sign_and_against() -> None:
    assert not _after_setting(inputs(home=None)).asleep
    assert not _after_setting(inputs(signs=(None,))).asleep
    # an unknown against speaks against nothing
    assert _after_setting(inputs(against=(None,))).asleep


def _after_setting(given: Inputs):
    rule = fresh()
    rule.set(at(10, 22), given)
    return rule.step(at(10, 22, 6))


def test_two_signs_any_one_counts() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs(signs=(False, True)))
    assert rule.step(at(10, 22, 5)).asleep


def test_invalid_times_are_replaced_by_the_defaults() -> None:
    bad = SleepTimes(night_end=time(5, 0))  # before the earliest wake-up time
    assert not bad.valid()
    assert SleepTimes().valid()
    rule = SleepRule(bad, now=at(10, 19))
    rule.set(at(10, 22), inputs())
    assert rule.step(at(10, 22, 5)).asleep
    rule.set(at(11, 7), inputs(signs=(False,)))
    assert rule.step(at(11, 7, 2)).reason is SleepReason.SIGNS_OFF


# ---- the first 45 minutes ---------------------------------------------------


def test_a_short_walk_to_the_bathroom_changes_nothing() -> None:
    rule = asleep_at_22()
    rule.set(at(10, 22, 20), inputs(signs=(False,)))
    rule.set(at(10, 22, 21), inputs())
    assert rule.step(at(10, 22, 30)).asleep


def test_up_again_within_45_minutes_and_asleep_again_later() -> None:
    rule = asleep_at_22()
    rule.set(at(10, 22, 20), inputs(signs=(False,)))
    view = rule.step(at(10, 22, 22))
    assert not view.asleep
    assert view.reason is SleepReason.GOT_UP
    assert not rule.step(at(10, 22, 40)).asleep
    # the bed was occupied all along, so the sign alone puts Alex back to sleep
    rule.set(at(10, 23), inputs())
    view = rule.step(at(10, 23))
    assert view.asleep
    assert view.since == at(10, 23)


def test_against_in_the_first_45_minutes_gets_up() -> None:
    rule = asleep_at_22()
    rule.set(at(10, 22, 10), inputs(against=(True,)))
    assert rule.step(at(10, 22, 11)).asleep
    assert rule.step(at(10, 22, 12)).reason is SleepReason.GOT_UP


def test_after_45_minutes_nothing_wakes_before_the_earliest_wake() -> None:
    rule = asleep_at_22()
    rule.set(at(10, 23), inputs(signs=(False,), against=(True,)))
    assert rule.step(at(10, 23, 30)).asleep
    rule.set(at(11, 3), inputs(bed=False, signs=(False,), against=(True,)))
    assert rule.step(at(11, 5, 29)).asleep


# ---- the morning -----------------------------------------------------------


def test_morning_signs_off() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    assert rule.step(at(11, 6, 1)).asleep
    view = rule.step(at(11, 6, 2))
    assert not view.asleep
    assert view.reason is SleepReason.SIGNS_OFF
    assert view.since == at(11, 6, 2)


def test_morning_bed_empty_for_30_minutes_after_the_gap() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(bed=False))
    assert rule.step(at(11, 6, 39)).asleep
    view = rule.step(at(11, 6, 40))
    assert view.reason is SleepReason.BED_EMPTY
    assert not view.asleep


def test_morning_against() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 7), inputs(against=(True,)))
    assert rule.step(at(11, 7, 1)).asleep
    assert rule.step(at(11, 7, 2)).reason is SleepReason.AGAINST


def test_signs_off_before_the_earliest_wake_wakes_at_that_time() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 4), inputs(signs=(False,)))
    assert rule.step(at(11, 5, 29)).asleep
    assert rule.step(at(11, 5, 30)).reason is SleepReason.SIGNS_OFF


def test_signs_off_needs_a_sign_seen_during_this_sleep() -> None:
    rule = fresh()
    rule.force(at(10, 22), True)
    rule.set(at(10, 22, 1), inputs(signs=(False,)))
    assert rule.step(at(11, 6, 30)).asleep
    rule.set(at(11, 6, 31), inputs(signs=(True,)))
    rule.set(at(11, 6, 40), inputs(signs=(False,)))
    assert rule.step(at(11, 6, 42)).reason is SleepReason.SIGNS_OFF


def test_two_signs_of_which_one_stays_on() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs(signs=(True, True)))
    assert rule.step(at(10, 22, 5)).asleep
    rule.set(at(11, 6), inputs(signs=(False, True)))
    assert rule.step(at(11, 9)).asleep
    assert rule.step(at(11, 9)).signs_on == 1


def test_one_unknown_sign_is_not_every_sign_off() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False, None)))
    assert rule.step(at(11, 7)).asleep


def test_no_second_sleep_after_waking() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    assert not rule.step(at(11, 6, 2)).asleep
    # back in bed, the phone charging, still inside the night window
    rule.set(at(11, 6, 10), inputs())
    assert not rule.step(at(11, 6, 30)).asleep
    assert not rule.step(at(11, 7, 30)).asleep
    # the next night starts again
    rule.set(at(11, 21), inputs())
    assert rule.step(at(11, 21, 5)).asleep


def test_got_up_does_not_count_as_woken() -> None:
    rule = asleep_at_22()
    rule.set(at(10, 22, 20), inputs(signs=(False,)))
    assert not rule.step(at(10, 22, 22)).asleep
    rule.set(at(10, 22, 30), inputs())
    assert rule.step(at(10, 22, 35)).asleep


# ---- leaving, latest, by hand -----------------------------------------------


def test_leaving_home_wakes_at_once_at_night() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 1), inputs(home=False))
    view = rule.step(at(11, 1))
    assert not view.asleep
    assert view.reason is SleepReason.LEFT


def test_unknown_home_wakes_nobody() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 1), inputs(home=None))
    assert rule.step(at(11, 2)).asleep


def test_the_latest_time_wakes_everybody() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 11), inputs())
    assert rule.step(at(11, 11, 59)).asleep
    view = rule.step(at(11, 12))
    assert not view.asleep
    assert view.reason is SleepReason.LATEST
    rule.set(at(11, 12, 5), inputs())
    assert not rule.step(at(11, 12, 30)).asleep


def test_latest_after_a_sleep_that_began_after_midnight() -> None:
    rule = fresh()
    rule.set(at(11, 1), inputs())
    assert rule.step(at(11, 1, 5)).asleep
    assert rule.step(at(11, 11, 59)).asleep
    assert rule.step(at(11, 12)).reason is SleepReason.LATEST


def test_by_hand_asleep_is_confirmed() -> None:
    rule = fresh()
    rule.set(at(10, 21), inputs(bed=False, signs=(False,)))
    rule.force(at(10, 21, 30), True)
    view = rule.step(at(10, 21, 31))
    assert view.asleep
    assert view.reason is SleepReason.BY_HAND
    assert rule.step(at(10, 22)).asleep  # rule 3 does not apply


def test_by_hand_asleep_still_ends_by_leaving() -> None:
    rule = fresh()
    rule.force(at(10, 21), True)
    rule.set(at(10, 21, 5), inputs(home=False))
    assert rule.step(at(10, 21, 5)).reason is SleepReason.LEFT


def test_by_hand_awake_is_held_until_a_condition_is_missing() -> None:
    rule = asleep_at_22()
    rule.force(at(10, 23), False)
    view = rule.step(at(10, 23, 1))
    assert not view.asleep
    assert view.reason is SleepReason.BY_HAND
    # everything still holds, so the person stays awake
    assert not rule.step(at(10, 23, 30)).asleep
    # the phone leaves the charger once; later it is back
    rule.set(at(10, 23, 40), inputs(signs=(False,)))
    assert not rule.step(at(10, 23, 45)).asleep
    rule.set(at(10, 23, 50), inputs())
    assert rule.step(at(10, 23, 50)).asleep


def test_by_hand_awake_in_the_morning_counts_as_woken() -> None:
    rule = asleep_at_22()
    rule.force(at(11, 6), False)
    rule.set(at(11, 6, 10), inputs(signs=(False,)))
    rule.set(at(11, 6, 20), inputs())
    assert not rule.step(at(11, 7)).asleep


def test_by_hand_awake_at_night_may_fall_asleep_again() -> None:
    rule = asleep_at_22()
    rule.force(at(10, 23), False)
    rule.set(at(10, 23, 1), inputs(bed=False))
    rule.set(at(10, 23, 20), inputs())
    assert rule.step(at(10, 23, 25)).asleep


# ---- time zone -------------------------------------------------------------


def test_a_night_across_midnight() -> None:
    rule = fresh(at(10, 23, 50))
    rule.set(at(10, 23, 50), inputs())
    assert rule.step(at(10, 23, 55)).asleep
    assert rule.step(at(11, 0, 30)).asleep
    assert rule.step(at(11, 4)).asleep


def test_a_night_across_the_change_to_summer_time() -> None:
    # 2027-03-28 02:00 -> 03:00 in Zurich: the night is an hour shorter.
    rule = fresh(at(27, 21, month=3))
    rule.set(at(27, 22, month=3), inputs())
    assert rule.step(at(27, 22, 5, month=3)).asleep
    rule.set(at(28, 5, 20, month=3), inputs(signs=(False,)))
    # 05:20 is before the earliest wake; it wakes at 05:30 local time
    assert rule.step(at(28, 5, 29, month=3)).asleep
    assert rule.step(at(28, 5, 30, month=3)).reason is SleepReason.SIGNS_OFF


def test_durations_count_real_seconds_over_the_change() -> None:
    rule = fresh(at(27, 21, month=3))
    rule.set(at(27, 23, 50, month=3), inputs())
    # 00:10 in real time is 01:10 wall clock, 20 minutes later; fine either way
    assert rule.step(at(28, 0, 5, month=3)).asleep
    rule.set(at(28, 1, 50, month=3), inputs(bed=False))
    # 01:50 + 10 min gap = 02:00 = 03:00 summer time
    assert rule.step(at(28, 3, 0, month=3)).bed is False


def test_the_change_to_winter_time_keeps_the_real_gap() -> None:
    # 2027-10-31 03:00 -> 02:00 in Zurich.
    start = datetime(2027, 10, 31, 2, 55, tzinfo=ZONE, fold=0)
    later = datetime(2027, 10, 31, 2, 4, tzinfo=ZONE, fold=1)
    rule = SleepRule(SleepTimes(), now=start)
    rule.set(start, inputs(bed=False))
    assert rule.step(later).bed is None  # 10 real minutes have not passed
    assert rule.step(datetime(2027, 10, 31, 2, 5, tzinfo=ZONE, fold=1)).bed is False


# ---- next change -----------------------------------------------------------


def test_next_change_of_a_running_count() -> None:
    rule = fresh()
    rule.set(at(10, 22), inputs())
    assert rule.next_change() == at(10, 22, 5)
    rule.step(at(10, 22, 5))
    assert rule.next_change() == at(10, 22, 5) + timedelta(seconds=2700)


def test_next_change_is_the_next_of_the_four_times() -> None:
    rule = fresh(at(10, 14))
    assert rule.next_change() == at(10, 20)
    assert fresh(at(10, 21)).next_change() == at(11, 5, 30)
    assert fresh(at(11, 9)).next_change() == at(11, 12)


def test_next_change_of_the_signs_off_count() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    assert rule.next_change() == at(11, 6, 2)


def test_next_change_is_a_moment_where_the_step_differs() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    moment = rule.next_change()
    assert moment is not None
    assert rule.step(moment - timedelta(seconds=1)).asleep
    assert not rule.step(moment).asleep


# ---- saved -----------------------------------------------------------------


def test_saved_round_trip() -> None:
    rule = asleep_at_22()
    snapshot = rule.saved()
    back = SleepRule(SleepTimes(), snapshot, now=at(10, 22, 30))
    view = back.step(at(10, 22, 30))
    assert view.asleep
    assert view.reason is SleepReason.SIGNS
    assert view.since == at(10, 22, 5)
    assert back.saved()["confirmed"] is False


def test_saved_is_plain_json() -> None:
    import json

    rule = asleep_at_22()
    rule.force(at(10, 23), False)
    assert json.loads(json.dumps(rule.saved())) == rule.saved()


def test_saved_keeps_woken_and_held_awake() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    rule.step(at(11, 6, 2))
    back = SleepRule(SleepTimes(), rule.saved(), now=at(11, 6, 30))
    back.set(at(11, 6, 30), inputs())
    assert not back.step(at(11, 7)).asleep  # no second sleep after waking


def test_running_counts_start_again_after_a_restart() -> None:
    rule = asleep_at_22()
    rule.set(at(11, 6), inputs(signs=(False,)))
    back = SleepRule(SleepTimes(), rule.saved(), now=at(11, 6, 1))
    back.set(at(11, 6, 1), inputs(signs=(False,)))
    assert back.step(at(11, 6, 2)).asleep
    assert not back.step(at(11, 6, 3)).asleep


def test_a_snapshot_older_than_12_hours_is_ignored() -> None:
    snapshot = asleep_at_22().saved()
    old = SleepRule(SleepTimes(), snapshot, now=at(11, 10, 6))
    assert not old.step(at(11, 10, 6)).asleep
    fine = SleepRule(SleepTimes(), snapshot, now=at(11, 10, 5))
    assert fine.step(at(11, 10, 5)).asleep


def test_broken_saved_input_is_ignored() -> None:
    good = asleep_at_22().saved()
    broken = [
        {},
        {"asleep": "yes"},
        {**good, "since": "yesterday"},
        {**good, "since": None},
        {**good, "reason": "dreaming"},
        {**good, "reason": ["signs"]},
        {**good, "saved_at": "not a time"},
        {**good, "saved_at": "2027-01-10T22:05:00"},  # no zone
        {**good, "saved_at": at(11, 1).isoformat()},  # from the future
        {**good, "woken_at": 5},
        {**good, "held_awake": 1},
        {**good, "confirmed": None},
    ]
    for snapshot in broken:
        rule = SleepRule(SleepTimes(), snapshot, now=at(10, 22, 30))
        view = rule.step(at(10, 22, 30))
        assert not view.asleep, snapshot
        assert view.reason is SleepReason.NONE, snapshot


def _by_hand_in_the_morning(**given) -> SleepRule:
    rule = fresh(at(11, 6))
    rule.set(at(11, 6), inputs(bed=False, signs=(False,), **given))
    rule.force(at(11, 9), True)
    return rule


def test_by_hand_asleep_survives_a_long_empty_bed() -> None:
    rule = _by_hand_in_the_morning()
    assert rule.step(at(11, 9, 1)).asleep
    assert rule.step(at(11, 10)).asleep
    again = fresh(at(11, 10), rule.saved())
    assert again.step(at(11, 10, 1)).asleep
    assert again.step(at(11, 11, 59)).asleep


def test_by_hand_asleep_survives_an_against_already_on() -> None:
    rule = fresh(at(11, 6))
    rule.set(at(11, 6), inputs(bed=False, signs=(False,), against=(True,)))
    rule.force(at(11, 9), True)
    assert rule.step(at(11, 9, 1)).asleep
    assert rule.step(at(11, 10)).asleep
    again = fresh(at(11, 10), rule.saved())
    assert again.step(at(11, 10, 1)).asleep
    # After a restart the same against comes in again: still not a change.
    again.set(at(11, 10, 1), inputs(bed=False, signs=(False,), against=(True,)))
    assert again.step(at(11, 10, 2)).asleep
    assert again.step(at(11, 11, 59)).asleep


def test_by_hand_asleep_ends_at_the_latest_and_on_leaving() -> None:
    rule = _by_hand_in_the_morning()
    assert rule.step(at(11, 11, 59)).asleep
    assert rule.step(at(11, 12)).reason is SleepReason.LATEST
    rule = _by_hand_in_the_morning()
    rule.set(at(11, 10), inputs(home=False, bed=False, signs=(False,)))
    assert rule.step(at(11, 10)).reason is SleepReason.LEFT


def test_by_hand_asleep_still_ends_when_the_bed_is_left_after_the_press() -> None:
    rule = fresh(at(11, 6))
    rule.set(at(11, 6), inputs(bed=True, signs=(False,)))
    rule.force(at(11, 9), True)
    rule.set(at(11, 9, 5), inputs(bed=False, signs=(False,)))
    assert rule.step(at(11, 9, 10)).asleep
    view = rule.step(at(11, 9, 5) + timedelta(seconds=600 + 1800))
    assert view.reason is SleepReason.BED_EMPTY


def test_by_hand_asleep_ends_by_an_against_turned_on_after_the_press() -> None:
    rule = _by_hand_in_the_morning()
    rule.set(at(11, 9, 5), inputs(bed=False, signs=(False,), against=(True,)))
    assert rule.step(at(11, 9, 6)).asleep
    assert rule.step(at(11, 9, 8)).reason is SleepReason.AGAINST


def test_an_old_snapshot_without_the_new_fields_loads() -> None:
    rule = asleep_at_22()
    data = rule.saved()
    del data["bed_seen"], data["against_seen"]
    assert fresh(at(10, 22, 10), data).step(at(10, 22, 11)).asleep
