# ADR-0004: A place is a box, and a path out of it is the door

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

A radar loses people who lie or sit still, and people in its blind angle: in
bed, in a shower next to the sensor, at a desk close to the wall. A timeout
turns that into "empty".

"Wasp in a box" solves this for rooms with a door contact: whoever was seen
inside is inside until the door opens. A bed or a desk has no door.

Replaying ten days of recordings from one home showed:

- Releasing a place as soon as anybody is seen elsewhere works until a second
  person walks by.
- Releasing it only when a path leads out of it is right in principle, but
  one missed exit kept a shower occupied for twelve hours.

## Decision

- A place becomes **occupied** when someone stays in it for a short time.
- It becomes **free** for one of these reasons, and the reason is published:
  1. a path that was inside, or started at its edge, is away and nobody is
     seen inside,
  2. everybody who is at home is seen elsewhere,
  3. **emergency exit**: nobody seen and no witness for a time set per place.
- A **witness** is any entity that says "someone is still there" (steam, a PC
  in use, a seat sensor). It extends occupancy. It never starts it.
- A real door contact can be the door of a place or of the whole floor.
  Closed door and someone inside means occupied.
- If a sensor that covers a place is offline, the place is **unknown**, never
  empty. This also holds after a restart until the sensor answers.
- The engine counts people. It does not identify them. A place may carry a
  person's name (a side of the bed) because the user says so.

## Consequences

- Still people stay counted without long timeouts.
- Every place needs an emergency exit time. There is no "forever".
- Automations can tell "seen" from "held", because the reason is published.

## Amendment 2026-12-30 (docs/engine.md)

A place counts the people in it, up to its capacity. A path out takes one person
away and does not empty the place while others are still inside. Replaying the
same ten days with the original rule, one person getting up freed a bed for two
although the other one was asleep (occupied 96.2 % of the sleeping time; with
counting 98.3 %). "Everybody is seen elsewhere" becomes: at most as many people
can be inside as are at home and not seen elsewhere.

The exact rules and defaults are in [`docs/engine.md`](../engine.md). Decided
by: maintainer, from the replay.

## Amendment 2026-12-31 (issue #36)

"Unknown after a restart until the sensor answers" holds for places that would
be published as empty. A place restored as occupied stays occupied for the 60 s
until its sensor counts as offline, as during any other interruption, then turns
unknown. Neither is ever reported empty. A sensor whose data cannot be read for
60 s counts as offline. Decided by: maintainer, in issue #36.

## Amendment 2026-12-31 (issue #37)

"Unknown after a restart" is about a state that was lost. A place that never
had a state, because it was just created, is empty after 10 minutes in which
its sensors were online, nobody was seen inside and no witness was on (or
after its emergency exit time, if shorter), with the reason emergency exit.
Its sensors must be online, so an offline sensor still never makes it empty.
Decided by: maintainer, in issue #37.

## Not built (2026-12-31)

The door contact of a single place is not built; only the floor has one.
