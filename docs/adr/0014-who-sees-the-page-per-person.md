# ADR-0014: Who sees the page is chosen per person, and the server keeps to it

- **Status:** Accepted
- **Date:** 2027-01-02

## Context

The page (ADR-0011) can be set to *only admins* or *everybody*. Home Assistant
knows no more than that. With the household (ADR-0010) the page says who is at
home, and a home has people who should see it and accounts that should not.
[Cunning Plan](https://github.com/chriguschneider/hass-cunning-plan) and
[Lares](https://github.com/chriguschneider/hass-lares) choose per person, as
the [shared design](https://github.com/chriguschneider/repo-standard/blob/master/docs/home-assistant-design/README.md)
describes under *Settings*.

## Decision

**A switch per user**, under *Setup*. Everybody is on at the start.
Administrators are always on and cannot be switched off. The "Rooms" entry
stores who is switched off (`hidden_users`, user ids), so a new user is on and
nothing is reloaded on a change.

**The lock is on the server**, asked for every command and every message, in one
place (`viewers.py`). Who is switched off gets nothing from Silly Walks: not
the overview, the live positions, the heat map, a picture or its address, the
timeline, and cannot press anything of the household. That includes the card on
a dashboard: a wall tablet that shows the card stays switched on. Who is
switched on gets what their rights allow, as before (`may_read`). Commands that
set something up stay for admins.

**It is not a lock on Home Assistant.** The entities stay as readable as Home
Assistant makes them.

**The entry in the sidebar** of a switched-off user goes into `hiddenPanels` of
that user, the list *Edit sidebar* writes, through `async_user_store`
(`components/frontend/storage.py`, key `sidebar`). Only the own address is
added or removed, once, and never over the user's own choice. While the server
has no list for a user, the browser's own list counts, so the module that is
loaded on every page sends it first. Removing the integration puts every entry
back. This is comfort, not protection, and no public interface; a test against
the pinned Home Assistant watches it.

**The panel is registered for everybody** (`require_admin=False`). The choice
*Admins / Everybody* goes. A value Home Assistant still holds from it wins over
the registration, so the page removes it when the list is changed.

**Setup is built as in the sibling integrations:** areas, a list, one thing with
a row per setting that works at once, and the same settings *Step by step*.
Where the steps stand is stored in the "Rooms" entry (`setup`), so that they go
on on another device. Floors with a plan, their sensors and places are still
changed in Home Assistant's forms.

## Consequences

- Amends ADR-0011: *Who sees the page* is no longer *only admins* by default and
  no longer stored by Home Assistant alone; `silly_walks/overview` is not for
  everybody any more.
- Amends ADR-0007: reading a floor needs the right to its *Occupied* and not
  being switched off.
- ADR-0010's "everybody who may see the page" means: switched on.
- A user who gets a card and is switched off sees the card's error, not the
  floor.
- If Home Assistant changes how it stores the sidebar, switched-off users see
  the entry again; the lock holds.

Decided by: Claude, on the maintainer's delegation of 2027-01-02; merging this
ADR confirms it. Written by Claude for the maintainer.
