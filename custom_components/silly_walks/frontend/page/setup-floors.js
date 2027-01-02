// Setup > "Floors and plan", admins only (ADR-0012, ADR-0015): the list of floors
// and the page of one floor: shown or not, its picture, its sensors and places.
// The switch saves at once with `areas/save` through the store of
// `setup-rooms.js`; the nodes stay where they are, so the focus stays.
import { DEFAULT_PREFIX, createRound, floorName, hasPlan, sinceText } from './house.js';
import { symbol } from './icons.js';
import { AREAS_PATH, createAnswer, createStore } from './setup-rooms.js';
import { pictureState, TEXTS as PICTURE_TEXTS } from './setup-picture.js';
import { setChildren, setText, textsOf } from './texts.js';

/** The integration's page, where floors, rooms and sensors are set up. */
export const FORMS_PATH = '/config/integrations/integration/silly_walks';

export const TEXTS = {
  en: {
    floors: 'Floors and plan',
    back: 'Back',
    not_shown: 'Not shown',
    plan_day_night: 'Plan, picture for day and night',
    plan_day: 'Plan, picture for the day',
    plan_none: 'Plan, no picture',
    plan_unfitted: 'Plan, picture not fitted yet',
    no_plan: 'No plan',
    add_floor: 'Add a floor with sensors in Home Assistant',
    name: 'Name',
    plan_always: 'A floor with a plan is always shown.',
    picture: 'Picture of the floor',
    show_floor: 'Show floor',
    no_level: '{name} has no level, so it stands after the others.',
    set_level: 'Set the level',
    sensors: 'Sensors',
    places: 'Places',
    answers: 'Answers',
    silent: 'Silent since {time}',
    no_sensor: 'No sensor yet.',
    no_place: 'No place yet.',
    change_all: 'Change name, sensors and places in Home Assistant',
    change_name: 'Change the name in Home Assistant',
    not_found: 'This floor does not exist, or you may not see it.',
    loading: 'Loading',
    saving: 'Saving',
    saved: 'Saved',
    not_saved: 'Not saved.',
    no_answer: 'Home Assistant does not answer.',
  },
  de: {
    floors: 'Stockwerke und Plan',
    back: 'Zurück',
    not_shown: 'Nicht angezeigt',
    plan_day_night: 'Plan, Bild für Tag und Nacht',
    plan_day: 'Plan, Bild für den Tag',
    plan_none: 'Plan, kein Bild',
    plan_unfitted: 'Plan, Bild noch nicht angepasst',
    no_plan: 'Ohne Plan',
    add_floor: 'Stockwerk mit Sensoren in Home Assistant hinzufügen',
    name: 'Name',
    plan_always: 'Ein Stockwerk mit Plan wird immer gezeigt.',
    picture: 'Bild des Stockwerks',
    show_floor: 'Stockwerk zeigen',
    no_level: '{name} hat keine Ebene und steht darum nach den anderen.',
    set_level: 'Ebene eintragen',
    sensors: 'Sensoren',
    places: 'Orte',
    answers: 'Meldet sich',
    silent: 'Still seit {time}',
    no_sensor: 'Noch kein Sensor.',
    no_place: 'Noch kein Ort.',
    change_all: 'Name, Sensoren und Orte in Home Assistant ändern',
    change_name: 'Name in Home Assistant ändern',
    not_found: 'Dieses Stockwerk gibt es nicht, oder du darfst es nicht sehen.',
    loading: 'Lädt',
    saving: 'Speichert',
    saved: 'Gespeichert',
    not_saved: 'Nicht gespeichert.',
    no_answer: 'Home Assistant antwortet nicht.',
  },
};

const PLAN_LINE = { day_night: 'plan_day_night', day: 'plan_day', none: 'plan_none', unfitted: 'plan_unfitted' };

/** The second line of a floor in the list, from `floor.plan` and `floor.picture`. */
export function floorLine(floor, texts) {
  if (!hasPlan(floor)) return texts.no_plan;
  return texts[PLAN_LINE[pictureState(floor.picture)]];
}

