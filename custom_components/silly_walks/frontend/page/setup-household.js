// Setup > "People" and "House", admins only (ADR-0010, ADR-0015): the pages
// `setup/people`, `setup/people/<id>` and `setup/house`, and the lines of their
// rows in "Areas". What is read and saved is in household_setup.py. A setting
// works at once; every control is drawn from what Home Assistant last said, so a
// refused change sends it back. The elements stay, so the focus does too.
import { DEFAULT_PREFIX } from './house.js';
import { symbol } from './icons.js';
import { createBadge } from './person.js';
import { getReturn } from './setup-return.js';
import { createSignalList } from './signal-list.js';
import { setChildren, setText, textsOf } from './texts.js';

export const COMMAND_SETUP = 'silly_walks/household/setup';
export const COMMAND_PERSON_SAVE = 'silly_walks/household/person/save';
export const COMMAND_PERSON_REMOVE = 'silly_walks/household/person/remove';
export const COMMAND_SAVE = 'silly_walks/household/save';
/** Where Home Assistant makes a person. */
export const PERSON_PATH = '/config/person';
/** The waiting time of a home without a household, as in const.py. */
export const AWAY_DEFAULT = 5;
export const AWAY_MAX = 60;
/** At most this many entities per list of a person, as in const.py. */
export const SLEEP_LIST_MAX = 5;
/** A typed time is saved after this pause without another change, when no blur or Enter came. */
export const TIME_PAUSE_MS = 1200;
export const SLEEP_MODES = ['none', 'entity', 'signs'];

export const TEXTS = {
  en: {
    people: 'People',
    people_detail: 'Who counts, home and sleep signals',
    people_count: '{count} people, ',
    people_count_one: '{count} person, ',
    house: 'House',
    house_detail: 'Away after {minutes} minutes',
    house_detail_one: 'Away after {minutes} minute',
    back: 'Back',
    loading: 'Loading',
    lost: 'Home Assistant does not answer.',
    not_found: 'This person does not exist.',
    none_yet: 'Add the people who live here.',
    stays_row: 'signal can stay behind',
    sleep_row: 'sleep signal',
    nothing_else: 'nothing else set',
    add: 'Add a person',
    add_help: 'from the people of Home Assistant',
    choose: 'Choose',
    create: 'Create a person in Home Assistant',
    colour: 'Colour',
    stays: 'The signal can stay behind',
    stays_help: 'A key fob or a tablet that is often left at home',
    sleep: 'Switch or schedule',
    sleep_help: 'On while this person sleeps',
    sleep_none: 'None',
    remove: 'Remove person',
    keep: 'Keep',
    ask: 'Remove {name}? Their entities go too. The person stays in Home Assistant.',
    away: 'Away after',
    away_help: 'How long somebody must be gone',
    minutes: '{n} min',
    less: 'Less',
    more: 'More',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
    how: 'How is sleep known?',
    mode_none: 'Not at all',
    mode_none_help: '',
    mode_entity: 'A switch or schedule',
    mode_entity_help: 'On while this person is to count as asleep',
    mode_signs: 'Signs',
    mode_signs_help: 'Recognised from bed and phone',
    bed: 'Bed',
    bed_help: 'On while it is occupied, for example a place of Silly Walks',
    signs: 'Signs of their own',
    signs_help: 'One is enough, for example the phone is charging',
    add_signs: 'Add a sign',
    against: 'Speaks against it',
    against_help: 'Nobody falls asleep while one of these is on, for example their desk',
    add_against: 'Add',
    limit: 'At most 5',
    remove_item: 'Remove {name}',
    missing: 'Choose a bed and at least one sign',
    room: 'Their room',
    room_help: 'Shows a moon while they sleep',
    times: 'Sleep times',
    night_start: 'Night starts',
    night_end: 'Falling asleep until',
    earliest_wake: 'Earliest wake-up',
    latest_wake: 'Everybody awake at',
    times_note: 'Between night start and the earliest wake-up nothing wakes anybody except leaving home.',
    times_order: 'The times do not fit in this order.',
  },
  de: {
    people: 'Personen',
    people_detail: 'Wer zählt, Zeichen für zu Hause und Schlaf',
    people_count: '{count} Personen, ',
    people_count_one: '{count} Person, ',
    house: 'Haus',
    house_detail: 'Weg nach {minutes} Minuten',
    house_detail_one: 'Weg nach {minutes} Minute',
    back: 'Zurück',
    loading: 'Lädt',
    lost: 'Home Assistant antwortet nicht.',
    not_found: 'Diese Person gibt es nicht.',
    none_yet: 'Füge die Leute hinzu, die hier wohnen.',
    stays_row: 'Signal kann liegen bleiben',
    sleep_row: 'Schlaf-Zeichen',
    nothing_else: 'nichts weiter eingestellt',
    add: 'Person hinzufügen',
    add_help: 'aus den Personen von Home Assistant',
    choose: 'Wählen',
    create: 'Person in Home Assistant anlegen',
    colour: 'Farbe',
    stays: 'Signal kann liegen bleiben',
    stays_help: 'Ein Anhänger oder Tablet, das oft zu Hause liegt',
    sleep: 'Schalter oder Plan',
    sleep_help: 'An, solange diese Person schläft',
    sleep_none: 'Keines',
    remove: 'Person entfernen',
    keep: 'Behalten',
    ask: '{name} entfernen? Die Entitäten gehen mit. In Home Assistant bleibt die Person.',
    away: 'Weg nach',
    away_help: 'So lange muss jemand weg sein',
    minutes: '{n} Min.',
    less: 'Weniger',
    more: 'Mehr',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
    how: 'Woran erkennt man den Schlaf?',
    mode_none: 'Gar nicht',
    mode_none_help: '',
    mode_entity: 'Ein Schalter oder Plan',
    mode_entity_help: 'An, solange diese Person als schlafend gilt',
    mode_signs: 'Zeichen',
    mode_signs_help: 'Am Bett und am Handy erkannt',
    bed: 'Bett',
    bed_help: 'An, solange es belegt ist, zum Beispiel ein Platz von Silly Walks',
    signs: 'Eigene Zeichen',
    signs_help: 'Eines genügt, zum Beispiel das Handy lädt',
    add_signs: 'Zeichen hinzufügen',
    against: 'Spricht dagegen',
    against_help: 'Solange eines davon an ist, schläft niemand ein, zum Beispiel am eigenen Pult',
    add_against: 'Hinzufügen',
    limit: 'Höchstens 5',
    remove_item: '{name} entfernen',
    missing: 'Wähle ein Bett und mindestens ein Zeichen',
    room: 'Zimmer',
    room_help: 'Zeigt einen Mond, solange die Person schläft',
    times: 'Schlafzeiten',
    night_start: 'Nacht beginnt',
    night_end: 'Einschlafen bis',
    earliest_wake: 'Frühestes Aufwachen',
    latest_wake: 'Alle wach um',
    times_note: 'Vor dem frühesten Aufwachen weckt nur, wer das Haus verlässt.',
    times_order: 'Die Zeiten passen so nicht zueinander.',
  },
};

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));

