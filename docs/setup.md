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

## 3. Draw the rooms

*Add room* on the floor: a *Name* and one or more *Boxes* in metres. *Boxes*
is a list: *Add* opens a box with four values, *x from*, *y from*, *x to* and
*y to*. The study of step 1 is one box, `x` 0 to 4, `y` 0 to 3: enter 0, 0,
4, 3, and the list shows it as `0 m · 0 m · 4 m · 3 m`. A room that is not a
rectangle, such as an L-shaped one, needs two boxes.

- Rooms touch each other without gaps. Where two meet, the wall belongs to one
  of them.
- Corridors and stairs are rooms too.
- A sensor that has rooms sees nobody where nothing is drawn: a sighting
  counts only in a room it sees, or up to 0.5 m beside one.
- A sensor without rooms sees everything, as before. So you can add the
  sensors first and draw the rooms later.
- A place needs a room: on a floor without one, *Add place* stops with "Add a
  room to this floor first". Draw the rooms before the places.
- A room is occupied or empty and has *Occupied* and *People*. The floor's
  door contact never holds a room, and the people of the rooms do not add up
  to the floor's number: someone on the way is held in one room and seen in
  the next.

## 4. Measure each sensor

On the floor's page, *Add sensor*. The first form asks for the host. The
sensor must have authentication switched off. The second form asks where it
hangs and where it looks. Height is not asked for. On a floor with rooms a
third form asks for the *Rooms it sees*.

- **Position x, y:** where the sensor hangs, on your plan.
- **Viewing direction:** where it looks, in degrees **counter-clockwise from
  the plan's x axis**: 0 looks right, 90 up, 180 left, 270 (or -90) down.
  The direction belongs to your plan, not to the compass.
- **Correction x, y:** leave 0 for now; step 5 shows whether it is needed and
  step 6 works it out.
- **Rooms it sees:** every room the sensor looks into, also through an
  opening such as a door. Leave it empty and it counts everywhere.

Two examples from the drawing:

| Sensor | Hangs | Looks | x | y | Viewing direction |
|---|---|---|---|---|---|
| Wall | in the middle of the upper wall | straight into the room, down on the plan | 2 | 3 | 270 |
| Corner | in the lower left corner | diagonally into the room, halfway between right and up | 0 | 0 | 45 |

A sensor in the upper right corner looking towards the lower left would be
`x` 4, `y` 3, 225 degrees.

The sensor sees about 60 degrees to each side of where it looks, and not much
right next to it. A place in that blind angle needs another sensor.

## 5. See it on the map

The page shows the plan of each floor, and needs no dashboard: open **Silly
Walks** in the sidebar and choose the tab *Plan* (step 11 describes the page).
The card shows the same plan on a dashboard: add a card and pick **Silly
Walks**. Choose the *Floor*. The option *Room* limits the card to one room.

Page and card have three views, with the same colours.

**Live.** A dot in the theme's colour with a thin ring is a person. An
occupied room is light blue, an occupied place a stronger blue. Places appear
once you have added them (step 8). A dashed circle, "Not seen, still there",
means that somebody is still in the place although no sensor sees them right
now. A hatched area with "?" is unknown: no sensor is available, Silly Walks
just started, or the place is new. A sensor is a grey dot with a fan in the
direction it looks; one that is offline is a dashed ring without the fan.
The thick grey line is the outer wall, the thin ones lie between the rooms;
they are drawn from the boxes of the rooms, or from the floor's box as long as
there are no rooms.

![The Live view of an invented flat: one person on the sofa, one in the living
room, and a bed that stays occupied though nobody is seen in it.](images/card-live.png)

**Heat map.** Blue is where people stayed, orange where they walked through.
The legend beside or below the plan shows which blue stands for how long.

![The Heat map view of the same flat: blue on the sofa, the desk and the bed,
orange paths between them.](images/card-heat-map.png)

**Coverage.** The colours say how many sensors have seen somebody on a spot.
Tap a sensor to see only its own. The list beside or below the plan says, per room and
sensor, how much was "so far seen": the part where somebody was seen since the
heat map was switched on, not all that the sensor could see. It grows with the
days. An empty spot only means that nobody was seen there yet. The number stays
below 100 %, because nobody walks on furniture.

![The Coverage view: the same plan with the spots each sensor saw, and a list
of the share seen per room and sensor.](images/card-coverage.png)

*Heat map* and *Coverage* need the floor's option *Heat map*. It is off until
you switch it on; what it keeps is described in step 2. After you moved or
turned a sensor, the *Heat map* view says that part of the picture is from its
old position. The floor's button *Delete heat map* starts it again.

