// The page of the home: `/silly_walks/today/~home` (ADR-0010, ADR-0011). The
// status of the house stands at the top, since when and why, and below it the six
// rules in the order they are tried, the one that holds marked. `~` never starts
// a room id, so the address cannot be a room. Nothing here reads a position.
// Names come from outside and are written with `textContent`.
import { DEFAULT_PREFIX, sinceText } from './house.js';
import { TEXTS as STATUS_TEXTS, homeReason, householdOf, statusWord } from './household.js';
import { SYMBOLS, symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

export const TEXTS = {
  en: {
    back: 'Back',
    heading: STATUS_TEXTS.en.house,
    note: STATUS_TEXTS.en.note,
    not_found: 'No people are set up.',
    since_reason: 'Since {when}, {reason}',
    since_only: 'Since {when}',
    set_up: 'Set up',
    why: 'Why this status?',
    order: 'From top to bottom, the first rule that fits applies.',
    applies: 'applies now',
    rule_holidays: 'Set by hand, until somebody of the household comes home',
    rule_left: '"We are leaving" was pressed',
    rule_asleep: 'Everybody who is at home sleeps',
    rule_home: 'Somebody is there, also a visitor',
    rule_nobody: 'Nobody has been there for {away_minutes} minutes',
    rule_unknown: 'No data to use',
  },
  de: {
    back: 'Zurück',
    heading: STATUS_TEXTS.de.house,
    note: STATUS_TEXTS.de.note,
    not_found: 'Es sind keine Personen eingerichtet.',
    since_reason: 'Seit {when}, {reason}',
    since_only: 'Seit {when}',
    set_up: 'Einrichten',
    why: 'Warum dieser Status?',
    order: 'Von oben nach unten, die erste passende Regel gilt.',
    applies: 'gilt jetzt',
    rule_holidays: 'Von Hand, bis jemand vom Haushalt heimkommt',
    rule_left: '«Wir gehen» gedrückt',
    rule_asleep: 'Alle, die zu Hause sind, schlafen',
    rule_home: 'Jemand ist da, auch Besuch',
    rule_nobody: 'Seit {away_minutes} Minuten ist niemand da',
    rule_unknown: 'Keine brauchbaren Daten',
  },
};

/** The symbol of a status; unknown has the one of the home. */
const SYMBOL_OF = { home: 'home', asleep: 'night', away: 'walk', holidays: 'walk' };

/**
 * The six rules in the order they are tried: the status the row is named by
 * (null is unknown), its sentence, and when it holds.
 */
const RULES = [
  { status: 'holidays', text: 'rule_holidays', holds: (home) => home.status === 'holidays' },
  {
    status: 'away',
    text: 'rule_left',
    holds: (home) => home.reason === 'left' || (home.status === 'away' && home.reason === 'by_hand'),
  },
  { status: 'asleep', text: 'rule_asleep', holds: (home) => home.status === 'asleep' },
  { status: 'home', text: 'rule_home', holds: (home) => home.status === 'home' },
  { status: 'away', text: 'rule_nobody', holds: (home) => home.reason === 'nobody' },
  { status: null, text: 'rule_unknown', holds: (home) => (home.status ?? null) === null },
];

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

/** The index of the rule that holds, the first one that fits, or -1. */
export function ruleThatHolds(home) {
  return RULES.findIndex((rule) => rule.holds(home ?? {}));
}

/** "Since 11:35, <reason>": '' when nothing is known of either. */
export function sinceReason(household, hass, now = Date.now()) {
  const texts = textsOf(TEXTS, hass);
  const when = sinceText(household?.home?.since, hass, now);
  const reason = homeReason(household, hass);
  if (when === '') return reason;
  return reason === '' ? fill(texts.since_only, { when }) : fill(texts.since_reason, { when, reason });
}

function createRule(index) {
  const node = element('li', 'row');
  const number = element('span', 'rule-n');
  number.setAttribute('aria-hidden', 'true');
  setText(number, String(index + 1));
  const text = element('div', 'text');
  const word = element('strong');
  const line = element('span', 'small');
  text.append(word, line);
  const applies = element('span', 'tag on');
  node.append(number, text, applies);
  return {
    node,
    update(rule, holds, { hass, away }) {
      const texts = textsOf(TEXTS, hass);
      setText(word, statusWord(rule.status, hass));
      setText(line, fill(texts[rule.text], { away_minutes: away }));
      setText(applies, texts.applies);
      if (applies.hidden === holds) applies.hidden = !holds;
      if (holds) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
    },
  };
}

/**
 * The page of the home. Same interface as the page of a room: `nodes` are what
 * belongs under the tab after `update`; `heading` takes the focus when the page
 * opens.
 */
export function create() {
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
  const round = element('span', 'round');
  round.setAttribute('aria-hidden', 'true');
  const drawn = symbol('home');
  const path = drawn.firstElementChild;
  round.appendChild(drawn);
  const headText = element('div', 'text');
  const word = element('strong');
  const why = element('span', 'small');
  const note = element('span', 'tag on');
  headText.append(word, why, note);
  const setUp = element('a', 'button');
  head.append(round, headText, setUp);
  status.appendChild(head);

  const box = element('section', 'box wide');
  const boxHeading = element('h2');
  const order = element('p', 'small');
  const list = element('ol', 'rules');
  const rules = RULES.map((_, index) => createRule(index));
  list.append(...rules.map((rule) => rule.node));
  box.append(boxHeading, order, list);

  const result = { nodes: [back, missing], heading, back: arrow, update, stop() {} };
  let shownSymbol = 'home';
  let unknown = null;

  function update(context) {
    const { hass, overview } = context;
    const texts = textsOf(TEXTS, hass);
    const prefix = context.prefix || DEFAULT_PREFIX;
    arrow.setAttribute('href', `${prefix}/today`);
    arrow.setAttribute('aria-label', texts.back);
    setText(heading, texts.heading);
    heading.hidden = false;
    const household = householdOf(overview);
    if (household === null) {
      setText(missingText, texts.not_found);
      result.nodes = [back, missing];
      return;
    }
    result.nodes = [back, status, box];

    const home = household.home ?? {};
    const known = typeof home.status === 'string' && home.status in SYMBOL_OF ? home.status : null;
    const wantedSymbol = SYMBOL_OF[known ?? 'home'];
    if (wantedSymbol !== shownSymbol) {
      shownSymbol = wantedSymbol;
      path.setAttribute('d', SYMBOLS[wantedSymbol]);
    }
    if (unknown !== (known === null)) {
      unknown = known === null;
      status.className = unknown ? 'box wide unknown' : 'box wide';
    }
    setText(word, statusWord(known, hass));
    const line = sinceReason(household, hass, context.now ?? Date.now());
    setText(why, line);
    why.hidden = line === '';
    const perhaps = home.perhaps_empty === true;
    setText(note, texts.note);
    note.hidden = !perhaps;
    setText(setUp, texts.set_up);
    setUp.setAttribute('href', `${prefix}/setup`);
    // Only an admin sets up (ADR-0011): the page itself is for everybody.
    setUp.hidden = hass?.user?.is_admin !== true;

    setText(boxHeading, texts.why);
    setText(order, texts.order);
    const holding = ruleThatHolds(home);
    const away = Number.isFinite(home.away_minutes) ? home.away_minutes : '';
    rules.forEach((rule, index) => rule.update(RULES[index], index === holding, { hass, away }));
    setChildren(list, rules.map((rule) => rule.node));
  }

  return result;
}