/** The line under "People" in Areas: "2 people, Who counts, ...". Also before there is a household. */
export function peopleLine(overview, texts) {
  const count = overview?.household?.people?.length ?? 0;
  const lead = count > 0 ? fill(texts[count === 1 ? 'people_count_one' : 'people_count'], { count }) : '';
  return `${lead}${texts.people_detail}`;
}

/** The line under "House" in Areas: "Away after 5 minutes". */
export function houseLine(overview, texts) {
  const minutes = overview?.household?.home?.away_minutes;
  const n = Number.isInteger(minutes) ? minutes : AWAY_DEFAULT;
  return fill(texts[n === 1 ? 'house_detail_one' : 'house_detail'], { minutes: n });
}

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function button(className) {
  const node = element('button', className);
  node.type = 'button';
  return node;
}

function reasonOf(error) {
  const message = typeof error === 'string' ? error : error?.message;
  return typeof message === 'string' ? message.trim() : '';
}

/** `{ node, title, help }`: a row of a setting with its text; the control goes into `control`. */
function settingRow(tag = 'div', extra = '') {
  const node = element(tag, `row setting${extra}`);
  const text = element('span', 'text');
  const title = element('strong');
  const help = element('span', 'small');
  text.append(title, help);
  const control = element('span', 'control');
  node.append(text, control);
  return { node, text, title, help, control };
}

function createSelect(label) {
  const wrap = element('span', 'select');
  const select = element('select');
  wrap.append(select, symbol('arrow'));
  select.setAttribute('aria-labelledby', label.id);
  return { wrap, select };
}

