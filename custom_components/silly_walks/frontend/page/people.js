// Tab People: everybody with their status, since when and why, and the
// visitors; with an id behind `people` in the address (`/people/<id>`) the page
// of that person (person.js). Shown while the overview has a household
// (ADR-0010, ADR-0011). Names are written with `textContent`.
import { blocker, createBlocker } from './data.js';
import { DEFAULT_PREFIX } from './house.js';
import { TEXTS as STATUS_TEXTS, householdOf, personReason, wordSince } from './household.js';
import { symbol } from './icons.js';
import { create as createPerson, createBadge, createStatusSymbol } from './person.js';
import { canPress, sendWhile, withAnswer } from './press.js';
import { setChildren, setText, textsOf } from './texts.js';
import { createLegend, createTimeline } from './timeline.js';

export const COMMAND_VISITORS = 'silly_walks/household/visitors';

export const TEXTS = {
  en: {
    heading: 'People and visitors',
    visitors: STATUS_TEXTS.en.visitors,
    visitors_here: STATUS_TEXTS.en.visitors_here,
    visitors_nobody: STATUS_TEXTS.en.visitors_nobody,
    visitors_note: 'Visitors count as "somebody is there", but do not end holidays.',
    visitors_come: 'Visitors are here',
    visitors_go: 'Visitors have left',
  },
  de: {
    heading: 'Personen und Besuch',
    visitors: STATUS_TEXTS.de.visitors,
    visitors_here: STATUS_TEXTS.de.visitors_here,
    visitors_nobody: STATUS_TEXTS.de.visitors_nobody,
    visitors_note: 'Besuch zählt als «jemand ist da», beendet aber keine Ferien.',
    visitors_come: 'Besuch ist da',
    visitors_go: 'Besuch ist weg',
  },
};

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** The address of the page of a person. */
export function personHref(prefix, id) {
  return `${prefix || DEFAULT_PREFIX}/people/${encodeURIComponent(id)}`;
}

/** The tab is there while the overview has a household. */
export function visible(context) {
  const people = householdOf(context.overview)?.people;
  return Array.isArray(people) && people.length > 0;
}

