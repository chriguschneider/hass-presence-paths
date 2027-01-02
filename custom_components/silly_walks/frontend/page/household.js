// Section "House and people" of Today, and the words every view of the
// household uses (ADR-0010, ADR-0011). The overview's `household` says it all;
// nothing here reads a position, and a person has no place in a room. Names and
// colours come from outside: names go into `textContent`, colours are checked.
import { DEFAULT_PREFIX, sinceText } from './house.js';
import { SYMBOLS, symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';

export const TEXTS = {
  en: {
    heading: 'House and people',
    house: 'House',
    visitors: 'Visitors',
    visitors_here: 'Here',
    visitors_nobody: 'Nobody',
    note: 'Perhaps empty',
    since: '{word} since {when}',
    status_home: 'At home',
    status_asleep: 'Asleep',
    status_away: 'Away',
    status_holidays: 'Holidays',
    status_unknown: 'Unknown',
    person_home: 'Home Assistant sees them at home',
    person_home_behind: 'The signal is here, it may have been left behind',
    person_leaving: 'Gone for a moment, still counts as at home',
    person_away: 'Home Assistant says away',
    person_asleep: 'The sleep signal is on',
    asleep_signs: 'In bed, and a sign of their own',
    by_hand: 'Set by hand',
    no_data: 'No data from Home Assistant',
    home_somebody: '{name} came home',
    home_visitors: 'Visitors are here',
    home_perhaps_empty: 'Only signals that can stay behind are here',
    home_all_asleep: '{name} was the last to fall asleep',
    home_nobody: 'Nobody is there',
    home_holidays: 'Set by hand',
    home_left: '"We are leaving" was pressed',
    home_still_here: '{name} is still here',
    line_all_asleep: 'Everybody is asleep',
    line_nobody: 'Nobody is there',
    line_holidays: 'Nobody is there until somebody comes home',
  },
  de: {
    heading: 'Haus und Personen',
    house: 'Haus',
    visitors: 'Besuch',
    visitors_here: 'Da',
    visitors_nobody: 'Niemand',
    note: 'Vielleicht leer',
    since: '{word} seit {when}',
    status_home: 'Zu Hause',
    status_asleep: 'Schläft',
    status_away: 'Weg',
    status_holidays: 'Ferien',
    status_unknown: 'Unbekannt',
    person_home: 'Home Assistant sieht sie zu Hause',
    person_home_behind: 'Das Signal ist da, es kann liegen geblieben sein',
    person_leaving: 'Kurz weg, zählt noch als zu Hause',
    person_away: 'Laut Home Assistant weg',
    person_asleep: 'Das Schlaf-Zeichen ist an',
    asleep_signs: 'Im Bett, und ein eigenes Zeichen',
    by_hand: 'Von Hand gesetzt',
    no_data: 'Keine Daten aus Home Assistant',
    home_somebody: '{name} kam heim',
    home_visitors: 'Besuch ist da',
    home_perhaps_empty: 'Nur Signale, die liegen bleiben können, sind da',
    home_all_asleep: '{name} ist zuletzt eingeschlafen',
    home_nobody: 'Niemand ist da',
    home_holidays: 'Von Hand gesetzt',
    home_left: '«Wir gehen» gedrückt',
    home_still_here: '{name} ist noch da',
    line_all_asleep: 'Alle schlafen',
    line_nobody: 'Niemand ist da',
    line_holidays: 'Niemand ist da, bis jemand heimkommt',
  },
};

const STATUSES = ['home', 'asleep', 'away', 'holidays'];
/** The symbol of the home by its status. */
const HOME_SYMBOLS = { home: 'home', asleep: 'night', away: 'walk', holidays: 'walk' };
const HOME_REASONS = ['somebody', 'visitors', 'perhaps_empty', 'all_asleep', 'nobody', 'holidays', 'left', 'still_here'];
const PERSON_REASONS = ['home', 'leaving', 'away', 'asleep', 'by_hand', 'no_data'];

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (all, key) => (key in values ? String(values[key]) : all));
}