/** The id Home Assistant knows a floor by: the element of a floor without a plan is `floor_<id>`. */
export const registryId = (floor) => (hasPlan(floor) ? null : String(floor.id).replace(/^floor_/, ''));

function element(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function createLink(className, href) {
  const link = element('a', className);
  link.setAttribute('href', href);
  return link;
}

function createArrow() {
  const arrow = element('span', 'arrow');
  arrow.appendChild(symbol('arrow'));
  return arrow;
}

/** A row that leads on: `{ link, name, detail, round, icon }`. */
function createRow() {
  const link = element('a', 'row');
  const text = element('span', 'text');
  const name = element('strong');
  const detail = element('span', 'small');
  text.append(name, detail);
  link.append(text, createArrow());
  return { link, name, detail, round: null, icon: undefined };
}

function setRound(row, icon) {
  if (row.round && row.icon === icon) return;
  row.icon = icon;
  const round = createRound({ icon });
  if (row.round) row.link.replaceChild(round.node, row.round);
  else row.link.prepend(round.node);
  row.round = round.node;
}

function setHref(node, href) {
  if (node.getAttribute('href') !== href) node.setAttribute('href', href);
}

/** A row that leads nowhere, with a status mark: `{ node, name, detail, mark, kind }`. */
function createStatusRow() {
  const node = element('div', 'row');
  const round = element('span', 'round');
  const mark = element('span', 'mark little');
  round.appendChild(mark);
  const text = element('span', 'text');
  const name = element('strong');
  const detail = element('span', 'small');
  text.append(name, detail);
  node.append(round, text);
  return { node, name, detail, mark, kind: null };
}

function toggled(set, id, on) {
  if (on) set.add(id);
  else set.delete(id);
}

/** The page of Setup > floors and of one floor. Same interface as a tab: `nodes`, `update`, `stop`. */
export function create(onNodes = () => {}) {
  const store = createStore();
  const head = element('div', 'wide way-back');
  const arrow = element('a', 'button round-only');
  arrow.appendChild(symbol('back'));
  const heading = element('h2');
  heading.tabIndex = -1;
  head.append(arrow, heading);

  // The list
  const listBox = element('section', 'box wide');
  const hiddenTitle = element('h3');
  const addLink = createLink('button plain', FORMS_PATH);
  const listRows = new Map();

  // One floor
  const nameBox = element('section', 'box wide');
  const nameRow = element('div', 'row');
  const nameText = element('span', 'text');
  const nameTitle = element('strong');
  const nameNote = element('span', 'small');
  nameText.append(nameTitle, nameNote);
  const nameValue = element('span', 'value');
  nameRow.append(nameText, nameValue);
  const pictureRow = createRow();
  const showRow = element('label', 'row toggle');
  const showText = element('span', 'text');
  const showTitle = element('strong');
  showText.appendChild(showTitle);
  const show = element('input', 'switch');
  show.type = 'checkbox';
  show.setAttribute('role', 'switch');
  showRow.append(showText, show);
  const levelNote = element('p', 'small');
  const levelText = element('span');
  const levelLink = createLink('text-link', AREAS_PATH);
  levelNote.append(levelText, document.createTextNode(' '), levelLink);
  const answer = createAnswer('answer wide');
  const sensorsBox = element('section', 'box wide');
  const sensorsTitle = element('h3');
  const sensorsEmpty = element('p', 'empty');
  const placesBox = element('section', 'box wide');
  const placesTitle = element('h3');
  const placesEmpty = element('p', 'empty');
  const sensorRows = new Map();
  const placeRows = new Map();
  const changeLink = createLink('button plain', FORMS_PATH);
  const lostText = element('p', 'small');

  let context = null;
  let hidden = false;
  let floorKey = null;
  let shown;
  let focusRow = null;
  let body = [];
  const result = { nodes: [], stop, update };
  function publish() {
    result.nodes = hidden ? [] : [head, ...body];
    onNodes();
  }

  show.addEventListener('change', () => {
    const id = currentRegistryId();
    if (id) store.save((next) => toggled(next.floors, id, !show.checked));
    else render();
  });
  store.listen(render);

  function floorsOf() {
    return (context?.overview?.floors ?? []).filter((one) => !one.group);
  }

  /** What the page says about the key: the overview's element, or a hidden floor of Home Assistant. */
  function lookup(key) {
    const found = floorsOf().find((one) => one.id === key);
    if (found) return { floor: found, registry: registryId(found), name: found.name };
    const off = (store.data?.floors ?? []).find((one) => one.hidden && `floor_${one.id}` === key);
    if (off) return { floor: null, registry: off.id, name: off.name };
    return null;
  }

  function currentRegistryId() {
    return floorKey === null ? null : (lookup(floorKey)?.registry ?? null);
  }

  function listRow(key, name, icon, line, prefix, dim) {
    if (!listRows.has(key)) listRows.set(key, createRow());
    const row = listRows.get(key);
    setRound(row, icon);
    setHref(row.link, `${prefix}/setup/floors/${encodeURIComponent(key)}`);
    setText(row.name, name);
    setText(row.detail, line);
    const opacity = dim ? '0.6' : '';
    if (row.link.style.opacity !== opacity) row.link.style.opacity = opacity;
    return row.link;
  }

  function renderList(texts, prefix) {
    const shownRows = floorsOf().map((one) => listRow(one.id, floorName(one, context.hass), one.icon ?? null, floorLine(one, texts), prefix, false));
    const off = (store.data?.floors ?? []).filter((one) => one.hidden);
    const dimmed = off.map((one) => listRow(`floor_${one.id}`, one.name, null, floorLine({ plan: false }, texts), prefix, true));
    const known = new Set([...floorsOf().map((one) => one.id), ...off.map((one) => `floor_${one.id}`)]);
    for (const key of [...listRows.keys()]) if (!known.has(key)) listRows.delete(key);
    const children = [...shownRows];
    if (dimmed.length > 0) {
      setText(hiddenTitle, texts.not_shown);
      children.push(hiddenTitle, ...dimmed);
    }
    setChildren(listBox, children);
    setText(addLink, texts.add_floor);
    setHref(addLink, FORMS_PATH);
    body = [listBox, addLink];
  }

  function fillStatus(cache, items, key, build) {
    const seen = new Set();
    const nodes = [];
    for (const item of items) {
      seen.add(item.id);
      if (!cache.has(item.id)) cache.set(item.id, createStatusRow());
      const row = cache.get(item.id);
      build(row, item);
      nodes.push(row.node);
    }
    for (const id of [...cache.keys()]) if (!seen.has(id)) cache.delete(id);
    return nodes;
  }

  function renderFloor(texts, prefix) {
    const found = lookup(floorKey);
    if (!context.overview) {
      setText(lostText, texts.loading);
      body = [lostText];
      return;
    }
    if (!found) {
      // A hidden floor appears once the areas are known; before that, say nothing final.
      setText(lostText, store.data || store.failed ? texts.not_found : texts.loading);
      body = [lostText];
      return;
    }
    const { floor, name } = found;
    const plan = floor !== null && hasPlan(floor);
    setText(heading, name);
    setText(nameTitle, texts.name);
    setText(nameValue, name);
    const nameChildren = [nameRow];
    setText(nameNote, plan ? texts.plan_always : '');
    nameNote.hidden = !plan;
    if (plan) {
      setRound(pictureRow, 'plan');
      setHref(pictureRow.link, `${prefix}/setup/picture/${encodeURIComponent(floor.id)}`);
      const pictureTexts = textsOf(PICTURE_TEXTS, context.hass);
      setText(pictureRow.name, texts.picture);
      setText(pictureRow.detail, `${floor.name} · ${pictureTexts[pictureState(floor.picture)]}`);
      nameChildren.push(pictureRow.link);
    } else {
      setText(showTitle, texts.show_floor);
      show.checked = !store.working.floors.has(found.registry);
      nameChildren.push(showRow);
      if (floor && floor.level === null) {
        setText(levelText, texts.no_level.replace('{name}', name));
        setText(levelLink, texts.set_level);
        nameChildren.push(levelNote);
      }
    }
    setChildren(nameBox, nameChildren);
    body = [nameBox];
    if (!plan) answer.update(store.status, texts, false);
    else answer.update(null, texts, false);
    body.push(answer.node);
    if (plan) {
      setText(sensorsTitle, texts.sensors);
      const sensors = fillStatus(sensorRows, floor.sensors ?? [], 'id', (row, sensor) => {
        const silent = sensor.offline_since !== null && sensor.offline_since !== undefined;
        setText(row.name, sensor.name ?? sensor.id);
        setText(row.detail, silent ? texts.silent.replace('{time}', sinceText(sensor.offline_since, context.hass)) : texts.answers);
        const kind = silent ? 'notice' : 'ok';
        if (row.kind !== kind) {
          row.kind = kind;
          row.mark.className = `mark little ${kind}`;
          setChildren(row.mark, [symbol(kind === 'ok' ? 'check' : 'notice')]);
        }
      });
      setText(sensorsEmpty, texts.no_sensor);
      setChildren(sensorsBox, [sensorsTitle, ...(sensors.length ? sensors : [sensorsEmpty])]);
      setText(placesTitle, texts.places);
      const places = (floor.places ?? []).map((place) => place);
      const placeNodes = places.map((place) => {
        if (!placeRows.has(place.id)) {
          const node = element('div', 'row');
          const text = element('span', 'text');
          const strong = element('strong');
          text.appendChild(strong);
          node.appendChild(text);
          placeRows.set(place.id, { node, strong });
        }
        const row = placeRows.get(place.id);
        setText(row.strong, place.name);
        return row.node;
      });
      const known = new Set(places.map((place) => place.id));
      for (const id of [...placeRows.keys()]) if (!known.has(id)) placeRows.delete(id);
      setText(placesEmpty, texts.no_place);
      setChildren(placesBox, [placesTitle, ...(placeNodes.length ? placeNodes : [placesEmpty])]);
      body.push(sensorsBox, placesBox);
    }
    setText(changeLink, plan ? texts.change_all : texts.change_name);
    setHref(changeLink, plan ? FORMS_PATH : AREAS_PATH);
    body.push(changeLink);
  }

  function render() {
    if (!context) return;
    const texts = textsOf(TEXTS, context.hass);
    const prefix = context.prefix || DEFAULT_PREFIX;
    if (floorKey === null) {
      setText(heading, texts.floors);
      setHref(arrow, `${prefix}/setup`);
      renderList(texts, prefix);
    } else {
      if (!lookup(floorKey)) setText(heading, texts.floors);
      setHref(arrow, `${prefix}/setup/floors`);
      renderFloor(texts, prefix);
    }
    arrow.setAttribute('aria-label', texts.back);
    publish();
    if (focusRow !== null && listRows.get(focusRow)) {
      listRows.get(focusRow).link.focus();
      focusRow = null;
    }
  }

  function keyOf(path) {
    // The old address /setup/areas shows the list.
    if (path?.[0] !== 'floors' || path[1] === undefined) return null;
    try {
      return decodeURIComponent(path[1]);
    } catch {
      return path[1];
    }
  }

  function update(next) {
    context = next;
    store.use(next);
    if (next.hass?.user?.is_admin === false) {
      hidden = true;
      publish();
      return;
    }
    hidden = false;
    const key = keyOf(next.path);
    if (shown === undefined) store.load();
    if (key !== shown) {
      const before = shown;
      store.clearStatus();
      floorKey = key;
      shown = key;
      // Home Assistant may have changed while the page was open.
      if (before !== undefined) store.load();
      if (key === null && before) focusRow = before;
      render();
      if (key !== null && before !== undefined) heading.focus();
      return;
    }
    render();
  }

  function stop() {
    store.stop();
  }

  return result;
}