### Is my sensor measured in well?

Use the *Live* view. You need no place and no heat map.

1. Stand on a spot whose `x` and `y` you know from the plan on paper, for
   example the middle of the study, 2, 1.5. No place is on the map yet, so
   compare the dot with where that spot is on the card, measured from the
   walls of the room.
2. Walk along a wall. The dot must follow the wall of the room on the card.
3. Walk where two sensors overlap. One person must be one dot, not two.

If the dot is far off, the *Viewing direction* is probably wrong. If it is off
by half a metre or more, always to the same side, enter a *Correction x, y*.
Step 6 explains both.

If there is no dot at all, look at the sensor's *Connected* first. If it is on,
the direction may be so wrong that the sensor puts you outside the *Rooms it
sees*: nobody is counted there, so nobody is drawn.

## 6. Check it with a test place

The map is the quicker way. The test place is for one sensor alone, and only
while that sensor alone names the room. Do it before you add real places: a
wrong viewing direction shows up only as places that never fill.

1. *Add place*, kind *Other*. Name it "Test" and give it a box of 1 x 1 m
   around a spot on the floor that the sensor sees, a little to one side of
   where it looks. In the study: `x` 1 to 2, `y` 1 to 2, around the spot
   1.5, 1.5. The spot must lie in a room (step 3). The place has no sensor of
   its own: every sensor that sees the room fills it, so for the check only
   the sensor you check should name that room.
2. Stand on the spot for 15 seconds. *Test Occupied* turns on after about
   5 seconds.
3. Walk out of the room. About 20 seconds later it is off again, with the
   reason "Someone was seen leaving" (`path_out`, step 10).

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
each sensor on its own, then delete the test place (⋮ → *Delete*). Give every
sensor you took the room from for the check its room back (⋮ → *Change
sensor*, *Rooms it sees*): a sensor with rooms counts nobody in a room it does
not name.

## 7. Ignore boxes

Rooms already keep out what lies behind a wall. Ignore boxes are only for
reflections and ghosts in the middle of a room. A mirror, a window or a glass
door can show a person where there is nobody: the reflection appears behind
the glass. If a sensor sees people where
nobody can be, add an *Ignore box* to that sensor covering the area behind the
glass. Ignore boxes are in plan coordinates and apply only to the sensor they
belong to. A bundle of cables that looks like a person who never moves is
another case for one.

## 8. Places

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
- **Room and sensors:** not chosen here. The place belongs to the room that
  covers most of its box, and the sensors that see this room cover it. Draw
  the room first. A sensor with rooms sees only them and up to 0.5 m around
  them, so a place is unknown, never empty, while no sensor may see all of
  it. Four repairs can appear, at most one per place or room:
  - "No sensor sees {room}": no sensor names the room and no sensor without
    rooms is left, so the room is unknown, and so are its places. Choose the
    room in a sensor (*Rooms it sees*). The places in it have no repair of
    their own then.
  - "has no sensor": no sensor sees the place's room, so the place is
    unknown while nobody is seen there. Choose the room in a sensor.
  - "No sensor covers all of": the place, or a part of it, lies in no room
    and more than 0.5 m from the rooms its sensors see, so it is unknown while
    nobody is seen there. Move the place into a room, or draw the room around
    it.
  - "lies in no room": a sensor sees it all the same, so it goes on working.
    Move it into a room, or draw the room around it.
- **When a sensor fails,** the others go on. The place is unknown only when
  none of its sensors is available, and nothing is empty before the sensors
  have connected or 90 s have passed after a start. Silly Walks notices by
  itself which sensors really see a place: one that hardly ever saw someone
  there does not count for it. While one is missing, *empty* can be wrong;
  the attribute `sensors_missing` says how many.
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
nobody is inside; its room and the floor stay what they are. A place you move
somewhere else is a new place in this sense; a small correction of its box,
with at least a third of the old box still inside, keeps its state. Places may
overlap.

## 9. From the first beta

In the first beta there were no rooms, and every place had sensors of its own.
A floor that exists keeps working as it is; nothing has to be done at once.
When you want rooms:

1. Draw them (step 3), all of them, corridors too. Until a place lies in one,
   a repair says so.
2. In each sensor (⋮ → *Change sensor*) choose the *Rooms it sees*. Until a
   sensor names the room of a place, the sensors stored in the place apply,
   as long as they may see it: a sensor with rooms sees only them and up to
   0.5 m around them. In between, a place that none of them may see is
   unknown, never empty, and a repair says so. It is covered again once a
   sensor names its room.
3. Remove ignore boxes that only kept out another room. Keep those for
   mirrors and ghosts.

