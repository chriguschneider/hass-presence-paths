Closes #223

## Blocked / needs decision

No code is changed yet. The change can't be done honestly from this run:

- The issue needs the newest `design.css` of repo-standard (at least `3a909f4`) byte for byte in `frontend/page/design.js`, with a new hash in `tests/page.design.test.js`. This run can't fetch the raw file. `gh api` is denied, and WebFetch returns a model summary, not exact bytes. Retyping the file would break the "unchanged" rule.
- `joke.svg` (the sheet for the switch) and the exact wording of the `.answer` line ("word for word from the table in the shared rules") come from the same repo. They can't be invented.
- `.way-back` is also part of that `design.css`.

### What a human or a run with access needs to do
1. Copy `design.css` at commit `e54f9b6` (or newer), `joke.svg` and the "Humour" table from repo-standard into the repo. Update the hash and the commit in the first line.
2. Then re-run the issue with `agent:go`. The rest (quips.js, the switch, `plain` in `silly_walks/page/save` and the overview, the ADR-0011 amendment, the changelog, the tests) is specified well enough to build.

Agent status: blocked
