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

## Amendment 2026-12-31 (ADR-0008)

When a sensor fails, the others go on. A place is unknown because of offline
sensors only when **none** of the sensors that cover it is available and nothing
else holds it (a witness). The same holds for the floor and its sensors. This
replaces "if a sensor that covers a place is offline, the place is unknown", and
in the amendment for issue #37 the condition that all sensors of a new place are
online: those that are left are enough.

The reason: with places covered by every sensor of their room (ADR-0008), one
sensor that fails would make a whole room and its places unknown.

A sensor **covers** a place only when it saw someone there in at least 5 % of
the seconds in which any sensor did. Otherwise the last sensor that sees a desk
could fail, and the place would be judged by one that only looks into the room.
Replaying outages of an hour with someone there, two places were reported empty
for 25 % and 12 % of that time; with this rule never, but unknown. Until people
were seen there for 600 s, every sensor that sees the place's room covers it.

For this the engine keeps sums per place and sensor: seconds, no time and no
position. Old values fade with use. The sums stand still while a sensor of the
place is missing, or the failed one would be forgotten, and start again when the
box, a sensor or the room changes. This is observed and not confirmed by the
user. It is not learning in the sense of ADR-0005, because it changes no
setting: it only decides when the place is unknown.

The price is accepted: a place can be reported empty although someone is there
whom only the failed sensor would have seen at that moment.

An outage itself still empties nothing:

- With no covering sensor available, counting stops. The quiet times start again when the
  first sensor is back.
- While a sensor that covers the place is missing, a path that only started at
  the edge of the box is no path out. Somebody passing by would otherwise free a
  bed whose sleeper only the missing sensor sees. A path of someone who was seen
  inside still counts.
- The floor stays unknown while a place is unknown that was not empty when its
  last sensor failed, or whose state was lost.

A sensor that has not connected yet after a start is not offline but *waiting*.
While one of its sensors is waiting, nothing is published as empty. This wait is
limited: after 90 s, which is time for three attempts to connect, the sensor
counts as offline and the others go on without it. A place restored as occupied
stays occupied for those 90 s, not 60 s. A connection that was there and is lost
still counts as offline after 60 s.

Decided by: owner.

## Amendment 2027-01-01 (issue #110)

The amendment for issue #37 says when a new place becomes empty. It did not say
what happens around it in the meantime: an empty room and an empty floor turned
unknown as soon as a place was drawn in them.

- A new place, one that never had a state, is unknown itself, but it does not
  make its room or the floor unknown. They say what they would say without it:
  drawing a box changes nothing about who is there. A place whose state was
  lost, or that was occupied when its last sensor failed, still does.
- Somebody who comes from outside and is seen leaving does not start the 10
  minutes again. In a passage they would never end. Such a person says nothing
  about whether somebody lies there whom the sensors lost. Somebody who came in
  and was lost does start them again, and so does anybody who is first seen
  inside.

Replaying a new bed from 300 moments at which someone was asleep, it was
reported empty exactly as often as before this change.

Written by Claude for the maintainer after the test of 2027-01-01.

## Amendment 2027-01-01 (issue #131)

A place keeps its id when its box changes, and with it kept its count. A bed
drawn somewhere else stayed occupied although nobody was there, or was reported
empty at once although somebody slept there. So the saved count now belongs to
the box it was counted in:

- While at least a third of that box lies in the new one, the place keeps its
  state. Correcting a box by a few decimetres must not wake a sleeper: a new
  place is empty after 10 minutes in which nobody is seen.
- Otherwise the place is new, as if it had just been drawn.

It is the share of the old box, because the people counted are somewhere in it.
A third, because a box of 1 x 1 m corrected by 0.4 m in both directions keeps
36 %, and sensors disagree by 0.4 to 0.7 m about the same person. In doubt the
count stays: a place that is occupied too long is freed by a path out or the
emergency exit, a sleeper reported as empty is not noticed by anybody.

The snapshot holds the box for this. It is what the user typed in, not where
somebody was. A snapshot without it, from v0.1.0-beta.1, stays valid.

Written by Claude for the maintainer after the review before v0.1.0-beta.2.

## Not built (2026-12-31)

The door contact of a single place is not built; only the floor has one.
