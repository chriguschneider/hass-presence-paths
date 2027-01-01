---
name: commit-guardian
description: Before any `git commit` in this repo, verify that staged changes do not contradict an accepted ADR in docs/adr/ or break the conventions in AGENTS.md. Activates when the user says "commit", "commit this", "let's commit", or before running `git commit ...` via Bash. Reports findings as a numbered list referencing ADR number plus file:line, then waits for user confirmation. Non-blocking — the user always decides.
---

# Commit Guardian

Pre-commit ADR and convention check for Silly Walks. Runs before any
`git commit` to catch violations of accepted decisions in `docs/adr/` and
conventions in [`AGENTS.md`](../../../AGENTS.md).

Complementary to [`documentation-guardian`](../documentation-guardian/SKILL.md):
that one triggers when an architectural change *happens*; this one
triggers when a commit is *imminent*.

## Activation triggers

- About to run `git commit ...` via Bash.
- The user says "commit", "commit this", "let's commit", "ready to commit".

## Skip

- The user opts out ("just commit", "skip the check").
- Trivial diffs with no architectural surface: typo/prose fixes,
  whitespace, comment rewording, a single constant/default tweak.
- A pure version bump for a release commit (that is the required sync).

## Workflow

1. `git diff --staged` and `git status` to see what is actually staged.
2. `git rev-parse --abbrev-ref HEAD`. If it is `master`, **stop** and
   offer to create a feature branch (the flow is PR-only).
3. Read every ADR under `docs/adr/` (skip `README.md`, `template.md`) plus
   `AGENTS.md`, unless already in context. Extract checkable rules.
4. Match each finding to a `path:line` in the diff.
5. Output:
   - **All clear:** one line, "All checks pass, proceeding with commit."
   - **Findings:** numbered list, each naming `ADR NNNN` or the convention
     source, the rule, and the offending `path:line`.
6. If anything is flagged, wait for the user. Never block.

## Checkable rules (current)

From AGENTS.md:

- **Kept in sync** — `manifest.json` `version`, `const.py` `VERSION`, `CARD_VERSION` (once in `custom_components/silly_walks/frontend/`) and `package.json` `version` must match. Flag a diff that changes one without the others, and a second version number in a frontend module.
- **Changelog** — a user-visible change adds an entry under
  `## [Unreleased]` that ends with *requires restart*.
- **English only** in code, comments, commit messages.
- **Commit trailer** — an AI-authored commit carries an honest
  `Co-Authored-By:` trailer.
- **No direct commit to `master`.**
- **Explaining comments survive** — flag a diff that deletes a comment
  citing an issue (`#123`) or an ADR: those record why odd-looking code is
  the way it is.
- **Generated artifacts in sync** — a change to sources of a committed
  build output (bundle, PDF, generated table) carries the regenerated
  output in the same commit.

From the ADRs:

- **ADR-0002** — flag any request to a host other than a configured sensor,
  any Shelly RPC method not listed in the ADR, and positions written to logs,
  diagnostics or disk outside a recording the user started.
- **ADR-0003** — flag `homeassistant` imports, relative imports above
  `engine/`, and `time.time()` / `datetime.now()` inside `engine/`. Flag any
  recording, IP address, real name or real floor plan in the diff.
- **ADR-0004** — flag a code path that reports "empty" while no sensor of the
  place, room or floor is available or while one is still waiting after a start,
  one in which an outage itself empties something, coverage sums that grow while
  a sensor of the place is missing, a wait without a limit, a
  place without an emergency exit, or a witness that starts occupancy.
- **ADR-0005** — flag names or coordinates of a specific room in the code.
- **ADR-0007** — flag positions in an entity state or attribute, a heat map
  that stores a time, a path or a track id or that is on by default, an
  engine rule that reads the heat map, and `innerHTML` in the frontend.
- **ADR-0008** — flag a room rule that changes a floor or a sensor without
  rooms, a room held by the floor's door, people of rooms added up to the
  floor's number, a place form that asks for sensors, a rewritten subentry when a
  room changes, and `via_device` in a device info.
- **ADR-0011** — flag a panel that is removed at unload or registered per entry,
  an import with a query, without its file ending or from outside `frontend/`, an
  element `ha-…` on the page, a second drawing of the plan, a WebSocket command
  without its own check of the rights (and one that changes something without
  `require_admin`), a position, host, entity id or person in
  `silly_walks/overview` or in a log, a copy of the page's visibility in our
  own storage or in an entry, and a colour or size on the page that is not in
  `frontend/page/style.js`.

Do not rely on this list being complete: new ADRs land over time, always
re-read `docs/adr/`.
