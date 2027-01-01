# ADR-0010: The household is a separate, optional part that knows people

- **Status:** Proposed
- **Date:** 2027-01-01

Not accepted with the page (ADR-0011). It has to be decided before the first
code of the household, and is written down now so that the page leaves room for
it.

## Context

Silly Walks says that a bed is occupied, not who sleeps in it, and ADR-0004
keeps it that way: the engine counts, it recognises nobody. But what most
automations ask is about the home: is anybody here, is everybody asleep. Users
build that from phones, schedules and switches, and the same weak spots appear
again and again: a missed moment costs a night, a phone at the edge of the
Wi-Fi comes and goes, and nobody can tell why the home is in a state.

With places that are really held, part of the answer is already here. The other
part, who lives here and whose bed it is, no radar can know.

## Decision

**A second kind of entry, at most one, never required.** *Add* asks: floor or
household. An entry is a floor unless it says otherwise, so existing entries do
not change. Who only wants floors never sees the household, and it works
without any sensor of this integration. This extends ADR-0005, which gets an
amendment when this ADR is accepted.

**What belongs to it**

| Part | Has |
|---|---|
| Person | a `person` entity; optional: a bed, a schedule, signs of sleep |
| Home | who counts, holidays, the waiting time |

A bed, a schedule and a sign are entities of Home Assistant, from this
integration or any other.

**The engine does not know people.** The boundary runs in both directions:

- `engine/` gets no name, no person and no result of the household. The floor's
  option *People who live here* stays what it is, a number.
- The household reads occupied, empty or unknown and how many, like any other
  entity. It never gets a track, a position or the heat map.
- No dot on a plan gets a name. Whose bed it is, is what the user entered, not
  what a sensor found out.

**Its rules are pure Python** in `household/`, next to `engine/`, under the
same conditions as ADR-0003: nothing of Home Assistant, no clock, replayable,
tested with invented people. Neither folder imports the other.

**Calculated from states, not from moments.** A restart or a short outage
changes nothing that the states do not say. Every result names its reason.
Without usable data it is *unknown*, never *away* or *empty* (as ADR-0004).

**It reports, it does not act.** No light, lock, alarm or wake-up. No
calendar, no tracking of its own, no probabilities that learn, no "who is in
which room".

**Privacy.** Everything stays local (ADR-0002). Diagnostics hold how many people
and which kinds of signs, no names, no states, no times. Logs say "person 1".
There is no history of its own: the entities are in Home Assistant's recorder
like all others, and the setup guide says how to exclude them.

**On the page** the household gets its own key in `silly_walks/overview`, its
own sections on *Start* and the tab *People*. Without a household they do not
appear.

## Open, to be decided before this is accepted

1. **How long until somebody who left is "away"?** Coming home counts at once.
   Proposal for leaving: 5 minutes without interruption, as an option. At once
   makes the home flicker when a phone loses the Wi-Fi; longer delays what
   starts when nobody is home.
2. **Signals that stay behind** (a key fob, a tablet). Proposal: a check box per
   person. When only such signals are left, the home stays *home* with the note
   "perhaps empty", because children may be there alone.
3. **Who has to sleep** for the home to be asleep: everybody who lives here, or
   everybody who is here. Proposal: everybody who is here, as an option.

## Consequences

- The sentence "not a tracker that knows who somebody is" in `AGENTS.md` becomes
  too narrow and is replaced when this ADR is accepted.
- Every place in the code that walks over the entries and expects floors has to
  skip the household. The page's code asks one function from the start
  (ADR-0011); the forms and the services follow.
- Sleep stays uncertain with two people in a bed: no radar says which of them
  got up. So a person needs a sign of their own.
- The integration gets broader. Against that: optional, its own folder, its own
  tests, no actions.
