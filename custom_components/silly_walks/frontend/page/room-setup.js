// The setup of a room from signals: `/silly_walks/today/<room id>/setup`, for
// admins only (ADR-0012). One row per signal: role and minutes, or remove it.
// Every change sends the whole list with `room/save` at once, one request at a
// time, the newest last; a failure puts back what was saved last. The rows stay
// the same elements over an overview message, so the focus is not lost and the
// list is not read again.
import { findRoom } from './room.js';
import { DEFAULT_PREFIX, roomHref } from './house.js';
import { createSignalSymbol, symbol } from './icons.js';
import { setChildren, setText, textsOf } from './texts.js';
import { createSignalList, SIGNALS_MAX } from './signal-list.js';
import { timeText } from './status.js';

export const COMMAND_ROOM = 'silly_walks/room';
export const COMMAND_SAVE = 'silly_walks/room/save';
export const COMMAND_PREVIEW = 'silly_walks/room/preview';
/** How long after the last change the trial is asked for. */
export const PREVIEW_DELAY_MS = 500;

/** The minutes a signal can be set to, in the order of the buttons (ADR-0012). */
export const MINUTE_STEPS = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 75, 90, 105, 120, 150, 180, 210, 240,
];

export const TEXTS = {
  en: {
    title: 'How do you know somebody is here?',
    back: 'Back',
    not_found: 'This room does not exist, or you may not see it.',
    now: 'Now: {state}',
    not_available: 'Not available',
    present: 'Somebody is there',
    holds: 'Only holds',
    role: 'Role',
    minutes: '{count} min',
    fewer: 'Fewer minutes',
    more: 'More minutes',
    remove: 'Remove',
    explain:
      'Somebody is there makes the room occupied. Only holds extends it, but never starts it (a light can be forgotten). The minutes say how long it goes on counting.',
    no_detector:
      'No detector here sees whether somebody is still there. So without a signal it says Unknown, never Empty.',
    drawn: 'The presence sensor decides here, these signals only hold.',
    none: 'Nothing is set for this room. It shows as No sensor.',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
    loading: 'Loading',
    trial: 'The last 24 hours like this',
    trial_present: 'somebody there',
    trial_empty: 'empty',
    trial_unknown: 'unknown',
    trial_now: 'now',
    trial_basis: 'Calculated with these settings from the history of Home Assistant.',
    trial_label: 'Last 24 hours: somebody there {present} h, empty {empty} h, unknown {unknown} h',
    trial_no_recorder: 'Without the recorder there is no trial.',
    trial_failed: 'The trial did not work.',
    trial_retry: 'Try again',
  },
  de: {
    title: 'Woran erkennt man, dass jemand da ist?',
    back: 'Zurück',
    not_found: 'Diesen Raum gibt es nicht, oder du darfst ihn nicht sehen.',
    now: 'Jetzt: {state}',
    not_available: 'Nicht verfügbar',
    present: 'Jemand da',
    holds: 'Hält nur',
    role: 'Rolle',
    minutes: '{count} Min.',
    fewer: 'Weniger Minuten',
    more: 'Mehr Minuten',
    remove: 'Entfernen',
    explain:
      'Jemand da macht den Raum belegt. Hält nur verlängert, macht ihn aber nie von selbst belegt (ein Licht kann vergessen gehen). Die Minuten sagen, wie lange es nachwirkt.',
    no_detector:
      'Hier sieht kein Melder, ob noch jemand da ist. Darum heisst es ohne Signal «Unbekannt» und nie «Leer».',
    drawn: 'Hier entscheidet der Präsenzsensor, diese Signale halten nur.',
    none: 'Für diesen Raum ist nichts eingetragen. Er erscheint als «Kein Sensor».',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
    loading: 'Wird geladen',
    trial: 'So wären die letzten 24 Stunden',
    trial_present: 'jemand da',
    trial_empty: 'leer',
    trial_unknown: 'unbekannt',
    trial_now: 'jetzt',
    trial_basis: 'Mit diesen Einstellungen gerechnet, aus dem Verlauf von Home Assistant.',
    trial_label: 'Letzte 24 Stunden: jemand da {present} Std., leer {empty} Std., unbekannt {unknown} Std.',
    trial_no_recorder: 'Ohne Recorder gibt es keine Probe.',
    trial_failed: 'Die Probe hat nicht geklappt.',
    trial_retry: 'Nochmal versuchen',
  },
};

