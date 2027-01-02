# How the household decides

The specification of `household/`. ADR-0010 says why it is built this way; this
page says exactly what it does. Code and this page change together.

`household/` has no Home Assistant, no clock and no import of `engine/`
(ADR-0003, ADR-0010). Times are seconds passed in by the caller, and `None`
always means *unknown*. The defaults below come from ADR-0010 (5 minutes, 90 s)
and from the owner's decision in #279 (12 hours).

| Name | Default | Where |
|---|---|---|
| `away_after_s` | 300 s, an option of the home | `Person`, `Household` |
| `START_WAIT_S` | 90 s | `person.py` |
| `LEAVE_CHECK_S` | 300 s | `household.py` |
| `SAVED_PEOPLE_MAX_AGE_S` | 12 h | `household.py` |

## 1. A person (`person.py`)

A person has one signal *at home* (`True`, `False`, `None`) and optionally one
*sleeping* signal. The result is *home*, *asleep*, *away* or unknown, with a
reason.

1. `at_home` `True`: *home* at once (reason `home`).
2. `False` after *home* or *asleep*: stays *home* (reason `leaving`) until
   `False` has held for `away_after_s` without a break, then *away*. The `since`
   of *away* is when the signal turned `False`. A `True` or `None` in between
   restarts the count.
3. `False` with no usable status before (never known): *away* at once. If the
   last usable status before an unknown stretch was *home*, rule 2 applies.
4. `None`: unknown (`no_data`). Until `started + START_WAIT_S` a saved status is
   kept while the signal is `None` or was not set yet.
5. `sleeping` `True` and *home* (not while `leaving`): *asleep*. Until
   `started + START_WAIT_S` a saved *asleep* also stays while `at_home` is
   `True` and the person has a sleep signal that is `None` or was not set yet;
   a person without a sleep signal (`set_sleep(..., has_signal=False)`) is not
   kept.
6. `since` changes only when the status changes.

`next_change()` is the end of a running `away_after_s`, or of the start wait.

## 2. The home, computed (`home.py`)

*Present* means *home* or *asleep*. The first rule that fits:

1. At least one person present and all present asleep: *asleep*,
   `all_asleep`, `person` the one with the latest `since`. Visitors do not count.
2. A person present or visitors: *home*. `perhaps_empty` when there are no
   visitors and every present person's signal can stay behind; the reason is
   then `perhaps_empty`. Otherwise `somebody`, with `person` the present person
   with the latest `since`, preferring those whose signal cannot stay behind;
   with only visitors as a sure sign: `visitors`.
3. Any person unknown, or no person at all: unknown (`no_data`). Never *away*.
4. Else *away*, `nobody`.

## 3. The household (`household.py`)

`Household` holds all people and the home. The caller sets the signals
(`set_home`, `set_sleep`; an unknown person id is ignored), presses, and runs
`step(t)`, which returns the home, every person in the order of the setup, and
the visitors. `next_change()` is the earliest time at which a step without new
input gives a different result: a person's `next_change()`, the check of
*We are leaving*, or, while the check waits after a start, the end of the start
wait.

`update(people, away_after_s, t)` changes the setup in place. People who stay
keep their signals, their status and what was set by hand; new people start
unknown; what belonged to a removed person is forgotten.

### Shown and computed

The **computed** status of a person is section 1. The **shown** status is the
one set by hand, if any, else the computed one. The home rules of section 2 see
the shown status. A person set by hand has the reason `by_hand`; their `since`
is when the shown status became the one set by hand.

`HomeView.since` is when the status or `perhaps_empty` of the home last changed.
A press that changes them gives the time of the press.

### Presses

Every press returns a token, an integer counting up. Each press first brings the
household up to its time, then applies itself.

### A person set by hand

`set_person(t, id, status)`, reason `by_hand`. It holds until the computed status
of that person differs from what it was when set. A change to or from unknown is
none: set while unknown, the first known computed status becomes the one to
compare with. An unknown person id raises `KeyError`.

### The home set by hand

What is set by hand holds its status over the computed one. `person` is then
empty and `perhaps_empty` false.

