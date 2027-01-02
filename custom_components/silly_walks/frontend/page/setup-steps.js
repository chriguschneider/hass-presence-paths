// Setup > "Step by step", admins only (ADR-0015): the same settings as the
// overview, one question after the other. This module holds the choice on top
// of the tab, the list of steps, the steps built so far (rooms, who sees the
// page) and the summary. Every step saves its settings at once; the progress is
// saved when a step is left, so that it goes on where it stopped, also on
// another device. Names are written with textContent, never as markup.
import { DEFAULT_PREFIX, createRound } from './house.js';
import { symbol } from './icons.js';
import { quipOf } from './quips.js';
import * as roomsSetup from './setup-rooms.js';
import * as viewersSetup from './setup-viewers.js';
import { setChildren, setText, textsOf } from './texts.js';

export const COMMAND_PROGRESS = 'silly_walks/setup/progress';
export const COMMAND_PROGRESS_SAVE = 'silly_walks/setup/progress/save';

/** The full order of the steps; the stored step is a number in it, and one more is the summary. */
export const ORDER = ['rooms', 'people', 'house', 'picture', 'viewers'];
export const SUMMARY = ORDER.length + 1;
/** The steps that are built, and which of them may be left out. Later slices add theirs. */
export const BUILT = [
  { id: 'rooms', optional: false },
  { id: 'viewers', optional: true },
];
const numberOf = (id) => ORDER.indexOf(id) + 1;

export const TEXTS = {
  en: {
    overview: 'Overview',
    step_by_step: 'Step by step',
    step_of: 'Step {n} of {all}',
    steps: 'Steps',
    name_rooms: 'Rooms',
    name_viewers: 'Who sees',
    back: 'Back',
    leave_out: 'Leave out',
    saved_at_once: 'Every step is saved at once. You can stop at any time and go on later, also on another device.',
    rooms_title: 'Which rooms should the page show?',
    rooms_help:
      'These are the areas Home Assistant knows. Their motion and presence detectors count from the start. Switch off what should not be there.',
    rooms_take: 'Take over {count} rooms',
    rooms_take_one: 'Take over {count} room',
    rooms_empty: 'Home Assistant has no areas yet.',
    no_floor: 'Areas without a floor',
    viewers_title: 'Who sees the page?',
    viewers_help: 'It says who is at home.',
    finish: 'Finish',
    done_title: 'Silly Walks is set up',
    done_all: 'Every step is done',
    done_left_out_one: '{count} step was left out',
    done_left_out: '{count} steps were left out',
    what_is_set: 'What is set',
    rooms_set: '{count} rooms on the page',
    rooms_set_one: '{count} room on the page',
    left_out: 'left out',
    change: 'Change',
    catch_up: 'Catch up',
    to_today: 'Go to Today',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    overview: 'Übersicht',
    step_by_step: 'Schritt für Schritt',
    step_of: 'Schritt {n} von {all}',
    steps: 'Schritte',
    name_rooms: 'Räume',
    name_viewers: 'Wer sieht',
    back: 'Zurück',
    leave_out: 'Auslassen',
    saved_at_once: 'Jeder Schritt wird gleich gespeichert. Du kannst jederzeit aufhören und später weitermachen, auch auf einem anderen Gerät.',
    rooms_title: 'Welche Räume soll die Seite zeigen?',
    rooms_help:
      'Das sind die Bereiche, die Home Assistant kennt. Ihre Bewegungs- und Präsenzmelder zählen von Anfang an. Schalte aus, was nicht hineingehört.',
    rooms_take: '{count} Räume übernehmen',
    rooms_take_one: '{count} Raum übernehmen',
    rooms_empty: 'Home Assistant hat noch keine Bereiche.',
    no_floor: 'Bereiche ohne Stockwerk',
    viewers_title: 'Wer sieht die Seite?',
    viewers_help: 'Sie sagt, wer zu Hause ist.',
    finish: 'Fertig',
    done_title: 'Silly Walks ist eingerichtet',
    done_all: 'Alle Schritte erledigt',
    done_left_out_one: '{count} Schritt wurde ausgelassen',
    done_left_out: '{count} Schritte wurden ausgelassen',
    what_is_set: 'Was eingestellt ist',
    rooms_set: '{count} Räume auf der Seite',
    rooms_set_one: '{count} Raum auf der Seite',
    left_out: 'ausgelassen',
    change: 'Ändern',
    catch_up: 'Nachholen',
    to_today: 'Zu Heute',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));