function createPersonBox(onChange) {
  const node = element('section', 'box third');
  const timeline = createTimeline({ kind: 'person', bare: true, onChange });
  const link = element('a', 'row');
  const badge = createBadge();
  const text = element('div', 'text');
  const name = element('strong');
  const line = element('span', 'small');
  text.append(name, line);
  const mark = createStatusSymbol();
  const markBox = element('span');
  markBox.setAttribute('aria-hidden', 'true');
  markBox.appendChild(mark.node);
  const arrow = element('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.appendChild(symbol('arrow'));
  link.append(badge.node, text, markBox, arrow);
  const reason = element('p', 'small');
  node.append(link, reason, timeline.node);
  return {
    node,
    link,
    timeline,
    update(person, { hass, prefix, now, context }) {
      timeline.update(context, person.id, person.status);
      const href = personHref(prefix, person.id);
      if (link.getAttribute('href') !== href) link.setAttribute('href', href);
      badge.set(person);
      mark.set(person.status);
      setText(name, typeof person.name === 'string' ? person.name : '');
      setText(line, wordSince(person.status, person.since, hass, now));
      const why = personReason(person, hass);
      setText(reason, why);
      reason.hidden = why === '';
    },
  };
}

function createVisitorsBox() {
  const node = element('section', 'box third');
  const row = element('div', 'row');
  const round = element('span', 'round');
  round.setAttribute('aria-hidden', 'true');
  round.appendChild(symbol('visitors'));
  const text = element('div', 'text');
  const name = element('strong');
  text.appendChild(name);
  const value = element('span', 'value');
  row.append(round, text, value);
  const note = element('p', 'small');
  const toggle = element('button', 'button');
  toggle.type = 'button';
  node.append(row, note, toggle);
  let here = false;
  let presser;
  toggle.addEventListener('click', () => {
    if (presser === undefined || toggle.getAttribute('data-busy') === 'true') return;
    sendWhile(presser, [toggle], { type: COMMAND_VISITORS, here: !here });
  });
  return {
    node,
    update(household, context) {
      const { hass } = context;
      const texts = textsOf(TEXTS, hass);
      here = household.visitors === true;
      presser = context.presser;
      setText(name, texts.visitors);
      setText(value, here ? texts.visitors_here : texts.visitors_nobody);
      setText(note, texts.visitors_note);
      setText(toggle, here ? texts.visitors_go : texts.visitors_come);
      const may = canPress(household) && presser !== undefined;
      if (toggle.hidden === may) toggle.hidden = !may;
    },
  };
}

export function create() {
  const node = element('div', 'content people-tab');
  const waiting = createBlocker();
  const heading = element('p', 'small wide');
  const visitors = createVisitorsBox();
  /** The boxes of the people by id: they stay, so the focus does. */
  const boxes = new Map();
  /** One legend below all the bars, for what any of them shows. */
  const legend = createLegend('person');
  legend.node.classList.add('wide');
  let language = null;
  function refreshLegend() {
    const classes = new Set();
    for (const box of boxes.values()) for (const cls of box.timeline.classes) classes.add(cls);
    legend.update(classes, language);
  }
  /** The page of the person that is shown: `{ id, part }`, or null. */
  let page = null;
  /** The person of the address at the last update; `undefined` before the first one. */
  let shown;

  function closePage() {
    page?.part.stop();
    page = null;
  }

  /** The list is left: opening it asks again, the boxes stay. */
  function dropBoxes() {
    for (const box of boxes.values()) box.timeline.leave();
  }

  function personId(context) {
    const raw = context.path?.[0];
    if (raw === undefined) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  /** Focus goes to the heading of a page, and back to its row; never on the first draw. */
  function moveFocus(context, id) {
    if (shown !== undefined && shown !== id) {
      if (id !== null) {
        const target = page.part.heading.hidden ? page.part.back : page.part.heading;
        target.focus();
      } else {
        boxes.get(shown)?.link.focus();
      }
    }
    shown = id;
  }

  function update(context) {
    if (blocker(context) !== null) {
      closePage();
      dropBoxes();
      shown = undefined;
      setChildren(node, [waiting.node]);
      waiting.update(context);
      return;
    }
    const id = personId(context);
    if (id !== null) {
      if (page?.id !== id) {
        closePage();
        dropBoxes();
        page = { id, part: createPerson(id) };
      }
      page.part.update(context);
      setChildren(node, page.part.nodes);
      moveFocus(context, id);
      return;
    }
    closePage();
    const household = householdOf(context.overview);
    const list = Array.isArray(household?.people) ? household.people : [];
    const shownWith = {
      hass: context.hass,
      prefix: context.prefix || DEFAULT_PREFIX,
      now: context.now ?? Date.now(),
      context,
    };
    language = context.hass;
    const ids = new Set(list.map((person) => person.id));
    for (const key of [...boxes.keys()]) {
      if (ids.has(key)) continue;
      boxes.get(key).timeline.stop();
      boxes.delete(key);
    }
    const nodes = list.map((person) => {
      if (!boxes.has(person.id)) boxes.set(person.id, createPersonBox(refreshLegend));
      const box = boxes.get(person.id);
      box.update(person, shownWith);
      return box.node;
    });
    refreshLegend();
    setText(heading, textsOf(TEXTS, context.hass).heading);
    visitors.update(household ?? {}, context);
    setChildren(node, withAnswer([heading, ...nodes, legend.node, visitors.node], context.press, visitors.node));
    moveFocus(context, null);
  }

  return {
    node,
    update,
    stop() {
      closePage();
      for (const box of boxes.values()) box.timeline.stop();
      waiting.stop();
    },
  };
}
