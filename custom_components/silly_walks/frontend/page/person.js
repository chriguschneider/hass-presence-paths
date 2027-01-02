// The page of a person: `/silly_walks/people/<id>` (ADR-0010, ADR-0011). Their
// status stands at the top with since when and why, then what counts now: the
// signals the status comes from. Nothing here reads a position, and a person has
// no place in a room. Names are written with `textContent`, colours are checked.
import { DEFAULT_PREFIX, sinceText } from './house.js';
import { personReason, statusWord, householdOf } from './household.js';
import { SYMBOLS, symbol } from './icons.js';
import { canPress, createChoice, sendWhile, withAnswer } from './press.js';
import { setChildren, setText, textsOf } from './texts.js';
import { createTimeline } from './timeline.js';

export const COMMAND_PERSON = 'silly_walks/household/person';
/** What a person can be set to by hand (household/person.py Status). */
export const CHOICES = ['home', 'asleep', 'away'];

export const TEXTS = {
  en: {
    back: 'Back',
    not_found: 'This person is not set up.',
    since_reason: 'Since {when}, {reason}',
    since_only: 'Since {when}',
    counts_now: 'What counts now',
    by_hand: 'Set by hand, until something really changes',
    home_true: 'Home Assistant says: at home',
    home_false: 'Home Assistant says: away',
    home_null: 'Home Assistant says: no data',
    sleep_true: 'Sleep switch or schedule: on',
    sleep_false: 'Sleep switch or schedule: off',
    sleep_null: 'Sleep switch or schedule: no data',
    sleep_none: 'Sleep is not recognised for this person.',
    bed_true: 'Bed: occupied',
    bed_false: 'Bed: empty',
    bed_null: 'Bed: no data',
    signs: 'Signs: {n} of {m} on',
    against_none: 'Against it: nothing',
    against: 'Against it: {n} on',
    asleep: 'Asleep: at home and the sleep signal is on.',
    wrong: 'That is wrong',
    right: 'What is right?',
  },
  de: {
    back: 'Zurück',
    not_found: 'Diese Person ist nicht eingerichtet.',
    since_reason: 'Seit {when}, {reason}',
    since_only: 'Seit {when}',
    counts_now: 'Was gerade zählt',
    by_hand: 'Von Hand gesetzt, bis wirklich etwas wechselt',
    home_true: 'Home Assistant meldet: zu Hause',
    home_false: 'Home Assistant meldet: weg',
    home_null: 'Home Assistant meldet: keine Daten',
    sleep_true: 'Schlaf-Schalter oder Plan: an',
    sleep_false: 'Schlaf-Schalter oder Plan: aus',
    sleep_null: 'Schlaf-Schalter oder Plan: keine Daten',
    sleep_none: 'Schlaf wird für diese Person nicht erkannt.',
    bed_true: 'Bett: belegt',
    bed_false: 'Bett: leer',
    bed_null: 'Bett: keine Daten',
    signs: 'Zeichen: {n} von {m} an',
    against_none: 'Dagegen: nichts',
    against: 'Dagegen: {n} an',
    asleep: 'Schläft: zu Hause und das Schlaf-Zeichen ist an.',
    wrong: 'Stimmt nicht',
    right: 'Was stimmt?',
  },
};

/** The symbol of a status; anything else is the person's own badge only. */
export const STATUS_SYMBOLS = { home: 'home', asleep: 'night', away: 'walk', holidays: 'walk' };

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

const triple = (value) => (value === true ? 'true' : value === false ? 'false' : 'null');

/** The person `id` of the overview, or null. */
export function findPerson(overview, id) {
  const list = householdOf(overview)?.people;
  return (Array.isArray(list) ? list : []).find((person) => person.id === id) ?? null;
}

/** "Since 14:05, <reason>": '' when nothing is known of either. */
export function sinceReason(person, hass, now = Date.now()) {
  const texts = textsOf(TEXTS, hass);
  const when = sinceText(person?.since, hass, now);
  const reason = personReason(person, hass);
  if (when === '') return reason;
  return reason === '' ? fill(texts.since_only, { when }) : fill(texts.since_reason, { when, reason });
}

/** The round badge with the first letter of the name, in the colour of the person. */
export function createBadge() {
  const node = element('span', 'person');
  node.setAttribute('aria-hidden', 'true');
  let colour = null;
  return {
    node,
    set(person) {
      const wanted = COLOUR.test(person.color ?? '') ? person.color : 'var(--accent)';
      if (colour !== wanted) {
        colour = wanted;
        node.style.setProperty('--person', wanted);
      }
      const name = typeof person.name === 'string' ? person.name : '';
      setText(node, (Array.from(name)[0] ?? '').toUpperCase());
    },
  };
}

/** The symbol of a status whose drawing changes with it; the node stays. */
export function createStatusSymbol() {
  const node = symbol('home');
  const path = node.firstElementChild;
  let shown = 'home';
  return {
    node,
    set(status) {
      const wanted = STATUS_SYMBOLS[status] ?? 'home';
      if (wanted === shown) return;
      shown = wanted;
      path.setAttribute('d', SYMBOLS[wanted]);
    },
  };
}

function createRow() {
  const node = element('div', 'row');
  const lead = element('span');
  lead.setAttribute('aria-hidden', 'true');
  lead.appendChild(symbol('person'));
  const text = element('div', 'text');
  const line = element('strong');
  text.appendChild(line);
  node.append(lead, text);
  return { node, line };
}

