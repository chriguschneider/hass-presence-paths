# AGENTS.md

Conventions for AI-assisted contributions to this repo (Claude Code,
Cursor, Codex, Aider, or any other assistant). Read this first if you are
an AI assistant working on a branch, or a human driving one.

---

## Shared Skeleton

These conventions apply across all of chriguschneider's repos and come from
[`repo-standard`](https://github.com/chriguschneider/repo-standard). Repo-specific sections follow below.

### Commit attribution

Commits made with AI assistance carry a `Co-Authored-By:` trailer that
names the tool and model honestly, e.g.:

```
Co-Authored-By: Claude <noreply@anthropic.com>
Co-Authored-By: Codex <noreply@openai.com>
```

The exact string is not load-bearing; what matters is that git history
reflects what did the typing.

### Language

English only in code, comments, commit messages, and these repo docs.
Non-English is fine in chat, but never gets persisted to a file or a
commit.

### Comment discipline

Inline comments earn their place by explaining the *why* (a hidden
constraint, a subtle invariant, a workaround), not by restating the
code. The PR description is the place for context that does not survive
the diff.

### Model selection

Route the model to the difficulty, not the other way round:

- **Haiku** — trivial mechanical: typos, docs, a config default, a bumped
  constant, value validation.
- **Sonnet** — the default: normal bug fixes, tests, CI, well-scoped
  features.
- **Opus** — architectural surface: lifecycle/teardown, concurrency,
  hardening, ambiguous root-cause hunting, anything ADR-worthy.

### Parallel work

- **Branch naming**: `<tool-or-initials>/<issue>-<slug>`, e.g.
  `claude/4-config-flow`.
- **Issue claiming**: `gh issue edit <N> --add-assignee @me` before
  starting, so parallel contributors (and the autopilot) see it is taken.
- **Worktrees**: parallelize along module boundaries, one worktree each:
  `git worktree add ../hass-silly-walks-<issue> <branch>`. One file, one lane.

### Draft PRs

CI runs on every push. If you iterate with several pushes, open the PR as
a **draft** until you expect CI to pass, then mark ready. Direct push to
`master` is not the flow; open a PR.

### Changelog entries

Every PR that changes user-visible behavior adds an entry to
`CHANGELOG.md` under `## [Unreleased]` in the right subsection
(Added/Changed/Deprecated/Removed/Fixed/Security, per
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/)).

**Exemption:** a fix for a feature that never appeared in a released
version needs no entry — it has no user-visible before-state.

Write entries for users: would they click *Update* because of this line?
HACS and release pages show the section as is. Internal work (refactors,
CI, tests) goes in a short *Under the hood* list at the end of the section,
or nowhere.

The release commit (`chore(release): vX.Y.Z`) renames `## [Unreleased]`
to `## [vX.Y.Z] — YYYY-MM-DD`; the release workflow extracts that section
verbatim as the GitHub release notes.

### Generated files and data

- A committed build output (bundle, generated table, PDF) has a CI check
  that it matches its sources, and is regenerated in the same commit as
  the source change. On a rebase conflict, regenerate; never hand-merge it.
- Test fixtures are synthetic scenes: recordings show how a household lives
  and stay private (ADR-0003). The message format follows
  `docs/upstream.md`; `tests/README.md` says what each scene shows.
- Domain data (lookup tables, codes, thresholds) cites its source:
  `docs/upstream.md`, a URL or a fixture. Nothing is invented.

### Architectural decisions

If a change adds an upstream endpoint or dependency, adds a platform or a
public option, adds a quality gate, or deviates from an existing ADR, it
needs an ADR. Triggers and the template are in
[`docs/adr/README.md`](docs/adr/README.md). Land the ADR with the code.

Claude Code users get automatic prompts via the repo-local skills in
`.claude/skills/`:

- **`commit-guardian`** — before any `git commit`, checks the staged diff
  against accepted ADRs and these conventions. Non-blocking.
- **`documentation-guardian`** — proposes an ADR when an architectural
  change happens and flags changes that contradict an existing decision.

### Automation

Opt-in, draft-PR-only (see [`docs/agent-automation.md`](docs/agent-automation.md)):
add the **`agent:go`** label to hand an issue to Claude, or write
**@claude** in a comment (owner/collaborators only). The model comes from
the issue's labels via `.github/scripts/pick-model.sh`. Unattended runs
use a tool allowlist, cannot write to `.github/` or `.claude/` (path guard
hook), and only act on issue text from people with write access.

---

## Repo-Specific: Silly Walks

### What this is

Follows people across several mmWave sensors and keeps a place occupied until someone is seen leaving it.