const STATES = ['present', 'empty', 'unknown'];
const SEGMENT_STATE = { occupied: 'present', empty: 'empty', unknown: 'unknown' };

/**
 * The strip of an answer of `room/preview`: the segments with their share of
 * the window in percent, and the hours of each state. Null for an answer that
 * cannot be drawn.
 */
export function stripOf(answer) {
  const start = Number(answer?.start);
  const end = Number(answer?.end);
  if (!Array.isArray(answer?.segments) || !(end > start)) return null;
  const span = end - start;
  const hours = { present: 0, empty: 0, unknown: 0 };
  const segments = [];
  for (const one of answer.segments) {
    const state = SEGMENT_STATE[one?.state] ?? 'unknown';
    const low = Math.max(Number(one?.from), start);
    const high = Math.min(Number(one?.to), end);
    if (!(high > low)) continue;
    hours[state] += (high - low) / 3600;
    segments.push({ state, percent: ((high - low) / span) * 100 });
  }
  return { start, end, segments, hours };
}

function hoursText(value) {
  return String(Math.round(value * 10) / 10);
}

/** The next value of the steps below (`-1`) or above (`1`) `minutes`, or null. */
export function stepOf(minutes, direction, min = 0) {
  const found =
    direction < 0
      ? [...MINUTE_STEPS].reverse().find((step) => step < minutes && step >= min)
      : MINUTE_STEPS.find((step) => step > minutes);
  return found ?? null;
}

