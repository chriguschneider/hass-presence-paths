# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
Release tags carry a `v` prefix (e.g. `v0.1.0`); the release workflow turns
an annotated tag into a GitHub release using the matching section below as
release notes.

## [Unreleased]

**Going back to v0.1.0-beta.1:** make a backup before the update. After going
back, places added since have no sensors of their own, and the first beta
leaves them out with a repair. The rooms a sensor sees are ignored, so every
sensor counts everywhere again. The file of the heat map stays in `.storage`
and is not used. Places that existed before keep working.

### Changed

- **Setup and who sees the page:** the page has a tab *Setup* for admins, as an
  overview or *Step by step* (rooms, people, house, picture, who sees), and
  lists floors and their pictures. Floors with a plan, their sensors and places
  are still changed in Home Assistant's forms. The choice *Admins / Everybody*
  is replaced by a switch per user: everybody is on at the start, admins always,
  and a user who should not see the page **must be switched off** under *Setup*
  (if you had chosen *Admins*, only admins see it until your first change
  there). Who is switched off gets nothing from Silly Walks, also not the card
  and its picture; a wall tablet that shows the card stays switched on. The
  entities stay readable as before; requires restart.

### Added

- **Sleep:** say per person how sleep is known: not at all, from a switch or
  schedule you already have, or from signs (a bed, for example the phone
  charging, and what speaks against it). Silly Walks then knows who is asleep
  and when, with a switch *Asleep* per person that you can also press by hand,
  and a moon in the person's room on the page. Only states are read, never a
  position. The setup guide shows how to run it beside what you have now for
  seven nights and switch over and back in one step; requires restart.
- **Rooms:** a floor has rooms, each a name and one or more boxes, added and
  changed like a place. A sensor sees the rooms you choose in *Rooms it sees*:
  a sighting counts only in such a room or up to 0.5 m beside it. A room is
  occupied or empty with *Occupied* and *People*, and it hangs between the
  floor and its sensors and places in the device list. The floor's door
  contact never holds a room. A sensor without rooms sees everything, as
  before; requires restart.
- **Heat map, off until you switch it on:** under the floor's *Reconfigure*.
  It keeps, per spot of 10 cm, how long somebody stayed, how often somebody
  walked through and which sensors saw somebody: sums only, no times, no
  paths, no names, stored on this device for the map card. The button *Delete
  heat map* empties it; switching the option off or removing the floor
  deletes it. After a sensor was moved, the card says that part of the
  picture is from its old position. Diagnostics tell only whether it is on
  and how many cells it has; requires restart.
- **The Silly Walks card shows a floor live:** its rooms, places and sensors,
  and a dot for every person the sensors see, moving once per second. An
  occupied place turns blue; one held with nobody seen in it gets a dashed
  circle; one that is unknown (no sensor available, just started, or a new
  place) is hatched grey with a "?", and so is an unknown floor. A sensor is a dot with a light fan
  in the direction it looks. The card and its settings speak English and
  German, following your language. Add it on a dashboard and choose the
  floor; requires restart.
- **Heat map and coverage on the card:** buttons above the plan switch
  between *Live*, *Heat map* and *Coverage*, and the card option *view*
  chooses the first. The heat map shows in blue where people stayed and in
  orange where they walked through, each with a check box; coverage shows
  in blocks of 30 cm what one, two or three and more sensors see, and a tap
  on a sensor shows
  only its part. Both need the floor's heat map switched on; requires
  restart.
- **Rooms on the card:** an occupied room turns light blue, and the card
  option *Room* shows one room instead of the whole floor. Below the coverage
  a list says how much of each room was seen so far, and by which sensor;
  requires restart.
- **How many sensors are missing:** *Occupied* of every place, room and the
  floor has the attribute `sensors_missing`, the number of its sensors that
  are offline or have not connected yet. An automation that must not act on
  a wrong "off" checks that it is 0; requires restart.