/** `{ link, badge, name, detail }`: the row of an added person, a link to its page. */
export function createPersonLink() {
  const link = element('a', 'row');
  const round = element('span', 'round');
  const badge = createBadge();
  round.appendChild(badge.node);
  const text = element('span', 'text');
  const name = element('strong');
  const detail = element('span', 'small');
  text.append(name, detail);
  const arrow = element('span', 'arrow');
  arrow.appendChild(symbol('arrow'));
  link.append(round, text, arrow);
  return { link, badge, name, detail };
}

/**
 * The row "Away after" with its stepper, for the page House and for the step of
 * Step by step, so that the setting exists once. `onChange(minutes)` gets the
 * wanted value; `update(texts, minutes)` draws what Home Assistant has.
 */
export function createAwayRow(onChange) {
  const row = settingRow('div');
  const stepper = element('span', 'stepper');
  const less = button('button round-only');
  less.textContent = '−';
  const value = element('span', 'value');
  value.setAttribute('aria-live', 'polite');
  const more = button('button round-only');
  more.textContent = '+';
  stepper.append(less, value, more);
  row.control.appendChild(stepper);
  let minutes = AWAY_DEFAULT;
  less.addEventListener('click', () => {
    if (less.getAttribute('aria-disabled') !== 'true') onChange(minutes - 1);
  });
  more.addEventListener('click', () => {
    if (more.getAttribute('aria-disabled') !== 'true') onChange(minutes + 1);
  });
  return {
    node: row.node,
    update(texts, now) {
      minutes = now;
      setText(row.title, texts.away);
      setText(row.help, texts.away_help);
      setText(value, fill(texts.minutes, { n: now }));
      less.setAttribute('aria-label', texts.less);
      more.setAttribute('aria-label', texts.more);
      less.setAttribute('aria-disabled', now <= 0 ? 'true' : 'false');
      more.setAttribute('aria-disabled', now >= AWAY_MAX ? 'true' : 'false');
    },
  };
}

let ids = 0;
function idFor(node, name) {
  ids += 1;
  node.id = `setup-household-${name}-${ids}`;
}

/** Fills a select with `[value, label]` pairs, only where they differ. */
function setOptions(select, pairs, value) {
  const wanted = pairs.map(([v, l]) => `${v}\u0000${l}`).join('\u0001');
  if (select.dataset.options !== wanted) {
    select.dataset.options = wanted;
    select.replaceChildren(
      ...pairs.map(([v, l]) => {
        const option = element('option');
        option.value = v;
        option.textContent = l;
        return option;
      }),
    );
  }
  if (select.value !== value) select.value = value;
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;

/** What is behind a row of Areas: `people` or `house`, and the person of `people/<id>`. */
function routeOf(path) {
  const area = path?.[0];
  if (area !== 'people' && area !== 'house') return null;
  let id = null;
  if (area === 'people' && path[1] !== undefined) {
    try {
      id = decodeURIComponent(path[1]);
    } catch {
      id = path[1];
    }
  }
  return { area, id };
}

/**
 * One entity chosen from the page's own list with a search (as the signals of a
 * room): the row shows the choice with its id, the button opens the list.
 * `onChange(id | null)`; `clear` adds a button for "None".
 */
function createEntityChoice({ onChange, clear = false }) {
  const node = element('div', 'sleep-list');
  const row = settingRow();
  const current = element('span', 'sleep-current');
  const currentName = element('strong');
  const currentId = element('span', 'small');
  current.append(currentName, currentId);
  const none = button('button');
  const picker = createSignalList({
    max: Number.MAX_SAFE_INTEGER,
    flat: true,
    named: true,
    texts: { en: { add: TEXTS.en.choose }, de: { add: TEXTS.de.choose } },
    onPick: (candidate) => {
      onChange(candidate.entity_id);
      picker.button.focus();
    },
  });
  none.addEventListener('click', () => {
    onChange(null);
    picker.button.focus();
  });
  node.append(row.node, picker.box);
  return {
    node,
    update({ hass, title, help, empty, noneText, value, candidates }) {
      setText(row.title, title);
      setText(row.help, help);
      const found = candidates.find((one) => one.entity_id === value);
      setText(currentName, value ? found?.name || value : empty);
      // Equal names are told apart by the id under them.
      setText(currentId, value && found?.name && found.name !== value ? value : '');
      setText(none, noneText);
      none.hidden = !clear || !value;
      // A choice that is no candidate any more still shows; it is not offered again.
      picker.update({
        hass,
        taken: value ? [value] : [],
        candidates: candidates.map((one) => ({ ...one, domain: one.entity_id.split('.')[0], here: true })),
      });
      setChildren(row.control, [current, picker.button, none]);
    },
  };
}

/** A list of entities with a remove button per row and the page's own list to add one. */
function createEntityList(kind, onChange) {
  const node = element('div', 'sleep-list');
  const head = element('span', 'text');
  const title = element('strong');
  const help = element('span', 'small');
  head.append(title, help);
  const items = element('div', 'sleep-items');
  const rows = new Map();
  let value = [];
  const picker = createSignalList({
    max: SLEEP_LIST_MAX,
    flat: true,
    named: true,
    texts: {
      en: { add: TEXTS.en[`add_${kind}`], limit: TEXTS.en.limit },
      de: { add: TEXTS.de[`add_${kind}`], limit: TEXTS.de.limit },
    },
    onPick: (candidate) => {
      onChange([...value, candidate.entity_id]);
      picker.button.focus();
    },
  });
  node.append(head, items, picker.button, picker.box);

  function rowOf(id) {
    let made = rows.get(id);
    if (!made) {
      const row = element('div', 'row');
      const name = element('strong', 'text');
      const remove = button('button round-only');
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        onChange(value.filter((one) => one !== id));
        picker.button.focus();
      });
      row.append(name, remove);
      made = { row, name, remove };
      rows.set(id, made);
    }
    return made;
  }

  return {
    node,
    update({ hass, texts, ids, candidates }) {
      value = ids;
      setText(title, texts[kind]);
      setText(help, texts[`${kind}_help`]);
      const names = new Map(candidates.map((one) => [one.entity_id, one.name || one.entity_id]));
      for (const id of ids) {
        const made = rowOf(id);
        setText(made.name, names.get(id) ?? id);
        made.remove.setAttribute('aria-label', fill(texts.remove_item, { name: names.get(id) ?? id }));
      }
      for (const id of [...rows.keys()]) if (!ids.includes(id)) rows.delete(id);
      setChildren(items, ids.map((id) => rows.get(id).row));
      picker.update({
        hass,
        taken: ids,
        candidates: candidates.map((one) => ({ ...one, domain: one.entity_id.split('.')[0], here: true })),
      });
    },
  };
}