/**
 * The page of the person `id`. Same interface as the page of a room: `nodes`
 * are what belongs under the tab after `update`; `heading` takes the focus when
 * the page opens.
 */
export function create(id) {
  const back = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  back.append(arrow, heading);

  const missing = element('div', 'box wide');
  const missingText = element('p');
  missing.appendChild(missingText);

  const status = element('section', 'box wide');
  const head = element('div', 'row');
  const badge = createBadge();
  const mark = createStatusSymbol();
  const headText = element('div', 'text');
  const word = element('strong');
  const why = element('span', 'small');
  headText.append(word, why);
  const markBox = element('span');
  markBox.setAttribute('aria-hidden', 'true');
  markBox.appendChild(mark.node);
  head.append(badge.node, headText, markBox);
  // "That is wrong": a quiet button that opens the question, only with the right.
  const wrong = element('button', 'button plain');
  wrong.type = 'button';
  wrong.setAttribute('aria-expanded', 'false');
  const correct = element('div', 'correct');
  correct.hidden = true;
  const question = element('p', 'small');
  const choice = createChoice(CHOICES, (value, pressed) => {
    // Closed at once; the line says what came of it, and the focus stays near.
    closeQuestion();
    wrong.focus();
    sendWhile(context.presser, [pressed, wrong], { type: COMMAND_PERSON, person: id, status: value });
  });
  correct.append(question, choice.node);
  wrong.addEventListener('click', () => {
    if (wrong.getAttribute('data-busy') === 'true') return;
    const open = correct.hidden;
    correct.hidden = !open;
    wrong.setAttribute('aria-expanded', String(open));
    if (open) choice.buttons.find((button) => button.getAttribute('aria-checked') === 'true')?.focus();
  });
  status.append(head, wrong, correct);

  /** The last context, for the press. */
  let context = {};
  function closeQuestion() {
    correct.hidden = true;
    wrong.setAttribute('aria-expanded', 'false');
  }

  const counts = element('section', 'box wide');
  const countsHeading = element('h2');
  const rows = {
    hand: createRow(),
    home: createRow(),
    sleep: createRow(),
    bed: createRow(),
    signs: createRow(),
    against: createRow(),
    none: createRow(),
  };
  const list = element('div');
  const asleep = element('p', 'small');
  counts.append(countsHeading, list, asleep);

  const timeline = createTimeline({ kind: 'person' });
  const result = {
    nodes: [back, missing],
    heading,
    back: arrow,
    update,
    stop() {
      timeline.stop();
    },
  };

  function update(next) {
    context = next;
    const { hass, overview } = context;
    const texts = textsOf(TEXTS, hass);
    const prefix = context.prefix || DEFAULT_PREFIX;
    const person = findPerson(overview, id);
    arrow.setAttribute('href', `${prefix}/people`);
    arrow.setAttribute('aria-label', texts.back);
    if (person === null) {
      setText(heading, '');
      heading.hidden = true;
      setText(missingText, texts.not_found);
      result.nodes = [back, missing];
      return;
    }
    heading.hidden = false;
    setText(heading, typeof person.name === 'string' ? person.name : '');
    // The line of the press stands below the box that was pressed.
    result.nodes = withAnswer([back, status, timeline.node, counts], context.press, status);
    timeline.update(context, id, person.status);

    const may = canPress(householdOf(overview)) && context.presser !== undefined;
    if (wrong.hidden === may) wrong.hidden = !may;
    if (!may) closeQuestion();
    setText(wrong, texts.wrong);
    setText(question, texts.right);
    choice.update({
      words: Object.fromEntries(CHOICES.map((value) => [value, statusWord(value, hass)])),
      current: person.status,
      label: texts.right,
    });

    badge.set(person);
    mark.set(person.status);
    setText(word, statusWord(person.status, hass));
    const line = sinceReason(person, hass, context.now ?? Date.now());
    setText(why, line);
    why.hidden = line === '';

    setText(countsHeading, texts.counts_now);
    const shown = [];
    if (person.reason === 'by_hand') {
      setText(rows.hand.line, texts.by_hand);
      shown.push(rows.hand.node);
    }
    setText(rows.home.line, texts[`home_${triple(person.at_home)}`]);
    shown.push(rows.home.node);
    const mode = person.sleep_mode ?? (person.has_sleep === true ? 'entity' : 'none');
    if (mode === 'entity') {
      setText(rows.sleep.line, texts[`sleep_${triple(person.sleeping)}`]);
      shown.push(rows.sleep.node);
    } else if (mode === 'signs') {
      const sleep = person.sleep ?? {};
      setText(rows.bed.line, texts[`bed_${triple(sleep.bed)}`]);
      setText(rows.signs.line, fill(texts.signs, { n: sleep.signs_on ?? 0, m: sleep.signs ?? 0 }));
      const against = sleep.against_on ?? 0;
      setText(rows.against.line, against > 0 ? fill(texts.against, { n: against }) : texts.against_none);
      shown.push(rows.bed.node, rows.signs.node, rows.against.node);
    } else {
      setText(rows.none.line, texts.sleep_none);
      shown.push(rows.none.node);
    }
    setChildren(list, shown);
    setText(asleep, texts.asleep);
    asleep.hidden = person.status !== 'asleep' || mode !== 'entity';
  }

  return result;
}