Names, ids and history of places stay. When you remove a room, nothing else is
deleted: its places go to the room that now covers most of them, or lie in no
room, and sensors forget it. A sensor that has no room left counts everywhere
again.

## 10. When a place was wrong

1. Look at the place's *Reason* in its history: it says why the place was
   occupied or empty at each moment. The entity shows the text; an
   automation, the `reason` attribute and the replay use the code:

   | Text | Code |
   |---|---|
   | Someone is seen inside | `seen` |
   | Not seen, nobody left | `held` |
   | Not seen, a witness is on | `witness` |
   | Someone was seen leaving | `path_out` |
   | Everyone is seen elsewhere | `elsewhere` |
   | Nobody is home | `nobody_home` |
   | Emergency exit time passed | `emergency_exit` |
   | Unknown | `unknown` |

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

## 11. The page

**Silly Walks** in the sidebar (address `/silly_walks`) shows all floors at
once. It shows every floor and area of Home Assistant, also rooms without a
presence sensor (step 12). Floors, sensors and places are set up in the forms
of the integration; a room without a presence sensor is set up on the page. It
has the tabs *Today*, *Plan* and, for admins, *Setup*. Who sees the page is
chosen per person (below). Once you have added
people (step 14), the tab *People* joins them, and the header has the button
*We are leaving* (*We are here* while the home is away or on holidays).

**Today** starts with the status, one sentence in the colour of the state:

- "1 of 4 rooms occupied", or "No room occupied": counted over the rooms of
  all floors. "Somebody is there" means a floor is held occupied, for example
  by its door contact, while no room is. ", 2 unknown" adds the rooms that no
  sensor sees right now.
- "Nothing is known right now": every room is unknown, never empty (step 8).
- The second line says "All sensors report", "One sensor is silent" or how many
  things need you.
- "No data since …" with "What you see is from then." means the page lost its
  connection to Home Assistant for more than 10 s. It shows the last picture
  until the connection is back.

**Needs you** appears only when something does: a repair of Silly Walks, a
sensor that has been silent ("… is silent", with the floor and for how long;
the others go on, but the floor is unknown until it is back), or a floor that
is not running. *View* opens the repairs or the integration's page. The number on the tab *Today* is the
number of these things; it disappears at 0.

Below come the floors, the highest first, each with one card per room, like
the area card of Home Assistant: the symbol of the area, the name, the state
and since when ("Occupied since 14:05", "Empty since yesterday"). On a floor, rooms
with a presence sensor of this integration come first, then rooms with a
motion or presence detector, then rooms with other signals, then rooms with
none; equal ones stand in the order of your areas in Home Assistant. Areas
without a floor follow under "Other rooms", and outdoor areas come last. The symbol is the one of the area, and a floor takes the one of
its floor in Home Assistant. A card with a light blue ground and a person on
its symbol is *Occupied*; a plain one is *Empty*. *Hatched* is unknown, never
empty: with "Unknown" when nobody can say, "No sensor" when no sensor sees the
room, and "Unknown since …" with an exclamation mark on the symbol when a
sensor of the room has been silent. Beside the name of a floor stands one short
line, such as "2 occupied", "empty" or "no sensor"; "not available" is a floor
that is not running. A floor without rooms is one card, *Whole floor*, that
says "Somebody is here" when it is occupied. The people of rooms are not added
up.

A tap on a card opens the page of that room, at `/silly_walks/today/<id>`, with
an arrow back; the browser's *Back* works too. At the top stands its state with
since when, and below it why ("Somebody is seen", "Not seen, but nobody left",
"Its sensor is silent"). *What counts now* lists the sensors that see the room,
with "Reports" or "Silent since …", and its places, each with its state. *On the
plan* opens the floor. A floor without rooms has such a page too, and so has the
address of a room that is gone: it says so.

**Plan** shows the floor you choose, with the card of step 5, as large as the
page allows. Floor and view are chosen on one line above it. In *Live* it also
lists the rooms of the floor with their state (occupied, empty or unknown);
tap a room to open its page.

**Setup**, for admins only, has two ways at the top: *Overview* and *Step by
step*.

*Overview* has three boxes:

- *Areas*: *Rooms* (which areas of Home Assistant are rooms on the page, step
  12), *Floors and plan*, *People* and *House* (step 14). Each row opens its own
  page, with an arrow back.
- *Connections*: *Presence sensors*, how many answer and which floors have a
  silent one.
- *This page*: *Show in the sidebar* (off, the page stays at `/silly_walks`, for
  example for a link on a dashboard), *Who sees the page*, and *I have no sense of
  humour* (plain words only).