It turns positions from several mmWave sensors into paths, and paths into
places: "someone is at the desk", "two people are in bed", "the floor is
empty". A place stays occupied until somebody is seen leaving it, so people
who lie or sit still are not lost.

Its own dashboard card shows a floor with its rooms, places and sensors: who
is where now, and, when the user wants it, where people stay and walk
(ADR-0007).

Its own page in the sidebar shows all floors at once, what needs attention, and
the plan of each floor (ADR-0011). Admins set up rooms without a
presence sensor there (ADR-0012); floors, sensors and places are set up in the
forms.

It is **not** a light controller (it reports, automations act), not a camera,
not a floor plan editor, and not for sensors that only report motion. No
sensor recognises anybody: the optional household (ADR-0010) knows who is at
home because Home Assistant says so, and whose sleep switch is whose because
the user entered it. Nothing says who is in which room.

**No personal data in this repo.** It is public. Examples, tests, fixtures,
issues and screenshots use invented people and rooms ("Alex", "Study"), never
a real floor plan, address, IP, recording or daily routine.

### Repo structure

```
custom_components/silly_walks/
├── __init__.py          # entry setup/unload, platforms, card registration
├── engine/              # pure Python, no HA imports, no clock (ADR-0003)
│   ├── __init__.py      # Engine: one step for the whole floor
│   ├── geometry.py      # sensor coordinates -> floor plan
│   ├── fusion.py        # same person seen by several sensors -> one point
│   ├── tracks.py        # points -> paths
│   ├── places.py        # boxes, witnesses, emergency exit (ADR-0004)
│   ├── rooms.py         # occupied or empty per room (ADR-0008)
│   ├── floor.py         # the whole floor, door contact
│   ├── seen.py          # recent sightings and the hold, for floor and rooms
│   ├── saved.py         # checks for values read back from a snapshot
│   ├── signals.py       # a room from signals: the rule over its signals (ADR-0012)
│   ├── coverage.py      # which sensors really see a place (ADR-0004)
│   ├── heatmap.py       # sums per cell, read by no other rule (ADR-0007)
│   └── recording.py     # steps and config as JSON lines (ADR-0006)
├── sources/             # one module per sensor type (ADR-0002)
│   └── shelly.py        # local RPC, live tracking
├── model.py             # entry and subentries -> engine config
├── coordinator.py       # feeds the engine, publishes its state
├── config_flow.py       # floor; subentries for rooms, sensors and places (ADR-0008)
├── entity.py / binary_sensor.py / sensor.py / button.py
├── websocket.py         # live positions and the heat map for the card (ADR-0007)
├── recorder.py / services.py / services.yaml  # recordings (ADR-0006)
├── diagnostics.py       # redacted, never positions
├── const.py             # DOMAIN, VERSION, constants
├── overview.py          # the page's overview: floors, rooms, repairs, order (ADR-0011)
├── signal_rooms.py      # rooms from signals: the "Rooms" entry follows its signals (ADR-0012)
├── areas.py             # floors and areas of Home Assistant, hidden and outdoors (ADR-0012)
├── setup_commands.py    # admin commands: rooms, areas, take over detectors (ADR-0012)
├── preview.py           # the trial of the last 24 hours from the recorder (ADR-0012)
├── page.py              # registers the panel once, removes it with the last entry
├── frontend/            # plain ES modules, no build (ADR-0007, ADR-0011)
│   ├── silly-walks-card.js  # the card's entry point, registers the element
│   ├── silly-walks-page.js  # the page's entry point: frame, address, tabs
│   ├── card.js / editor.js / config.js  # the card, its form, its options
│   ├── geometry.js / rooms.js / names.js / svg.js  # plan to SVG, room layout, labels
│   ├── state.js / heat.js   # states of rooms and places; heat map and coverage views
│   ├── texts.js / style.js  # card texts (en, de) and the shared look
│   ├── sidebar-icon.js / version.js  # the page's icon; CARD_VERSION
│   └── page/            # what only the page has
│       ├── data.js / texts.js / icons.js  # subscription, frame texts, symbols
│       ├── design.js / style.js  # the shared look, unchanged; what the page adds
│       ├── tabs.js / today.js / plan.js / setup.js   # the tabs
│       ├── status.js / needs.js / house.js / room.js  # the sections of Today; the page of a room
│       └── room-setup.js / signal-list.js / setup-areas.js  # set up a room's signals; hide, outdoors (ADR-0012)
├── brand/               # icon.png, icon@2x.png
├── icons.json / strings.json / translations/
└── manifest.json
scripts/replay.py        # replays a recording, no HA needed
package.json             # card tests only (vitest), nothing is shipped
tests/                   # pytest (+ HA harness) and vitest (*.test.js)
├── scenes.py            # synthetic scenes built in code
└── README.md            # what each scene shows
docs/adr/                # decisions
docs/engine.md           # the rules of the engine, with defaults
docs/setup.md            # setup guide for users
docs/upstream.md         # measured facts about the sensors
```