- **Silly Walks has its own page in the sidebar.** All floors above each
  other, each room occupied, empty or unknown, what stands out, and the plan
  of each floor, without building a dashboard. At first only admins see it;
  an admin can open it to everybody or take it out of the sidebar under
  *Setup* on the page; requires restart.

- **A little humour on the page, beside the plain words, never instead of
  them:** "All walks approved" when everything is fine, "How not to be seen"
  on the page of an unknown room and "Groundhog Day" for a stuck detector.
  Admins switch it off for everybody under *Setup*, "I have no sense of
  humour"; requires restart.

- **Rooms without a presence sensor:** the page shows every floor and area of
  Home Assistant, not only floors with sensors. An admin opens a room, taps
  *Set up* and says which signals tell that somebody is there: motion and
  presence detectors, buttons, doors, lights, a TV. Each signal is *Somebody is
  there* or *Only holds* (it extends an occupancy for at most 4 hours, but
  never starts one) and counts for its minutes. The room gets *Occupied*; it is
  *Empty* only while a detector is available, else *Unknown*, and a room
  without a signal reads *No sensor*. A detector that has been on for 24 hours
  is stuck: it does not count, and a repair under *Needs you* says so. A trial
  shows the last 24 hours with the settings before you save them (it needs the
  recorder and misses entities the recorder excludes). Under *Setup* you hide
  areas, mark them as outdoors and take over the detectors of all areas with
  one button. Saving a room never restarts a floor. When you later draw a room
  for the same area, it takes over the *Occupied* entity with its id, history
  and automations, and the signals only hold. One entry *Rooms* in Home
  Assistant holds it all; requires restart.

- **A picture behind the plan:** an admin adds a picture of the floor seen
  from above (PNG, JPG or SVG; a floor plan, a drawing or a photo) under
  *Setup* → *Picture of the floor*, and optionally one for the dark theme.
  The picture is fitted by tapping two known points, for example two room
  corners, each first on the picture and then on the plan; the page then
  moves and scales it to fit. It lies behind the plan on the page and on
  the card, light and dark; without one the plan looks as before. Pictures
  are kept in Home Assistant's configuration folder, so they are in your
  backup, and only people who are signed in and may read the floor can open
  them; requires restart.

- **People and the home:** under *Add*, *People and the home* (or on the page
  under *Setup* → *People*) you add the people of Home Assistant, each with a
  colour, whether their signal can stay behind (a key fob) and an optional sleep
  signal. Silly Walks then says if the home is *home*, *asleep*, *away* or on
  *holidays*, and why. Somebody who left is away only after 5 minutes, and a
  state set by hand holds until something really changes. New entities: `sensor.home_status`, a status sensor per person,
  the switches *Holidays*, *Visitors* and *Asleep*, and the button
  `button.home_leaving`, which any wall button can press. The setup guide shows
  how to run it beside what you have and switch over, and back, in one step;
  requires restart.
- **On the page: tiles, *People* and *We are leaving*:** *Today* shows the home
  and each person, the tab *People* lists them with the visitors, and the
  button *We are leaving* asks *Away* or *Holidays*, never who stays. *That is
  wrong* sets a state by hand and *Undo* takes back the last press. A bar shows
  the last 24 hours of the home, a person or a room, read from the recorder;
  requires restart.

### Changed

- **Devices of Silly Walks are marked as services.** Floors, rooms, places,
  sensors, the home and people are not hardware, so Home Assistant and
  integrations that watch devices no longer take every room for a real device.
  Names, areas and entities stay the same; requires restart.
- **The plan draws a place only where it lies in its room.** Places are set
  larger than their room on purpose, because sensors are inexact; they no
  longer stick out over the walls. A person counted in a room is drawn inside
  it, and the heat map and coverage are cut at the outer walls. Display only:
  rules, entities and stored values keep using the whole box; requires restart.
