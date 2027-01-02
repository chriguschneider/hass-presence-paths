// "Add a signal": a list of our own, not a picker of Home Assistant (ADR-0011).
// First what is in the same area (`here`), on request everything, with a search.
// Names are written as text, never as markup.
import { createSignalSymbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

/** At most this many signals per room (ADR-0012). */
export const SIGNALS_MAX = 20;
/** At most this many rows are shown; the rest is reached by the search. */
export const ROWS_MAX = 50;

export const TEXTS = {
  en: {
    add: 'Add a signal',
    limit: 'At most 20 signals',
    search: 'Search',
    here: 'In this room',
    everything: 'Show everything from Home Assistant',
    all: 'Everything from Home Assistant',
    more: '{count} more, search to narrow',
    nothing: 'Nothing found.',
    close: 'Close',
  },
  de: {
    add: 'Signal hinzufügen',
    limit: 'Höchstens 20 Signale',
    search: 'Suchen',
    here: 'In diesem Raum',
    everything: 'Alles aus Home Assistant zeigen',
    all: 'Alles aus Home Assistant',
    more: '{count} weitere, such genauer',
    nothing: 'Nichts gefunden.',
    close: 'Schliessen',
  },
};

/** The name Home Assistant shows for the entity, else its id. */
function nameOf(hass, entityId) {
  const name = hass?.states?.[entityId]?.attributes?.friendly_name;
  return typeof name === 'string' && name !== '' ? name : entityId;
}

/**
 * The candidates to offer: without those already chosen, only `here` unless
 * `everything`, and matching every word of `query` in name or id, without case.
 */
export function filterCandidates(candidates, { taken = [], everything = false, query = '', nameOf: nameFor }) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const used = new Set(taken);
  return (candidates ?? []).filter((one) => {
    if (used.has(one.entity_id)) return false;
    if (!everything && one.here !== true) return false;
    const text = `${nameFor(one.entity_id)} ${one.entity_id}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * The button and the box below the signals. `onPick(candidate)` is called with
 * the tapped candidate; the box closes and the focus is the host's to place.
 * Interface: `button`, `box`, `update({ hass, candidates, taken })`, `close()`.
 */
export function createSignalList({ onPick, max = SIGNALS_MAX, flat = false, named = false, texts: own = null }) {
  const button = element('button', 'button');
  button.type = 'button';
  const box = element('div', 'signal-list');
  box.hidden = true;
  const search = element('input');
  search.type = 'search';
  search.autocomplete = 'off';
  const heading = element('h4');
  const rows = element('div', 'candidates');
  const cut = element('div', 'small');
  const nothing = element('div', 'small');
  const everythingButton = element('button', 'button');
  everythingButton.type = 'button';
  const closeButton = element('button', 'button');
  closeButton.type = 'button';
  box.append(search, heading, rows, cut, nothing, everythingButton, closeButton);

  let context = { hass: null, candidates: [], taken: [] };
  let everything = false;
  let open = false;
  const built = new Map();

  function rowOf(candidate) {
    let row = built.get(candidate.entity_id);
    if (!row) {
      const node = element('button', 'row');
      node.type = 'button';
      const lead = element('span');
      lead.setAttribute('aria-hidden', 'true');
      const kind = createSignalSymbol();
      lead.appendChild(kind.node);
      const text = element('span', 'text');
      const name = element('strong');
      const id = element('span', 'small');
      text.append(name, id);
      node.append(lead, text);
      node.addEventListener('click', () => {
        const picked = built.get(candidate.entity_id)?.candidate ?? candidate;
        close(false);
        onPick(picked);
      });
      row = { node, kind, name, id, candidate };
      built.set(candidate.entity_id, row);
    }
    row.candidate = candidate;
    return row;
  }

  function close(focusButton = true) {
    if (!open) return;
    open = false;
    everything = false;
    search.value = '';
    render();
    if (focusButton) button.focus();
  }

  function render() {
    const { hass, candidates, taken } = context;
    // `own` (one text set per language) replaces single texts, e.g. for a list of another kind.
    const texts = { ...textsOf(TEXTS, hass), ...(own ? textsOf(own, hass) : {}) };
    const full = taken.length >= max;
    setText(button, full ? texts.limit : texts.add);
    button.setAttribute('aria-disabled', full ? 'true' : 'false');
    button.setAttribute('aria-expanded', open && !full ? 'true' : 'false');
    const shown = open && !full;
    box.hidden = !shown;
    if (!shown) return;

    search.setAttribute('aria-label', texts.search);
    search.placeholder = texts.search;
    setText(heading, everything ? texts.all : texts.here);
    // `named`: the candidates bring their names (the sleep lists of a person).
    const given = named ? new Map(candidates.filter((one) => one.name).map((one) => [one.entity_id, one.name])) : null;
    const nameFor = (id) => given?.get(id) ?? nameOf(hass, id);
    // `flat`: one group, no "in this room" and no "everything".
    const found = filterCandidates(candidates, { taken, everything: everything || flat, query: search.value, nameOf: nameFor });
    const visible = found.slice(0, ROWS_MAX);
    for (const candidate of visible) {
      const row = rowOf(candidate);
      row.kind.set(candidate);
      setText(row.name, nameFor(candidate.entity_id));
      setText(row.id, candidate.entity_id);
    }
    const keep = new Set(visible.map((one) => one.entity_id));
    for (const key of [...built.keys()]) if (!keep.has(key)) built.delete(key);
    setChildren(rows, visible.map((one) => built.get(one.entity_id).node));
    const rest = found.length - visible.length;
    setText(cut, texts.more.replace('{count}', String(rest)));
    cut.hidden = rest <= 0;
    setText(nothing, texts.nothing);
    // An empty group says nothing: "Nothing found" is the answer to a search only.
    const searching = search.value.trim() !== '';
    nothing.hidden = found.length !== 0 || !searching;
    heading.hidden = flat || (found.length === 0 && !searching);
    rows.hidden = found.length === 0;
    setText(everythingButton, texts.everything);
    everythingButton.hidden = everything || flat;
    setText(closeButton, texts.close);
  }

  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') === 'true') return;
    if (open) {
      close();
      return;
    }
    open = true;
    render();
    search.focus();
  });
  everythingButton.addEventListener('click', () => {
    everything = true;
    render();
    search.focus();
  });
  closeButton.addEventListener('click', () => close());
  search.addEventListener('input', render);
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close();
  });

  return {
    button,
    box,
    update(next) {
      context = { hass: next.hass, candidates: next.candidates ?? [], taken: next.taken ?? [] };
      render();
    },
    close,
  };
}