Not built: exits (ADR-0005), the door contact of a single place (ADR-0004),
an `event` platform and fixture files under `tests/fixtures/`.

### Non-negotiables from the ADRs

- **Local only.** No cloud, no telemetry, no AI model in the decision
  (ADR-0002).
- **Sensors are read, never configured.** Only the RPC methods listed in
  ADR-0002.
- **Positions are private.** Not stored unless the user starts a recording,
  never in an entity, diagnostics or logs (ADR-0002). An open card gets them
  live; the opt-in heat map stores sums per cell, never a time or a path
  (ADR-0007).
- **Rooms filter, the heat map decides nothing.** A sighting counts only in or
  next to a room its sensor sees; a floor or a sensor without rooms works
  without that filter (ADR-0008). No rule reads the heat map (ADR-0007).
- **The floor's door never holds a room**, and the people of rooms are not
  added up (ADR-0008).
- **`engine/` has no HA imports and no clock** (ADR-0003).
- **Without an available sensor unknown, never empty** (ADR-0004). When one of
  several sensors fails, the others go on; one that hardly ever saw someone in
  a place does not cover it. The outage itself empties nothing, and after a
  start nothing is empty before its sensors have connected or 90 s have passed.
- **The household and the engine know nothing of each other** (ADR-0010):
  `household/` has no HA imports and no clock, neither folder imports the
  other, no dot on a plan gets a name, and diagnostics and logs hold no name,
  state or time of a person.
- **`docs/engine.md` is the specification.** Rules and defaults change there
  and in the code together.
- **No place without an emergency exit time** (ADR-0004).
- **A witness extends occupancy, it never starts it** (ADR-0004).
- **Rooms are configuration.** No name, coordinate or rule of one particular
  room in the code (ADR-0005).
- **The page is one panel for all entries** (ADR-0011). It is registered once and
  removed only with the last entry, never at unload: a reload must not throw
  anybody out of the page.
- **Every WebSocket command checks the rights itself** (ADR-0011). A hidden page
  protects nothing. Whatever changes something is for admins only. Overview
  messages and logs hold no position, host, entity id or person.