/**
 * "How is sleep known?" of a person and the fields of the chosen way (ADR-0014).
 * The fields of the other ways stay where they are, only hidden.
 */
function createSleepSection(handlers) {
  const box = element('section', 'box wide');
  const how = element('h3');
  idFor(how, 'how');
  const group = element('div', 'sleep-mode');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', how.id);
  const modes = SLEEP_MODES.map((mode) => {
    const node = button('row');
    node.setAttribute('role', 'radio');
    const text = element('span', 'text');
    const title = element('strong');
    const help = element('span', 'small');
    text.append(title, help);
    const tick = element('span', 'tick');
    tick.appendChild(symbol('check'));
    node.append(text, tick);
    node.addEventListener('click', () => handlers.mode(mode));
    return { mode, node, title, help };
  });
  group.append(...modes.map((one) => one.node));

  const entityRow = createEntityChoice({ clear: true, onChange: (value) => handlers.change({ sleep_entity: value }) });
  const bedRow = createEntityChoice({ onChange: (value) => handlers.change({ bed_entity: value }) });
  const signs = createEntityList('signs', (ids) => handlers.change({ sleep_signs: ids }));
  const against = createEntityList('against', (ids) => handlers.change({ sleep_against: ids }));
  const missing = element('p', 'small');
  missing.setAttribute('role', 'status');
  const roomRow = settingRow();
  idFor(roomRow.title, 'room');
  const roomSelect = createSelect(roomRow.title);
  roomRow.control.appendChild(roomSelect.wrap);
  roomSelect.select.addEventListener('change', () => handlers.change({ sleep_room: roomSelect.select.value === '' ? null : roomSelect.select.value }));

  return {
    node: box,
    update({ person, data, texts, hass, rooms, mode, incomplete }) {
      setText(how, texts.how);
      for (const one of modes) {
        setText(one.title, texts[`mode_${one.mode}`]);
        setText(one.help, texts[`mode_${one.mode}_help`]);
        one.node.setAttribute('aria-checked', one.mode === mode ? 'true' : 'false');
      }
      const nodes = [how, group];
      if (mode !== 'none') {
        if (mode === 'entity') {
          entityRow.update({
            hass,
            title: texts.sleep,
            help: texts.sleep_help,
            empty: texts.sleep_none,
            noneText: texts.sleep_none,
            value: person.sleep_entity ?? null,
            candidates: data.sleep_candidates ?? [],
          });
          nodes.push(entityRow.node);
        } else {
          bedRow.update({
            hass,
            title: texts.bed,
            help: texts.bed_help,
            empty: texts.choose,
            noneText: texts.sleep_none,
            value: person.bed_entity ?? null,
            candidates: data.bed_candidates ?? [],
          });
          signs.update({ hass, texts, ids: person.sleep_signs ?? [], candidates: data.sign_candidates ?? [] });
          against.update({ hass, texts, ids: person.sleep_against ?? [], candidates: data.against_candidates ?? [] });
          setText(missing, incomplete ? texts.missing : '');
          nodes.push(bedRow.node, signs.node, against.node);
          if (incomplete) nodes.push(missing);
        }
        setText(roomRow.title, texts.room);
        setText(roomRow.help, texts.room_help);
        setOptions(roomSelect.select, [['', texts.sleep_none], ...rooms], person.sleep_room ?? '');
        nodes.push(roomRow.node);
      }
      setChildren(box, nodes);
    },
  };
}

