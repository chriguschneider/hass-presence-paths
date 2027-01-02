# How the engine decides

The specification of `engine/`. ADR-0003 and ADR-0004 say why it is built this
way; this page says exactly what it does. Code and this page change together.

Every default below was chosen by replaying ten days of private recordings
from one home with several Shelly Presence Gen4. The rules were tuned on the
same days they were tested on, so expect somewhat worse results elsewhere.

## The step

The caller runs `Engine.step(...)` once per second with everything the sensors
reported since the last step (the newest position per person and sensor). The
engine never reads a clock, never sleeps and never logs a position.

- **Durations** (how long ago) use the `now` that is passed in, in seconds.
- **"n of the last m seconds"** counts steps.

Order within a step: geometry, coverage of the places, fusion, tracks, places,
rooms, floor. The coverage counts the sightings on the plan after the room
rule and before the fusion (section 4, "Which sensors cover a place").

The step returns the state of every room by id (`EngineState.rooms`, empty
for a floor without rooms). A place names its room with `room`; a place that
names a room that does not exist is refused when the floor is configured. The
floor gets exactly what it got before: no room is passed to it (ADR-0008).
`Engine.snapshot()` has a key `rooms` only when the floor has rooms, and a
saved room that no longer exists is ignored. A recording writes a room's
`sensors` and `hold_s` and a place's `room` in the header, and `rooms` in the
published states and changes, only when the floor has rooms. Such a file has
format 2; a floor without rooms writes format 1, the same file as before.
`scripts/replay.py` reads both, and format 1 with rooms, written before format
2 existed; it refuses every other format.

## 1. Geometry (`geometry.py`)

- The plan of a floor is in metres, right-handed: `x` to the right, `y` up, as
  on a drawing seen from above.
- A sensor has a **pose**: `x`, `y`, `heading` and a correction `dx`, `dy`.
  `heading` is the viewing direction in degrees, counter-clockwise from the
  plan's `+x` axis (0 looks right, 90 looks up).
- With `h = heading`, forward is `f = (cos h, sin h)` and the sensor's right is
  `r = (sin h, -cos h)`. A sighting `(sx, sy)` of the sensor (`sx` sideways,
  right positive; `sy` forward; see `upstream.md`) becomes
  `(x + dx, y + dy) + sx * r + sy * f`.
- A **box** is an axis-aligned rectangle. `distance(point)` is 0 inside.
- A sighting is dropped when it lies outside the floor's box (if one is set) or
  inside one of the **ignore boxes of the sensor that saw it**. Ignore boxes
  are per sensor, because reflections "behind a wall" and a bundle of cables
  that looks like a person exist for one sensor only.
- A **room** is one or more boxes (`rooms.py`); its distance to a point is the
  smallest distance to one of its boxes, 0 inside, edges included. A sensor
  names the rooms it sees; no rooms means everywhere, and such a sensor is
  not filtered, also on a floor with rooms. Room ids are unique and a sensor
  names only rooms that exist.
- For a sensor with rooms a sighting is checked in this order: floor box,
  room rule, ignore boxes. The room rule: (1) in a room it sees (also on an
  edge or in an overlap with another room): it counts; (2) otherwise in any
  other room: dropped; (3) otherwise at most `ROOM_MARGIN_M = 0.5` m from a
  room it sees: it counts, else dropped. An area that is not drawn as a room
  is therefore not seen by a sensor with rooms. Fusion and tracks see the
  whole floor. The shares measured are in ADR-0008.

## 2. Fusion (`fusion.py`)

Two sensors disagree by 0.4 to 0.7 m about the same person. Sightings of
**different** sensors less than `FUSE_M = 1.0` m apart are one person, at the
mean of the sightings. Two sightings of the **same** sensor are never merged:
the sensor already decided that they are two people.

Sightings are taken in a fixed order (sensor id, then position) and join the
nearest group that has no sighting of that sensor yet, so the result does not
depend on the order of arrival.

## 3. Tracks (`tracks.py`)

- A point joins a live track when it is at most `1.0 m + 1.2 m/s * dt` away
  (`dt` since the track was last seen, at most 3 s). Closest pairs first; every
  point and every track is used once.
- A track that was not seen for more than 6 s ends. A point without a track
  starts a new one.
