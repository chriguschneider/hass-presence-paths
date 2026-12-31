---
name: Bug report
about: Report a problem
title: ''
labels: bug
assignees: ''

---

## Describe the bug

A clear and concise description of what the bug is.

## To reproduce

1. ...
2. ...
3. See error

## Expected behavior

What you expected to happen.

## Logs

Relevant lines from Settings → System → Logs (filter for `silly_walks`).
For more detail, enable debug logging first: Settings → Devices & services →
Silly Walks → ⋮ → *Enable debug logging*, reproduce the problem, then disable it
again (the log file downloads).

## Environment

- **Home Assistant version**: (e.g., 2026.10.0)
- **Integration version**: (e.g., 0.1.0)
- **Diagnostics**: Settings → Devices & services → Silly Walks → ⋮ →
  *Download diagnostics*, and attach the file here. It has the number of
  places, sensors, people and witnesses, box sizes, times and the state of each
  sensor. It leaves out names, entity ids, hosts, device ids, coordinates and
  viewing directions; have a look before you upload it.
- **Recordings** show how you live. Do not attach one; describe what went wrong
  or quote what `scripts/replay.py` prints.

## Additional context

Anything else that helps.