/** The household of an overview, or null. */
export function householdOf(overview) {
  const household = overview?.household;
  return household && typeof household === 'object' ? household : null;
}

/** The status of the home if it is known (`home`, `asleep`, `away`, `holidays`), else null. */
export function homeStatus(overview) {
  const status = householdOf(overview)?.home?.status;
  return STATUSES.includes(status) ? status : null;
}

/** The word of a status; null or anything else is "Unknown". */
export function statusWord(status, hass) {
  const texts = textsOf(TEXTS, hass);
  return STATUSES.includes(status) ? texts[`status_${status}`] : texts.status_unknown;
}

/** "Asleep since 23:10": the word, and when it is known, since when. */
export function wordSince(status, since, hass, now = Date.now()) {
  const word = statusWord(status, hass);
  const when = STATUSES.includes(status) ? sinceText(since, hass, now) : '';
  return when === '' ? word : fill(textsOf(TEXTS, hass).since, { word, when });
}

/** Why a person has their status. '' for a reason that is not known. */
export function personReason(person, hass) {
  const texts = textsOf(TEXTS, hass);
  const reason = person?.reason;
  if (!PERSON_REASONS.includes(reason)) return '';
  if (reason === 'home' && person.can_stay_behind === true) return texts.person_home_behind;
  if (reason === 'asleep' && person.sleep_mode === 'signs') {
    // The rule knows why (sleep/rule.py SleepReason); anything else keeps the plain line.
    if (person.sleep?.reason === 'signs') return texts.asleep_signs;
    if (person.sleep?.reason === 'by_hand') return texts.by_hand;
  }
  return texts[reason === 'by_hand' || reason === 'no_data' ? reason : `person_${reason}`];
}

/** Why the home has its status. '' for a reason that is not known. */
export function homeReason(household, hass) {
  const texts = textsOf(TEXTS, hass);
  const reason = household?.home?.reason;
  // The home shares these two with a person (household/home.py HomeReason).
  if (reason === 'by_hand' || reason === 'no_data') return texts[reason];
  if (!HOME_REASONS.includes(reason)) return '';
  const id = household.home.person;
  const name = (household.people ?? []).find((person) => person.id === id)?.name ?? '';
  return fill(texts[`home_${reason}`], { name });
}

/**
 * The lines of the status field while the status of the home is known, or null.
 * `today` is `{ headline, text }` of the rooms; `needed` is whether something
 * needs somebody. `{ headline, text }`, where text may be null.
 */
export function homeLines(overview, hass, today, needed) {
  const status = homeStatus(overview);
  if (status === null) return null;
  const texts = textsOf(TEXTS, hass);
  const headline = statusWord(status, hass);
  const rooms = [today.headline, today.text].filter((part) => part !== null && part !== undefined && part !== '');
  const withNeed = (line) => (needed && today.text ? `${line} · ${today.text}` : line);
  let parts;
  if (status === 'home') {
    parts = rooms;
    if (householdOf(overview).home.perhaps_empty === true) parts = [texts.note, ...parts];
  } else if (status === 'asleep') {
    parts = householdOf(overview).home.reason === 'all_asleep' ? [withNeed(texts.line_all_asleep)] : rooms;
  } else {
    parts = [withNeed(status === 'away' ? texts.line_nobody : texts.line_holidays)];
  }
  return { headline, text: parts.join(' · ') };
}

const COLOUR = /^#[0-9a-fA-F]{6}$/;

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** A tile: the link, the mark, and the three lines. Its nodes never change. */
function createTile(mark) {
  const link = element('a', 'box');
  const head = element('div', 'head');
  const text = element('div', 'text');
  const name = element('strong');
  const first = element('span');
  const second = element('span', 'small');
  const third = element('span', 'small');
  text.append(name, first, second, third);
  head.append(mark, text);
  link.appendChild(head);
  let className = 'box';
  return {
    node: link,
    fill({ href, title, line, reason, note, unknown }) {
      if (link.getAttribute('href') !== href) link.setAttribute('href', href);
      const wanted = unknown ? 'box unknown' : 'box';
      if (className !== wanted) {
        className = wanted;
        link.className = wanted;
      }
      setText(name, title);
      setText(first, line);
      // Without a text the old one stays, hidden, so no node comes or goes.
      if (reason !== '') setText(second, reason);
      if (second.hidden !== (reason === '')) second.hidden = reason === '';
      if (note !== '') setText(third, note);
      if (third.hidden !== (note === '')) third.hidden = note === '';
    },
  };
}