- **A place has no sensors of its own any more.** It lies in a room, and the
  sensors that see that room cover it. **What you need to do:** nothing at
  once. Without rooms, existing places keep the list of sensors stored in them
  and work as before, but that list can no longer be changed in a form, only
  through rooms: to change it, draw the room and choose it in the sensors
  (*Rooms it sees*). To add a new place, draw its room first. Most ignore
  boxes can go afterwards. Names, ids and history stay; requires restart.
- **When a sensor fails, the others go on.** A place or the floor is *unknown*
  only when none of its sensors is available. A sensor that hardly ever saw
  someone in a place does not count for it. **What you need to do:** if an
  automation must not act while a sensor is missing, add the condition
  `sensors_missing` = 0. After a start, places wait up to
  90 s for a sensor that does not connect; requires restart.
- **Clearer forms and buttons:** the button for a new floor is called *Add
  floor* (not *Add hub*), and the buttons on the page of the integration stand
  in the order room, sensor, place. The help for *Ignore boxes* is now shown,
  boxes say how to read their list, and the follow-up pages no longer name a
  button that Home Assistant may rename; requires restart.
- **Recordings of a floor with rooms have format 2.** Replay them with the
  `scripts/replay.py` of this version; a floor without rooms writes format 1
  as before; requires restart.
- **New icon:** a man in a bowler hat on a silly walk, seen by a sensor;
  requires restart.
- **The card looks like the Silly Walks page:** an occupied room is light
  blue, an occupied place a stronger blue (a little lighter on a dark theme),
  instead of the theme's green. The dashed circle *Not seen, still there* has
  the theme's colour. *Live*, *Heat map* and *Coverage* are one rounded group,
  and every button and check box takes taps on 44 px. In the card's form,
  *View* now comes before *Title*. The plan has walls around the floor and
  between the rooms, and names are small and the same size on every screen,
  on top of everything, so no dot ever covers one; requires restart.

### Fixed

- **Three wrong lines of the page.** *Who sees the page* says "Admins only"
  while that former choice still holds, the rule for *Away* says "1 minute"
  instead of "1 minutes", and the home says "{name} is here" instead of "came
  home" when nobody was seen arriving; requires restart.
- **Two quick area switches no longer undo one another.** Pressing a second
  switch while the first is still being saved or read back keeps both, and the
  last save holds both; requires restart.
- **Hidden floors and areas, repairs and room signals.** A floor that got a
  plan after it was hidden shows its areas again and can be changed on the
  areas page; an area switched off with *Show* no longer leaves its drawn room
  on *Today*; a stuck signal in a room that a drawn room took over is a repair
  for everybody who may read that floor, and repairs of hidden areas are
  gone; a signal saved with 0 minutes no longer blocks every later save of
  its room; a signal removed on the room page is offered under *Add a signal*
  at once. *Requires restart.*
- **Places:** someone unseen for more than 3 s no longer counts the time
  before the gap towards a place. Walking past a bed with a short dropout can
  no longer leave it occupied. *Requires restart.*
- **A new place no longer makes its room and the floor unknown.** Drawing a
  place made an empty floor unknown for up to 10 minutes, and much longer
  where people often pass: everybody walking through started the 10 minutes
  again. Now the new place alone is unknown until its sensors have seen that
  nobody stays in it, and people who only pass through do not make it wait
  longer; requires restart.
- **A place drawn somewhere else starts afresh.** Moving a place kept the
  count of its old spot: a bed drawn elsewhere stayed occupied for hours, or
  was reported empty at once although somebody slept there. Now a place moved
  to another spot is treated as a new place, unknown for up to 10 minutes,
  until its sensors have seen that nobody is in it. A small correction of its box, with
  at least a third of the old box still inside, keeps its state; requires
  restart.
- **A floor whose setup fails no longer keeps its sensors connected**, and
  every retry no longer adds another connection per sensor; requires restart.
- **A new place with a short emergency exit time is no longer empty at the
  first connect:** the exit time now counts only once its sensors have
  connected, not while they are still starting up; requires restart.
