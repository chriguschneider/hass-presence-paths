# ADR-0014: Whether somebody sleeps follows from states, per person

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

The household (ADR-0010) counts a person as asleep while they are at home and
one entity is on. Recognising sleep was left as a later step (#188). Solutions
built from single moments ("the phone was plugged in next to the bed") miss the
whole night when the moment is missed, and no radar can tell which of two people
in a bed got up.

The rule below was replayed over private recordings of one home before it was
written down. Nothing of the recordings is in this repository.

## Decision

**Each person says how their sleep is known**, one of:

| How | Asleep when |
|---|---|
| not at all | never |
| **an entity** | at home and the entity is on (ADR-0010): a switch the user already has, or a schedule, for example for a child |
| **signs** | the rule below |

**A schedule needs no rule of its own.** It is an entity that is on while the
person is to sleep. Nothing else is asked of it: requiring a dark room as well
put children to bed later than their schedule in 33 % of the nights.

**Signs**, per person: one **bed** (an entity that is on while it is occupied,
for example a place of this integration), one or more **signs of their own**
(the phone charges, the phone or a watch says sleep; any one counts) and
optionally entities that **speak against it** (the person's desk is occupied, a
light is on). All are read as on or off; a number becomes one with a threshold
helper of Home Assistant.

**The rule** is pure Python in `sleep/`, under the conditions of ADR-0003: it
imports nothing of Home Assistant, not `engine/` and not `household/`, and the
time is passed in. `docs/sleep.md` is its specification.

- **Falls asleep** in the night (from *night starts* to *night ends*): at home,
  the bed occupied for 5 minutes, a sign on, nothing against it.
- **A bed counts as occupied** until it was off for 10 minutes without a break:
  radar zones flicker.
- **The first 45 minutes** somebody may get up again: all signs off, or
  something against it, for 2 minutes.
- **Then nothing wakes before the earliest wake-up time**, except leaving home.
- **From the earliest wake-up time**: all signs off for 2 minutes, or the bed
  empty for 30 minutes, or something against it for 2 minutes. Whoever woke then
  does not fall asleep again before the next night.
- **At the latest time** everybody is awake.
- **Unknown is neither.** An unusable entity starts no sleep and ends none.
- **By hand wins** until something really changes. Somebody set asleep is woken
  by their signs only after one of them was on.

The four times are options of the home: night starts 20:00, night ends 08:00,
earliest wake-up 05:30, latest 12:00. The minutes are fixed.

**The result is the person's sleep signal**, the same one an entity gives. The
home is asleep when everybody who is at home is asleep (ADR-0010), whichever way
each of them is recognised.

**It runs beside what a user has.** It writes only its own entities and nothing
is switched. Going back is choosing *an entity* again; what was set up for the
signs is kept.

**On the page** a person shows why they count as asleep (bed, signs, what speaks
against it, as on or off, no entity ids). The room entered for a person shows a
moon while they are asleep: that comes from the person, no sensor recognises
anybody.

## What is left out, and why

- **Counting the people in the bed** as a second way without a sign: a radar
  that sees one of two would put nobody or both to sleep (#188: at most an
  addition).
- **Naps.** Outside the night nothing falls asleep by itself.
- **A light or motion condition of its own.** Whoever wants one enters the light
  or the motion detector under *speaks against it*; required for everybody it
  delayed falling asleep.
- **Locking a schedule** so that nobody can be set awake: that is an automation,
  the integration only reports.
- **Learned probabilities** (ADR-0010).

## Replayed

Measured against the existing solution of that home, which is not a reference
without errors, and on the same nights the minutes above were chosen on. The
seven nights of #188 are the real test.

| Rule | Evening within 10 min | Morning within 10 min |
|---|---|---|
| as above | 100 % | 88 % |
| the phone charger as the only sign | 100 % | 42 % |
| the bed bridged for 2 minutes only, and counting during the first 45 minutes | 46 % | 75 % |

No night was missed, and asleep while the existing solution said awake was under
1 % of the time slept. None was more than 10 minutes late in the evening or in the
morning; where the mornings differ, the rule woke earlier. It recognised nights
the existing solution had missed.

Decided by: owner (#188: by schedule or by signs, a sign of one's own, leaving
home and a latest time end sleep, by hand wins). The minutes, the defaults and
what is left out are proposals; merging this ADR confirms them.

## Consequences

- A phone that stops charging at night does not wake anybody, but one that is
  unplugged before the earliest wake-up time wakes its owner at that time if no
  other sign is on. A second sign (the phone's sleep confidence) helps.
- With two people in a bed each needs a sign of their own; without one the
  person cannot be recognised.
- Times of day make the rule depend on the time zone of the home; the caller
  passes local time.
- Amends ADR-0010: a person's sleep signal may come from this rule.