- A new track **continues** an older one when that one was last seen at most
  8 s ago, not in this very step, and less than 1.5 m away (the nearest, if
  several). The new track carries the id of the one it continues, and the
  places treat it as the same person.

## 4. Places (`places.py`)

A place is a box with a number of people in it, `count`, from 0 to `capacity`.

Per place and track the engine remembers a **side**, `in` or `out`:

- A track that continues another one inherits its side.
- Otherwise it is `in` when it starts at most `NEAR_M = 0.6` m from the box,
  else `out`. Someone who sat still unseen and stands up appears at the edge:
  that person comes from inside.
- Between the box and `FAR_M = 0.8` m around it the side does not change.
  "Inside" is distance 0, "away" is more than `FAR_M`.

`count` goes **up**:

1. *Seen*: at least `k` people are seen inside at once in 5 of the last 10 s
   (`enter_s` of `enter_window_s`) and `count < k`: `count = k`. Two people of
   the same step count as two only when they are more than 1.0 m apart.
2. *Path in*: a track with side `out` is seen inside for 5 s (`enter_s`): its
   side becomes `in` and `count` rises by one, up to `capacity`. The 5 s start
   again when it was away, or outside the box for more than 3 s, in between, or
   when the track was not seen at all for more than 3 s (`PATH_GAP_S`, with
   0.1 s of tolerance for a late step). A track already `in` keeps its side
   across such a gap.
   Someone who stays right next to a place and only crosses its box now and
   then is not in it.

`count` goes **down**:

3. *Path out*: a track with side `in` is seen away for 3 s without being inside
   in between: its side becomes `out`.
   - With `count > 1`, `count` drops by one at once.
   - With `count == 1` this was the last person. The place becomes empty once
     nobody was seen inside for 20 s and no witness is on. If that does not
     happen within 60 s, or `count` changes, the exit is forgotten.
   - While a sensor of the place is *missing* (offline or waiting), a track
     that only started at the edge of the box (within `NEAR_M`) and was never
     seen inside it nor counted by rules 1 and 2 is no path out: its side
     becomes `out` and no count changes, also with `count > 1`. Somebody passing
     by would otherwise free a bed whose sleeper only the missing sensor sees.
     A track that was seen inside leaves as above.
4. *Elsewhere*: `m` people are seen away from the place in 8 of the last 20 s
   (`m` is 1, or 2 when two of them are more than 2.5 m apart). Then at most
   `home - m` people can be inside. `count` is lowered to that number, but
   - never below the number seen inside in 5 of the last 60 s,
   - to 0 only when nobody was seen inside for 20 s,
   - not while a witness is on, and not when `home` is unknown.
5. *Nobody home*: `home` is 0 and nobody was seen inside for 60 s: `count = 0`.
   What a sensor sees beats what the phones say.
6. *Emergency exit*: nobody seen inside and no witness for `exit_after_s`:
   `count = 0`. Every place has this time (ADR-0004).

A **witness** blocks 3 (for the last person), 4 and 6. It never raises `count`.

`home` is the number of people who are at home, or unknown (`None`). The caller
passes `None` when it cannot know, for example while guests or children without
a phone are in the house. Then 4 and 5 do not apply.

### What is published

- `count`, `occupied` and a `reason`: `seen` (someone was seen inside in the
  last 20 s), `held` (not seen, nobody left), `witness` (not seen, a witness is
  on), `path_out`, `elsewhere`, `nobody_home`, `emergency_exit` (why it is
  empty), `unknown`.
- `release_delay_s`: an empty place is published only after this time, and not
  at all when someone is back before it is over. Default 0, for a bed 30.

### Unknown

- A sensor counts as offline 60 s after its connection was lost. Twelve
  interruptions were recorded; the connection was back 10 to 30 s after the
  loss was noticed.
- *Offline* and *waiting* are inputs of the step; a sensor in both is
  offline. A sensor is *missing* when it is offline or waiting.
- **When a sensor fails, the others go on** (ADR-0004, amendment of
  2026-12-31). With at least one sensor of the place left, every rule goes
  on, and a track seen only by offline sensors is ignored. Quiet times are not
  cut short: they run from the last sighting, as for somebody who sits still.
