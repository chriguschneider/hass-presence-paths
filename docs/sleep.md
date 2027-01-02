# How sleep is recognised by signs

The specification of `sleep/`. ADR-0014 says why it is built this way; this page
says exactly what it does. Code and this page change together.

`sleep/` has no Home Assistant, no clock and no import of `engine/` or
`household/` (ADR-0003, ADR-0014). `now` is an aware `datetime` in the home's time
zone, passed in by the caller. Durations are real seconds (also across a change
of daylight saving time); times of day are wall-clock time. `None` always means
*unknown*. The values come from ADR-0014.

| Name | Default | Where |
|---|---|---|
| `night_start` | 20:00 | `SleepTimes` |
| `night_end` | 08:00 | `SleepTimes` |
| `earliest_wake` | 05:30 | `SleepTimes` |
| `latest_wake` | 12:00 | `SleepTimes` |
| `BED_ON_S` | 300 s | `rule.py` |
| `BED_GAP_S` | 600 s | `rule.py` |
| `SIGNS_GONE_S` | 120 s | `rule.py` |
| `AGAINST_S` | 120 s | `rule.py` |
| `BED_GONE_S` | 1800 s | `rule.py` |
| `CONFIRM_S` | 2700 s | `rule.py` |
| `SAVED_MAX_AGE_S` | 12 h | `rule.py` |

`SleepTimes.valid()` is `earliest_wake < night_end <= latest_wake < night_start`.
An invalid set is replaced by the defaults.

## 1. Inputs

`Inputs(at_home, bed, signs, against)`: `at_home` and `bed` are `True`, `False` or
`None`; `signs` and `against` are tuples of them. The caller passes them with
`set(now, inputs)` whenever one changes.

Words used below:

- *Night window*: `night_start` to `night_end` (it spans midnight).
- *Morning*: `earliest_wake` to `night_start`.
- *This night* began at the last `night_start`.

### The bed is held

- `True`: occupied at once.
- `False`: it counts as empty only after it was off for `BED_GAP_S` without a
  break. Until then it stays occupied if it was, and unknown if it was not.
- `None`: neither occupied nor empty, and both counts start again.

### Running counts

Each count starts when its condition begins and starts again when it breaks:

- *every sign `False`*: needs at least one sign; one unknown sign means not every
  sign is `False`;
- *an against `True`*: any one; an unknown against is not `True`;
- *the bed occupied* (since when it became occupied, flickers included) and *the
  bed off* (the gap).

After a restart the counts are empty and start with the next `set`.

## 2. Falls asleep

When awake and all of these hold (reason `signs`):

1. `now` is in the night window;
2. nobody was *woken* since this night began;
3. not *held awake* by hand (section 5);
4. `at_home` is `True`;
5. the held bed has been occupied for `BED_ON_S`;
6. at least one sign is `True` (without a sign nobody falls asleep);
7. no against is `True`. An unknown against does not stop it.

`since` is the `now` of the step that notices it. A sign was seen.

## 3. While asleep

The first that fits wakes, at most one per step:

1. `at_home` is `False`: at once (`left`). Not counted as woken. `None` ends
   nothing.
2. A `latest_wake` moment lies after `since` and is not after `now` (`latest`).
   Counts as woken.
3. Before `since + CONFIRM_S`, outside the morning and not confirmed by hand:
   every sign `False` for `SIGNS_GONE_S`, or an against `True` for `AGAINST_S`
   (`got_up`). Not counted as woken: the person may fall asleep again, at once if
   everything holds again.
4. In the morning:
   - every sign `False` for `SIGNS_GONE_S`, only if a sign was on at some time
     during this sleep (`signs_off`);
   - or the held bed empty for `BED_GONE_S`, counted from when it became empty,
     that is `BED_GAP_S` after it went off (`bed_empty`);
   - or an against `True` for `AGAINST_S` (`against`).

   After a sleep set by hand, `bed_empty` and `against` count only for something
   after the press: the bed was occupied and then left, an against turned on
   (`signs_off` already needs a sign seen). Nothing is then undone by a bed that
   was empty, or an against that was on, already at the press.

   Counts as woken.

Otherwise nothing wakes. Before the earliest wake-up time only rules 1 to 3 can.

## 4. The view

`step(now)` returns `SleepView(asleep, since, reason, bed, signs_on, signs,
against_on)`. `since` changes only when `asleep` changes; `reason` is `none` until
the first sleep. `bed` is the held bed. The counts of signs are those of the last
`set`.

## 5. By hand

`force(now, True)`: asleep at once (reason `by_hand`), *confirmed* (rule 3 does
not apply), a sign not yet seen, no occupied bed and no against turned on since
the press (a bed occupied at the press counts as seen), and not held awake.

`force(now, False)`: awake (reason `by_hand` if it was asleep), and *held awake*
until the conditions to fall asleep (bed for `BED_ON_S`, a sign, no against) were
once not all met, at the time of the call or later. In the morning it also counts
as woken.

## 6. `next_change()`

The earliest moment after the last `now` at which a step without new input can
differ: the end of each running count (sign gone, against, bed occupied, bed gap,
bed gone), `since + CONFIRM_S` while asleep and not confirmed, the next
`latest_wake` after `since` while asleep, and the next of the four times of day.
`None` only if nothing lies ahead.

## 7. Saved

`saved()` is JSON: `asleep`, `since`, `reason`, `confirmed`, `sign_seen`,
`woken_at`, `held_awake`, `saved_at` (times as ISO strings with their offset). Give
it back as `saved` to `SleepRule`. It is ignored, as a whole, when it is older than
`SAVED_MAX_AGE_S`, dated in the future, or broken in any field. The running counts
are not saved.

## 8. In Home Assistant

`household_runtime.py` runs one rule per person whose sleep is known by signs; its
`asleep` is the person's sleep signal for the household (`Household.set_sleep`). A
person with *an entity* gets that entity's state, one with *not at all* gets
`None`.

- **Inputs.** Bed, signs and against: `on` is `True`, `off` is `False`, anything
  else `None`. `at_home` comes from the person's shown status: *away* is `False`,
  *home* (also while leaving) and *asleep* are `True`, unknown is `None`. Nothing
  else reads the person's own *asleep*.
- **The step.** The household steps, the rules get their inputs from that view and
  step, the household steps again at the same time with their result. The one
  timer is the earliest of the household's and every rule's `next_change()`.
  `now` is the local time of the home.
- **By hand.** Setting a person *asleep* or *home* calls `force(True)` or
  `force(False)`. Setting them *away* gives the rule `at_home` `False` before the
  press, so that its reaction does not end the status set by hand. Undo restores
  the rule as it was before the press. What is pressed for the home does not touch
  the rules.
- **Saved.** The rules' `saved()` are stored with the household under `sleep`, by
  person.
- **A changed setup** applies in place: a new rule starts with nothing saved, a
  rule whose bed, signs, against or times changed keeps its saved state and reads
  its inputs again, one that is no longer needed is dropped.