/** What the command takes: the whole list, without what only the page needs. */
export function toSave(signals) {
  return signals.map(({ entity_id, role, minutes }) => ({ entity_id, role, minutes }));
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

function nameOf(hass, entityId) {
  const name = hass?.states?.[entityId]?.attributes?.friendly_name;
  return typeof name === 'string' && name !== '' ? name : entityId;
}

function stateOf(hass, entityId, texts) {
  const state = hass?.states?.[entityId];
  if (!state) return texts.not_available;
  if (typeof hass.formatEntityState === 'function') return hass.formatEntityState(state);
  return String(state.state);
}

let counter = 0;

function createRow(onChange, onRemove) {
  counter += 1;
  const group = `role-${counter}`;
  const node = element('div', 'row signal');
  node.tabIndex = -1;
  const lead = element('span');
  lead.setAttribute('aria-hidden', 'true');
  const kind = createSignalSymbol();
  lead.appendChild(kind.node);
  const text = element('div', 'text');
  const name = element('strong');
  const now = element('span', 'small');
  text.append(name, now);

  const controls = element('div', 'actions');
  const choice = element('div', 'choice');
  choice.setAttribute('role', 'radiogroup');
  const inputs = {};
  const labels = {};
  const words = {};
  for (const role of ['present', 'holds']) {
    const label = element('label');
    const input = element('input');
    input.type = 'radio';
    input.name = group;
    input.value = role;
    input.addEventListener('change', () => {
      if (input.checked) onChange({ role });
    });
    const word = element('span');
    label.append(input, word);
    choice.appendChild(label);
    inputs[role] = input;
    labels[role] = label;
    words[role] = word;
  }

  const stepper = element('div', 'stepper');
  const less = element('button', 'button round-only');
  less.type = 'button';
  less.textContent = '−';
  const value = element('span', 'value');
  value.setAttribute('aria-live', 'polite');
  const more = element('button', 'button round-only');
  more.type = 'button';
  more.textContent = '+';
  stepper.append(less, value, more);
  const remove = element('button', 'button');
  remove.type = 'button';
  controls.append(choice, stepper, remove);
  node.append(lead, text, controls);

  let current = null;
  less.addEventListener('click', () => {
    if (less.getAttribute('aria-disabled') === 'true' || !current) return;
    onChange({ minutes: stepOf(current.minutes, -1, current.min_minutes) });
  });
  more.addEventListener('click', () => {
    if (more.getAttribute('aria-disabled') === 'true' || !current) return;
    onChange({ minutes: stepOf(current.minutes, 1) });
  });
  remove.addEventListener('click', () => onRemove());

  function disable(button, off) {
    const value = off ? 'true' : 'false';
    if (button.getAttribute('aria-disabled') !== value) button.setAttribute('aria-disabled', value);
  }

  return {
    node,
    remove,
    update(signal, hass, drawn) {
      current = signal;
      const texts = textsOf(TEXTS, hass);
      kind.set(signal);
      setText(name, nameOf(hass, signal.entity_id));
      setText(now, texts.now.replace('{state}', stateOf(hass, signal.entity_id, texts)));
      setText(words.present, texts.present);
      setText(words.holds, texts.holds);
      choice.setAttribute('aria-label', texts.role);
      if (choice.hidden !== drawn) choice.hidden = drawn;
      inputs.present.checked = signal.role === 'present';
      inputs.holds.checked = signal.role === 'holds';
      setText(value, texts.minutes.replace('{count}', String(signal.minutes)));
      less.setAttribute('aria-label', texts.fewer);
      more.setAttribute('aria-label', texts.more);
      disable(less, stepOf(signal.minutes, -1, signal.min_minutes) === null);
      disable(more, stepOf(signal.minutes, 1) === null);
      setText(remove, texts.remove);
    },
  };
}

/**
 * The setup page of the room `id`. Same interface as the page of a room:
 * `nodes`, `heading`, `back`, `update(context)`, `stop()`.
 *
 * `options` let a caller that is not the page of a room use it:
 * - `area`: the area's id; `id` is then no room, and no overview is asked.
 * - `info(context)`: with `area`, `{ name }` of the area, null when there is
 *   none, undefined while that is not known yet.
 * - `backHref(context)`: where the way back leads (default: the room's page).
 * - `onNodes()`: called when `nodes` change.
 * - `around`: `{ before, after, update(context, area), stop() }`, nodes that
 *   stand above and below the boxes, made by the caller.
 */
export function create(id, options = {}) {
  const around = options.around ?? null;
  const areaOf = (context) => options.area ?? findRoom(context.overview, id)?.area ?? null;
  const back = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  back.append(arrow, heading);

  const box = element('section', 'box two-thirds');
  const title = element('h3');
  title.tabIndex = -1;
  const list = element('div');
  const empty = element('p');
  const drawnNote = element('p', 'small');
  const detectorNote = element('p', 'small');
  const explain = element('p', 'small');
  const line = element('p', 'answer');
  line.setAttribute('role', 'status');
  const mark = element('span');
  const lineText = element('span');
  const trialBox = element('section', 'box third');
  const trialTitle = element('h3');
  const trialBar = element('div', 'bar trial-bar');
  trialBar.setAttribute('role', 'img');
  const trialTimes = element('div', 'trial-times small');
  const trialLegend = element('div', 'legend');
  const legendWords = {};
  for (const state of STATES) {
    const word = element('span');
    const swatch = element('i', `trial-${state}`);
    const text = document.createTextNode('');
    word.append(swatch, text);
    legendWords[state] = text;
    trialLegend.appendChild(word);
  }
  const trialBasis = element('p', 'small');
  const trialError = element('p', 'answer problem');
  trialError.setAttribute('role', 'status');
  const trialRetry = element('button', 'button');
  trialRetry.type = 'button';
  trialRetry.addEventListener('click', () => askTrial());
  trialBox.append(trialTitle, trialBar, trialTimes, trialLegend, trialBasis, trialError, trialRetry);
  const picker = createSignalList({ onPick: (candidate) => addSignal(candidate) });
  box.append(title, list, picker.button, picker.box, empty, drawnNote, detectorNote, explain, line);

  const missing = element('div', 'box wide');
  const missingText = element('p');
  missing.appendChild(missingText);
  const waiting = element('div', 'box wide');
  const waitingText = element('p');
  waiting.appendChild(waitingText);

  // What the page shows changes when an answer comes, after the host has set the nodes.
  // The boxes are direct children of the tab's .content, so the width rules of
  // the shared design reach them; the part sets them itself when an answer comes.
  const result = { nodes: [back], heading, back: arrow, update, stop };
  function show(boxes, whole = false) {
    // The caller's boxes belong to a room that exists, not to the notes that it does not.
    result.nodes = whole ? [back, ...(around?.before ?? []), ...boxes, ...(around?.after ?? [])] : [back, ...boxes];
    options.onNodes?.();
    if (back.parentNode) setChildren(back.parentNode, result.nodes);
  }
  let context = null;
  let stopped = false;
  let asked = null;
  /** `{ drawn, signals }` as shown, and as Home Assistant has it. */
  let data = null;
  let confirmed = [];
  let status = null;
  let markKind = null;
  let saving = false;
  let dirty = false;
  /** The newest answer of the trial: `{ strip }` or `{ error }`, or null. */
  let trial = null;
  let trialAsked = 0;
  let trialTimer = null;
  const rows = new Map();

  async function load(area) {
    try {
      const found = await context.hass.callWS({ type: COMMAND_ROOM, area_id: area });
      if (stopped) return;
      data = {
        drawn: found?.drawn === true,
        signals: (found?.signals ?? []).map((one) => ({ ...one })),
        candidates: Array.isArray(found?.candidates) ? found.candidates : [],
      };
      confirmed = data.signals.map((one) => ({ ...one }));
    } catch (error) {
      if (stopped) return;
      data = { drawn: false, signals: [], candidates: [] };
      status = { kind: 'error', reason: reasonOf(error) };
    }
    render();
    askTrial();
  }

  function wantsTrial() {
    return Boolean(data) && !data.drawn && data.signals.length > 0;
  }

  /** Ask now; an answer that is not the newest one is dropped. */
  async function askTrial() {
    clearTimeout(trialTimer);
    trialTimer = null;
    trialAsked += 1;
    const mine = trialAsked;
    const area = context ? areaOf(context) : null;
    if (!area || !wantsTrial()) {
      trial = null;
      render();
      return;
    }
    let next;
    try {
      const answer = await context.hass.callWS({
        type: COMMAND_PREVIEW,
        area_id: area,
        signals: toSave(data.signals),
      });
      const strip = stripOf(answer);
      next = strip ? { strip } : { error: { code: null } };
    } catch (error) {
      next = { error: { code: error?.code ?? null } };
    }
    if (stopped || mine !== trialAsked) return;
    trial = next;
    render();
  }

  /** After a change: wait for the next one; the old strip stays meanwhile. */
  function scheduleTrial() {
    clearTimeout(trialTimer);
    trialTimer = setTimeout(askTrial, PREVIEW_DELAY_MS);
  }

  function renderTrial(texts, hass) {
    setText(trialTitle, texts.trial);
    const strip = trial.strip;
    const noRecorder = trial.error?.code === 'no_recorder';
    for (const node of [trialBar, trialTimes, trialLegend, trialBasis]) node.hidden = !strip;
    trialError.hidden = Boolean(strip);
    trialRetry.hidden = Boolean(strip) || noRecorder;
    setText(trialRetry, texts.trial_retry);
    if (!strip) {
      setText(trialError, noRecorder ? texts.trial_no_recorder : texts.trial_failed);
      return;
    }
    setChildren(
      trialBar,
      strip.segments.map((one) => {
        const piece = element('i', `trial-${one.state}`);
        piece.style.width = `${one.percent}%`;
        return piece;
      }),
    );
    trialBar.setAttribute(
      'aria-label',
      texts.trial_label
        .replace('{present}', hoursText(strip.hours.present))
        .replace('{empty}', hoursText(strip.hours.empty))
        .replace('{unknown}', hoursText(strip.hours.unknown)),
    );
    const marks = [0, 6, 12, 18].map((hour) => timeText((strip.start + hour * 3600) * 1000, hass));
    marks.push(texts.trial_now);
    setChildren(
      trialTimes,
      marks.map((text) => {
        const span = element('span');
        span.textContent = text;
        return span;
      }),
    );
    for (const state of STATES) legendWords[state].textContent = texts[`trial_${state}`];
    setText(trialBasis, texts.trial_basis);
  }

  async function flush(area) {
    if (saving) {
      dirty = true;
      return;
    }
    saving = true;
    do {
      dirty = false;
      const sent = data.signals.map((one) => ({ ...one }));
      status = { kind: 'saving' };
      render();
      try {
        await context.hass.callWS({ type: COMMAND_SAVE, area_id: area, signals: toSave(sent) });
        confirmed = sent;
        status = { kind: 'saved' };
      } catch (error) {
        data.signals = confirmed.map((one) => ({ ...one }));
        dirty = false;
        status = { kind: 'error', reason: reasonOf(error) };
        scheduleTrial();
      }
      if (stopped) return;
    } while (dirty);
    saving = false;
    render();
  }

  function change(area, entityId, patch) {
    if (!data) return;
    data.signals = data.signals.map((one) => (one.entity_id === entityId ? { ...one, ...patch } : one));
    // Shown at once, so the next press goes on from this value.
    render();
    scheduleTrial();
    flush(area);
  }

  function removeSignal(area, entityId) {
    if (!data) return;
    data.signals = data.signals.filter((one) => one.entity_id !== entityId);
    render();
    // The row that had the focus is gone: it goes to the title.
    title.focus();
    scheduleTrial();
    flush(area);
  }

  function addSignal(candidate) {
    if (!data || !context || data.signals.some((one) => one.entity_id === candidate.entity_id)) return;
    const area = areaOf(context);
    if (!area || data.signals.length >= SIGNALS_MAX) return;
    const { entity_id, role, minutes, min_minutes, detector, domain, device_class } = candidate;
    data.signals = [...data.signals, { entity_id, role, minutes, min_minutes, detector, domain, device_class }];
    render();
    // The focus goes to the new row.
    rows.get(entity_id)?.node.focus();
    scheduleTrial();
    flush(area);
  }

  function message(texts) {
    if (!status) return '';
    if (status.kind === 'saving') return texts.saving;
    if (status.kind === 'saved') return texts.saved;
    return [texts.not_saved, status.reason || texts.no_answer].join(' ');
  }

  function render() {
    if (!context || stopped) return;
    const { hass } = context;
    const texts = textsOf(TEXTS, hass);
    arrow.setAttribute('href', options.backHref?.(context) ?? roomHref(context.prefix || DEFAULT_PREFIX, id));
    arrow.setAttribute('aria-label', texts.back);
    let name;
    let area;
    if (options.area) {
      const info = options.info?.(context);
      if (info === undefined) {
        setText(waitingText, texts.loading);
        show([waiting]);
        setText(heading, '');
        return;
      }
      area = info === null ? null : options.area;
      name = info?.name ?? '';
    } else {
      const found = findRoom(context.overview, id);
      area = found?.card ? found.area : null;
      name = found?.card?.name ?? '';
    }
    if (!area) {
      setText(missingText, texts.not_found);
      show([missing]);
      setText(heading, '');
      return;
    }
    setText(heading, name);
    if (!data) {
      setText(waitingText, texts.loading);
      show([waiting]);
      return;
    }
    // No box for a drawn room, for no signals, or before the first answer.
    const showTrial = wantsTrial() && trial !== null;
    show(showTrial ? [box, trialBox] : [box], true);
    setText(title, texts.title);
    const signals = data.signals;
    const seen = new Set();
    for (const signal of signals) {
      seen.add(signal.entity_id);
      if (!rows.has(signal.entity_id)) {
        const entityId = signal.entity_id;
        rows.set(
          entityId,
          createRow(
            (patch) => change(area, entityId, patch),
            () => removeSignal(area, entityId),
          ),
        );
      }
      rows.get(signal.entity_id).update(signal, hass, data.drawn);
    }
    for (const key of [...rows.keys()]) if (!seen.has(key)) rows.delete(key);
    setChildren(list, signals.map((signal) => rows.get(signal.entity_id).node));
    list.hidden = signals.length === 0;
    picker.update({
      hass,
      candidates: data.candidates,
      taken: signals.map((one) => one.entity_id),
    });

    setText(empty, texts.none);
    empty.hidden = signals.length !== 0;
    setText(drawnNote, texts.drawn);
    drawnNote.hidden = !data.drawn || signals.length === 0;
    setText(detectorNote, texts.no_detector);
    detectorNote.hidden = data.drawn || signals.length === 0 || signals.some((one) => one.detector === true);
    setText(explain, texts.explain);
    explain.hidden = data.drawn || signals.length === 0;

    if (showTrial) renderTrial(texts, hass);

    const text = message(texts);
    const icon = status?.kind === 'saved' ? 'check' : status?.kind === 'error' ? 'problem' : null;
    if (icon !== markKind) {
      markKind = icon;
      setChildren(mark, icon ? [symbol(icon)] : []);
    }
    setText(lineText, text);
    setChildren(line, text ? [mark, lineText] : []);
    const lineClass = status?.kind === 'error' ? 'answer problem' : 'answer';
    if (line.className !== lineClass) line.className = lineClass;
  }

  function update(next) {
    context = next;
    const area = areaOf(next);
    around?.update(next, area);
    // Read the list once per area, not on every overview message.
    if (area && asked !== area) {
      asked = area;
      data = null;
      status = null;
      trial = null;
      trialAsked += 1;
      clearTimeout(trialTimer);
      load(area);
    }
    render();
  }

  function stop() {
    stopped = true;
    clearTimeout(trialTimer);
    around?.stop();
  }

  return result;
}