| Press | Status, reason | Ends when |
|---|---|---|
| `leave(mode="away")` | *away*, `left` | the check finds somebody; or somebody comes home; or visitors are switched on; or `we_are_here`, `set_status`, `undo` |
| `leave(mode="holidays")` | *holidays*, `holidays` | the check finds somebody; or somebody comes home; or `we_are_here`, `set_status`, `set_holidays(False)`, `undo` |
| `set_status(holidays)` or `set_holidays(True)` | *holidays*, `holidays` | somebody comes home, or as above (no check) |
| `set_status(away)` | *away*, `by_hand` | somebody comes home, or visitors are switched on |
| `set_status(home)` or `(asleep)` | that, `by_hand` | the shown status of any person changes between home, asleep and away, or visitors are switched |

Every press that sets the home replaces what was set before. *Switched* means
the value changes; switching the visitors to what they are is no switch.
For *home* and *asleep* by hand, a change to or from unknown is none, as for a
person.

**What `leave` means:** whoever presses is the last to go. Nobody is asked who
stays: who leaves somebody at home does not press.

### The check of *We are leaving*

At press + `LEAVE_CHECK_S` the home looks at the signals of that moment, not at
the waiting time of each person. Somebody counts as **there** when the visitors
are on, or a person whose signal **cannot stay behind** is there:

- *There* means: their signal says at home at that moment (`at_home` `True`,
  not the held status); for a person set by hand, the status set by hand counts
  instead of the signal (*home* or *asleep* is there).
- Signals that can stay behind never count at the check. An unknown signal
  counts as nobody.

When somebody is found, what `leave` set is dropped and the computed status
holds again. When a person was found, the reason is `still_here` with that
person, while the computed status stays *home* and that person's shown status
stays *home*, and until the next press. With several, it is the one the rule
`somebody` would name: the latest `since`. Found only visitors: no `still_here`.

After a restart the check waits until no signal is unknown (people set by hand
do not count), at most until `started + START_WAIT_S`. A check that fell due
during the downtime runs at the first step that may run it.

### Comes home

Somebody who was **gone** is there again (*there* as above, for every person,
also those whose signal can stay behind). This ends *away* and *holidays* set
by hand.

*Gone* are:

- for `leave`: who is *away* at the press, and at the check every person who
  is not there;
- for `set_status(away)`, `set_status(holidays)` and `set_holidays(True)`:
  every person who is not there at the press;
- later, every person whose shown status becomes *away*.

A signal that lay there all along, even when it drops for less than
`away_after_s`, never comes home. After holidays, coming home is the same.

### We are here, holidays off

`we_are_here` drops what was set for the home. If the computed status is then
neither *home* nor *asleep* (also unknown), it sets *home* by hand, as
`set_status(home)`.

`set_holidays(False)` drops holidays (set in any way) only, otherwise it does
nothing; it still returns a token.

### Visitors

`set_visitors(t, on)` stays as switched. Visitors do not end holidays and do not
count for *asleep*.

### Undo

`undo(t, token)` takes back only the last press, by its token. It restores what
was set by hand for the home (with its check and who is gone), the people set by
hand, `still_here` and the visitors, as they were before that press. It works
once; any other token, or the same one again, returns `False`. Undo is no press
and returns no token.

`still_here` ends with every press, except `set_holidays(False)` when no
holidays are set.

## 4. Saving

`saved()` is a JSON snapshot; a broken part of it is ignored when read back.

- Kept whatever their age: the people and the home set by hand (with what they
  are compared with), who is gone, the time of the check, the `still_here`
  person and the visitors.
- The state of the people, and the `since` of the home, are used only when the
  snapshot was saved less than `SAVED_PEOPLE_MAX_AGE_S` before `started`. The
  time of saving is passed in by the caller, `saved(t)`; without it the time of
  the last step stands in.
- Before its first step, the household is given the saved result of every sleep
  rule (ADR-0014), so that no step after a start sees a sleeper awake.
- The home's `since` is read back when the first step shows the same status and
  `perhaps_empty`.
- Tokens are not saved: after a restart nothing can be undone.