function createHomeTile() {
  const round = element('span', 'round');
  round.setAttribute('aria-hidden', 'true');
  const drawn = symbol('home');
  const path = drawn.firstElementChild;
  round.appendChild(drawn);
  const tile = createTile(round);
  let shown = null;
  return {
    node: tile.node,
    update(household, { hass, prefix, now }) {
      const texts = textsOf(TEXTS, hass);
      const home = household.home ?? {};
      const status = STATUSES.includes(home.status) ? home.status : null;
      if (shown !== status) {
        shown = status;
        path.setAttribute('d', SYMBOLS[HOME_SYMBOLS[status ?? 'home']]);
      }
      tile.fill({
        href: `${prefix}/today/~home`,
        title: texts.house,
        line: wordSince(status, home.since, hass, now),
        reason: homeReason(household, hass),
        note: home.perhaps_empty === true ? texts.note : '',
        unknown: status === null,
      });
    },
  };
}

function createPersonTile() {
  const badge = element('span', 'person');
  badge.setAttribute('aria-hidden', 'true');
  const tile = createTile(badge);
  let colour = null;
  return {
    node: tile.node,
    update(person, { hass, prefix, now }) {
      const wanted = COLOUR.test(person.color ?? '') ? person.color : 'var(--accent)';
      if (colour !== wanted) {
        colour = wanted;
        badge.style.setProperty('--person', wanted);
      }
      const name = typeof person.name === 'string' ? person.name : '';
      setText(badge, (Array.from(name)[0] ?? '').toUpperCase());
      const status = STATUSES.includes(person.status) ? person.status : null;
      tile.fill({
        href: `${prefix}/people/${encodeURIComponent(person.id)}`,
        title: name,
        line: wordSince(status, person.since, hass, now),
        reason: '',
        note: '',
        unknown: status === null,
      });
    },
  };
}

function createVisitorsTile() {
  const round = element('span', 'round');
  round.setAttribute('aria-hidden', 'true');
  const drawn = symbol('visitors');
  round.appendChild(drawn);
  const tile = createTile(round);
  return {
    node: tile.node,
    update(household, { hass, prefix }) {
      const texts = textsOf(TEXTS, hass);
      tile.fill({
        href: `${prefix}/people`,
        title: texts.visitors,
        line: household.visitors === true ? texts.visitors_here : texts.visitors_nobody,
        reason: '',
        note: '',
        unknown: false,
      });
    },
  };
}

function create() {
  const node = element('section', 'wide');
  const heading = element('h2', 'small');
  const people = element('div', 'people');
  node.append(heading, people);
  const home = createHomeTile();
  const visitors = createVisitorsTile();
  /** The tiles of the people by id. */
  const tiles = new Map();
  return {
    node,
    update(context) {
      const household = householdOf(context.overview);
      if (household === null) return;
      const shown = {
        hass: context.hass,
        prefix: context.prefix || DEFAULT_PREFIX,
        now: context.now ?? Date.now(),
      };
      setText(heading, textsOf(TEXTS, context.hass).heading);
      const list = Array.isArray(household.people) ? household.people : [];
      const ids = new Set(list.map((person) => person.id));
      for (const id of [...tiles.keys()]) if (!ids.has(id)) tiles.delete(id);
      const nodes = list.map((person) => {
        if (!tiles.has(person.id)) tiles.set(person.id, createPersonTile());
        const tile = tiles.get(person.id);
        tile.update(person, shown);
        return tile.node;
      });
      home.update(household, shown);
      visitors.update(household, shown);
      setChildren(people, [home.node, ...nodes, visitors.node]);
    },
    stop() {},
  };
}

export const section = {
  id: 'household',
  create,
  visible: (context) => householdOf(context.overview) !== null,
};