- A place is **unknown** while **all** sensors that cover it are offline,
  unless a witness is on for a place that was occupied, or another sensor
  sees someone inside right now. Counting stops during that time and goes on
  with the old `count` when the first covering sensor is back; the quiet times
  (rules 3 to 6) start again then. Wherever this section speaks of the
  sensors of a place (all offline, waiting, missing, a new place), it means
  those that cover it.
- `maybe` is published with every place state: true when the place is unknown
  and its own `count` is not 0, so somebody may be in it. That is a place that
  was occupied when its last sensor failed, or whose state was lost. It is
  false for a **new place** (below): that one is unknown itself, but its room
  and the floor decide as if it were not there (ADR-0004, amendment of
  2027-01-01).
- Known limit: in the 60 s before a lost connection counts as offline, the
  rules run as with the sensor online.
- A sensor whose position events keep arriving but none of which can be read
  for 60 s counts as offline at once, and its *Connected* entity is off. The
  first readable event ends it. A single unreadable event is ignored; the
  height `z` is not used and may be missing.
- **After a start or reload**, a sensor that has not connected yet (step input
  `waiting`) keeps its places from being published as empty: such a place is
  unknown, unless another sensor sees someone inside right now or a witness is
  on for a place that was occupied. Counting goes on meanwhile. A place
  restored as occupied stays occupied. As soon as the sensor connects, or
  counts as offline while another sensor of the place is left, the place's own
  state is published; with all its sensors offline it is unknown. A sensor
  that has not connected since the start counts as offline after
  `START_WAIT_S = 90` s (one that lost its connection after 60 s), so the others
  go on without it; with only that sensor the place stays unknown. The *Occupied*
  entity of a place and of the floor says in `sensors_missing` how many of the
  sensors that cover it are offline or waiting (`Engine.covering(place_id)`
  for a place; all of the floor's sensors for the floor). Recordings keep
  `waiting`, so a replay that starts right after a reload gives the same
  result.
- After a start without a saved state a place is unknown until someone is seen
  inside, a rule above empties it, or `exit_after_s` has passed. A person lying
  still must not be reported as an empty bed after a restart. This holds when
  the state was lost or is older than 12 h. While the count is unknown, the
  emergency exit time does not run as long as a sensor is waiting: it counts
  from the connect, also when `exit_after_s` is shorter than the start wait.
- A **new place**, one that never had a state, is empty after
  `NEW_PLACE_EMPTY_S = 600` s in which at least one of its sensors was
  available and none was waiting, nobody but a passer-by (below) was seen
  inside and no witness was on, or after
  `exit_after_s` if that is shorter. The reason is `emergency_exit`. A place is
  new when its id is in no saved state, also not in one too old to restore
  (issue #37): an unused bed must not keep itself unknown for 12 h. Its snapshot says it is new until it has a state, so a restart within
  those minutes does not make it known.
- **A place moved to another spot is new** (ADR-0004, amendment for issue
  #131). Its snapshot keeps `box`, the configured box its count belongs to
  (configuration, not where somebody was). On restore the place keeps its
  state only when at least `KEEP_SHARE = 1/3` of the area of that box lies in
  the configured one; otherwise its saved state is dropped and it is new, also
  when the snapshot is too old to restore (`known_places`). It is the share of
  the old box, because the people counted are somewhere in it: a larger box
  around the old one keeps its count. A third, because a box of 1 x 1 m
  corrected by 0.4 m in both directions keeps 36 %, and sensors disagree by
  0.4 to 0.7 m. In doubt the count stays: a place occupied too long ends with
  a path out or the emergency exit, a sleeper reported as empty does not. A
  saved box without area keeps the state when the configured box contains it.
  A snapshot without `box` (v0.1.0-beta.1) or with a broken one keeps its
  state. The sums of the coverage start again by themselves, because the box
  is part of their setup; the room and the floor keep their state.
- The quiet time of a new place asks one question: does somebody lie there
  whom the sensors lost? Somebody who came from outside and is seen leaving
  says nothing about that, so in a passage the 10 minutes still end:
  - A track with side `out` that was never counted and is seen inside is a
    *visit*. It does not start the quiet time again, but the place is not
    published as empty while a visit is open.
  - The visit ends without a trace when the track is seen away (more than
    `FAR_M`) for `PATH_OUT_S = 3` s without being inside in between, as in
    rule 3.
  - When the track is forgotten (`CONTINUE_S = 8` s) without having been seen
    leaving, somebody may still be there: the quiet time starts again at the
    track's last sighting inside.
  - A track with side `in` that is seen inside, a witness and a waiting sensor
    start it again at once. While all its sensors are offline it starts again
    when the first one is back, and open visits are dropped.

  Somebody who stays `enter_s` of `enter_window_s` is counted by rules 1 and 2
  as in any place. Nothing of this is stored: after a restart the 10 minutes
  start again.

### Which sensors cover a place (`coverage.py`)

The sensors of a place are its own `sensors`, or all of the floor's when it
has none. Not all of them really see it: a sensor may only look into the room
of a desk. The engine notices by itself which ones do (ADR-0004, amendment of
2026-12-31). It is no setting and changes none (ADR-0005).

Once per step and place, from the sightings on the plan after the room rule
and before the fusion:

- A sensor of the place *sees* it in this step when at least one of its
  sightings lies in the box, edges included.
- When at least one does, `total` grows by 1, and so does the sum of every
  sensor that does.
- Nothing grows while a sensor of the place is offline or waiting; otherwise
  the sums would forget exactly the one that failed.
- When `total` reaches `COVER_FULL_S = 72000`, all sums of the place are
  halved. Old values fade with use, not with time: a place that is rarely used
  forgets nothing.

The sensors that **cover** a place:

- with `total` below `COVER_MIN_S = 600`: all its sensors;
- otherwise those with at least `COVER_SHARE = 0.05` of `total`; if there is
  none, all.

On recordings the sensor that sees a place best was among them in every
window of 600 s. The numbers are those of ADR-0004.

If all covering sensors are offline, the place is unknown as above, also when
another of its sensors is online: a desk that only one sensor sees is not
judged by one that only looks into the room. Rooms and the floor go on asking
all of their own sensors.

The place's snapshot has `cover`: `total`, the sums per sensor id and `setup`,
a SHA-256 of what the sums depend on: the box, for each sensor of the place
its id, pose, ignore boxes and rooms, and the boxes of the place's room. If
`setup` differs, or `cover` is missing or broken, counting starts again from
nothing. A new name changes nothing. No coordinate and no time is stored; a
snapshot too old to restore (12 h) loses the sums too. Recordings hold the
snapshot at their start, so a replay has the sums; one without `cover`
replays with all sensors covering.

### Kinds

A place is a bed, a desk, a shower or other. The kind sets the defaults below;
a place stores its kind and only the values that differ from them, so a
better default reaches every place that kept it (issue #37). Capacity is
always stored. A place stored without a kind keeps the values it stored.

| Kind | Capacity | Stay (`enter_s` of `enter_window_s`) | Release delay | Emergency exit |
|---|---|---|---|---|
| Bed | 2 | 5 of 10 s | 30 s | 12 h |
| Desk | 1 | 15 of 30 s | 0 s | 15 min |
| Shower | 1 | 5 of 10 s | 0 s | 5 min |
| Other | 1 | 5 of 10 s | 0 s | 15 min |

Desk stay and bed release delay are measured (below); the other values were
set in issue #11.

### Measured with these rules

| Place | Compared with | Occupied while it should be |
|---|---|---|
| Bed for two, `release_delay_s` 30 | someone is asleep | 98.3 % (sensor zones of the whole room: 56.4 %) |
| Bed for two, the number of people | two asleep / one asleep | 89 % / 89 % right |
| Desk, 15 min exit, PC as witness | someone uses the PC | 98.7 % (zone: 77.1 %) |
| Desk, 15 min exit, no witness (measured with 5 s instead of 3 s in rule 3) | someone uses the PC | 90.5 % |
| Shower next to the sensor, 5 min exit, steam as witness | first to last sighting | 88 % (zone: 48 %) |

A desk that people often pass needs a longer stay (`enter_s` 15 of 30 s).

Without counting, one person leaving the bed freed it although the other one
was asleep: 96.2 % instead of 98.3 %.

## 5. The floor (`floor.py`)

The floor is occupied when any place is, or when someone was seen in 3 of the
last 20 s. It stays occupied

- with a **closed door**: until the door opens, `home` is 0 and nobody was
  seen steadily for 10 min, or the emergency exit time of the floor (default
  12 h) has passed without anybody being seen steadily;
- with an open, unknown or missing door: for 5 min after someone was last seen
  steadily.

*Steadily* means in 15 of the last 20 s. A reflection looks like a person for a
few seconds: it makes the floor occupied while it is there (3 of the last 20 s,
so that someone coming in is reported at once), but it holds nothing.

A door that opens does not empty the floor by itself, it only ends the hold: the
5 min keep running from when someone was last seen steadily.

The door holds only when someone was seen steadily while it was closed: whoever
leaves and closes the door from outside is not held.

Over ten recorded days, with the hold after any sighting and after a steady one:

| | any sighting | steady |
|---|---|---|
| Nobody home (60 h), wrongly occupied | 104 min | 7 min |
| Someone asleep or typing (133 h), occupied | 99.92 % | 99.90 % |

The price: someone who is seen for less than 15 s and then stays unseen outside
every place is not held. That happened once in the ten days, for 4 min.

The floor is unknown when it is not occupied and

- it has sensors and all of them are offline, or
- one of its sensors is waiting (has not connected since the start), or
- one of its places has `maybe` (for example after a start without a saved
  state): an unknown bed that was occupied may hold a sleeping person. A new
  place has no `maybe` and changes nothing here.

With one of several sensors offline the others go on. While all its sensors are
offline, a hold that runs out is published as unknown but not forgotten: when
the first sensor is back, the hold starts again (the 5 min, or the door's
emergency exit time). `nobody_home` still ends it.

Its count is the sum of its places, at most `home` when that is known, or the
number of people seen if that is larger. An occupied floor counts at least one.
People seen are more than 1.0 m apart, and their number counts when it was
reached in 8 of the last 20 s: tracks come and go every few seconds while people
walk around. Over ten recorded days the count changed about 2,500 times a day
with the tracks of one step and about 130 times with this rule.

A place without its own sensors is covered by every sensor of the floor.

### What is published

`count`, `occupied` and a `reason`: `seen` (3 of the last 20 s), `place` (a
place is occupied), `door` (held by the closed door), `recent` (within the
5 min), `timeout`, `nobody_home`, `emergency_exit` (why it is empty),
`unknown`.

`Engine.snapshot()` keeps every place's snapshot and, for the floor, whether it
is occupied, whether the door holds, the last sighting, the last steady one and
the reason. No
position and no track.

## 6. Heat map (`heatmap.py`)

A collector that reads the tracks of every step (once per second) and keeps,
per cell, how long somebody stayed, how often somebody walked through and which
sensors saw somebody there (ADR-0007). **No other rule reads it**; it decides
nothing. The constants stand at the top of the module.

| Rule | Default |
|---|---|
| Cell | 0.1 m: `floor(x / 0.1)`, `floor(y / 0.1)` in plan coordinates, negative ones included |
| Most cells | 50 000; new ones beyond that are ignored |
| Walking | a track walks in a step when it is at least 1.0 m away from its oldest position of the last 3 s; otherwise it stays |
| Stay | 1 s for the cell of the track, in a step in which it stays |
| Walk | every cell on the straight line from the track's last position counts one walk through, each cell once per walk |
| End of a walk | the track did not walk for 3 s, or was not seen for more than 3 s |
| Gap | up to 3 s without the track: the walk goes on and the line runs over the gap |
| Seen by | for each sensor in `track.sensors` the cell counts up to 5 s, then stops. When the same sensor saw the track in the step before (at most 1.5 s earlier: one step plus the timer's jitter), every cell on the straight line from there counts, without the first, which counted then. After a second in which the sensor saw nobody only the cell counts: that second proves nothing |

Gaps are common: in the recordings a track often misses one step. After a longer
one the track starts at its own cell, without a line over the gap. The line runs from cell to cell without gaps, each cell
touching the last by an edge.

The counts of a sensor are stored with its pose. When the pose differs from the
stored one, or the sensor is gone, its counts are dropped; the others stay.

**Moved.** When a stored pose differs from the configured one (position,
direction or correction `dx`, `dy`), at a restore or while it runs,
`HeatMap.moved` becomes true: the stay and the walks that sensor helped to
collect are from its old pose. It stays true until a new map starts (the
button, or switching the option off and on), also over restarts and when the
sensor is moved back: what was collected in between is in the map. A sensor
that was added, removed or has not seen anybody yet does not set it, nor do its
ignore boxes or its rooms: they decide which sightings count, not where they
lie. A stored entry with a broken pose is no moved sensor. When it was moved is
not kept (ADR-0007, amendment of 2027-01-01). The card says so under the heat
map; a map that has just become moved is written at the next save, also when
nobody was seen since.

`HeatMap.snapshot()` is plain JSON:
`{"cells": {"12,-3": [stay_s, walks]}, "seen": {"<sensor>": {"pose": [x, y,
heading, dx, dy], "cells": {"12,-3": 5}}}, "moved": true}`, with `moved` only
while it is true; anything but exactly `true` is false. It holds no time, no track id and
no order (keys are sorted), and not the positions of the last 3 s. A broken
snapshot, or a broken part of it, is ignored. `HeatMap.view()` gives the card
`{"cell_m": 0.1, "cells": [[ix, iy, stay_s, walks], ...], "coverage":
{"<sensor>": [[ix, iy, seen_s], ...]}}`, coverage with every cell that has at
least 1 s. The card adds up the seconds of a block of 0.3 m per sensor; the
sensor sees the block from 5 s on.

Why lines and blocks: somebody who walks 1 m/s is in one cell of 0.1 m per
second and jumps over nine, so on a way the sensors see whole most cells never
reached 5 s alone. On private recordings, after one day, of the blocks people
had walked through at least ten times 52 % were shown as seen; with the seconds
added up per block and the lines counted it is 100 % (at least three times:
44 % becomes 97 %; any walk: 38 % becomes 87 %).

The integration runs the collector only while the floor's option *Heat map* is
on (issue #56). It keeps `{"since": "<local date>", "map": <snapshot>}` in
`.storage/silly_walks.<entry_id>.heat_map`, written at most every 30 minutes
and when the floor or Home Assistant stops, and only when it changed. `since`
is the day of the first start or of the last deletion. The button *Delete heat
map*, switching the option off and removing the floor delete it.

How the walking rule was chosen: on private recordings of twelve days it marks
70 % of the walking seconds that a slower, more careful analysis finds, and at
least a part of 98 % of the walks. A window of 2 s marks 58 %; without bridging
the gaps it is 55 %. A longer window or a shorter distance counts more shuffling
on the spot as walking.

## 7. Rooms (`rooms.py`)

`Rooms.step(now, tracks, places, home, offline, waiting)` decides once per step
which rooms are occupied, by how many people and why (ADR-0008). `places` are
the place states per room id. There is no door: **the floor's door never holds
a room.** The floor and the rooms share what they keep about sightings
(`seen.py`): the steps with somebody in the last 20 s, the number of people per
step, the last sighting and the last steady one, with the same constants.

A room has boxes, the sensors that see it (none: no sensor does) and a hold,
`hold_s`, by default 5 min.

### From the stored floor to the engine

`model.py` works this out at each load; no subentry is rewritten for it, so a
floor stored before rooms gives the same config as before (ADR-0008):

- **A sensor's rooms** are the ids in its optional `rooms`; ids of rooms that
  are gone or cannot be read are left out. None left: it sees everywhere.
- **A place's room** is the room that covers most of its box, the first one
  when two cover the same; no overlap, no room (`room_of`). A box is inside a
  room when the room's boxes together cover all of it (`is_inside`), so a
  place across the two boxes of an L-shaped room is inside.
- **The sensors that see a room** are those that name it; if none does, those
  without rooms; if there are none either, nobody.
- **The candidates of a place**, first match: (1) the sensors that name its
  room; (2) its stored `sensors`; (3) the sensors that see its room; (4) every
  sensor of the floor.
- **Of these only the sensors that may see the place cover it** (`may_see`,
  amendment of ADR-0008 of 2027-01-01). A sensor without rooms may see every
  place. A sensor with rooms may see a place in a room only if it names that
  room, and, in a room or not, only if every part of the box that lies in no
  room is at most `ROOM_MARGIN_M` (0.5 m) from a room it names: beyond that the
  room rule of section 1 drops its sightings. A part in another room does not
  matter; the larger part decides the room. To check it, the box is cut at
  every edge of every room box and at those edges moved out by 0.5 m; a piece
  in no room is seen when one box of a named room has all four corners of the
  piece within 0.5 m (the distance to a box is convex).
- A place that this leaves without a sensor is **unknown, never empty**: its
  own id stands for a sensor that never comes and is reported offline in every
  step. Only when every stored sensor of the place was removed are those ids
  reported offline instead. A sensor that exists is never reported offline for
  this, and no other candidate steps in: nobody said that it sees the place.
- A floor without rooms, or one whose sensors name no room, is not affected:
  every sensor may see every place.
- Repairs, one per place at most, each gone when its cause is: a place that no
  sensor covers (`place_without_sensor`; none when its room has the room
  repair); a place that a sensor would cover but for a part in no room beyond
  the 0.5 m (`place_not_seen`); a room without a sensor; and a covered place
  that lies in no room of a floor with rooms (`place_outside_rooms`).

### Which room a track is in

Once per step, for every track:

1. its room of the last step, while the track is at most `ROOM_KEEP_M = 0.3` m
   from it: somebody standing on the edge does not flip between two rooms;
2. otherwise the nearest room at most `ROOM_MARGIN_M = 0.5` m away (section 1),
   the first in the config's order when two are equally near;
3. otherwise none.

A track's room is forgotten after `CONTINUE_S` (8 s) without a sighting.

The step also returns this room for every track of the step (`track_rooms`,
by track id; a track in no room is left out). It is for the card only: no rule
reads it, and it is neither in a snapshot nor in a recording.

### Occupied or empty

A room is occupied, the first match gives the reason:

- `seen`: a track was in it in 3 of the last 20 s;
- `place`: a place in it is occupied;
- `recent`: it was occupied, and someone was last seen steadily in it (15 of
  the last 20 s) less than `hold_s` ago;
- `witness`: it was occupied, a signal holds it (the engine takes the ids of
  such rooms as `held` with every step) and someone was last seen steadily in
  it less than `HOLD_CAP_S` (4 h) ago;
- otherwise it is empty, with `path_out` or `timeout`.

`held` never starts a room: without an earlier occupancy it does nothing. A
path into another room ends this hold like every other, in the same step, as it
forgets the last steady sighting. A recording writes `held` only when it is not
empty, so older recordings replay unchanged.

As for the floor, a reflection of a few seconds makes a room occupied while it
is there, but holds nothing.

**A path into another room ends the hold.** A track that was in the room within
the last `PATH_WITHIN_S = 60` s and was first seen in another room at least
`PATH_OUT_S = 3` s ago, without having been back: if no track is in the room now
and none was in the last 3 s, the room forgets its sightings and its last steady
one, and becomes empty with `path_out` unless a place holds it. If a place
holds it, the room remembers that a path ended its hold until someone is seen
in the room again, also over a restart, and still becomes empty with `path_out`
when the place that emptied last did so with `path_out` (otherwise `timeout`).
The reason of a place that was empty before does not count. This is checked
once per change of room: if somebody else is still seen in the old room at that
moment, the hold goes on, because that person may only sit still later.

### Missing sensors

As for the floor (ADR-0004 with its amendment of 2026-12-31):

- A room that is not occupied is **unknown** when no sensor sees it, when all
  its sensors are offline, when one of them is waiting, or when one of its
  places has `maybe` (a new place has not). Otherwise the sensors that are left decide. Sensors that
  do not see the room do not matter to it.
- While one of its sensors is missing (offline or waiting), a path into another
  room does not end the hold: the missing one may be the only one that sees who
  stayed. The hold then ends by time.
- While all its sensors are offline, a held room that was occupied stays
  occupied (`witness`) until `HOLD_CAP_S` after the last steady sighting.
- While all its sensors are offline, the room does not forget that it was
  occupied: a hold that runs out meanwhile is unknown, and when the first
  sensor is back, the hold starts again.

### Count

As for the floor: the sum of its places, at most `home` when that is known, or
the people seen in this room (more than 1.0 m apart, in 8 of the last 20 s) if
that is more. An occupied room counts at least one.

**The numbers of rooms are not added up to the floor's.** Someone on the way is
held in one room and seen in the next: for a few seconds both count that
person.

### What is published

Per room id `count`, `occupied`, `reason`, `since` and `last_seen`, as for the
floor. `Rooms.snapshot()` keeps per room whether it is occupied, the last
sighting, the last steady one, `since` and the reason why it is empty, and
`left_by_path` while a path has ended its hold and a place still holds it; no
position and no track. A broken part is ignored, and a room without a snapshot
starts empty.

## 8. Rooms from signals (`signals.py`)

A room without a presence sensor is made of signals of Home Assistant:
motion sensors, doors, lights, a television. `SignalRoom` decides for one such
room whether it is occupied, empty or unknown, since when and why. It reads no
position and has no clock: the caller gives the time with every value and step
(ADR-0012).

Constants: `HOLD_CAP_S` 4 h, `STUCK_AFTER_S` 24 h, `START_WAIT_S` 90 s,
`MINUTES_MAX` 240, `SIGNALS_MAX` 20.

### Kinds

| Domain, device class | Counts | Detector | Role | Minutes |
|---|---|---|---|---|
| `binary_sensor` motion, occupancy, presence, moving | while on | yes | present | 5 |
| `event`, `button`, `input_button` | at time | no | present | 30 |
| `binary_sensor` door, window, opening, garage_door | on change | no | present | 5 |
| `media_player` tv, receiver | while on | no | holds | 10 |
| `media_player` other | while on | no | present | 10 |
| `light`, `switch`, `input_boolean`, `fan`, other `binary_sensor` | while on | no | holds | 0 |

Anything else is no signal. A value is `True`, `False`, a time (seconds since
1970) or `None` for `unavailable` and no state. For a `media_player`, `playing`
and `on` are `True`, `unknown` is `None`, the rest `False`. For `event`,
`button` and `input_button` the state is a time; `unknown` (never happened) is
`False`.

### When a signal counts

- **While on:** as long as the value is `True`, then the signal's hold from the
  moment it became `False` or `None`. A first value `False` after a snapshot
  that said on counts as off since the snapshot was saved.
- **At time:** while `now < t + hold`; a `t` in the future counts as now.
- **On change:** the hold from a change between `True` and `False`. A change
  from or to `None`, and the first value, count nothing.

**Stuck.** A detector whose value has been `True` for 24 h, without a `False`
in between (`None` does not restart the time; the start is in the snapshot),
counts nothing, is no detector for *empty*, and its `off` starts no hold. It
counts again after that `off`.

### The rule

The first row that matches:

| When | Occupied | Reason |
|---|---|---|
| a present signal counts and one is on (while on) | yes | `signal` |
| a present signal counts | yes | `signal_recent` |
| was occupied, a holds signal counts, `now < last_seen + HOLD_CAP_S` | yes | `signal_held` |
| in the first 90 s, a signal is `None`, was occupied | yes | `signal_held` |
| in the first 90 s, a signal is `None`, was not occupied | unknown | `unknown` |
| a detector that is not stuck has a value | no | `quiet` |
| otherwise | unknown | `unknown` |

A holds signal extends occupancy, it never starts it. `last_seen` is the last
time a present signal counted; a present signal starts the cap anew. A room
without a detector is never empty. `since` is the last change of `occupied`
(yes, no, unknown); `missing` counts the signals whose value is `None`.

### Snapshot, next change, timeline

`snapshot()` is JSON: whether the room was occupied, `since`, `last_seen` and
per signal whether it was on, `on_since`, `off_since` and the last change. A
snapshot that is broken in any part is ignored; the caller drops one that is
too old. `next_change(now)` is the earliest future moment at which `step` could
answer differently without a new value: the end of a hold, of the cap, of the
start wait, or a detector becoming stuck. `timeline(signals, events, start, end)`
replays `(time, signal_id, value)` events into joined segments
`(from, to, occupied)`; values at or before `start` build the state there
without a start wait. `signals(now)` tells per signal whether it counts, is
stuck or has no value, and `holding(now)` whether any signal counts, whatever
its role.

## Not decided yet

- Which of two people left a bed. The engine counts, it does not identify
  (ADR-0004). Two narrow places next to each other instead of one bed were
  right only 57 to 76 % of the time when one of two people was up.
- Exits such as stairs. A path ending there could empty the floor at once; this
  has not been measured.