/** The number of a built step at or after `n`, else the summary. */
export function builtFrom(n) {
  if (!Number.isInteger(n) || n >= SUMMARY) return SUMMARY;
  const found = BUILT.map((step) => numberOf(step.id)).find((number) => number >= n);
  return found ?? SUMMARY;
}

/** The number of the built step before `n`, or null for the first. */
export function builtBefore(n) {
  const found = BUILT.map((step) => numberOf(step.id)).filter((number) => number < n);
  return found.length > 0 ? found[found.length - 1] : null;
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

const prefixOf = (context) => context.prefix || DEFAULT_PREFIX;

/** Whether an answer of `setup/progress` is usable. */
function usable(answer) {
  return Boolean(answer) && Number.isInteger(answer.step) && Array.isArray(answer.left_out) && typeof answer.done === 'boolean';
}

/**
 * `{ nodes, ways, update(context), updateWays(context, open), wants(context), stop() }`.
 * `onNodes` tells that `nodes` changed; `onProgress` that what Home Assistant
 * saved arrived, which may change where the tab opens.
 */
export function create(onNodes = () => {}, onProgress = () => {}) {
  const store = roomsSetup.createStore();
  let context = null;
  let stopped = false;
  let hidden = false;
  /** `{ step, left_out, done, started, fresh }` as saved; null before the answer. */
  let progress = null;
  let asked = false;
  let busy = false;
  /** What went wrong when the progress was saved, as a status for the answer line. */
  let problem = null;
  let shown = null;
  let focusTitle = false;
  let users = null;

  // -- the choice on top ------------------------------------------------------
  const ways = element('div', 'ways wide');
  const choice = element('div', 'choice');
  const overviewLink = element('a');
  const stepsLink = element('a');
  choice.append(overviewLink, stepsLink);
  const counter = element('span', 'small');
  counter.hidden = true;
  ways.append(choice, counter);

  function updateWays(next, open, counterText = '') {
    const texts = textsOf(TEXTS, next.hass);
    const prefix = prefixOf(next);
    overviewLink.setAttribute('href', `${prefix}/setup/overview`);
    stepsLink.setAttribute('href', `${prefix}/setup/start/${builtFrom(progress?.step ?? 1)}`);
    setText(overviewLink, texts.overview);
    setText(stepsLink, texts.step_by_step);
    for (const [link, name] of [
      [overviewLink, 'overview'],
      [stepsLink, 'steps'],
    ]) {
      if (open === name) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    setText(counter, counterText);
    counter.hidden = counterText === '';
  }

  // -- the parts every step shares ---------------------------------------------
  const list = element('ol', 'steps wide');
  const items = new Map();
  for (const step of BUILT) {
    const item = element('li');
    const link = element('a');
    const mark = element('i');
    const name = element('b');
    link.append(mark, name);
    item.appendChild(link);
    items.set(step.id, { item, link, mark, name });
  }

  const box = element('section', 'box wide');
  const title = element('h2');
  title.tabIndex = -1;
  const intro = element('p', 'small');
  const actions = element('div', 'actions');
  const mainButton = element('button', 'button main');
  mainButton.type = 'button';
  const backButton = element('button', 'button plain');
  backButton.type = 'button';
  const leaveButton = element('button', 'button plain');
  leaveButton.type = 'button';
  const answer = roomsSetup.createAnswer('answer wide');
  const hint = element('p', 'small wide');

  // -- the step "rooms" ---------------------------------------------------------
  const areaRows = new Map();
  const floorTitles = new Map();
  const emptyText = element('p', 'empty');

  function areaRow(area) {
    let entry = areaRows.get(area.id);
    if (!entry) {
      const row = element('label', 'row setting');
      const text = element('span', 'text');
      const name = element('strong');
      const detail = element('span', 'small');
      text.append(name, detail);
      const control = element('span', 'control');
      const input = element('input', 'switch');
      input.type = 'checkbox';
      input.setAttribute('role', 'switch');
      input.addEventListener('change', () => {
        const on = input.checked;
        store.save((next) => {
          if (on) next.areas.delete(area.id);
          else next.areas.add(area.id);
        });
      });
      control.appendChild(input);
      row.append(text, control);
      entry = { row, name, detail, input, round: null, icon: undefined };
      areaRows.set(area.id, entry);
    }
    return entry;
  }

  function shownAreas() {
    const all = [...(store.data?.floors ?? []).flatMap((one) => one.areas), ...(store.data?.other ?? [])];
    return all.filter((area) => !store.working.areas.has(area.id));
  }

  function roomsBody(texts) {
    const roomTexts = textsOf(roomsSetup.TEXTS, context.hass);
    const out = [];
    const known = new Set();
    const sets = [
      ...(store.data?.floors ?? []).map((one) => ({ key: one.id, name: one.name, areas: one.areas })),
      { key: '', name: texts.no_floor, areas: store.data?.other ?? [] },
    ];
    for (const set of sets) {
      if (set.areas.length === 0) continue;
      if (!floorTitles.has(set.key)) floorTitles.set(set.key, element('h3'));
      const heading = floorTitles.get(set.key);
      setText(heading, set.name);
      out.push(heading);
      for (const area of set.areas) {
        known.add(area.id);
        const entry = areaRow(area);
        const room = roomsSetup.roomOfArea(context.overview, area.id);
        const icon = room?.icon ?? null;
        if (entry.icon !== icon || !entry.round) {
          entry.icon = icon;
          const round = createRound({ icon });
          if (entry.round) entry.row.replaceChild(round.node, entry.round);
          else entry.row.prepend(round.node);
          entry.round = round.node;
        }
        setText(entry.name, area.name);
        setText(entry.detail, roomsSetup.detailOf(room, store.working.outdoors.has(area.id), roomTexts));
        entry.input.checked = !store.working.areas.has(area.id);
        out.push(entry.row);
      }
    }
    for (const id of [...areaRows.keys()]) if (!known.has(id)) areaRows.delete(id);
    if (store.data && known.size === 0) {
      setText(emptyText, texts.rooms_empty);
      out.push(emptyText);
    }
    return out;
  }

  // -- the step "viewers" -------------------------------------------------------
  const viewers = viewersSetup.create(() => render(), { bare: true });

  // -- the summary --------------------------------------------------------------
  const status = element('div', 'status wide ok');
  status.setAttribute('role', 'status');
  const statusMark = element('span', 'mark');
  statusMark.appendChild(symbol('check'));
  const statusText = element('div');
  const statusTitle = element('strong');
  statusTitle.tabIndex = -1;
  const statusLine = element('span');
  const quip = element('span', 'quip');
  statusText.append(statusTitle, statusLine, quip);
  status.append(statusMark, statusText);
  const summaryBox = element('section', 'box wide');
  const summaryTitle = element('h2');
  const summaryActions = element('div', 'actions');
  const todayLink = element('a', 'button main');
  summaryActions.appendChild(todayLink);
  const summaryRows = new Map();
  for (const step of BUILT) {
    const row = element('div', 'row setting');
    const mark = element('span', 'mark little');
    const text = element('span', 'text');
    const name = element('strong');
    const detail = element('span', 'small');
    text.append(name, detail);
    const control = element('span', 'control');
    const change = element('a', 'button');
    control.appendChild(change);
    row.append(mark, text, control);
    summaryRows.set(step.id, { row, mark, name, detail, change });
  }

  // -- progress ------------------------------------------------------------------
  async function load() {
    try {
      const found = await context.hass.callWS({ type: COMMAND_PROGRESS });
      if (stopped) return;
      if (usable(found)) progress = { ...found, fresh: found.fresh === true, started: found.started === true };
    } catch {
      // Without it the tab opens as the overview; the steps say nothing of it.
    }
    if (!stopped) onProgress();
  }

  /** Saves the progress, then goes to `target`. Stays where it is, with the reason, when it is not saved. */
  async function moveTo(target, changes = {}) {
    if (busy || !progress || !context) return false;
    busy = true;
    problem = null;
    render();
    const next = {
      step: target,
      left_out: changes.left_out ?? progress.left_out,
      done: changes.done ?? progress.done,
    };
    let ok = false;
    try {
      await context.hass.callWS({ type: COMMAND_PROGRESS_SAVE, ...next });
      progress = { ...progress, ...next, started: true };
      ok = true;
    } catch (error) {
      problem = { kind: 'error', reason: reasonOf(error) };
    }
    busy = false;
    if (stopped) return ok;
    if (ok) {
      window.history.pushState(window.history.state, '', `${prefixOf(context)}/setup/start/${target}`);
      window.dispatchEvent(new CustomEvent('location-changed'));
    }
    render();
    return ok;
  }

  const currentId = () => ORDER[shown - 1];

  mainButton.addEventListener('click', async () => {
    if (busy || store.saving) return;
    const id = currentId();
    if (id === 'rooms') {
      store.clearStatus();
      await store.take();
      if (store.status?.kind !== 'taken') return;
      await moveTo(builtFrom(shown + 1));
    } else if (id === 'viewers') {
      await moveTo(SUMMARY, { left_out: progress.left_out.filter((one) => one !== id), done: true });
    }
  });
  backButton.addEventListener('click', () => {
    const before = builtBefore(shown);
    if (before !== null) moveTo(before);
  });
  leaveButton.addEventListener('click', () => {
    const id = currentId();
    const target = builtFrom(shown + 1);
    moveTo(target, {
      left_out: progress.left_out.includes(id) ? progress.left_out : [...progress.left_out, id],
      done: target === SUMMARY ? true : progress.done,
    });
  });
  store.listen(() => render());

  /** What the open address asks for: the number of a step, or the summary. */
  function openNumber(path) {
    const asked = path?.[0] === 'start' ? Number.parseInt(path[1], 10) : Number.NaN;
    return builtFrom(Number.isInteger(asked) ? asked : (progress?.step ?? 1));
  }

  function wants(next) {
    const first = next.path?.[0];
    if (first === 'start') return true;
    if (first !== undefined) return false;
    return Boolean(progress) && (progress.fresh || progress.started) && !progress.done;
  }

  async function loadUsers() {
    try {
      const found = await context.hass.callWS({ type: viewersSetup.COMMAND_VIEWERS });
      users = Array.isArray(found?.users) ? found.users : null;
    } catch {
      // The line stays empty.
    }
    if (!stopped) render();
  }

  function enter(number) {
    const before = shown;
    shown = number;
    focusTitle = true;
    problem = null;
    store.clearStatus();
    if (before !== null && ORDER[before - 1] === 'viewers') viewers.leave();
    if (number === SUMMARY) {
      users = null;
      loadUsers();
    }
    if (number === SUMMARY || ORDER[number - 1] === 'rooms') store.load();
  }

  /** Asks Home Assistant where the steps stand, once; for the tab, whichever page it shows. */
  function prepare(next) {
    context = next;
    if (asked || next.hass?.user?.is_admin === false) return;
    asked = true;
    load();
  }

  const result = { nodes: [], ways, updateWays, wants, prepare, update, stop };

  function publish(nodes) {
    result.nodes = nodes;
    onNodes();
  }

  function renderList(texts, number) {
    const furthest = Math.max(progress?.step ?? 1, number);
    const lis = [];
    BUILT.forEach((step, index) => {
      const part = items.get(step.id);
      const n = numberOf(step.id);
      const leftOut = progress?.left_out.includes(step.id) === true;
      const done = !leftOut && (progress?.done === true || n < furthest);
      const current = n === number;
      const reached = n < furthest || leftOut || done;
      part.item.className = done ? 'done' : leftOut ? 'left-out' : '';
      if (current) part.item.setAttribute('aria-current', 'step');
      else part.item.removeAttribute('aria-current');
      const href = `${prefixOf(context)}/setup/start/${n}`;
      if (!current && reached) part.link.setAttribute('href', href);
      else part.link.removeAttribute('href');
      if (done) setChildren(part.mark, [symbol('check')]);
      else setText(part.mark, String(index + 1));
      setText(part.name, texts[`name_${step.id}`]);
      lis.push(part.item);
    });
    setChildren(list, lis);
  }

  function renderSummary(texts) {
    const left = (progress?.left_out ?? []).filter((id) => BUILT.some((step) => step.id === id));
    setText(statusTitle, texts.done_title);
    setText(
      statusLine,
      left.length === 0 ? texts.done_all : fill(left.length === 1 ? texts.done_left_out_one : texts.done_left_out, { count: left.length }),
    );
    const words = quipOf('fine', context.hass, context.overview?.plain === true);
    setText(quip, words ? ` · ${words}` : '');
    setText(summaryTitle, texts.what_is_set);
    const rows = [];
    for (const step of BUILT) {
      const part = summaryRows.get(step.id);
      const out = left.includes(step.id);
      const n = numberOf(step.id);
      part.mark.className = out ? 'mark little unknown' : 'mark little ok';
      setChildren(part.mark, out ? [document.createTextNode('?')] : [symbol('check')]);
      setText(part.name, texts[`name_${step.id}`]);
      let line = '';
      if (out) {
        line = texts.left_out;
      } else if (step.id === 'rooms') {
        if (store.data) line = fill(shownAreas().length === 1 ? texts.rooms_set_one : texts.rooms_set, { count: shownAreas().length });
      } else if (step.id === 'viewers' && users) {
        line = viewersSetup.viewersLine(users, textsOf(viewersSetup.TEXTS, context.hass));
      }
      setText(part.detail, line);
      setText(part.change, out ? texts.catch_up : texts.change);
      part.change.setAttribute('href', `${prefixOf(context)}/setup/start/${n}`);
      rows.push(part.row);
    }
    setChildren(summaryBox, [summaryTitle, ...rows, summaryActions]);
    setText(todayLink, texts.to_today);
    todayLink.setAttribute('href', `${prefixOf(context)}/today`);
  }

  function render() {
    if (!context || stopped) return;
    if (hidden || !progress) {
      publish(hidden ? [] : [ways]);
      return;
    }
    const texts = textsOf(TEXTS, context.hass);
    const number = shown;
    if (number === SUMMARY) {
      updateWays(context, 'steps');
      renderSummary(texts);
      publish([ways, status, summaryBox]);
    } else {
      const id = currentId();
      const index = BUILT.findIndex((step) => step.id === id);
      updateWays(context, 'steps', fill(texts.step_of, { n: index + 1, all: BUILT.length }));
      renderList(texts, number);
      setText(title, texts[`${id}_title`]);
      setText(intro, texts[`${id}_help`]);
      const step = BUILT[index];
      let body;
      let below;
      if (id === 'rooms') {
        body = roomsBody(texts);
        const count = shownAreas().length;
        setText(mainButton, fill(count === 1 ? texts.rooms_take_one : texts.rooms_take, { count }));
        const roomTexts = { ...textsOf(roomsSetup.TEXTS, context.hass), ...pick(texts) };
        answer.update(problem ?? store.status, roomTexts, true);
        below = [answer.node];
      } else {
        body = viewers.nodes;
        setText(mainButton, texts.finish);
        answer.update(problem, pick(texts), false);
        below = [viewers.line, answer.node];
      }
      mainButton.setAttribute('aria-disabled', busy || store.saving ? 'true' : 'false');
      const buttons = [mainButton];
      if (builtBefore(number) !== null) {
        setText(backButton, texts.back);
        buttons.push(backButton);
      }
      if (step.optional) {
        setText(leaveButton, texts.leave_out);
        buttons.push(leaveButton);
      }
      setChildren(actions, buttons);
      setChildren(box, [title, intro, ...body, actions]);
      setText(hint, texts.saved_at_once);
      publish([ways, list, box, ...below, ...(index === 0 ? [hint] : [])]);
    }
    if (focusTitle) {
      const target = number === SUMMARY ? statusTitle : title;
      if (target.isConnected) {
        focusTitle = false;
        target.focus();
      }
    }
  }

  const pick = (texts) => ({ saving: texts.saving, saved: texts.saved, not_saved: texts.not_saved, no_answer: texts.no_answer });

  function update(next) {
    context = next;
    store.use(next);
    // Only an admin has these commands; the tab is not shown to anybody else.
    hidden = next.hass?.user?.is_admin === false;
    if (hidden) {
      render();
      return;
    }
    prepare(next);
    if (progress) {
      const number = openNumber(next.path);
      if (number !== shown) enter(number);
      if (ORDER[number - 1] === 'viewers') viewers.update(next);
    }
    render();
  }

  function stop() {
    stopped = true;
    store.stop();
    viewers.stop();
  }

  return result;
}