Every switch is saved at once; nothing restarts.

*Step by step* asks the same things one after the other, with a list of the
steps and "Step n of 5": *Rooms* ("Take over n rooms"), *People*, *House*,
*Picture* and *Who sees*. *People*, *Picture* and *Who sees* can be left out
(*Leave out*) and caught up later (*Catch up*); *Back* goes one step back. Every
step is saved at once, and where you stopped is kept in the "Rooms" entry, so
you can go on later, also on another device. At the end the summary says what
is set; *Change* opens a step again and *Go to Today* leaves.

**Floors and plan** lists the floors. A floor with a plan is always shown; one
without a plan has the switch *Show floor*. The page of a floor shows its
picture (step 13), its sensors and places, and links to Home Assistant's forms.
**Floors with a plan, their sensors and places are still changed in Home
Assistant's forms** (*Settings → Devices & services → Silly Walks*); *Setup* only
leads there.

**Who sees the page** is chosen per person and replaces the former choice
*Admins / Everybody*. Under *Setup* → *This page* → *Who sees the page* (or the
last step) every user has a switch, and everybody is on at the start. Admins are
always on and have no switch. A new user is on.

- Who is switched off has no entry in the sidebar and cannot open the page by
  its address. Silly Walks gives them nothing at all: no overview, live
  positions, heat map, picture or timeline, and they cannot press anything of
  the household. That includes the card on a dashboard: a user who is switched
  off sees the card's error, not the floor.
- A wall tablet that shows the page or the card stays switched on, as its user
  must be on.
- Anybody else is on, and sees what their rights allow. Changing anything stays
  with admins.
- The lock is on the server, but **it is not a lock on Home Assistant**: the
  entities stay as readable as Home Assistant makes them. Hiding the sidebar
  entry is comfort only.
- If you had chosen *Admins* before, only admins have the page until your first
  change in the list; then the list counts. **Switch off every user who should
  not see the page.**

**The order of the floors** follows Home Assistant's floors (*Settings →
Areas*): the one with the highest *Level* comes first. Silly Walks finds the
floor of an entry by its name or an alias; otherwise by the areas of the
entry's devices, the floor with most of them. A floor without a *Level* comes
after those with one, and one that is not found stands at the bottom.

## 12. Rooms without a presence sensor

Most rooms have no presence sensor, but Home Assistant knows *signals* there:
a motion detector, a button, a door, a light, a TV. Silly Walks turns the
signals of an area into *Occupied* for that room. It is a rougher guess than a
presence sensor: a room that is not seen is never reported empty unless a
detector says so.

**Set one up.** As an admin open the page of the room (tap its card on
*Today*) and tap *Set up*. The button is there only for rooms that are an area
of Home Assistant. *How do you know somebody is here?* lists the signals of the
room. *Add a signal* first offers what is in the same area; *Show everything
from Home Assistant* and the search reach the rest, at most 20 signals per room.
Each change is saved at once; nothing restarts, and no floor with sensors is
reloaded. Under the signals, *The last 24 hours like this* shows from the
history of Home Assistant how the room would have been, with the unsaved
settings (*Trial* below).

**Kinds of signals and their defaults.** Each signal has a role and minutes; you
can change both (0 to 240 minutes, at least 1 for what counts from a moment).

| Signal | Counts | Default |
|---|---|---|
| `binary_sensor` motion, occupancy, presence or moving (a *detector*) | while on, then its minutes | *Somebody is there*, 5 min |
| `event`, `button`, `input_button` | its minutes from the time in its state | *Somebody is there*, 30 min |
| `binary_sensor` door, window, opening or garage door | its minutes from each change between on and off: it counts that it moves, never that it is open | *Somebody is there*, 5 min |
| `media_player` that is a TV or receiver | while playing or on, then its minutes | *Only holds*, 10 min |
| other `media_player` | the same | *Somebody is there*, 10 min |
| `light`, `switch`, `input_boolean`, `fan`, other `binary_sensor` | while on, then its minutes | *Only holds*, 0 min |

Numbers are not signals; make a threshold helper in Home Assistant for one.
Entities of Silly Walks itself are refused.

**The two roles.** *Somebody is there* makes the room *Occupied* while it
counts. *Only holds* extends an occupancy, but never starts it: a light that
was forgotten does not make a room occupied. It holds for at most **4 hours**
after the last *Somebody is there* signal counted, and this time is fixed.

**Empty and unknown.** The first of these rules that fits decides:

1. A *Somebody is there* signal counts: *Occupied*.
2. The room was occupied, a *Only holds* signal counts and a *Somebody is there*
   signal counted less than 4 hours ago: *Occupied*.
