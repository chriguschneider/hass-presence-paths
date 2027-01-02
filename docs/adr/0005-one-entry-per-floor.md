# ADR-0005: One config entry per floor, sensors and places as subentries

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

The same code must work for four sensors in an open floor and for a single
sensor above a kitchen table. The room must be configuration, not code.

## Decision

- One config entry is one floor: a space whose sensors can see the same
  people. Floors do not share people in version 1.
- Sensors, places and exits are config subentries of the floor.
- All coordinates are metres in one right-handed plan per floor. A sensor has
  a position, a viewing direction and a correction measured by standing on
  known spots.
- Nothing is learned silently. The integration may suggest a correction or a
  place, the user confirms it.

## Consequences

- One sensor is enough for places and exits, fusion simply has nothing to do.
- Somebody walking from one floor to another is two separate events.

## Not built (2026-12-31)

Exits are not built; sensors and places are the only subentries.

## Amendment 2027-01-01 (#186)

Not every entry is a floor. One more entry, "Rooms", holds the rooms made of
signals, with one subentry per area. It is created by the first save from the
page and applies changes in place, without a reload. Whatever walks over the
entries for floors leaves it out.

Decided by: ADR-0012.

## Amendment 2027-01-02 (#187)

A third kind of entry, "Household" (ADR-0010): at most one, with one subentry
per person. It is added with *Add* or by the first save from the page, and
applies changes in place, without a reload of itself or of a floor. It is not a
floor: whatever walks over the entries for floors leaves it out.

Decided by: ADR-0010.