- **The page's look is shared with the sibling integrations:**
  [home-assistant-design in repo-standard](https://github.com/chriguschneider/repo-standard/blob/master/docs/home-assistant-design/README.md).
  Its `design.css` is in `frontend/page/design.js`, unchanged: never edit it here.
  What the page needs on top stands once in `frontend/page/style.js`, made of the
  variables of `design.js`; no colour or size is invented for one section. What
  ADR-0011 says in its amendments counts before its section "The look". Certain is
  filled, unknown is hatched, and there is no green for "good".

### The bundled frontend: card and page

Card and page live in `custom_components/silly_walks/frontend/` and ship in the
release zip with the integration. They are plain ES modules with **no build
step**: the committed files are what browsers run. The root `package.json`
exists only for their tests (vitest); nothing from npm is shipped. ADR-0011 and
the amendments of ADR-0007 are the decision.

- **Modules.** Files directly in `frontend/` are shared or belong to the card,
  `frontend/page/` belongs to the page. Imports are relative, with the file
  ending, without a query, and never in a circle
  (`tests/frontend.modules.test.js`).
- **Registration.** `frontend/` is served as a static path under
  `/silly_walks_static/<fingerprint>/`, once per HA run (it cannot be
  unregistered, and registering it twice raises). `__init__.py` adds the card's
  URL with `add_extra_js_url` on every setup and removes it on every unload. A
  reload must neither lose nor double the card; `tests/test_card.py` checks it.
  Every floor is an entry, so the URL goes with the last one. The page is
  registered by `page.py` and goes only when the last entry is removed
  (`tests/test_page.py`).
- **Versions.** `manifest.json`, `const.py` `VERSION`, `CARD_VERSION` (once in
  `frontend/`) and `package.json` move together (`tests/test_metadata.py`,
  `tests/card.test.js`). The fingerprint is a hash over the files, so browsers
  fetch every module after a change, also when the version stays the same.
- **Data.** Positions reach the browser only through the WebSocket subscription
  of ADR-0007, never through an entity and never through the page's overview
  (ADR-0011).
- **Elements of Home Assistant.** The page uses none (`ha-…`): they are no public
  interface. The card uses `ha-card` and, in its form, `ha-form`.
- **Texts** come in English and German with the same keys (`TEXTS`).
- **Untrusted text.** Names are written with `textContent`, never `innerHTML`.
- **Changelog: say what the user must do.** Every entry ends with *requires
  restart*: the fingerprint in the path comes from Python, so a browser reload
  alone never brings a new card or page.

### Release procedure

Releases are automated via tag push (`.github/workflows/release.yml`, ADR-0001):

1. **Update version and changelog**: write the new version into every
   version-synced file; `tests/test_metadata.py` and
   `tests/card.test.js` fail if one differs:

   | File | Field |
   |---|---|
   | `custom_components/silly_walks/manifest.json` | `version` |
   | `custom_components/silly_walks/const.py` | `VERSION` |
   | the file in `custom_components/silly_walks/frontend/` that holds it | `CARD_VERSION` |
   | `package.json` (and `package-lock.json`) | `version` |

   For the last row use `npm version X.Y.Z --no-git-tag-version`, which
   writes both files.
   Then rename `## [Unreleased]` to `## [vX.Y.Z] — YYYY-MM-DD`, add a
   fresh empty `## [Unreleased]` and the link definition. Commit as
   `chore(release): vX.Y.Z`.
2. **Verify**: `pytest -q tests/test_metadata.py tests/test_changelog.py`
   and `npm test`.
3. **Wait for CI on the merge commit**: the release workflow refuses a
   tag whose commit has no *finished* green CI run, and a run that is
   still in progress does not count. `gh run list --workflow ci.yml
   --commit <sha>` must show `completed` / `success` before you tag.
4. **Tag** with an **annotated** tag whose message is the release title:
   `git tag -a vX.Y.Z -m "what changed"`.
5. **Push**: `git push origin vX.Y.Z`. The workflow verifies the tag
   against the manifest, extracts the notes, packages `silly_walks.zip`
   and creates the release. HACS reads it.

### Testing

- `pip install -r requirements_test.txt` once.
- **Lint**: `ruff check custom_components scripts tests`.
- **Tests**: `pytest -q`. Metadata/changelog tests are stdlib-only;
  integration tests use `pytest-homeassistant-custom-component`
  (`hass` fixture, `enable_custom_integrations`), with the sensors
  replaced by the `mock_upstream` fixture — never hit the network in tests.
  Scenes are synthetic, because recordings of real homes are private
  (ADR-0003); see `tests/README.md`.
- **New behavior gets a test**: a config-flow field gets a flow test, a
  stored field that identifies the user gets a diagnostics assertion.
- **Card**: `npm ci` once, then `npm test` (vitest) and `npm run check`
  (syntax). The card's pure helpers are exported so they can be tested
  without a DOM; a DOM test starts with `// @vitest-environment jsdom`.

### Home Assistant pitfalls

Lessons from real integrations; several shipped with every test green.

- **`vol.Required` with an empty-string default blocks the form.** The UI
  treats `""` as "not filled in" and refuses to submit, while a test that
  calls `async_configure` with a value passes. Use `vol.Optional` for
  fields that may stay empty, or a real default; give a required field no
  default at all.
- **Open cards only see what the coordinator announces.** A dashboard card
  re-renders when the entity it watches writes a new state, and coordinator
  entities only write state when the coordinator calls its listeners. Data
  that changes outside `_async_update_data` (a forecast, a service call, a
  push message) must go through `coordinator.async_set_updated_data(...)`
  or `coordinator.async_update_listeners()`; changing an attribute and
  waiting does nothing for an open card.
- **Availability follows the data, not the last poll.** An entity is
  available when the coordinator has data it can show
  (`coordinator.data is not None`), not only when the last update
  succeeded. One failed poll must not blank every card; data that is too
  old to trust is the entity's call, made explicitly.
- **Never block the event loop.** No synchronous I/O, and no parsing of big
  CSV/JSON payloads on the loop: `await hass.async_add_executor_job(parse,
  payload)`. HA logs "Detected blocking call" and the whole UI stalls.
- **Diagnostics redact secrets and location.** Users attach the diagnostics
  file to public issues. Everything in `diagnostics.py` goes through
  `async_redact_data`; API keys, tokens, passwords, coordinates, postal
  codes, hosts and serial numbers are in `TO_REDACT`, and
  `tests/test_diagnostics.py` proves it. A new stored field that identifies
  the user is added to `TO_REDACT` in the same PR.
