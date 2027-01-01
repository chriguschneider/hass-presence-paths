# Setting up a floor

This guide sets up an invented study with one or two Shelly Presence Gen4. The
same steps work for any room. What the engine does with the numbers is in
[`engine.md`](engine.md).

![Plan of an invented study, 4 x 3 m: a sensor on the upper wall looking down,
one in the lower left corner looking diagonally into the room, a desk in the
upper right corner and a test place in the middle](images/setup-plan.svg)

## 1. Draw the plan

Draw the floor as seen from above, on paper or in any drawing program.

- Pick a corner as zero. Every other point is measured from there.
- Use metres. `x` grows to the right, `y` grows **up** on the drawing.
- One plan per floor. Every sensor and place of the floor uses it.

The study above is 4 m wide and 3 m deep, zero in the lower left corner. Its
desk, where the chair stands, is the box `x` 3 to 4, `y` 2 to 3.

The plan does not have to follow the compass: "up" is up on your drawing, not
north.

## 2. Add the floor

Settings → Devices & services → *Add integration* → *Silly Walks*. Adding a
floor asks only for its name. Everything else is optional and under the
floor's ⋮ → *Reconfigure*:

- a box around the floor: sightings outside it are dropped;
- a *Door contact*: while it is closed after someone was seen, nobody can
  leave unseen and the floor stays occupied, for up to 12 hours;
- the *People who live here* (`person` entities): with them, places also
  empty when nobody is home or when everybody at home is seen elsewhere;
- the guest switch, an `input_boolean` or `binary_sensor`: switch it on while
  guests or children without a phone are here, so the phones do not empty
  their places;
- *Heat map*, off until you switch it on: it keeps, per spot of 10 cm, how
  long somebody stayed, how often somebody walked through and which sensors
  saw somebody. Sums only, no times, no paths, no names, kept on this device.
  The floor's button *Delete heat map* empties it; switching it off deletes
  it.

## 3. Measure each sensor

On the floor's page, *Add sensor*. The first form asks for the host. The
sensor must have authentication switched off. The second form asks where it
hangs and where it looks. Height is not asked for.

- **Position x, y:** where the sensor hangs, on your plan.
- **Viewing direction:** where it looks, in degrees **counter-clockwise from
  the plan's x axis**: 0 looks right, 90 up, 180 left, 270 (or -90) down.
  The direction belongs to your plan, not to the compass.
- **Correction x, y:** leave 0 for now; step 4 works it out.

Two examples from the drawing:

| Sensor | Hangs | Looks | x | y | Viewing direction |
|---|---|---|---|---|---|
| Wall | in the middle of the upper wall | straight into the room, down on the plan | 2 | 3 | 270 |
| Corner | in the lower left corner | diagonally into the room, halfway between right and up | 0 | 0 | 45 |

A sensor in the upper right corner looking towards the lower left would be
`x` 4, `y` 3, 225 degrees.

The sensor sees about 60 degrees to each side of where it looks, and not much
right next to it. A place in that blind angle needs another sensor.

## 4. Check it with a test place

Do this before you add real places: a wrong viewing direction shows up only as
places that never fill.

1. *Add place*, kind *Other*. Name it "Test" and give it a box of 1 x 1 m
   around a spot on the floor that the sensor sees, a little to one side of
   where it looks. In the study: `x` 1 to 2, `y` 1 to 2, around the spot
   1.5, 1.5. The spot must lie in a room (see *Rooms* below), and only the
   sensor you check should name that room.
2. Stand on the spot for 15 seconds. *Test Occupied* turns on after about
   5 seconds.
3. Walk out of the room. About 20 seconds later it is off again, with the
   reason `path_out`.