3. A detector of the room is available: *Empty*. When one of several fails, the
   others go on.
4. Otherwise *Unknown*.

So a room without a detector is never *Empty*: it is *Occupied* or *Unknown*.
A room without any signal has no *Occupied* entity and reads *No sensor*. After
a restart, the room's state and the times of its signals are read back if they
were saved less than 12 hours ago; for the first 90 s, while a signal is
unavailable, the room is never *Empty*. Signals never change the state of the
home: a pet or a vacuum cleaner also triggers a detector.

**A detector that is stuck.** A detector that has been on for 24 hours without
reporting off no longer counts, neither as somebody nor for *Empty*, until it
reports off. It is a repair "… is stuck" under *Needs you*, and the page of the
room shows the signal as *Stuck*.

**Trial.** *The last 24 hours like this* needs the recorder. Without it the page
says so and everything else works. An entity that the recorder excludes has no
past in the trial.

**Hiding and outdoors.** Under *Setup* → *Rooms* an
admin can switch *Show* off for an area; under *Floors and plan*, *Show floor*
off for a floor that has no plan. A
hidden room is not on *Today* and does not count; its entity goes on. An area
marked *Outdoors* comes last, and outdoor areas and rooms without signals do not
count in the status. A floor without a *Level* stands after those with one; the
list links to Home Assistant's areas to set it.

**Take over detectors.** The button *Take over detectors* under *Setup* → *Rooms* sets up
every area that was never saved, counting its motion and presence detectors.
Nothing is made without a tap.

**Where it is stored.** The first save makes one entry *Rooms* in *Settings →
Devices & services*. It has one room per area, and the hidden and outdoor
areas. It has no forms: the list there only shows and deletes rooms.

**Adding a presence sensor later.** Draw a room (step 3) that belongs to the
same area: by its device's area, otherwise by its name or an alias of the area.
The *Occupied* entity of the area moves to the drawn room and keeps its entity
id, name, history and automations; *People* is added. From then on the sensor
decides, and every signal only holds, for at most 4 hours after somebody was
last seen steadily. A path into another room ends the hold of the signals too.
Removing the drawn room removes its entity, and the area makes a new one from
its signals.

## 13. A picture behind the plan

A picture of the home, seen straight from above (a floor plan, a drawing, a
photo), can lie behind the plan on the page and on the card. Without one the
plan looks as before. The rooms and places stay the boxes you drew.

**Add one.** As an admin open *Setup* → *Picture of the floor* of the floor and
tap *Choose a picture*. **PNG, JPG and SVG** work, up to 20 MB. The page draws
the file in your browser and sends a PNG or JPEG of at most 4096 px on the
longer side and 5 MB; a photo loses its location data on the way, and an SVG
is sent as a PNG, never as an SVG. *Night, if you like* takes a second picture
for the dark theme; it needs the same shape (width to height within 1 %) as the
day picture. Without it the day picture is also shown at night.

**Fit it.** Until it is fitted the picture is not drawn behind the plan. In
*Two points you know* tap two points whose place you know, for example two
corners of rooms: each **first on the picture, then on the plan**. On the plan
a tap within 22 pixels of a corner of a room sticks to that corner. Choose two
points far apart: too close together they are refused, and you tap again.
*Start again* clears the points. After the fourth tap the page says *Saved:
both points fit*, and the picture is moved and scaled to fit the plan. With the
keyboard, each side has a cross: arrow keys move it (Shift for larger steps)
and Enter sets the point. The floor needs its rooms first: the plan for
tapping is an outline of them. Once fitted, the plan shows the picture's walls
around the floor's box, up to 0.75 m on each side; the box itself, and what
counts as a sighting, do not change.

**Remove it.** *Remove picture* deletes both pictures and the points. The plan
looks as before; rooms and places stay. A new day picture of another shape also
drops the points and the night picture no longer fits.

**Where it is stored, who sees it.** The files are in Home Assistant's
configuration folder, `silly_walks/pictures/<floor>/`, so they are part of a
backup; their size and the two points are in `.storage`. They are delivered only
through Silly Walks' own address, to people who are signed in and may read the
floor, never through `/local` or `www`. Only admins add, fit or remove a
picture. A floor plan shows how you live: keep it private and use an invented
one when you post a screenshot.

## 14. People and the home

Silly Walks can also say who is at home and whether the home is *home*,
*asleep*, *away* or on *holidays*. It is optional: without it nothing of this
appears. It reads states of Home Assistant only (the `person` entities and a
sleep signal you choose) and never a position; no dot on a plan gets a name. The
exact rules are in [`docs/household.md`](household.md), the sleep rule in
[`docs/sleep.md`](sleep.md).

