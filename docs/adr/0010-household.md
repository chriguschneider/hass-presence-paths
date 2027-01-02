# ADR-0010: The household is a separate, optional part that knows people

- **Status:** Accepted
- **Date:** 2027-01-02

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

**A third kind of entry, at most one, never required**, beside the floors and
"Rooms" (ADR-0012). *Add* asks: floor or household. The page creates it on the
first save too, as it does "Rooms". An entry is a floor unless it says
otherwise, so existing entries do not change. Who only wants floors never sees
the household, and it works without any sensor of this integration. It has one
subentry per person and no forms of its own: the page sets it up.

| Part | Has |
|---|---|
| Person | a `person` entity of Home Assistant, a colour, *the signal can stay behind* (a key fob, a tablet), optionally one entity that is on while they sleep |
| Home | the people, how long until somebody who left is *away*, holidays, visitors |

**The engine does not know people.** The boundary runs in both directions:

- `engine/` gets no name, no person and no result of the household. The floor's
  option *People who live here* stays what it is, a number.
- The household reads states of entities, like any other reader. It never gets
  a track, a position or the heat map.
- No dot on a plan gets a name. Whose bed it is, is what the user entered, not
  what a sensor found out.

**Its rules are pure Python** in `household/`, next to `engine/`, under the
same conditions as ADR-0003: nothing of Home Assistant, no clock, replayable,
tested with invented people. Neither folder imports the other.

**Calculated from states, not from moments.** A restart or a short outage
changes nothing that the states do not say. Every result names its reason.
Without usable data it is *unknown*, never *away* or *empty* (as ADR-0004).

**A person** is *home*, *asleep*, *away* or *unknown*.

- Coming home counts at once. Leaving counts after 5 minutes without a break;
  the time is an option of the home.
- *Asleep* means at home and the person's sleep entity is on. It comes from
  what the user already has (a switch, a schedule). Recognising sleep is a
  later step (#188).

**The home** takes the first state that fits:

1. **Holidays**: set by hand, until somebody of the household comes home.
2. **Away** after *We are leaving*.
3. **Asleep**: everybody of the household who is at home is asleep.
4. **Home**: somebody of the household or a visitor is there.
5. **Away**: nobody is there.
6. **Unknown**: no usable data. Never *away* instead.

When only people whose signal can stay behind are left, the home stays *home*
with the note *perhaps empty*, because a child may be there alone.

**By hand.** *We are leaving* is the last word of whoever goes: the home is
*away* at once, and signals that can stay behind no longer count. It offers
away or holidays and never asks who stays: who leaves somebody at home does not
press. After 5 minutes only signals that cannot stay behind are looked at; if
somebody with such a signal is still there, the home is *home* again and says
who. *That is wrong* sets the state of a person or of the home. Each has *Undo*.
By hand always wins until something really changes.

**A real button does the same.** The button entity *We are leaving* presses
exactly what the page presses, so an automation can call it, for example when a
wall button by the door is held. The integration knows no switches or presses.

**Who may press.** Setting up is for admins. *We are leaving* and *That is
wrong* may be pressed by everybody who may see the page.

**No states of one's own** such as "cinema" or "cleaning": those are
activities, and a helper of Home Assistant holds them.

**Entities**: a status per person and one for the home, switches for holidays
and visitors, a button *We are leaving*.

**It reports, it does not act.** No light, lock, alarm or wake-up. No
calendar, no tracking of its own, no probabilities that learn, no "who is in
which room".

**Privacy.** Everything stays local (ADR-0002). Diagnostics hold how many people
and which kinds of signs, no names, no states, no times. Logs say "person 1".
There is no history of its own: the entities are in Home Assistant's recorder
like all others, and the setup guide says how to exclude them.

**On the page** the household gets its own key in `silly_walks/overview`, a row
of tiles on *Today* (below the status and *Needs you*, above the rooms: the
home, each person, visitors), a page of the home and of each person, the tab
*People*, and a timeline of the last 24 hours instead of a tab with a history.
Without a household none of it appears.

## How the decisions are read

Details the decisions above leave open. Merging this ADR confirms them.

- The check after *We are leaving* comes after a fixed 5 minutes and looks at
  the signals of that moment, not at the waiting time of each person. An
  unusable signal counts as nobody.
- *Comes home* means: somebody who was gone is there again. A key fob that lay
  there all along never comes home.
- The check also counts visitors who are still switched on.
- The person's own status stays what their signal says after *We are leaving*;
  only the home disregards a signal that can stay behind.
- "Until something really changes": a person set by hand stays so until what
  their signals say changes. A home set to *home* or *asleep* stays so until a
  person's state or the visitors change. A home set to *away* or *holidays*
  ends when somebody comes home; *away* also ends when visitors are switched
  on. *Unknown* is no change.
- Visitors are switched by hand, on the page or with their switch, so that an
  automation can do it. They do not count for *asleep*, do not end holidays,
  and everybody who may see the page may switch them.
- There is no option "asleep only when everybody who lives here sleeps".
- For 90 s after a start an unusable signal keeps the saved state (as
  ADR-0012).

Decided by: owner (#187).

## Consequences

- The sentence "not a tracker that knows who somebody is" in `AGENTS.md` was too
  narrow and is replaced.
- Every place in the code that walks over the entries and expects floors has to
  skip the household.
- Sleep stays uncertain with two people in a bed: no radar says which of them
  got up. So a person needs a sign of their own.
- The integration gets broader, with a `switch` platform. Against that:
  optional, its own folder, its own tests, no actions.
- Amends ADR-0005 (a third kind of entry) and ADR-0011 (a tab, names on the
  page's messages, commands for everybody who sees the page).

Written by Claude for the maintainer.

## Amendment 2027-01-02 (#188)

A person's sleep signal is either one entity, as above, or comes from the rule
for signs of ADR-0014. The rules of the household and of the home do not
change.

Decided by: ADR-0014.