- **Changing a damaged place no longer crashes the form:** when a repair asks
  you to fix a place with missing or broken settings, the form now opens with
  defaults for those fields so you can save it; requires restart.

### Under the hood

- The card consists of several files now, and their address changes with
  their content.

## [v0.1.0-beta.1] — 2026-12-31

![A desk in Home Assistant's history: the sensor loses the person twice, but Occupied stays on until someone is seen leaving.](https://raw.githubusercontent.com/chriguschneider/hass-silly-walks/master/docs/images/desk-history.png)

**The light stays on when you sit still.** Silly Walks follows people across
your Shelly Presence Gen4 sensors. Whoever sat down at the desk or went to
bed is still there until someone is seen leaving, even when the sensor loses
them.

This first beta is for people with such a sensor who like to test. In the
Marketplace choose *Include pre-releases* in the ⋮ menu of Silly Walks, then
install it.

**What you need to do:** restart Home Assistant, add *Silly Walks* and follow
the [setup guide](https://github.com/chriguschneider/hass-silly-walks/blob/master/docs/setup.md).

### Details

#### Added

- **Places that stay occupied until someone leaves.** A bed, desk, shower or
  other place is a box on your plan. It stays occupied while people lie or
  sit still unseen, until someone is seen leaving it or its emergency exit
  time has passed. With the people who live on the floor set, it also
  empties when nobody is home or when everybody at home is seen elsewhere.
- **Places count people**, up to how many fit: one person getting out of a
  bed for two leaves it occupied for the other.
- **Several Shelly Presence Gen4 per floor**, read live over the local
  network. A person seen by two sensors counts once, and the floor's number
  of people stays steady while they walk around.
- **Entities:** every place is a device with *Occupied*, *People* and
  *Reason*, the floor has *Occupied* and *People*, every sensor *Connected*.
  *Occupied* carries the reason and when someone was last seen, never a
  position.
- **Unknown, never wrongly empty:** a place is *unknown* while one of its
  sensors is offline, after a start or reload until its sensors have
  answered, and while a sensor sends positions that cannot be read. A new
  place is unknown for up to 10 minutes, until its sensors have seen it
  empty.
- **Witnesses** such as a PC in use or steam in the shower keep a place
  occupied; they never make it occupied.
- **The floor** is occupied while a place is or someone is seen, then for
  5 minutes, or with a closed door contact for up to 12 hours.
- **Set up in the UI:** add a floor by its name; its box, door contact,
  people and a switch for guests without a phone are under *Reconfigure*.
  Add, change and remove sensors (position, viewing direction, correction,
  ignore boxes) and places on the floor's page. The sensor's host is checked
  and every problem explained.
- **Kinds with sensible defaults:** the kind of a place fills in how many fit,
  how long someone must stay, the release delay and the emergency exit time.
  Values you keep follow the kind when a later version improves it.
- **Survives a restart:** occupied places stay occupied across a restart or
  reload, for up to 12 hours. The saved state holds counts and times, never
  a position.
- **Repairs** name a place whose sensors were all removed, a sensor or place
  whose settings cannot be used, and a recording that hit its size limit.
- **Record a scene** for up to 24 hours and replay it with
  `scripts/replay.py` to find out why a place was wrong. A recording shows
  how people live: never attach it to a public issue.
- **Diagnostics** you can attach to a public issue: no names, entity ids,
  hosts or coordinates.
- **A setup guide** for drawing the plan, measuring a sensor and checking it
  with a test place. The forms are in English and German.

#### Under the hood

- A pure Python engine decides for the whole floor once per second;
  recorded steps replay exactly (ADR-0003).
- The coordinator only wakes listeners when a published value changes.

[Unreleased]: https://github.com/chriguschneider/hass-silly-walks/compare/v0.1.0-beta.1...HEAD
[v0.1.0-beta.1]: https://github.com/chriguschneider/hass-silly-walks/releases/tag/v0.1.0-beta.1
