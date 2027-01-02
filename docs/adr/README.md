# Architecture Decision Records

Short, dated records of decisions that shape this repo. They exist so a
later change (human or AI) does not silently undo a deliberate call.

## When to write one

Write an ADR when a change:

- adds a **new upstream endpoint, dataset, host or runtime dependency**,
- changes a **budget** (request cadence, traffic, bundle size, ...),
- adds a **platform**, a **public config/option key** or a public API,
- adds or moves a **quality gate** (a CI job, a lint rule, a coverage
  floor),
- introduces a **new architectural pattern** or breaks a module boundary,
- **deviates from an existing accepted ADR**.

Skip it for bug fixes that keep the contract, refactors inside a module,
added test coverage, and prose/style tweaks.

## How

1. Copy [`template.md`](template.md) to `NNNN-short-slug.md` (next free
   number).
2. Fill in Context, Decision, Consequences. Keep it to a screen.
3. Land it in the same PR as the code it describes, and add it to the
   index below.

## Changing an accepted ADR

Do not rewrite it. Append a section and keep the original text:

```
## Amendment YYYY-MM-DD (#issue)

What changed and why. Decided by: <owner | ADR-NNNN>.
```

A decision that reverses the ADR gets a new ADR, and the old one's status
becomes `Superseded by ADR-NNNN`.

## Index

- [0001 — Quality gates, release process and agent automation from repo-standard](0001-quality-gates-and-agent-automation.md)
- [0002 — Positions come from Shelly Presence Gen4 over the local network](0002-local-positions-from-shelly-presence.md)
- [0003 — The logic is pure Python and replays recordings](0003-pure-python-engine-with-replay.md)
- [0004 — A place is a box, and a path out of it is the door](0004-places-are-boxes-with-paths-as-doors.md)
- [0005 — One config entry per floor, sensors and places as subentries](0005-one-entry-per-floor.md)
- [0006 — Recordings are made on request, by an admin, as JSON lines](0006-recordings-on-request.md)
- [0007 — A map card ships with the integration, a heat map is opt-in](0007-map-card-and-heat-map.md)
- [0008 — A floor is ordered from the top: rooms, then sensors, then places](0008-floor-rooms-sensors-places.md)
- [0010 — The household is a separate, optional part that knows people](0010-household.md)
- [0011 — The integration brings its own page in the sidebar](0011-page-in-the-sidebar.md)
- [0012 — Rooms from signals](0012-rooms-from-signals.md)
- [0013 — A picture of the home behind the plan](0013-picture-behind-the-plan.md)
- [0014 — Whether somebody sleeps follows from states, per person](0014-sleep.md)
- [0015 — Who sees the page is chosen per person, and the server keeps to it](0015-who-sees-the-page-per-person.md)

0009 is reserved for a floor plan learned from everyday use.