### Adding people

Either open *Settings → Devices & services → Add integration → Silly Walks* and
choose *People and the home*, or, as an admin, open the page's *Setup* →
*People* and tap *Add a person*; the page creates the one entry *Household* on
the first save. The entry has no forms of its own: people and the home are set
up on the page, and every setting works at once.

Per person, chosen from the people of Home Assistant (*Create a person in Home
Assistant* opens its own page):

- **Colour**: the badge of the person on the page.
- **The signal can stay behind**: for a key fob or a tablet that is often left
  at home. Such a person counts as at home, but the home then says *perhaps
  empty* when only such signals are left.
- **Sleep signal**: one entity that is on while the person sleeps (a switch, an
  input boolean, a binary sensor or a schedule), or the signs of
  [`docs/sleep.md`](sleep.md). Without either, the person is never *asleep*.

For the home, under *Setup* → *House*: **Away after**, how many minutes a
person must be gone before they are *away* (5 at the start, 0 to 60), and the
times the sleep rule uses.

Who may do what: admins set up. Everybody who may see the page (admins, and
others who are switched on under *Setup*) may press *We are leaving*, *That is
wrong* and *Undo*, and switch the visitors.

### The states and the rules, in plain words

A person is *home*, *asleep*, *away* or unknown. Coming home counts at once;
leaving counts after *Away after* minutes without a break. *Asleep* means at
home with the sleep signal on. Nobody who is unknown is taken for away.

The home is the first that fits: *holidays* (set by hand, until somebody comes
home), *away* after *We are leaving*, *asleep* (everybody at home is asleep;
visitors do not count), *home* (somebody or visitors are there), *away* (nobody
is), otherwise unknown, never *away* in its place. When only people whose signal
can stay behind are left, the home stays *home* with *perhaps empty*.

**We are leaving.** The last one to go presses it, and the home is *away* at
once. It asks *Away* or *Holidays* and never who stays: **who leaves somebody at
home does not press.** After 5 minutes only signals that cannot stay behind
count. If somebody with such a signal is still there, or visitors are switched
on, the home is *home* again and says who ("… is still here"). Later, somebody
who was gone and is there again ends *away* and *holidays*. The button turns
into *We are here* while the home is *away* or on holidays.

**That is wrong.** On the page of a person or of the home it sets the state by
hand. It holds until something really changes: what the signals of the person
say, or somebody coming home. The last press has *Undo* for as long as it is the
last; after a restart nothing can be undone.

**Visitors.** The switch *Visitors* says that guests are here. They count as
"somebody is there" but do not end holidays and do not count for *asleep*. An
automation can switch it, for example with a guest mode of your own.

**A wall button by the door.** The button *We are leaving* does exactly what the
page's button does, so any button of any make can press it; no code of ours is
involved. For example, a long press on a button by the door (invented ids):

```yaml
automation:
  - alias: "Hall button: we are leaving"
    triggers:
      - trigger: state
        entity_id: event.hall_button
        attribute: event_type
        to: long_press
    actions:
      - action: button.press
        target:
          entity_id: button.home_leaving
```

Adjust the trigger to what your button reports.

### The entities

Every entity is named by its device; the device of a person has the person's
name. The ids are those of a home and a person called *Alex*; an entity that
exists already keeps its id.

| Entity | What it is |
|---|---|
| `sensor.home_status` | `home`, `asleep`, `away` or `holidays`; *unknown* when nothing is known. Attributes `reason`, `since`, `perhaps_empty`. |
| `sensor.alex_status` | `home`, `asleep` or `away`, one per person. Attributes `reason`, `since`. |
| `switch.home_holidays` | On while the home is on holidays; switch it by hand. |
| `switch.home_visitors` | On while visitors are here. |
| `switch.alex_asleep` | On while the person is asleep; only for a person whose sleep is known. Turning it on sets it by hand, and is refused for somebody who is away. |
| `button.home_leaving` | *We are leaving* (away), the same as the page's button. |

### Privacy

The page shows names, states and reasons to whoever may see it and may read the
home's status entity: admins, and those who are switched on under *Setup*. It
shows no position next to a name. Diagnostics hold how many people and which
kinds of signs, no names, states or times, and the log says "person 1".

The states are in Home Assistant's recorder like every other entity, and the
timeline of the last 24 hours (for the home, a person or a room) is read from
it. If you do not want who was at home, and when, to be kept, exclude the
entities in `configuration.yaml` (your own ids):

```yaml
recorder:
  exclude:
    entities:
      - sensor.home_status
      - sensor.alex_status
      - sensor.robin_status
      - switch.alex_asleep
      - switch.robin_asleep
      - switch.home_holidays
      - switch.home_visitors
```

