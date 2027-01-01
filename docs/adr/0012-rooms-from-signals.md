# ADR-0012: Rooms from signals

- **Status:** Proposed
- **Date:** 2027-01-01

## Context

Rooms exist today only as boxes on the plan of a floor with sensors
(ADR-0008), added in forms. Most rooms of a home have no presence sensor, but
Home Assistant knows signals there: motion detectors, buttons, doors, lights,
media players. The page is to show every room (#186), and admins are to set
rooms up there.

Two facts of the code shape the decision:

- Every saved subentry of a floor reloads the floor
  (`__init__.py`, `_async_update_listener`): all sensor connections close.
- A floor of Home Assistant without presence sensors has no config entry, and
  a room of `model.py` needs boxes.

## Decision

**A room from signals is an area of Home Assistant** with a list of signals.
Each signal has a role, *present* ("somebody is there") or *holds* ("only
holds"), and the minutes it goes on counting.

| Kind (domain, device class) | Counts | Default |
|---|---|---|
| `binary_sensor` motion, occupancy, presence, moving (a **detector**) | while on, then its minutes | present, 5 |
| `event`, `button`, `input_button` | its minutes from the time in its state | present, 30 |
| `binary_sensor` door, window, opening, garage_door | its minutes from each change between on and off ("it moves", never "it is open") | present, 5 |
| `media_player` of device class tv or receiver | while `playing` or `on`, then its minutes | holds, 10 |
| other `media_player` | the same | present, 10 |
| `light`, `switch`, `input_boolean`, `fan`, other `binary_sensor` | while on, then its minutes | holds, 0 |

Numbers are not signals: a threshold helper of Home Assistant makes one.
Entities of this integration are refused. Minutes are 0 to 240, at least 1 for
what counts from a moment.

**The rule** is pure Python in `engine/signals.py` (ADR-0003), the first that
fits:

1. A *present* signal counts: **occupied**.
2. The room was occupied, a *holds* signal counts and a *present* signal
   counted less than **4 hours** ago: **occupied**. What only holds never
   starts occupancy (as a witness in ADR-0004), and a light that was forgotten
   ends (as the emergency exit time in ADR-0004).
3. A detector of the room is available: **empty**. When one of several fails,
   the others go on (ADR-0004).
4. Otherwise **unknown**. A room without a detector is never empty. A room
   without signals has no entity and reads *No sensor*.

**A stuck detector** that has been on for 24 hours without an `off` no longer
counts, neither as somebody nor for *empty*, until it reports `off`. An outage
in between does not restart the 24 hours. It is a repair and appears under
*Needs you*.

**After a restart** occupancy, the times of the signals and since when a
detector is on are read back, if saved less than 12 hours ago. An event or a
button carries its time in its state. A door or a signal that comes back from
`unavailable` counts nothing by itself. During the first 90 s, while a signal
is unavailable, the room is never *empty*: it stays occupied when it was, else
unknown.

**Storage: one config entry "Rooms" of its own**, a second kind of entry, with
one subentry `signal_room` per area (`unique_id` = area id; data: the signals).
The entry also holds which floors and areas are hidden and which areas are
outdoors. It is created by the first save from the page, not by *Add*.

- Not subentries of a floor: saving one would reload the floor and close its
  sensor connections, and floors without sensors have no entry.
- Not a `Store`: entities and devices need a config entry; subentries are
  removed, backed up and listed by Home Assistant.
- The update listener of this entry **applies changes in place and never
  reloads**, neither itself nor any floor. So changing a room from signals
  cannot restart a floor with sensors. #137 is not needed for this.
- Everything that walks over the entries asks `floor_entries` for the floors
  (ADR-0011).

**Entities:** one `binary_sensor` *Occupied* per room with at least one signal,
with the attributes of a drawn room (`reason`, `last_seen`,
`sensors_missing`). No number of people. Signals never change the state of the
home (#187): pets and vacuums trigger detectors.

**Adding a presence sensor later.** The user draws a room that belongs to the
same area (by its device's area, otherwise its name or alias). Then:

- The *Occupied* entity of the area moves to the drawn room: new unique id,
  config entry, subentry and device in the entity registry. Entity id, name,
  history and automations stay. No second *Occupied* is made; *People* is
  added, as for every drawn room.
- The signals stay in the "Rooms" entry, so changing them still reloads
  nothing. The sensor decides, and every signal, *present* ones too, only
  holds: at most 4 hours after somebody was last seen steadily. A path into
  another room ends the hold of the signals as well.
- Removing the drawn room removes its entity, as today; the area makes a new
  one.

**The page** shows every floor of Home Assistant with its areas, highest
`level` first, then floors without one, then areas without a floor ("Other
rooms"), then everything outdoors. Rooms on a floor: 1 a presence sensor of
this integration, 2 a detector, 3 other signals, 4 none; equal ones in the
order of the areas. An admin can hide an area, or a floor that has no plan.
Hidden rooms are not on *Today* and do not count; their entities go on.
Outdoor rooms and rooms without any signal do not count in the status.

**Commands.** Each checks the rights itself (ADR-0011). All new ones are for
admins only (`require_admin`), reading ones too, because they carry entity ids
and history:

| Command | Does |
|---|---|
| `silly_walks/room` | the signals of one area and what could be added |
| `silly_walks/room/save` | replaces them |
| `silly_walks/room/preview` | the last 24 hours with unsaved signals, from the recorder |
| `silly_walks/areas` | floors and areas with level, hidden, outdoors |
| `silly_walks/areas/save` | hidden and outdoors |
| `silly_walks/areas/take_detectors` | saves every area that was never saved with its detectors |

`silly_walks/overview` stays for everybody and holds no entity id. It now holds
area ids, as the address of a room, and the names and states of signals. A room
from signals is in it for who may read its *Occupied*; an area without signals
for everybody.

## Open questions

1. **How long may "only holds" go on?** Recommended: 4 hours after the last
   *present* signal, not configurable for now.
2. **Detectors without setup?** Recommended: nothing is made by itself; one
   button under *Setup* takes over the detectors of all areas.
3. **Is it right that a room that gets a presence sensor keeps its entity and
   gains *People*?** Recommended: yes (as above).

## Consequences

- Amends ADR-0005 (a second kind of entry), ADR-0008 (a room need not have
  boxes) and ADR-0011 (commands that change something, the content of the
  overview, the order). The amendment sections are added when this ADR is
  accepted, as are these lines of `AGENTS.md`: "not for sensors that only
  report motion" goes, setting up rooms happens on the page as well, and the
  tree names `signal_rooms.py`, `areas.py`, `setup_commands.py`, `preview.py`,
  `engine/signals.py` and `page/room-setup.js`.
- `recorder` becomes an `after_dependencies` of the manifest. Without a
  recorder there is no trial, everything else works. Entities the recorder
  excludes have no past in the trial.
- Rooms from signals have no forms. Home Assistant's integration page lists and
  deletes them.
- ADR-0010 adds a third kind of entry the same way.

Written by Claude for the maintainer.
