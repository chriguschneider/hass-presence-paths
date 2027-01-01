// Setup > "Floors and rooms on the page", admins only (ADR-0012): which floors
// and areas of Home Assistant the page shows, which lie outdoors, and one button
// that takes over all detectors. A switch saves at once with `areas/save`; the
// elements stay where they are, so the focus stays over a save.
import { DEFAULT_PREFIX } from './house.js';
import { symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

/** Where Home Assistant sets the level of a floor. */
export const LEVEL_PATH = '/config/areas/dashboard';
export const COMMAND_AREAS = 'silly_walks/areas';
export const COMMAND_SAVE = 'silly_walks/areas/save';
export const COMMAND_TAKE = 'silly_walks/areas/take_detectors';

export const TEXTS = {
  en: {
    title: 'Floors and rooms on the page',
    back: 'Back',
    show: 'Show',
    outdoors: 'Outdoors',
    show_floor: 'Show floor',
    no_floor: 'Areas without a floor',
    no_level: '{name} has no level, so it stands after the others.',
    set_level: 'Set the level',
    take: 'Take over detectors',
    floor_done: 'All rooms of this floor are on the plan.',
    take_help: 'Every room that was never set up counts its motion and presence detectors.',
    taken_one: '{count} room set up',
    taken_many: '{count} rooms set up',
    empty: 'Home Assistant has no floors or areas yet.',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    title: 'Stockwerke und Räume auf der Seite',
    back: 'Zurück',
    show: 'Zeigen',
    outdoors: 'Draussen',
    show_floor: 'Stockwerk zeigen',
    no_floor: 'Bereiche ohne Stockwerk',
    no_level: '{name} hat keine Ebene und steht darum nach den anderen.',
    set_level: 'Ebene eintragen',
    take: 'Melder übernehmen',
    floor_done: 'Alle Räume dieses Stockwerks sind auf dem Plan.',
    take_help: 'Jeder noch nie eingerichtete Raum zählt seine Bewegungs- und Präsenzmelder.',
    taken_one: '{count} Raum eingerichtet',
    taken_many: '{count} Räume eingerichtet',
    empty: 'Home Assistant hat noch keine Stockwerke oder Bereiche.',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function reasonOf(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}

/** A labelled switch: `{ node, input, text }`. */
function createSwitch(onChange) {
  const node = element('label', 'row toggle');
  const text = element('span', 'text');
  const input = element('input', 'switch');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.addEventListener('change', () => onChange(input.checked));
  node.append(text, input);
  return { node, input, text };
}

/** The page of Setup > areas. Same interface as a tab. */
export function create(onNodes = () => {}) {
  const head = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  head.append(arrow, heading);

  const line = element('p', 'answer');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');

  line.className = 'answer wide';
  const takeBox = element('section', 'box wide');
  const takeButton = element('button', 'button');
  takeButton.type = 'button';
  const takeHelp = element('p', 'small');
  takeBox.append(takeButton, takeHelp);
  // Not hidden for anybody but an admin: then the tab has no nodes at all.
  let hidden = false;
  let floorBoxes = [];
  const result = { nodes: [], stop, update };
  function publish() {
    result.nodes = hidden ? [] : [head, line, takeBox, ...floorBoxes];
    onNodes();
  }

  let context = null;
  let data = null;
  let working = { floors: new Set(), areas: new Set(), outdoors: new Set() };
  let status = null;
  let saving = false;
  let stopped = false;
  let asked = false;
  let markKind = null;
  /** Boxes by floor id ('' for the areas without a floor), each with its rows. */
  const cache = new Map();

  function fromData(found) {
    const all = [...found.floors.flatMap((one) => one.areas), ...found.other];
    return {
      floors: new Set(found.floors.filter((one) => one.hidden).map((one) => one.id)),
      areas: new Set(all.filter((one) => one.hidden).map((one) => one.id)),
      outdoors: new Set(all.filter((one) => one.outdoors).map((one) => one.id)),
    };
  }

  async function load() {
    try {
      const found = await context.hass.callWS({ type: COMMAND_AREAS });
      if (stopped) return;
      data = { floors: found?.floors ?? [], other: found?.other ?? [] };
      working = fromData(data);
    } catch (error) {
      if (stopped) return;
      status = { kind: 'error', reason: reasonOf(error) };
    }
    render();
  }

  async function save(change) {
    if (saving || !context) {
      render();
      return;
    }
    const next = { floors: new Set(working.floors), areas: new Set(working.areas), outdoors: new Set(working.outdoors) };
    change(next);
    working = next;
    saving = true;
    status = { kind: 'saving' };
    render();
    try {
      await context.hass.callWS({
        type: COMMAND_SAVE,
        hidden_floors: [...next.floors],
        hidden_areas: [...next.areas],
        outdoor_areas: [...next.outdoors],
      });
      status = { kind: 'saved' };
      saving = false;
      await load();
      return;
    } catch (error) {
      // Back to what Home Assistant has.
      if (data) working = fromData(data);
      status = { kind: 'error', reason: reasonOf(error) };
    }
    saving = false;
    if (!stopped) render();
  }

  async function take() {
    if (saving || !context) return;
    saving = true;
    status = { kind: 'saving' };
    render();
    try {
      const answer = await context.hass.callWS({ type: COMMAND_TAKE });
      status = { kind: 'taken', count: Number(answer?.rooms ?? 0) };
      saving = false;
      await load();
      return;
    } catch (error) {
      status = { kind: 'error', reason: reasonOf(error) };
    }
    saving = false;
    if (!stopped) render();
  }

  takeButton.addEventListener('click', take);

  function toggled(set, id, on) {
    if (on) set.add(id);
    else set.delete(id);
  }

  function createArea(area) {
    const row = element('fieldset', 'area');
    const legend = element('legend');
    const strong = element('strong');
    legend.appendChild(strong);
    const show = createSwitch((on) => save((next) => toggled(next.areas, area.id, !on)));
    const out = createSwitch((on) => save((next) => toggled(next.outdoors, area.id, on)));
    row.append(legend, show.node, out.node);
    return { row, strong, show, out };
  }

  function createBox(key) {
    const box = element('section', 'box wide');
    const title = element('h3');
    const whole = createSwitch((on) => save((next) => toggled(next.floors, key, !on)));
    const done = element('p', 'small');
    const note = element('p', 'small');
    const noteText = element('span');
    const link = element('a', 'text-link');
    link.setAttribute('href', LEVEL_PATH);
    note.append(noteText, document.createTextNode(' '), link);
    return { box, title, whole, note, noteText, link, done, grid: element('div', 'areas'), areas: new Map() };
  }

  function updateBox(entry, texts, group) {
    setText(entry.title, group.name);
    const children = [entry.title];
    if (group.has_plan === false) {
      setText(entry.whole.text, texts.show_floor);
      entry.whole.input.checked = !working.floors.has(group.id);
      children.push(entry.whole.node);
    }
    if (group.id !== '' && group.level === null) {
      setText(entry.noteText, texts.no_level.replace('{name}', group.name));
      setText(entry.link, texts.set_level);
      children.push(entry.note);
    }
    const seen = new Set();
    const parts = [];
    for (const area of group.areas) {
      seen.add(area.id);
      if (!entry.areas.has(area.id)) entry.areas.set(area.id, createArea(area));
      const part = entry.areas.get(area.id);
      setText(part.strong, area.name);
      setText(part.show.text, texts.show);
      setText(part.out.text, texts.outdoors);
      part.show.input.checked = !working.areas.has(area.id);
      part.out.input.checked = working.outdoors.has(area.id);
      parts.push(part.row);
    }
    for (const id of [...entry.areas.keys()]) if (!seen.has(id)) entry.areas.delete(id);
    if (parts.length) {
      setChildren(entry.grid, parts);
      children.push(entry.grid);
    } else if (group.id !== '') {
      setText(entry.done, texts.floor_done);
      children.push(entry.done);
    }
    setChildren(entry.box, children);
  }

  function message(texts) {
    if (!status) return '';
    if (status.kind === 'saving') return texts.saving;
    if (status.kind === 'saved') return texts.saved;
    if (status.kind === 'taken') return texts[`taken_${status.count === 1 ? 'one' : 'many'}`].replace('{count}', String(status.count));
    return [texts.not_saved, status.reason || texts.no_answer].join(' ');
  }

  function render() {
    if (!context || stopped) return;
    const texts = textsOf(TEXTS, context.hass);
    setText(heading, texts.title);
    arrow.setAttribute('href', `${context.prefix || DEFAULT_PREFIX}/setup`);
    arrow.setAttribute('aria-label', texts.back);

    const groups = data
      ? [
          ...data.floors.map((one) => ({ ...one })),
          ...(data.other.length ? [{ id: '', name: texts.no_floor, level: undefined, has_plan: true, areas: data.other }] : []),
        ]
      : [];
    const shown = [];
    for (const group of groups) {
      if (!cache.has(group.id)) cache.set(group.id, createBox(group.id));
      const entry = cache.get(group.id);
      updateBox(entry, texts, group);
      shown.push(entry.box);
    }
    const keep = new Set(groups.map((group) => group.id));
    for (const key of [...cache.keys()]) if (!keep.has(key)) cache.delete(key);
    floorBoxes = shown;

    publish();
    setText(takeButton, texts.take);
    setText(takeHelp, texts.take_help);
    takeButton.setAttribute('aria-disabled', saving ? 'true' : 'false');

    const text = message(texts);
    const icon = status?.kind === 'saved' || status?.kind === 'taken' ? 'check' : status?.kind === 'error' ? 'problem' : null;
    if (icon !== markKind) {
      markKind = icon;
      setChildren(mark, icon ? [symbol(icon)] : []);
    }
    setText(lineText, text);
    setChildren(line, text ? [mark, lineText] : []);
    const lineClass = status?.kind === 'error' ? 'answer problem wide' : 'answer wide';
    if (line.className !== lineClass) line.className = lineClass;
  }

  function update(next) {
    context = next;
    // Only an admin has these commands; the tab is not shown to anybody else.
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      publish();
      return;
    }
    hidden = false;
    if (!asked) {
      asked = true;
      load();
    }
    render();
  }

  function stop() {
    stopped = true;
  }

  return result;
}
