# ADR-0008: A floor is ordered from the top: rooms, then sensors, then places

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Sensors and places hang side by side below a floor, and rooms are only drawn
(ADR-0007). So the user tells every place which sensors cover it, and cuts off
what a sensor sees in the wrong room with ignore boxes, one by one. Nothing
says whether a room is occupied, although that is what most automations ask.

Replaying the private recordings of ADR-0003 with rooms showed:

- One rule about rooms replaces every ignore box except the one for a mirror.
  Bed, desk and floor are occupied as often as with the hand-made boxes.
- Counting only what lies exactly inside a room loses people at its edge: 1 to
  2 % of the seconds in which someone was seen in a small room. With 0.2 m or
  more around it, at most 0.3 %. With 0.5 m, a sensor measured in wrongly by
  0.3 m still loses practically nobody.
- The door contact of the floor must not hold a room: a small room that was
  certainly empty was occupied 93 % of that time. With 5 minutes after a
  steady sighting it was 4.6 %, and 0.7 % once a path into another room ends
  them. Rooms in which someone slept or typed were occupied 99.5 % of the time.

## Decision

**The order** is floor, rooms, sensors, places. Everything is a subentry of
the floor's entry (ADR-0005).

| Level | Has |
|---|---|
| Floor | name, door, people, plan, heat map |
| Room | one or more boxes; rooms touch each other without gaps |
| Sensor | position, viewing direction, and the rooms it sees (several are possible, for example through an opening) |
| Place | a box that lies in one room; it is covered by the sensors that see that room (and see enough of the place, ADR-0004) |

**The room rule**, before the fusion. A sighting counts when it lies in a room
its sensor sees, or at most 0.5 m beside one, but not when it lies in a room
its sensor does not see. Fusion and tracks then work on the whole floor as
before. Ignore boxes stay, for reflections and ghosts in the middle of a room;
the rule does not remove those.

**A sensor without rooms counts everywhere**, as before. A floor without rooms
behaves exactly as it did before this ADR. So sensors can be added first and
rooms later.

**A room is occupied** while somebody is seen in it (3 of the last 20 s, like
the floor), while a place in it is occupied, and for 5 minutes after someone
was last seen steadily. Those minutes end when the path of someone who was in
the room has been in another room for 3 s and nobody is seen in the old one.
The floor's door never holds a room.

**The floor keeps its own rules**, door included; it is not the union of its
rooms. The number of people in a room is who is seen there, at least the people
in its places. Numbers of rooms are not added up: someone on the way is held in
one room and seen in the next.

**Offline** follows the floor and the places (ADR-0004 with its amendment of
2026-12-31): when a sensor fails, the others go on. A room that is not occupied
is unknown when no sensor that sees it is available, while one has not
connected yet after a start, or while a place in it may still hold someone.
While a sensor that sees the room is missing, a path into another room does not
end the 5 minutes: the missing one may be the only one that saw who stayed.

**Which room a place belongs to is worked out, not stored:** the room that
covers most of its box. Existing places keep their name, id, history and
stored sensors. The stored sensors apply until a sensor names the place's
room. A place in no room keeps working with its stored sensors, or with every
sensor of the floor, and a repair says so.

**Removing a room** deletes nothing else. Its places go to the room that now
covers most of them, or are in no room. Sensors forget it; one that has no
room left counts everywhere again.

**Devices** follow the same order: floor, rooms, then sensors and places
below their room. A sensor that sees several rooms hangs below the nearest of
them, the first one named if two are equally near. The link is set with
`async_update_device(via_device_id=...)`: `via_device` in the device info is
deprecated, and child devices cannot cross subentries.

**The card** shows occupied rooms, can show one room instead of the floor, and
lists the coverage per room and per sensor in it. That share is of the drawn
area and called "so far seen": furniture is never walked on.

**The heat map still decides nothing** (ADR-0007).

## Consequences

- Once a sensor has rooms, it sees nobody in an area that is not drawn.
  Corridors and stairs need a room too.
- A place can no longer leave out a sensor of its room. A sensor at the far end
  that fails does no harm: the others go on. If the only one that really sees
  the bed fails, the bed is unknown, although others look into the room: a
  sensor that hardly ever saw someone there does not cover it (ADR-0004).
- Rooms get entities and devices; the first version of rooms had none.
- Recordings carry the rooms. Older ones still replay.
- The order leaves space for suggesting rooms from everyday use later. The user
  would confirm them (ADR-0005).

Decided by: owner.

## Amendment 2027-01-01 (issue #109)

"The stored sensors apply until a sensor names the place's room" and "a place in
no room keeps working with its stored sensors, or with every sensor of the
floor" hold only for sensors that may see the place. A sensor that names rooms
drops what it sees elsewhere (the room rule). Counting it as covering reported a
place as empty while somebody stood in it, also halfway through converting a
floor.

A sensor **may see** a place when it names no room, or when

- it names the place's room, if the place lies in one, and
- no part of the box that lies in no room is more than 0.5 m from a room it
  names. A part in another room does not matter: the larger part decides, as
  before.

Without such a sensor the place is unknown, and a repair says what to do. No
other sensor of the floor steps in: nobody said that it sees the place. Floors
without rooms, and floors whose sensors name none, are not affected.

Written by Claude for the maintainer after the test of 2027-01-01.

## Amendment 2027-01-01 (#186)

A room need not have boxes. A room from signals is an area of Home Assistant
without boxes, sensor or floor entry, and no subentry of a floor. "The order"
above holds for drawn rooms.

A drawn room of the same area takes over its *Occupied*. The signals then only
hold it, beyond the 5 minutes: at most 4 hours after somebody was last seen
steadily, and a path into another room ends this hold too.

Decided by: ADR-0012.