Restart Home Assistant after the change. There is then no history of them, and
so no timeline: its bar stays *unknown*.

### Running beside an existing solution

Silly Walks writes only its own entities: it changes no helper, automation or
switch of yours. So run it beside what you use today and compare for seven
days, for example with the history of `sensor.home_status` and of your old
`input_select.home_mode` in one card. Explain every difference: is the old one
wrong, or is a sensor, a sleep signal or *Away after* set differently? Change
the settings until you trust it.

### Switching over, and back, in one step

Nothing below changes anything until you run a script. The ids are invented:
`input_select.home_mode` is your old helper, with the options `home`, `asleep`,
`away` and `holidays` (or map them in the template), and
`automation.home_mode_old` is the automation that fills it today.

First an automation that copies `sensor.home_status` into the old helper. It
ignores *unknown* and *unavailable*, and it is **off at first**: switch it off
in the UI right after you add it, so it writes nothing yet.

```yaml
automation:
  - id: home_mode_from_silly_walks
    alias: home_mode_from_silly_walks
    triggers:
      - trigger: state
        entity_id: sensor.home_status
    conditions:
      - condition: template
        value_template: >-
          {{ states('sensor.home_status') not in ['unknown', 'unavailable'] }}
    actions:
      - action: input_select.select_option
        target:
          entity_id: input_select.home_mode
        data:
          option: "{{ states('sensor.home_status') }}"
```

Then one script to switch over and one to go back:

```yaml
script:
  home_mode_to_silly_walks:
    alias: Home mode from Silly Walks
    sequence:
      - action: automation.turn_off
        target:
          entity_id: automation.home_mode_old
      - action: automation.turn_on
        target:
          entity_id: automation.home_mode_from_silly_walks
      # Copy the state of now once, without waiting for a change.
      - action: automation.trigger
        target:
          entity_id: automation.home_mode_from_silly_walks
        data:
          skip_condition: false

  home_mode_back_to_old:
    alias: Home mode back to the old automation
    sequence:
      - action: automation.turn_off
        target:
          entity_id: automation.home_mode_from_silly_walks
      - action: automation.turn_on
        target:
          entity_id: automation.home_mode_old
```

The old automations are switched off, not deleted, so going back is one script,
and every automation that reads `input_select.home_mode` stays as it is. If
something else presses your old *leaving* button, let it press
`button.home_leaving` too (see the wall button above).

## 15. Sleep

*Asleep* for a person (the states above) needs a sleep signal. Silly Walks can
take it from an entity you already have or recognise it itself from signs.
Nothing of this is on until you choose it per person, and it reads states of
Home Assistant only, never a position. The exact rules are in
[`docs/sleep.md`](sleep.md).

### The three ways

As an admin, open the page's *Setup* → *People*, choose the person and answer
*How is sleep known?*:

- **Not at all**: the person is never *asleep*.
- **A switch or schedule**: one entity that is on while the person sleeps (a
  `binary_sensor`, `input_boolean`, `switch` or `schedule`). Silly Walks follows
  it.
- **Signs**: Silly Walks decides from these settings:
  - **Bed**: a `binary_sensor` or `input_boolean` that is on while the bed is
    occupied, for example a place of Silly Walks.
  - **Signs of their own**: up to 5 entities (`binary_sensor`, `input_boolean`,
    `switch` or `schedule`) such as "the phone is charging". One that is on is
    enough. A bed and at least one sign are needed; without them nothing is
    saved.
  - **Speaks against it**: up to 5 entities (the same kinds, and `light`) that
    hold sleep back while one is on, for example the person's desk.
  - **Their room**: the room that shows a moon while the person sleeps.

Under *Setup* → *House* the four **Sleep times** apply to everybody. The defaults
are *Night starts* 20:00, *Falling asleep until* 08:00, *Earliest wake-up* 05:30
and *Everybody awake at* 12:00, in the home's local time. They must fit in this
order: earliest wake-up, falling asleep until, everybody awake at, night starts;
otherwise the page says so and does not save them.

**The rules in plain words** (with signs):

- Somebody falls asleep only in the night, when they are at home, the bed has
  been occupied for 5 minutes, at least one sign is on and nothing speaks
  against it. Without a sign nobody falls asleep, however long they lie there.
  A bed that was off for less than 10 minutes still counts as occupied.
- Somebody who was woken since the night began does not fall asleep again that
  night by themselves.
- Leaving home ends sleep at once.
- In the first 45 minutes, somebody who gets up is awake again once every sign
  has been off for 2 minutes or something speaking against it has been on for 2
  minutes. They may fall asleep again at once.
