// Setup > "People" and "House", admins only (ADR-0010, ADR-0015): the pages
// `setup/people`, `setup/people/<id>` and `setup/house`, and the lines of their
// rows in "Areas". What is read and saved is in household_setup.py. A setting
// works at once; every control is drawn from what Home Assistant last said, so a
// refused change sends it back. The elements stay, so the focus does too.
import { DEFAULT_PREFIX } from './house.js';
import { symbol } from './icons.js';
import { createBadge } from './person.js';
import { getReturn } from './setup-return.js';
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
    sleep: 'Sleep signal',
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
    sleep: 'Schlaf-Zeichen',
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

/** The row "sleep signal" of a person. The sleep slice (issue 309) replaces it; the rest of the page does not know how it works. */
function createSleepRow(onChange) {
  const row = settingRow();
  idFor(row.title, 'sleep');
  const { wrap, select } = createSelect(row.title);
  row.control.appendChild(wrap);
  select.addEventListener('change', () => onChange(select.value === '' ? null : select.value));
  return {
    node: row.node,
    update(person, data, texts) {
      setText(row.title, texts.sleep);
      setText(row.help, texts.sleep_help);
      const known = data.sleep_candidates ?? [];
      const pairs = [['', texts.sleep_none], ...known.map((one) => [one.entity_id, one.name || one.entity_id])];
      // A sleep signal that is no candidate any more still shows, not "None".
      if (person.sleep_entity && !known.some((one) => one.entity_id === person.sleep_entity)) {
        pairs.push([person.sleep_entity, person.sleep_entity]);
      }
      setOptions(select, pairs, person.sleep_entity ?? '');
    },
  };
}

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
  const sleepRow = createSleepRow((value) => changePerson({ sleep_entity: value }));
  personBox.append(colourRow.node, staysRow.node, sleepRow.node);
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

  let context = null;
  let data = null;
  let lost = false;
  let status = null;
  let busy = false;
  let asking = false;
  let stopped = false;
  let hidden = false;
  let markKind = null;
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
  async function save(message, patch, after) {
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
      status = { kind: 'error', reason: reasonOf(error) };
    }
    busy = false;
    if (stopped) return;
    render();
    if (!failed) await (after ? after(answer) : load());
  }

  const current = () => (data?.people ?? []).find((one) => one.id === shown?.id);

  function changePerson(changes) {
    const person = current();
    if (!person) return;
    save(
      { type: COMMAND_PERSON_SAVE, person_id: person.id, person: person.person, ...changes },
      (found) => ({ ...found, people: found.people.map((one) => (one.id === person.id ? { ...one, ...changes } : one)) }),
    );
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
    sleepRow.update(person, data, texts);
    setText(removeButton, texts.remove);
    setText(askText, fill(texts.ask, { name: person.name ?? '' }));
    setText(confirm, texts.remove);
    setText(keep, texts.keep);
    confirm.setAttribute('aria-disabled', busy ? 'true' : 'false');
    setChildren(removeBox, [asking ? question : removeButton]);
    return [head, personBox, line, removeBox];
  }

  function drawHouse(texts) {
    setText(heading, texts.house);
    away.update(texts, data.away_minutes ?? AWAY_DEFAULT);
    return [head, houseBox, line];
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
    data = null;
  }

  function stop() {
    stopped = true;
  }

  return result;
}
