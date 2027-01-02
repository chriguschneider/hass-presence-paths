# ADR-0011: The integration brings its own page in the sidebar

- **Status:** Accepted
- **Date:** 2027-01-01

## Context

The card (ADR-0007) shows one floor on a dashboard somebody has to build
first. Nothing shows all floors at once, or says that a sensor is silent or a
room has none. Later parts (the household of ADR-0010, drawing rooms instead
of typing numbers) need a place of their own.

Checked in the source of Home Assistant 2026.10.0 (the minimum version) and
2026.12.4, and tried out on 2026.10.4:

- A panel without an iframe gets the theme, `hass`, `narrow` and `route`.
- While a panel is missing for a moment, an open page is sent to the default
  dashboard. So removing it at every unload would throw people out whenever a
  floor is changed.
- Home Assistant already stores, per panel, whether only admins see it and
  whether it is in the sidebar (`frontend/update_panel`, admins only). Its own
  settings page offers that for the built-in dashboards only.
- `require_admin` hides the page. It protects no data.
- After 5 minutes in the background Home Assistant removes the page from the
  document and makes a new one when the user comes back.

The sibling integrations [Lares](https://github.com/chriguschneider/hass-lares)
and [Bright Side](https://github.com/chriguschneider/hass-bright-side) get a
page as well. All of them share one look, so that people see that they belong
together and have to learn it once.

## Decision

**One panel, whatever the number of entries.** `page.py` registers it with
`panel_custom.async_register_panel`: address `/silly_walks`, element
`silly-walks-page`, `require_admin=True`, `config_panel_domain=DOMAIN`, no
iframe. It is registered by the first entry that is set up, when
`async_panel_exists` says it is not there. It is **not** removed at unload. It
goes in `async_remove_entry`, when no entry of the integration is left. While
every entry is switched off, the page stays until the next restart and says
that there is no floor.

**No build step, no library.** The page is plain ES modules in
`custom_components/silly_walks/frontend/`, like the card, and both use the same
modules for texts, geometry and drawing. The plan on the page **is** the
element `silly-walks-card`, not a second drawing. The page uses no element of
Home Assistant's frontend (`ha-…`): they are not a public interface, and some
are not loaded when the page is opened directly. It uses theme variables, links
(`<a href>`, which Home Assistant routes itself) and the event
`hass-toggle-menu`.

**A fingerprint of the files is in the path:**
`/silly_walks_static/<fingerprint>/…`, without `?v=`, as in Lares. An
`import './geometry.js'` carries no query, so only the path makes a browser load
all modules of one state. The fingerprint is a short hash over the names and the
content of every file in `frontend/`, made once per run. Not the version number:
a build that is tried out on a test system keeps the number of the last release,
and browsers then went on with old files for hours. Since the name changes with
the content, the files may be cached. The same address also means the same
module: the card the page imports is the one every dashboard has loaded already.
The first message carries the version, and a page of another version asks to
reload (ADR-0007, amendment of 2027-01-01). Neither side has fallbacks.

**Tabs and sections are lists.** A tab or a section is a module with the same
small interface and says itself whether it has something to show. New ones are
added to the list, the others do not change.

| Tab | Address | Shows |
|---|---|---|
| Today | `/silly_walks/today` | the status, what needs you, the rooms of every floor |
| Today, one room | `/silly_walks/today/<room>` | the room: its state, why, since when, its places and sensors |
| Plan | `/silly_walks/plan/<floor>` | the card, large |
| Setup | `/silly_walks/setup` | admins only: who sees the page, the way to the forms |

`/silly_walks` alone shows *Today*. *People* (ADR-0010) will come between *Plan*
and *Setup*.

**Data comes from one subscription, `silly_walks/overview`:** the floors with
their rooms, whether each is occupied, empty or unknown, the sensors that are
silent, and the repairs of this integration. It is sent when the page opens and
when something in it changed, never on a timer. New parts get a key of their
own next to `floors`. Everything that walks over the entries asks one function
which of them are floors, because ADR-0010 adds an entry that is none.

**Who may do what.** Every command checks the rights itself:

| Command | Who |
|---|---|
| `silly_walks/overview` | everybody; contains only floors whose *Occupied* the user may read |
| `silly_walks/live`, `silly_walks/heat_map` | who may read the floor's *Occupied* (ADR-0007) |
| `frontend/update_panel` (Home Assistant) | admins |
| every later command that changes something | admins (`require_admin`), whatever the page's visibility is |

**Who sees the page** is a setting: only admins (default) or everybody, and
whether it is in the sidebar. It is changed under *Setup*, by admins, with
Home Assistant's own `frontend/update_panel`, and **stored by Home Assistant**.
The integration keeps no copy. So the setting belongs to no floor, and there is
nothing to keep in step.

**The order of the floors** comes from Home Assistant's floor registry, highest
`level` first. An entry belongs to the registry floor with its name or alias,
otherwise to the one most of its devices' areas lie on. Floors without a level
follow in the registry's order, entries without a registry floor come last, by
name.

**Languages:** English and German with the same keys. The texts of repairs come
from `translations/`, they are not written a second time.

**Never on the page's own messages, and never in a log:** positions and
coordinates (they go only through `silly_walks/live`, to an open plan), hosts,
device ids, entity ids, and names of people. A log line of the page names no
room, no state and no user. What people see is what the entities already say.

## The look, shared with the sibling integrations

The values stand once, in `frontend/page/style.js`. Every module of the page uses
them, none has a colour or a size of its own.

**Header.** On the background of the page, not in the colours of Home
Assistant's header: the coloured icon of the integration (34 px), its name
(18 px, weight 600), the tabs, and on the right at most one main button. On a
narrow screen the menu button comes first.

**Tabs** have a symbol and a word. At most five; *Today* is called the same
everywhere, *Setup* with the gear is always the last. Wide: round tabs in the
header, in one rounded strip (`--sw-soft`), the open one filled with the accent.
Narrow (`narrow` of Home Assistant): a bar at the bottom, the symbol above the
word, the open one in `--sw-accent-text` with its symbol on `--sw-accent-soft`.

**Today** is built in this order: a status field with one sentence, then *Needs
you*, only when there is something, then the content. Wide: two columns, the
status over both. Narrow: one.

**Colours.** Surfaces, lines and texts come from the theme. Everything one can
operate has the accent, the blue of the icon:

| Variable | Light | Dark | For |
|---|---|---|---|
| `--sw-accent` | `var(--silly-walks-accent, #44739e)` | same | filled: open tab, main button, with white text |
| `--sw-accent-text` | `#44739e` | `#84d1fd` | accent as text or symbol, focus ring |
| `--sw-accent-soft` | `rgba(68, 115, 158, 0.15)` | `rgba(132, 209, 253, 0.17)` | behind the open tab at the bottom |
| `--sw-soft` | `rgba(0, 0, 0, 0.065)` | `rgba(255, 255, 255, 0.1)` | tab strip, other buttons |

A theme can set `--silly-walks-accent`. The page sets `--primary-color` to the
accent for everything in it, so the card fits; on dashboards the card keeps the
theme's primary colour.

**States**, always with a sign and words, never only a colour:

| State | Field | Sign | Sign's colour |
|---|---|---|---|
| fine | `rgba(132, 209, 253, 0.27)` | ✓ | white on `#44739e` |
| note | `rgba(255, 152, 0, 0.2)` | ! | `#212121` on `#ff9800` |
| problem | `rgba(219, 68, 55, 0.17)` | × | white on `#db4437` |

Yellow belongs to the sun (Bright Side), colours of people only to people.
*Occupied* has the same colour as on the card.

**Sizes.** Text 13, 15 and 18 px (the words under the symbols at the bottom may be
12 px); distances 4, 8, 16 and 24 px; boxes with a radius of 16 px, a line of
1 px and the card background; buttons fully round; everything one can tap at
least 44 px high; content at most 1240 px wide, a plan may take the whole width.

**An empty tab** shows the icon (72 px), one sentence and at most one button.

**In the sidebar** the page has a symbol in one colour, `mdi:walk`.

## Consequences

- `panel_custom` becomes a dependency in the manifest.
- Every change of the frontend needs a restart, because the fingerprint in the
  path comes from Python. Between an update and the restart the files on the
  disk are newer than the running version, so card and page can ask for a
  restart or fail to load.
- `frontend/update_panel` is used by Home Assistant's own frontend but not
  documented. A test runs it against the pinned Home Assistant. If it goes, the
  page falls back to "only admins" and the setting needs a store of its own.
- After the last floor was removed, Home Assistant keeps the setting. It applies
  again when a floor is added.
- "Only admins" is tidiness, not protection: whoever may read the entities can
  read the same over the API.
- Changing floors and sensors still happens in the forms. Drawing on the page
  needs commands of its own and an amendment.
- A change of the shared look is decided for all sibling integrations, not here
  alone.

## Amendment 2027-01-01 (#158, #159)

**The look has one source now:**
[repo-standard, docs/home-assistant-design](https://github.com/chriguschneider/repo-standard/blob/master/docs/home-assistant-design/README.md),
for the pages and cards of all sibling integrations. Its `design.css` is in this
repo as `frontend/page/design.js` (amendment below). Where "The look" above
differs, this counts. The
pictures there are mockups with invented contents: what the page can do is
decided here. So no dot on the plan gets a name or a letter (ADR-0004), and
only admins change something.

**Certain is filled, expected is pale or dashed, unknown is hatched.** Unknown
is never drawn as empty. A colour never says something alone: a symbol or a word
goes with it. **There is no green for "good".**

| For | Light | Dark |
|---|---|---|
| Filled: open tab, main button, chosen one of a group; text white, weight 600 | `var(--ha-family-accent, #44739e)` | the same |
| Blue text and lines, focus ring | `var(--ha-family-accent-text, #44739e)` | `var(--ha-family-accent-text, #84d1fd)` |
| Behind the open symbol at the bottom | `rgba(68, 115, 158, 0.15)` | `rgba(132, 209, 253, 0.17)` |
| Quiet surface: other button (text in the theme's colour), group | `rgba(0, 0, 0, 0.065)` | `rgba(255, 255, 255, 0.1)` |
| Hatching: `repeating-linear-gradient(135deg, <this> 0 2px, transparent 2px 8px)` | `rgba(0, 0, 0, 0.13)` | `rgba(255, 255, 255, 0.2)` |
| Line of a field and of a switch that is off | `rgba(0, 0, 0, 0.5)` | `rgba(255, 255, 255, 0.5)` |
| Occupied room, state *fine* | `rgba(132, 209, 253, 0.27)` | the same |
| Occupied place, on top of its room | `rgba(132, 209, 253, 0.55)` | `rgba(132, 209, 253, 0.4)` |
| Place where nobody is seen, still held: dashed line | as blue text | as blue text |
| State *unknown*, old data: field as quiet surface, sign `?` in the text's colour in a dashed ring | | |

*Notice* ("Hinweis") and *problem* keep the values above. `--ha-family-accent`
and `--ha-family-accent-text` are the names a theme sets, for all pages at once;
they replace `--silly-walks-accent`. The other variables are internal.

**Sizes**
- Text 13, 15 and 18 px, weight 400 and 600. 12 px only for the words in the bar
  at the bottom, number marks and the legend on a map.
- Distances 4, 8, 16 and 24 px; 12 px inside a row and between boxes on a narrow
  screen. Corners 16 px for a box and the status, 8 px for a part of a box (a
  field), fully round for what one presses.
- At least 44 px to tap, also where the thing looks smaller. The sign in the
  status has 38 px, in a row 20 px.
- No shadow on boxes. Nothing scrolls sideways at 320 px. Numbers that change use
  `font-variant-numeric: tabular-nums`. No movement with `prefers-reduced-motion`.

**Head.** Tabs are a `tablist` with arrow keys, Home and End. Each tab stays a
link, so it has an address and Home Assistant routes it. Symbols:
`mdi:calendar-today`, `mdi:floor-plan`, `mdi:cog`. A number on *Today* is the
number of entries under *Needs you*. The menu button is our own and sends
`hass-toggle-menu`.

**Today.** One below the other, each over the whole width: the status field,
*Needs you* (only when there is something), later a row of tiles for the home and
its people (ADR-0010), then the rooms, floor by floor (amendment below).

**Setup.** At the left the areas, each a row that says in its second line what is
set, with an arrow; at the right what concerns the page itself. Floors, rooms and
sensors are one row, and it leads to the forms. *Who sees the page* stays the
setting; who may change something is none.

**Pressing**
- Buttons: filled for the one most likely thing, at most one per box; quiet for
  the others; only blue text for what leads on.
- One of two to five: one rounded group, the chosen one filled. More: a list.
- A switch works at once, without *Save*. If it fails it goes back and says why.
- The answer stands where one pressed: *Saving*, then *Saved*. No message at the
  edge of the screen. What cannot be undone asks first, with a sentence of its own.

**States of every box**
- Loading: nothing for the first second, then quiet grey shapes of what is coming.
- Old data: stays visible, and the status says since when.
- Error: one sentence on what does not work, one on why, and *Try again*, in the
  box it belongs to. The rest goes on working.
- Empty: the icon (72 px), one sentence, one button that leads on.
- What somebody may not do is not shown.

**Words:** short and factual, German with *du* and *ss*. No joke in a state, an
error or a button.

**The card.** On the page it shows these colours through variables of its own,
which only the page sets (#162). On dashboards it follows the same rules in a
slice of its own and keeps the theme's primary colour for what one presses.

**A symbol of its own in the sidebar**, `silly-walks:walk` instead of `mdi:walk`:
the figure of the icon in one colour, [`docs/images/sidebar.svg`](../images/sidebar.svg).
It never changes and shows no state. A small module without imports puts it into
`window.customIcons`; the server adds the module with `add_extra_js_url` before it
registers the panel and removes it with the panel.

Tried out on Home Assistant 2026.10.4 in a desktop browser, wide and narrow: the
module is normally there before the sidebar draws. When it comes later, the place
stays empty for good, because Home Assistant does not ask again. So the module
looks once for its own entry in the sidebar and, when that is drawn already, sets
its symbol again. It changes nothing else there, and does nothing when Home
Assistant is built differently one day. When the module cannot be loaded at all,
only the name shows until the next reload.

Written by Claude for the maintainer.

## Amendment 2027-01-01 (#193: the shared design as a file, the rooms on *Today*)

**`design.css` goes in unchanged,** as the text of `frontend/page/design.js`. Its
first line names the commit in repo-standard (3a909f4 today), and a test compares
the hash. Nobody edits it here: a newer state replaces the whole file. The page
puts `page/style.js` after it, which holds only what the page needs on top or
does differently. Where a value in the amendment above differs from the file, the
file counts. `page` and `dark` are classes of the host element, `narrow` is one of
an element around `.frame`. The card does not use the file: on a dashboard it
follows the same rules with the theme's primary colour.

What the page does differently, and why:
- The choices under *Setup* are radio buttons and a check box. `design.css` styles
  buttons and links, so `style.js` gives the labels and fields the same look with
  the variables of the file. Tabs and the choice of a floor are links and need
  nothing of their own; the open floor has `aria-current="page"`.

**Head and content are at most 1240 px wide on every tab,** also under *Plan*.
With a plan over the whole width the head and the tabs jumped when one changed
the tab.

**The rooms on *Today*.** Per floor a heading (symbol, name, how many rooms are
occupied) and below it one card per room, built like the area card of Home
Assistant (`.rooms` and `.room` of `design.css`): symbol, name, state and since when.
Occupied is tinted with a person on the symbol, empty is plain, everything unknown
has the same hatching, also a room without a sensor. Is its sensor silent, the card
has the exclamation mark as well. No roof and no cross-section of a house. A floor
without rooms has one card for the whole floor.

**The order says how much is known, never what is going on.** Floors: as above,
the highest `level` first. Rooms on a floor: first those with a presence sensor;
later kinds of signals follow, and rooms without any signal come last. Equal ones
stand in the order of their areas in Home Assistant, rooms without an area after
them. The order comes from the setup only, so no card moves because somebody
enters a room. A room belongs to the area of its device, otherwise to the area
with its name or alias.

**A room has a page of its own,** not a dialog: `/silly_walks/today/<room>`, with an
arrow back to *Today*. So the browser's *Back* works and a room can be linked. Its
state stands at the top in the status field. For a floor without rooms `<room>` is
the id of the floor.

**Symbols of areas and floors** are those chosen in Home Assistant, any `mdi:` name or
one of another icon set. Only Home Assistant's `ha-icon` can draw them, so it is the
one exception from "no element `ha-…`": only for such a symbol, and only when
`customElements.get('ha-icon')` knows it. Otherwise, and without a chosen symbol, the
page draws the one Home Assistant falls back to: `mdi:texture-box` for an area, the
house with the level for a floor. Nothing depends on `ha-icon` being there.

Written by Claude for the maintainer.

## Amendment 2027-01-01 (#186: rooms from signals)

**The page sets up rooms without a presence sensor,** and which floors and areas
are hidden or outdoors. Floors, sensors and places stay in the forms.

**The new commands** (ADR-0012) are for admins only, also those that only read.
They carry entity ids and history, which the overview and the logs still never
do.

**The overview** holds every floor of Home Assistant with its areas, also without
a floor entry. It now holds area ids and the names and states of signals.

**The order:** floors by `level`, highest first, then floors without one, floor
entries without a floor of Home Assistant, areas without a floor, and everything
outdoors. Rooms on a floor: presence sensor, detector, other signals, none.

Decided by: ADR-0012.

## Amendment 2027-01-01 (#223: humour beside the plain statement)

**Words, changed:** the rule "No joke in a state, an error or a button" now reads:
a few short expressions from the world of the name may stand **beside** the plain
statement, as in the shared rules (repo-standard, design, "Humour"), never
instead of it. Never in an error, a button, a question before something is
deleted, a message to the phone, the name or state of an entity or an alarm, and
never about a person in the house. The card and the sidebar symbol stay plain.

**Three places,** one table in `frontend/page/quips.js`: everything fine on the
status field, a room that is unknown (on its page), a stuck detector under *Needs
you*. The same state always has the same expression.

**A switch turns them off.** *Setup*, box *This page*, last row: "I have no sense
of humour". One setting for the whole installation, `plain` in the data of the
"Rooms" entry, off from the start. The command `silly_walks/page/save` is for
admins only, creates the entry like the other saving commands and reloads
nothing. The overview carries `plain` for every user.

## Amendment 2027-01-02 (#254: a picture behind the plan)

**A picture of the home lies behind the plan** of a floor, on the page and on
the card (ADR-0013). Admins upload and remove it with `POST` and `DELETE` on
`/api/silly_walks/picture/…`, a view of the integration that checks the rights
itself like every command: reading needs the right to read the floor's
*Occupied*, changing needs an admin. Neither the overview nor a log carries a
picture or its address.

**An exception to "the plan on the page is the card":** the step that fits the
picture with two known points draws its own outline of the rooms, for tapping.
Everywhere else the plan on the page stays the element `silly-walks-card`.

Decided by: ADR-0013.

## Amendment 2027-01-02 (#187: the household)

**Addresses.** The tab *People* (`/silly_walks/people`) stands between *Plan*
and *Setup* while there is a household with a person. A person's page is
`/silly_walks/people/<id>`, the page of the home `/silly_walks/today/~home`
(no area or subentry id starts with `~`). *We are leaving* is the main button
of the header.

**Names on the page's messages.** "Never on the page's own messages: names of
people" no longer holds for one key: `household` in the overview carries names,
colours, states, reasons and since when, for who may read the home's status
entity. Names and states are still in no log and no diagnostics, and the
messages carry no entity id of a person or a signal, except in the setup
commands for admins.

**Who may do what.** "Every later command that changes something is for admins"
no longer holds for what is pressed in daily life:

| Command | Who |
|---|---|
| *We are leaving*, *We are here*, set the state of a person or the home, visitors, *Undo* | everybody who may see the page (an admin, or the panel is not for admins only) and may read the home's status |
| set up people and the home | admins |
| the timeline of the last 24 hours | who may read the entity it is about |

The server checks this itself, from the panel setting Home Assistant stores;
hiding the button is not enough.

Decided by: ADR-0010.

## Amendment 2027-01-02 (#187: who sees the page, setup)

Who sees the page is chosen per person, the panel is registered with
`require_admin=False`, and `silly_walks/overview` gives a switched-off user
nothing. *Setup* is built as areas, lists and one thing each, and *Step by
step*.

Decided by: ADR-0014.