- After that, and before the earliest wake-up, nothing wakes anybody except
  leaving home. From then on in the morning sleep ends when every sign has been
  off for 2 minutes (if a sign was on during this sleep), when the bed has been
  empty for 30 minutes, or when something speaking against it has been on for 2
  minutes.
- At *Everybody awake at* sleep ends, whatever the signs say.
- A sleep set by hand, with the switch *Asleep*, is not undone by what was
  already true at the press: a bed that was empty or a desk that was in use at
  that moment does not wake the person; something that happens after it can.
- A restart keeps what was known if it is not older than 12 hours.

### Signs

- **A phone that charges.** The companion app of Home Assistant has the sensor
  *Is charging* (a `binary_sensor`). It is a fine sign for somebody who puts the
  phone on the charger at night. Choose it under *Signs of their own*.
- **A phone that reports a sleep confidence** (a number from 0 to 100) needs a
  second sign: a *Threshold* helper (*Settings → Devices & services → Helpers →
  Create helper → Threshold*) on that sensor, with *Upper limit* `47.5` and
  *Hysteresis* `27.5`. It turns on above 75 and off below 20 and ignores a
  value that wobbles in between. Choose the helper as a sign.
- **Two people in one bed** each need a sign of their own: their own phone, not
  the other's. The bed is shared; a sign they share would put both to sleep.

### A schedule for a child

For a child, whose bedtime you set yourself, use a `schedule` helper (*Helpers →
Create helper → Schedule*) with the hours of sleep and choose it as the person's
sleep entity under *A switch or schedule*. Locking somebody in bed at the end of
the schedule is not part of this: that is an automation of your own.

### The moon

The room chosen as *Their room* looks occupied, shows a moon in place of the
person and says *Asleep* on the page, as long as the person sleeps.

### The entities

| Entity | What it is |
|---|---|
| `switch.alex_asleep` | On while Alex is asleep, for a person whose sleep is known. Turning it on sets it by hand, and is refused for somebody who is away. |
| `sensor.alex_status` | Is `asleep` with it; the attributes `reason` and `since` say why. |

### Running beside an existing solution

Silly Walks writes only its own entities and switches nothing of yours. Run it
beside the solution you have now for **seven nights**, and put
`switch.alex_asleep` and your old switch or helper in one history card. It is
good when:

- **none missed**: every night the old one says asleep, *Asleep* does too;
- **nobody asleep who is not**: *Asleep* is never on when nobody sleeps;
- **at most 10 minutes later**: *Asleep* comes on at most 10 minutes after the
  old one.

Explain every difference before you switch: is a sign missing, the bed too
short, a time set differently? Change the settings until you trust it.

### Switching over, and back, in one step

Nothing below changes anything until you run a script. The ids are invented:
`input_boolean.alex_asleep` is your old helper and `automation.alex_sleep_old` is
the automation that fills it today.

First an automation that copies `switch.alex_asleep` to the old helper. It reacts
only to *on* and *off*, so *unknown* and *unavailable* are ignored, and it is
**off at first**: switch it off in the UI right after you add it.

```yaml
automation:
  - id: alex_sleep_from_silly_walks
    alias: alex_sleep_from_silly_walks
    triggers:
      - trigger: state
        entity_id: switch.alex_asleep
        to:
          - "on"
          - "off"
    actions:
      - action: "input_boolean.turn_{{ states('switch.alex_asleep') }}"
        target:
          entity_id: input_boolean.alex_asleep
```

Then one script to switch over and one to go back:

```yaml
script:
  alex_sleep_to_silly_walks:
    alias: Alex sleep from Silly Walks
    sequence:
      - action: automation.turn_off
        target:
          entity_id: automation.alex_sleep_old
      - action: automation.turn_on
        target:
          entity_id: automation.alex_sleep_from_silly_walks
      # Copy the state of now once, without waiting for a change; unknown is ignored.
      - condition: state
        entity_id: switch.alex_asleep
        state:
          - "on"
          - "off"
      - action: "input_boolean.turn_{{ states('switch.alex_asleep') }}"
        target:
          entity_id: input_boolean.alex_asleep

  alex_sleep_back_to_old:
    alias: Alex sleep back to the old automation
    sequence:
      - action: automation.turn_off
        target:
          entity_id: automation.alex_sleep_from_silly_walks
      - action: automation.turn_on
        target:
          entity_id: automation.alex_sleep_old
```

The old automations are switched off, not deleted, so going back is one script,
and everything that reads `input_boolean.alex_asleep` stays as it is.
