// Setup > "Rooms", admins only (ADR-0012, ADR-0015): the list of all areas of
// Home Assistant grouped by floor, and the page of one area where it is shown or
// not, lies outdoors, and gets its signals. A switch saves at once with
// `areas/save` and sends all three whole lists; the elements stay where they
// are, so the focus stays over a save.
import { DEFAULT_PREFIX, createRound } from './house.js';
import { symbol } from './icons.js';
import * as roomSetup from './room-setup.js';
import { setChildren, setText, textsOf } from './texts.js';

/** Where Home Assistant sets the name and the symbol of an area. */
export const AREAS_PATH = '/config/areas/dashboard';
export const COMMAND_AREAS = 'silly_walks/areas';
export const COMMAND_SAVE = 'silly_walks/areas/save';
export const COMMAND_TAKE = 'silly_walks/areas/take_detectors';

export const TEXTS = {
  en: {
    rooms: 'Rooms',
    back: 'Back',
    no_floor: 'Areas without a floor',
    not_shown: 'Not shown',
    presence_sensor: 'Presence sensor',
    detectors: '{count} detectors',
    detectors_one: '{count} detector',
    signals: '{count} signals',
    signals_one: '{count} signal',
    no_signal: 'No signal',
    outdoors_tail: 'outdoors',
    take: 'Take over detectors',
    take_help: 'Every room that was never set up counts its motion and presence detectors.',
    taken_one: '{count} room set up',
    taken_many: '{count} rooms set up',
    empty: 'Home Assistant has no areas yet.',
    add_area: 'Add an area in Home Assistant',
    on_page: 'On the page',
    show: 'Show',
    show_help: 'Not shown, it does not count',
    outdoors: 'Outdoors',
    outdoors_help: 'Stands at the end and does not count for the floor',
    edit_area: 'Name and symbol: change the area in Home Assistant',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    rooms: 'Räume',
    back: 'Zurück',
    no_floor: 'Bereiche ohne Stockwerk',
    not_shown: 'Nicht angezeigt',
    presence_sensor: 'Präsenzsensor',
    detectors: '{count} Melder',
    detectors_one: '{count} Melder',
    signals: '{count} Signale',
    signals_one: '{count} Signal',
    no_signal: 'Kein Signal',
    outdoors_tail: 'draussen',
    take: 'Melder übernehmen',
    take_help: 'Jeder noch nie eingerichtete Raum zählt seine Bewegungs- und Präsenzmelder.',
    taken_one: '{count} Raum eingerichtet',
    taken_many: '{count} Räume eingerichtet',
    empty: 'Home Assistant hat noch keine Bereiche.',
    add_area: 'Bereich in Home Assistant hinzufügen',
    on_page: 'Auf der Seite',
    show: 'Zeigen',
    show_help: 'Nicht angezeigt zählt er auch nicht',
    outdoors: 'Draussen',
    outdoors_help: 'Steht zuletzt und zählt nicht zum Stockwerk',
    edit_area: 'Name und Symbol: Bereich in Home Assistant ändern',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

const DETECTOR_CLASSES = ['motion', 'occupancy', 'presence', 'moving'];

/**
 * Whether a signal of the overview is a detector: the same rule as the engine's
 * `kind_of` (engine/signals.py), from its domain and device class.
 */
export function isDetector(signal) {
  return signal?.detector === true || (signal?.domain === 'binary_sensor' && DETECTOR_CLASSES.includes(signal?.device_class));
}

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));

/** The drawn room of the overview that belongs to an area, or null. */
export function roomOfArea(overview, areaId) {
  for (const floor of overview?.floors ?? []) {
    const found = (floor.rooms ?? []).find((room) => room.area === areaId);
    if (found) return found;
  }
  return null;
}