If it stays off while you stand there (and the sensor's *Connected* is on):

- **Off by 180 degrees:** the sensor puts you behind itself, often outside
  the floor. In the study, the wall sensor with 90 instead of 270 puts the
  spot at 2.5, 4.5.
- **Off by 90 degrees:** you appear somewhere else in the room, maybe in
  another place. With 0 instead of 270 the wall sensor puts the spot at
  3.5, 2.5, in the desk: a wrong direction can fill the wrong place.
- **Left and right swapped:** the plan was drawn with `y` going down, or the
  degrees counted clockwise. Draw `y` up and count counter-clockwise. With
  left and right swapped, the wall sensor puts the spot at 2.5, 1.5, just
  outside the test box.

Change the sensor (⋮ → *Change sensor*) and try again.

If it fills only when you stand off the spot, the position is off a bit. Stay
on the spot and move the test box in steps of 0.5 m until it fills. Then

- Correction x = spot x − centre x of the box that fills,
- Correction y = spot y − centre y of the box that fills.

Example: on the spot 1.5, 1.5, the box `x` 1.5 to 2.5 (centre 2.0) fills. The
sensor sees you 0.5 m too far right: Correction x = 1.5 − 2.0 = −0.5.

Two sensors disagree by 0.4 to 0.7 m about the same person, and sightings
less than 1 m apart are merged, so do not chase less than half a metre. Check
each sensor on its own, then delete the test place (⋮ → *Delete*).

## 5. Ignore boxes

A mirror, a window or a glass door can show a person where there is nobody:
the reflection appears behind the glass. If a sensor sees people where
nobody can be, add an *Ignore box* to that sensor covering the area behind the
glass. Ignore boxes are in plan coordinates and apply only to the sensor they
belong to. A bundle of cables that looks like a person who never moves is
another case for one.

## 6. Places

*Add place* asks for the kind first. The kind fills in the next form, and every
value can be changed there:

| Kind | People who fit | Stay | Release delay | Emergency exit time |
|---|---|---|---|---|
| Bed | 2 | 5 of 10 s | 30 s | 12 h |
| Desk | 1 | 15 of 30 s | 0 s | 15 min |
| Shower | 1 | 5 of 10 s | 0 s | 5 min |
| Other | 1 | 5 of 10 s | 0 s | 15 min |

- **Box:** where a person is, not the furniture. For a desk the chair, about
  1 x 1 m. For a bed the whole mattress: lying people are reported towards
  the foot of the bed, so do not cut it short there. For a shower the tray.
- **People who fit:** how many the place counts at most, 1 to 6.
- **Sensors:** not chosen here. The place belongs to the room it lies in, and
  the sensors that see this room cover it. When one of them is offline the
  others go on; the place is unknown only while all are offline.
- **Witnesses:** a `binary_sensor`, `input_boolean` or `switch` that is on
  while someone is still there: a PC in use, a seat sensor, steam in the
  shower (a humidity threshold as a binary sensor). A witness keeps the place
  occupied, never makes it occupied, and does not hold it when nobody is home.
- **Emergency exit time:** the longest someone stays there unseen and without
  a witness. When nobody was seen inside and no witness was on for this long,
  the place is empty, even if nobody was seen leaving.
- **Advanced:** *Stay* of *Within* is how long someone must be seen inside
  before the place counts them; a desk people often walk past needs 15 of
  30 s. *Release delay*: an empty place is reported only after this many
  seconds, and not at all when someone is back before; a bed has 30 s.

A new place is unknown for up to 10 minutes, until its sensors have seen that
nobody is inside. Places may overlap.

### Rooms

A floor can also have rooms: *Add room* on the floor, a name and one or more
boxes in metres, entered like the ignore boxes. A room that is not a
rectangle, such as an L-shaped one, needs two boxes. Rooms are only drawn on
the map card: they create no entity and no device, and nothing about who is
where depends on them.

## 7. When a place was wrong

1. Look at the place's *Reason* in its history: it says why the place was
   occupied or empty at each moment (`seen`, `held`, `witness`, `path_out`,
   `elsewhere`, `nobody_home`, `emergency_exit`, `unknown`).
2. If that does not explain it, start a recording (Developer tools → Actions →
   *Silly Walks: Start recording*), wait until it happens again, and stop it.
3. Replay it with `python3 scripts/replay.py <file>`, or with `--compare`.

The replay names a place by its id, not by its name, so names never end up in
a file. To tell places apart, open the first line of the recording: under
`config` → `places` each place has its `id` and its `box`. Find the box in the
place's form. The floor is called `floor`. The times are in UTC.

Each output line is the time, the place, and what it became:

```
2026-01-01 08:00:05  01JAAAAAAAAAAAAAAAAAAAAAAA: occupied, 1 people, seen
```

A recording shows how people live. Keep it private, and quote only the lines
you need in an issue.