/** The four times of the home: the key of the answer and of the command, and the text. */
const TIME_KEYS = ['night_start', 'night_end', 'earliest_wake', 'latest_wake'];

/**
 * The sub pages. Same interface as `setup-areas.js`: `nodes` are what belongs in
 * the tab's .content, `onNodes` tells when they change; `idle()` is called while
 * the tab shows something else.
 */
export function create(onNodes = () => {}) {
  const head = element('div', 'wide way-back');
  const back = element('a', 'button round-only');
  back.appendChild(symbol('back'));
  const heading = element('h2');
  heading.setAttribute('tabindex', '-1');
  head.append(back, heading);
  // Choosing in a select or removing goes on through a link, so that Home Assistant routes it.
  const goto = element('a');
  goto.hidden = true;

  const line = element('p', 'answer wide');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');
  const note = element('p', 'small wide');

  // -- the list of people --
  const listBox = element('section', 'box wide');
  const empty = element('p');
  const addRow = settingRow('div', '');
  idFor(addRow.title, 'add');
  const addSelect = createSelect(addRow.title);
  addRow.control.appendChild(addSelect.wrap);
  const createLink = element('a', 'button plain');
  createLink.setAttribute('href', PERSON_PATH);
  /** The link rows by person id; they stay, so the focus does. */
  const links = new Map();

  function personLink(id) {
    const made = { ...createPersonLink(), id };
    links.set(id, made);
    return made;
  }

  // -- a person --
  const personBox = element('section', 'box wide');
  const colourRow = settingRow('div');
  idFor(colourRow.title, 'colour');
  const swatches = element('span', 'swatches');
  swatches.setAttribute('role', 'radiogroup');
  swatches.setAttribute('aria-labelledby', colourRow.title.id);
  colourRow.control.appendChild(swatches);
  /** The swatches by colour. */
  const dots = new Map();
  const staysRow = settingRow('label', ' toggle');
  const stays = element('input', 'switch');
  stays.type = 'checkbox';
  stays.setAttribute('role', 'switch');
  staysRow.control.appendChild(stays);
  const sleep = createSleepSection({ mode: chooseMode, change: changeSleep });
  personBox.append(colourRow.node, staysRow.node);
  const removeBox = element('section', 'box wide');
  const removeButton = button('button danger');
  const question = element('div', 'stack');
  const askText = element('p');
  const confirm = button('button danger');
  const keep = button('button');
  const answers = element('div', 'actions');
  answers.append(confirm, keep);
  question.append(askText, answers);

  // -- the house --
  const houseBox = element('section', 'box wide');
  const away = createAwayRow((minutes) => changeAway(minutes));
  houseBox.appendChild(away.node);
  const timesBox = element('section', 'box wide');
  const timesHeading = element('h3');
  const timesNote = element('p', 'small');
  /** The time fields by key of the command. */
  const timeFields = new Map(
    TIME_KEYS.map((key) => {
      const row = settingRow('label');
      const input = element('input');
      input.type = 'time';
      input.required = true;
      // Desktop browsers fire `change` after every typed digit: save when the entry is finished.
      input.addEventListener('change', () => typedTime(key, input));
      input.addEventListener('blur', () => finishTime(key));
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') finishTime(key);
      });
      row.control.appendChild(input);
      return [key, { row, input }];
    }),
  );
  timesBox.append(timesHeading, ...[...timeFields.values()].map((one) => one.row.node), timesNote);

  let context = null;
  let data = null;
  let lost = false;
  let status = null;
  let busy = false;
  let asking = false;
  let stopped = false;
  let hidden = false;
  let markKind = null;
  /** `{ id, mode }`: "signs" chosen for a person who has no bed or sign yet. */
  let draft = null;
  let loadedFor = null;
  /** The route at the last update; `undefined` before the first one. */
  let shown;
  let loadToken = 0;
  /** Whether the tab showed something else before: then a page behind a row takes the focus. */
  let fromAreas = false;

  const result = { nodes: [], stop, update, idle };
  function publish(nodes) {
    const next = hidden ? [] : nodes;
    result.nodes = next;
    onNodes();
  }

  const prefixOf = () => context?.prefix || DEFAULT_PREFIX;

  function go(path) {
    goto.setAttribute('href', `${prefixOf()}${path}`);
    goto.click();
  }

  async function load() {
    const token = (loadToken += 1);
    const hass = context?.hass;
    try {
      const found = await hass.callWS({ type: COMMAND_SETUP });
      if (stopped || token !== loadToken) return;
      data = found ?? {};
      lost = false;
    } catch {
      if (stopped || token !== loadToken) return;
      // What was known stays: one refused read does not blank the page.
      lost = data === null;
    }
    render();
  }

  /** Sends one change; `patch` shows it at once and is undone when it is refused. */
  async function save(message, patch, after, refused = null) {
    const hass = context?.hass;
    if (!hass || busy || !data) {
      render();
      return;
    }
    busy = true;
    asking = false;
    status = { kind: 'saving' };
    const before = data;
    data = patch ? patch(data) : data;
    render();
    let answer;
    let failed = false;
    try {
      answer = await hass.callWS(message);
      status = { kind: 'saved' };
    } catch (error) {
      failed = true;
      data = before;
      status = { kind: 'error', reason: refused ?? reasonOf(error) };
    }
    busy = false;
    if (stopped) return;
    render();
    if (!failed) await (after ? after(answer) : load());
  }

  const current = () => (data?.people ?? []).find((one) => one.id === shown?.id);

  function changePerson(changes, saved = null) {
    const person = current();
    if (!person) return;
    save(
      { type: COMMAND_PERSON_SAVE, person_id: person.id, person: person.person, ...changes },
      (found) => ({ ...found, people: found.people.map((one) => (one.id === person.id ? { ...one, ...changes } : one)) }),
      saved
        ? async () => {
            saved();
            await load();
          }
        : null,
    );
  }

  /** How the person's sleep is shown now: what they chose and could not save yet, else what is saved. */
  function modeOf(person) {
    if (draft?.id === person.id) return draft.mode;
    return SLEEP_MODES.includes(person.sleep_mode) ? person.sleep_mode : person.sleep_entity ? 'entity' : 'none';
  }

  const complete = (person) => Boolean(person.bed_entity) && (person.sleep_signs ?? []).length > 0;

  /** Choosing "signs" before a bed and a sign are there only shows the fields: nothing to save yet. */
  function chooseMode(mode) {
    const person = current();
    if (!person || busy || mode === modeOf(person)) return;
    if (mode === 'signs' && !complete(person)) {
      draft = { id: person.id, mode };
      status = null;
      render();
      return;
    }
    draft = null;
    changePerson({ sleep_mode: mode });
  }

  function changeSleep(changes) {
    const person = current();
    if (!person || busy) {
      render();
      return;
    }
    const next = { ...person, ...changes };
    if (modeOf(person) !== 'signs') {
      changePerson(changes);
      return;
    }
    if (!complete(next)) {
      if (draft?.id === person.id) {
        changePerson(changes);
      } else {
        // Saved as signs: leaving it without a bed or sign would be refused, so it is not even sent.
        status = { kind: 'error', reason: textsOf(TEXTS, context.hass).missing };
        render();
      }
      return;
    }
    if (draft?.id === person.id) {
      changePerson({ ...changes, sleep_mode: 'signs' }, () => {
        if (draft?.id === person.id) draft = null;
      });
      return;
    }
    changePerson(changes);
  }

  /** Typed but not yet saved times by key, and the timers that save them after a pause. */
  const typedTimes = new Map();
  const typedTimers = new Map();

  function typedTime(key, input) {
    // The page lives in a shadow root: the document only sees its host as focused.
    if (input.getRootNode().activeElement !== input) {
      changeTime(key, input.value);
      return;
    }
    typedTimes.set(key, input.value);
    clearTimeout(typedTimers.get(key));
    // A picker on a phone has no blur or Enter: a pause without another change saves too.
    typedTimers.set(key, setTimeout(() => finishTime(key), TIME_PAUSE_MS));
  }

  function finishTime(key) {
    clearTimeout(typedTimers.get(key));
    typedTimers.delete(key);
    if (!typedTimes.has(key)) return;
    const value = typedTimes.get(key);
    typedTimes.delete(key);
    if (stopped) return;
    changeTime(key, value);
  }

  function changeTime(key, value) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      render();
      return;
    }
    save({ type: COMMAND_SAVE, [key]: value }, (found) => ({ ...found, [key]: value }), null, textsOf(TEXTS, context.hass).times_order);
  }

  function changeAway(minutes) {
    if (minutes < 0 || minutes > AWAY_MAX) return;
    save({ type: COMMAND_SAVE, away_minutes: minutes }, (found) => ({ ...found, away_minutes: minutes }));
  }

  addSelect.select.addEventListener('change', () => {
    const person = addSelect.select.value;
    if (person === '') return;
    save({ type: COMMAND_PERSON_SAVE, person }, null, async (answer) => {
      // The new person must be known before its page opens.
      await load();
      if (answer?.id) go(`/setup/people/${encodeURIComponent(answer.id)}`);
    });
  });
  stays.addEventListener('change', () => changePerson({ can_stay_behind: stays.checked }));
  removeButton.addEventListener('click', () => {
    if (busy) return;
    asking = true;
    render();
    keep.focus();
  });
  keep.addEventListener('click', () => {
    asking = false;
    render();
    removeButton.focus();
  });
  confirm.addEventListener('click', () => {
    const person = current();
    if (busy || !person) return;
    save({ type: COMMAND_PERSON_REMOVE, person_id: person.id }, null, async () => {
      await load();
      go('/setup/people');
    }).then(() => {
      if (status?.kind === 'error' && !stopped) removeButton.focus();
    });
  });

  function swatch(colour) {
    const label = element('label', 'swatch');
    const input = element('input');
    input.type = 'radio';
    input.name = 'person-colour';
    input.value = colour;
    input.addEventListener('change', () => {
      if (input.checked) changePerson({ color: colour });
    });
    const dot = element('span', 'dot');
    dot.style.setProperty('--swatch', colour);
    const check = element('span', 'check');
    check.appendChild(symbol('check'));
    dot.appendChild(check);
    const word = element('span', 'sr-only');
    label.append(input, dot, word);
    dots.set(colour, { label, input, word });
    return dots.get(colour);
  }

  function message(texts) {
    if (!status) return '';
    if (status.kind === 'saving') return texts.saving;
    if (status.kind === 'saved') return texts.saved;
    return [texts.not_saved, status.reason || texts.no_answer].join(' ');
  }

  function drawLine(texts) {
    const text = message(texts);
    const icon = status?.kind === 'saved' ? 'check' : status?.kind === 'error' ? 'problem' : null;
    if (icon !== markKind) {
      markKind = icon;
      setChildren(mark, icon ? [symbol(icon)] : []);
    }
    setText(lineText, text);
    setChildren(line, text ? [mark, lineText] : []);
    const wanted = status?.kind === 'error' ? 'answer problem wide' : 'answer wide';
    if (line.className !== wanted) line.className = wanted;
  }

  function drawList(texts) {
    const people = data.people ?? [];
    const seen = new Set();
    for (const person of people) {
      seen.add(person.id);
      const row = links.get(person.id) ?? personLink(person.id);
      row.link.setAttribute('href', `${prefixOf()}/setup/people/${encodeURIComponent(person.id)}`);
      row.badge.set(person);
      setText(row.name, person.name ?? '');
      const parts = [];
      if (person.can_stay_behind) parts.push(texts.stays_row);
      if (person.sleep_entity) parts.push(texts.sleep_row);
      setText(row.detail, parts.length > 0 ? parts.join(', ') : texts.nothing_else);
    }
    for (const id of [...links.keys()]) if (!seen.has(id)) links.delete(id);
    setText(empty, texts.none_yet);
    setText(addRow.title, texts.add);
    setText(addRow.help, texts.add_help);
    const persons = (data.persons ?? []).map((one) => [one.entity_id, one.name || one.entity_id]);
    setOptions(addSelect.select, [['', texts.choose], ...persons], '');
    setText(createLink, texts.create);
    const rows = people.map((person) => links.get(person.id).link);
    setChildren(listBox, [...(people.length === 0 ? [empty] : []), ...rows, addRow.node]);
    return [head, listBox, line, createLink];
  }

  function drawPerson(texts, person) {
    setText(heading, person.name ?? '');
    setText(colourRow.title, texts.colour);
    const colours = (data.colors ?? []).filter((one) => COLOUR.test(one));
    for (const colour of colours) {
      const part = dots.get(colour) ?? swatch(colour);
      part.input.checked = person.color === colour;
      setText(part.word, `${texts.colour} ${colours.indexOf(colour) + 1}`);
    }
    setChildren(swatches, colours.map((colour) => dots.get(colour).label));
    setText(staysRow.title, texts.stays);
    setText(staysRow.help, texts.stays_help);
    stays.checked = person.can_stay_behind === true;
    const mode = modeOf(person);
    const rooms = (context.overview?.floors ?? []).flatMap((one) => (one.rooms ?? []).map((room) => [room.id, room.name || room.id]));
    const incomplete = mode === 'signs' && !complete(person);
    sleep.update({ person, data, texts, hass: context.hass, rooms, mode, incomplete });
    setText(removeButton, texts.remove);
    setText(askText, fill(texts.ask, { name: person.name ?? '' }));
    setText(confirm, texts.remove);
    setText(keep, texts.keep);
    confirm.setAttribute('aria-disabled', busy ? 'true' : 'false');
    setChildren(removeBox, [asking ? question : removeButton]);
    return [head, personBox, sleep.node, line, removeBox];
  }

  function drawHouse(texts) {
    setText(heading, texts.house);
    away.update(texts, data.away_minutes ?? AWAY_DEFAULT);
    setText(timesHeading, texts.times);
    for (const [key, field] of timeFields) {
      setText(field.row.title, texts[key]);
      // A value typed and not yet saved is not drawn over.
      if (typedTimes.has(key)) continue;
      if (field.input.value !== (data[key] ?? '')) field.input.value = data[key] ?? '';
    }
    setText(timesNote, texts.times_note);
    return [head, houseBox, timesBox, line];
  }

  function render() {
    if (!context || stopped || !shown) return;
    const texts = textsOf(TEXTS, context.hass);
    const from = getReturn();
    back.setAttribute('href', `${prefixOf()}${from ? from.path : `/setup${shown.area === 'people' && shown.id !== null ? '/people' : ''}`}`);
    back.setAttribute('aria-label', texts.back);
    setText(heading, shown.area === 'house' ? texts.house : texts.people);
    drawLine(texts);
    let nodes;
    if (!data) {
      setText(note, lost ? texts.lost : texts.loading);
      nodes = [head, note];
    } else if (shown.area === 'house') {
      nodes = drawHouse(texts);
    } else if (shown.id === null) {
      nodes = drawList(texts);
    } else {
      const person = current();
      if (person) {
        nodes = drawPerson(texts, person);
      } else {
        setText(note, texts.not_found);
        nodes = [head, note];
      }
    }
    publish([...nodes, goto]);
  }

  /** The focus goes to the heading of a page behind a row, and back to the row of the person. */
  function moveFocus(from, to) {
    if (from === undefined) {
      // From the rows of Areas; a page opened directly takes no focus.
      if (fromAreas) heading.focus();
      return;
    }
    if (to.area === from.area && to.id === from.id) return;
    if (to.id === null && from.id !== null) {
      const row = links.get(from.id)?.link;
      if (row?.isConnected) row.focus();
      else heading.focus();
      return;
    }
    heading.focus();
  }

  function update(next) {
    context = next;
    // Only an admin has the page; anybody else gets no nodes at all.
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      publish([]);
      return;
    }
    hidden = false;
    const route = routeOf(next.path);
    if (!route) return;
    const from = shown;
    const changed = !from || from.area !== route.area || from.id !== route.id;
    shown = route;
    if (changed) {
      status = null;
      asking = false;
      draft = null;
    }
    if (loadedFor === null) {
      loadedFor = true;
      load();
    }
    render();
    if (changed) {
      // After the nodes stand in the tab, which `onNodes` has just done.
      moveFocus(from, route);
    }
  }

  /** The tab shows something else: the next visit reads again, and starts without an answer. */
  function idle() {
    fromAreas = true;
    if (shown === undefined && loadedFor === null) return;
    loadToken += 1;
    loadedFor = null;
    shown = undefined;
    status = null;
    asking = false;
    draft = null;
    data = null;
  }

  function stop() {
    stopped = true;
  }

  return result;
}