/** The second line of an area: what says that somebody is there, and "outdoors". */
export function detailOf(room, outdoors, texts) {
  const signals = room?.signals ?? [];
  const detectors = signals.filter(isDetector).length;
  let line;
  if ((room?.sensors?.length ?? 0) > 0) line = texts.presence_sensor;
  else if (detectors > 0) line = fill(detectors === 1 ? texts.detectors_one : texts.detectors, { count: detectors });
  else if (signals.length > 0) line = fill(signals.length === 1 ? texts.signals_one : texts.signals, { count: signals.length });
  else line = texts.no_signal;
  return outdoors ? `${line} · ${texts.outdoors_tail}` : line;
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function reasonOf(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}

function toggled(set, id, on) {
  if (on) set.add(id);
  else set.delete(id);
}

function fromData(found) {
  const all = [...found.floors.flatMap((one) => one.areas), ...found.other];
  return {
    floors: new Set(found.floors.filter((one) => one.hidden).map((one) => one.id)),
    areas: new Set(all.filter((one) => one.hidden).map((one) => one.id)),
    outdoors: new Set(all.filter((one) => one.outdoors).map((one) => one.id)),
  };
}

/**
 * What Home Assistant has about areas, and the commands that change it. The
 * list and the box "On the page" share one. `listen(fn)` tells of every change.
 */
export function createStore() {
  const listeners = new Set();
  let context = null;
  let stopped = false;
  let revision = 0;
  let pending = false;
  // A take sends no lists, so a press during it would never be sent.
  let taking = false;
  const store = {
    data: null,
    failed: false,
    working: { floors: new Set(), areas: new Set(), outdoors: new Set() },
    /** `{ kind: 'saving' | 'saved' | 'taken' | 'error', ... }` or null. */
    status: null,
    saving: false,
    listen(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    use(next) {
      context = next;
    },
    find(areaId) {
      const all = [...(store.data?.floors ?? []).flatMap((one) => one.areas), ...(store.data?.other ?? [])];
      return all.find((one) => one.id === areaId) ?? null;
    },
    async load() {
      if (!context) return;
      // An answer older than the newest change would put that change back.
      const asked = revision;
      try {
        const found = await context.hass.callWS({ type: COMMAND_AREAS });
        if (stopped) return;
        if (asked !== revision || store.saving) return;
        store.data = { floors: found?.floors ?? [], other: found?.other ?? [] };
        store.working = fromData(store.data);
        store.failed = false;
      } catch (error) {
        if (stopped) return;
        if (asked !== revision || store.saving) return;
        store.failed = store.data === null;
        store.status = { kind: 'error', reason: reasonOf(error) };
      }
      tell();
    },
    async save(change) {
      if (!context || taking) {
        tell();
        return;
      }
      // The change shows at once; while a save is on its way it is sent after it.
      const next = {
        floors: new Set(store.working.floors),
        areas: new Set(store.working.areas),
        outdoors: new Set(store.working.outdoors),
      };
      change(next);
      store.working = next;
      revision += 1;
      if (store.saving) {
        pending = true;
        tell();
        return;
      }
      store.saving = true;
      store.status = { kind: 'saving' };
      tell();
      try {
        do {
          pending = false;
          const sent = store.working;
          await context.hass.callWS({
            type: COMMAND_SAVE,
            hidden_floors: [...sent.floors],
            hidden_areas: [...sent.areas],
            outdoor_areas: [...sent.outdoors],
          });
        } while (pending && !stopped);
        store.status = { kind: 'saved' };
        store.saving = false;
        await store.load();
        return;
      } catch (error) {
        pending = false;
        // Back to what Home Assistant has.
        if (store.data) store.working = fromData(store.data);
        store.status = { kind: 'error', reason: reasonOf(error) };
      }
      store.saving = false;
      if (!stopped) tell();
    },
    async take() {
      if (store.saving || !context) return;
      store.saving = true;
      taking = true;
      store.status = { kind: 'saving' };
      tell();
      try {
        const answer = await context.hass.callWS({ type: COMMAND_TAKE });
        store.status = { kind: 'taken', count: Number(answer?.rooms ?? 0) };
        taking = false;
        store.saving = false;
        revision += 1;
        await store.load();
        return;
      } catch (error) {
        store.status = { kind: 'error', reason: reasonOf(error) };
      }
      taking = false;
      store.saving = false;
      if (!stopped) tell();
    },
    clearStatus() {
      store.status = null;
    },
    stop() {
      stopped = true;
    },
  };
  function tell() {
    if (stopped) return;
    for (const fn of listeners) fn();
  }
  return store;
}

/** What a status says, as text; `taken` only where `allowTaken`. */
function message(status, texts, allowTaken) {
  if (!status) return '';
  if (status.kind === 'saving') return texts.saving;
  if (status.kind === 'saved') return texts.saved;
  if (status.kind === 'taken') return allowTaken ? texts[`taken_${status.count === 1 ? 'one' : 'many'}`].replace('{count}', String(status.count)) : '';
  return [texts.not_saved, status.reason || texts.no_answer].join(' ');
}

/** The answer line below a box: texts and classes change, the nodes stay. */
export function createAnswer(className = 'answer') {
  const line = element('p', className);
  line.setAttribute('role', 'status');
  const mark = element('span');
  const text = element('span');
  let markKind = null;
  return {
    node: line,
    update(status, texts, allowTaken) {
      const words = message(status, texts, allowTaken);
      const shownStatus = words ? status : null;
      const icon = shownStatus?.kind === 'saved' || shownStatus?.kind === 'taken' ? 'check' : shownStatus?.kind === 'error' ? 'problem' : null;
      if (icon !== markKind) {
        markKind = icon;
        setChildren(mark, icon ? [symbol(icon)] : []);
      }
      setText(text, words);
      setChildren(line, words ? [mark, text] : []);
      const next = shownStatus?.kind === 'error' ? `${className} problem` : className;
      if (line.className !== next) line.className = next;
    },
  };
}

/** A labelled switch with a second line: `{ node, input, title, help }`. */
function createSwitch(onChange) {
  const node = element('label', 'row toggle');
  const text = element('span', 'text');
  const title = element('strong');
  const help = element('span', 'small');
  text.append(title, help);
  const input = element('input', 'switch');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.addEventListener('change', () => onChange(input.checked));
  node.append(text, input);
  return { node, input, title, help };
}

function createLink(className, href) {
  const link = element('a', className);
  link.setAttribute('href', href);
  return link;
}

/**
 * The box "On the page" with its answer line, and the link to Home Assistant
 * below the boxes, for `room-setup.js` as its `around`. Without a `store` it
 * makes and stops its own.
 */
export function createOnPage(store = null) {
  const own = store === null;
  const data = store ?? createStore();
  const box = element('section', 'box wide');
  const title = element('h3');
  const show = createSwitch((on) => data.save((next) => toggled(next.areas, current, !on)));
  const outdoors = createSwitch((on) => data.save((next) => toggled(next.outdoors, current, on)));
  box.append(title, show.node, outdoors.node);
  const answer = createAnswer('answer wide');
  const link = createLink('button plain', AREAS_PATH);
  let current = null;
  let context = null;
  let asked = false;

  function render() {
    if (!context) return;
    const texts = textsOf(TEXTS, context.hass);
    setText(title, texts.on_page);
    setText(show.title, texts.show);
    setText(show.help, texts.show_help);
    setText(outdoors.title, texts.outdoors);
    setText(outdoors.help, texts.outdoors_help);
    show.input.checked = !data.working.areas.has(current);
    outdoors.input.checked = data.working.outdoors.has(current);
    answer.update(data.status, texts, false);
    setText(link, texts.edit_area);
  }
  const unlisten = data.listen(render);

  return {
    before: [box, answer.node],
    after: [link],
    update(next, area) {
      context = next;
      current = area;
      if (own) data.use(next);
      if (own && !asked && area) {
        asked = true;
        data.load();
      }
      render();
    },
    stop() {
      unlisten();
      if (own) data.stop();
    },
  };
}

function createRow() {
  const link = element('a', 'row');
  const text = element('span', 'text');
  const name = element('strong');
  const detail = element('span', 'small');
  text.append(name, detail);
  const arrow = element('span', 'arrow');
  arrow.appendChild(symbol('arrow'));
  const row = { link, name, detail, round: null, icon: undefined };
  row.link.append(text, arrow);
  return row;
}

/** The page of Setup > rooms and of one area. Same interface as a tab: `nodes`, `update`, `stop`. */
export function create(onNodes = () => {}) {
  const store = createStore();
  const head = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  head.append(arrow, heading);

  const takeBox = element('section', 'box wide');
  const takeButton = element('button', 'button');
  takeButton.type = 'button';
  const takeHelp = element('p', 'small');
  takeBox.append(takeButton, takeHelp);
  const takeAnswer = createAnswer('answer wide');
  const addLink = createLink('button plain', AREAS_PATH);
  const emptyBox = element('section', 'box wide');
  const emptyText = element('p', 'empty');
  emptyBox.appendChild(emptyText);

  /** The boxes by floor id ('' = no floor, null = not shown) and the rows by area id. */
  const boxes = new Map();
  const rows = new Map();

  let hidden = false;
  let context = null;
  let listNodes = [];
  let page = null;
  let pageArea = null;
  /** Where we were: undefined before the first message, else null (the list) or an area id. */
  let shown;
  let focusRow = null;
  const result = { nodes: [], stop, update };
  function publish() {
    result.nodes = hidden ? [] : page ? page.nodes : [head, ...listNodes];
    onNodes();
  }

  takeButton.addEventListener('click', () => store.take());
  store.listen(() => {
    if (page && context) page.update(context);
    else render();
  });

  function boxOf(key) {
    if (!boxes.has(key)) {
      const box = element('section', 'box wide');
      boxes.set(key, { box, title: element('h3') });
    }
    return boxes.get(key);
  }

  function rowOf(area) {
    if (!rows.has(area.id)) rows.set(area.id, createRow());
    return rows.get(area.id);
  }

  function updateRow(area, texts, prefix, dim) {
    const row = rowOf(area);
    const overviewRoom = roomOfArea(context.overview, area.id);
    const icon = overviewRoom?.icon ?? null;
    if (row.icon !== icon || !row.round) {
      row.icon = icon;
      const round = createRound({ icon });
      if (row.round) row.link.replaceChild(round.node, row.round);
      else row.link.prepend(round.node);
      row.round = round.node;
    }
    const href = `${prefix}/setup/rooms/${encodeURIComponent(area.id)}`;
    if (row.link.getAttribute('href') !== href) row.link.setAttribute('href', href);
    setText(row.name, area.name);
    setText(row.detail, detailOf(overviewRoom, store.working.outdoors.has(area.id), texts));
    const opacity = dim ? '0.6' : '';
    if (row.link.style.opacity !== opacity) row.link.style.opacity = opacity;
    return row.link;
  }

  function render() {
    if (!context) return;
    const texts = textsOf(TEXTS, context.hass);
    const prefix = context.prefix || DEFAULT_PREFIX;
    setText(heading, texts.rooms);
    arrow.setAttribute('href', `${prefix}/setup`);
    arrow.setAttribute('aria-label', texts.back);
    setText(takeButton, texts.take);
    setText(takeHelp, texts.take_help);
    takeButton.setAttribute('aria-disabled', store.saving ? 'true' : 'false');
    setText(addLink, texts.add_area);
    takeAnswer.update(store.status, texts, true);

    const groups = [];
    const dimmed = [];
    const known = new Set();
    const data = store.data;
    if (data) {
      const sets = [...data.floors.map((one) => ({ key: one.id, name: one.name, areas: one.areas })), { key: '', name: texts.no_floor, areas: data.other }];
      for (const set of sets) {
        const shownRows = [];
        for (const area of set.areas) {
          known.add(area.id);
          if (store.working.areas.has(area.id)) dimmed.push(updateRow(area, texts, prefix, true));
          else shownRows.push(updateRow(area, texts, prefix, false));
        }
        if (shownRows.length === 0) continue;
        const entry = boxOf(set.key);
        setText(entry.title, set.name);
        setChildren(entry.box, [entry.title, ...shownRows]);
        groups.push(entry.box);
      }
      if (dimmed.length > 0) {
        const entry = boxOf(null);
        setText(entry.title, texts.not_shown);
        setChildren(entry.box, [entry.title, ...dimmed]);
        groups.push(entry.box);
      }
      if (known.size === 0) {
        setText(emptyText, texts.empty);
        groups.push(emptyBox);
      }
    }
    for (const key of [...rows.keys()]) if (!known.has(key)) rows.delete(key);
    listNodes = [...groups, takeBox, takeAnswer.node, addLink];
    publish();
    if (focusRow !== null && rows.get(focusRow)) {
      rows.get(focusRow).link.focus();
      focusRow = null;
    }
  }

  function areaIdOf(path) {
    const raw = path?.[1];
    if (raw === undefined) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function closePage() {
    page?.stop();
    page = null;
    pageArea = null;
  }

  function openPage(area) {
    closePage();
    pageArea = area;
    const around = createOnPage(store);
    page = roomSetup.create(area, {
      area,
      around,
      info: () => (store.data ? (store.find(area) ?? null) : store.failed ? null : undefined),
      backHref: (next) => `${next.prefix || DEFAULT_PREFIX}/setup/rooms`,
      onNodes: publish,
    });
  }

  function update(next) {
    context = next;
    store.use(next);
    // Only an admin has these commands; the tab is not shown to anybody else.
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      closePage();
      publish();
      return;
    }
    hidden = false;
    const area = areaIdOf(next.path);
    if (shown === undefined) store.load();
    if (area !== shown) {
      const before = shown;
      store.clearStatus();
      if (area === null) {
        closePage();
        if (before !== undefined) {
          focusRow = before;
          // Home Assistant may have changed while the page was open.
          store.load();
        }
      } else {
        openPage(area);
      }
      shown = area;
      if (area !== null && before !== undefined) {
        page.update(next);
        page.heading.focus();
        publish();
        return;
      }
    }
    if (page) {
      page.update(next);
      publish();
      return;
    }
    render();
  }

  function stop() {
    closePage();
    store.stop();
  }

  return result;
}
