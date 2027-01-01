# ADR-0007: A map card ships with the integration, a heat map is opt-in

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

The integration knows where people are, but a user sees only "occupied" or
"not occupied". Whether a sensor is measured in well, a box lies where the
desk stands, and what several sensors see together can only be judged on a
plan. The Shelly app shows one sensor at a time, and other map cards know one
sensor's coordinates, not the fused paths.

The first version excluded a map card, and ADR-0002 allows positions on disk
only in a recording. A card needs positions in the browser, and a heat map
needs something that stays. Both are possible without keeping a record of who
was where when.

## Decision

**The card.** `custom_components/silly_walks/frontend/silly-walks-card.js` is
a plain ES module without a build step, served and loaded by the integration.
`package.json` exists only for its tests (CI job *Card tests*); nothing from
npm is shipped. One card shows one floor and has the views *live*, *heat map*
and *coverage*.

**Rooms** are subentries of a floor (type `room`): a name and one or more
boxes. They are drawn and nothing else. No rule of the engine reads them, and
they create no entity.

**Live positions** go only to an open card, over a subscription on Home
Assistant's WebSocket connection, once per second. They are never an entity
state or attribute (the recorder would store them), never logged, and nothing
is computed while no card is open. A user needs the right to read the floor's
*Occupied* entity.

**The heat map** is off until the user switches it on for a floor. It keeps,
per cell of 0.1 m:

- how many seconds somebody stayed there,
- how often somebody walked through,
- which sensors saw somebody there.

No time, no order, no path, no person. The only date is the day the
collection started. It is stored locally in `.storage`, never in diagnostics,
and is deleted with the button *Delete heat map*, when the option is switched
off, and with the floor.

The collector is pure Python in `engine/` (ADR-0003) and only reads the
tracks; no decision about a place uses the heat map.

## Consequences

- `frontend` and `http` become dependencies, and the version lives in two
  more files (`CARD_VERSION`, `package.json`).
- A heat map still shows where the bed is and which places are used. It is
  the reason for the opt-in and for the local storage.
- It includes guests and pets the sensors take for people.
- After a sensor was moved, its old cells are wrong. Its coverage starts
  again by itself; the user deletes the rest.
- Pictures of the card in this repo show an invented flat.

## Amendment 2026-12-31 (ADR-0008)

Rooms are no longer only drawn. They decide which sightings of a sensor count,
which sensors cover a place, and they are occupied or empty themselves, with
entities and a device. The sentence "No rule of the engine reads them, and they
create no entity" no longer holds. The heat map is unchanged: nothing reads it
to decide. The card gets coverage per room and can show one room. Decided by:
owner.

## Amendment 2027-01-01 (issues #127, #128, #133)

**The card and the integration speak only their own version.** The first live
message carries the version. A card of another version, for example on a page
that stayed open during an update, asks to reload the browser and draws nothing.
So neither side carries fallbacks for older messages.

**A card for one room shows what the engine decided.** The live messages say
which room each person counts in and which sensors see each room. The card does
not work either of them out a second time.

**A moved sensor is noticed.** The heat map keeps the pose of each sensor that
saw somebody. When one differs from the configured pose, the map remembers that
it is a mixture, and the card says so and names the button. Nothing is deleted
without the user, and when the sensor was moved is not kept. A new map forgets
it. Sensors that were added or removed do not count: what the others collected
is right.

Written by Claude for the maintainer after the review before v0.1.0-beta.2.

## Amendment 2027-01-01 (issue #139, ADR-0011)

The card is no longer one file. `silly-walks-card.js` stays the file that is
loaded and registers the elements; texts, geometry, names, heat map, drawing and
the form are modules next to it, loaded by the browser as they are. Still no
build step and nothing from npm.

Instead of `?v=`, a fingerprint of the files is in the path,
`/silly_walks_static/<fingerprint>/…`: an `import` carries no query, so a browser
could run the new card with an old module from its cache. `CARD_VERSION` exists
once, no module has a version of its own.

`panel_custom` joins `frontend` and `http` as a dependency (ADR-0011).
Decided by: owner.

## Amendment 2027-01-02 (#254: a picture behind the plan)

A floor may have a picture of the home for the day and one for the night. The
card draws it behind the plan, only as an image (an SVG `<image>`), never inline.
It comes from the view `/api/silly_walks/picture/{entry_id}/{day|night}` with
the same right as the live positions, the floor's *Occupied*; it is no entity and
no part of the live messages. Without a picture the card is as before.

Decided by: ADR-0013.
