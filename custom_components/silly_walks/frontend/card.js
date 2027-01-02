import { CARD_VERSION } from './version.js';
import { format, languageOf, textsFor } from './texts.js';
import {
  boxesPath, boxToSvg, dotPosition, FAN_M, fanPath, fontSizeFor, heldRadius, MIN_WIDTH_PX,
  outlinePath, placeShape, roomOutline, round, sensorTransform, toSvg, viewBoxFor,
} from './geometry.js';
import { estimateWidth, labelLayout } from './names.js';
import { roomLayout, roomOfDevice } from './rooms.js';
import {
  ariaText, floorUnknown, heldPlaces, isOccupied, isRoomOccupied, isRoomUnknown, isUnknown,
  trackPeople,
} from './state.js';
import {
  blueRamp, boundsRect, CELL_M, cellBounds, coverageAriaText, coverageBlocks, coverageByRoom,
  coveragePercent, coveragePixels, durationText, heatAriaText, heatIsEmpty, heatMapPixels,
  heatSummary, isDarkTheme, movedText, ORANGE, rampGradient, rgb, roomHeat, sinceText, STAY_MIN_S,
} from './heat.js';
import { hatchPattern, label, setRect, svg, titled } from './svg.js';
import {
  EDITOR_TAG, HEAT_COMMAND, LIVE_COMMAND, PICTURE_COMMAND, validateConfig, VIEWS,
} from './config.js';
import { pictureToShow } from './picture.js';
import { FADE_MS, STYLE } from './style.js';

/** Wait after `gone` or an error before subscribing again. */
export const RETRY_MS = 5000;

/** How often an open heat map or coverage view asks again. */
export const HEAT_REFRESH_MS = 5 * 60 * 1000;

/** The signed address of a picture lasts a day; ask again well before. */
export const PICTURE_REFRESH_MS = 12 * 60 * 60 * 1000;

/** The smallest place to tap a sensor in the coverage view, on every screen. */
export const TAP_PX = 44;

/** A measured scale this much off the one drawn with draws the plan again. */
export const RESCALE = 0.02;

// --- The element ----------------------------------------------------------

export const Base = globalThis.HTMLElement ?? class {};

export class SillyWalksCard extends Base {
  static getStubConfig() {
    return { floor: '' };
  }

  /**
   * Our own form around Home Assistant's `<ha-form>`: unlike `getConfigForm`
   * it gets `hass`, so the room field can follow the chosen floor.
   */
  static getConfigElement() {
    return document.createElement(EDITOR_TAG);
  }

  constructor() {
    super();
    this._connected = false;
    this._sub = null;
    this._retry = null;
    this._layout = null;
    this._state = null;
    this._people = new Map();
    this._dots = new Map();
    this._status = '';
    this._view = 'live';
    this._heat = null;
    this._heatStatus = '';
    this._heatTimer = null;
    this._heatToken = 0;
    this._heatAria = '';
    // The last message of silly_walks/picture, and the addresses that failed to load.
    this._picture = null;
    this._pictureSub = null;
    this._pictureTimer = null;
    this._pictureFailed = new Set();
    this._layers = { stay: true, walk: true };
    this._sensor = null;
    // The layout drawn: the floor's, or one room's (roomLayout).
    this._shown = null;
    this._roomKey = '';
    // Pixels per metre of the plan on the screen, measured; null before.
    this._scale = null;
    // The view box and scale the plan was drawn with.
    this._drawn = null;
    this._resize = null;
    this._frame = null;
    this._rescaling = false;
    // Swapped in tests; Date.now follows vitest's fake timers anyway.
    this._now = () => Date.now();
  }

  setConfig(config) {
    const next = validateConfig(config);
    const changed = this._config?.floor !== next.floor;
    // The editor calls setConfig on every key; only a new `view` moves the
    // user away from the view they chose with the buttons.
    const viewChanged = !this._config || this._config.view !== next.view;
    // A chosen sensor may not be in the other room.
    if ((this._config?.room || null) !== (next.room || null)) this._sensor = null;
    this._config = next;
    if (changed) {
      this._stop();
      this._stopHeat();
      this._layout = null;
      this._state = null;
      this._people = new Map();
      this._status = '';
      this._heat = null;
      this._heatStatus = '';
      this._sensor = null;
      this._picture = null;
      this._pictureFailed = new Set();
    }
    if (viewChanged) this._view = next.view ?? 'live';
    this._render();
    this._start();
    this._syncHeat();
  }

  // Home Assistant sets `hass` on every state change anywhere, and nothing
  // here depends on a state: render once, and again only when the user's
  // language, the card's room device or light and dark theme change; the
  // subscription does the rest.
  set hass(hass) {
    const first = !this._hass;
    const language = languageOf(hass);
    const relabel =
      !first &&
      (language !== languageOf(this._hass) ||
        this._roomKeyOf(hass) !== this._roomKey ||
        isDarkTheme(hass) !== isDarkTheme(this._hass));
    this._hass = hass;
    if (first) {
      this._render();
      this._start();
      this._syncHeat();
    } else if (relabel) {
      this._render();
    }
  }

  /** What the card's room option resolves to, or null without the option. */
  _room(hass = this._hass) {
    if (!this._config?.room) return null;
    return roomOfDevice(hass, this._config.room, this._config.floor);
  }

  _roomKeyOf(hass) {
    const room = this._room(hass);
    return room ? `${room.id ?? ''}|${room.problem ?? ''}` : '';
  }

  get hass() {
    return this._hass;
  }

  connectedCallback() {
    this._connected = true;
    this._observe();
    this._start();
    this._syncHeat();
  }

  disconnectedCallback() {
    this._connected = false;
    this._resize?.disconnect();
    this._resize = null;
    if (this._frame !== null) globalThis.cancelAnimationFrame?.(this._frame);
    this._frame = null;
    this._stop();
    this._stopHeat();
  }

  // --- The plan's size on the screen --------------------------------------
  // Names are FONT_PX on every screen: the plan is drawn for the scale it is
  // shown at, measured after every drawing and when the card's size changes.

  /** Watches the card's body once it is connected and built. */
  _observe() {
    if (!this._connected || !this._body || this._resize) return;
    if (typeof globalThis.ResizeObserver !== 'function') return;
    this._resize = new ResizeObserver(() => this._measureLater());
    this._resize.observe(this._body);
  }

  // Drawing inside the observer's callback would change what it observes
  // and gives "ResizeObserver loop" errors: measure in the next frame.
  _measureLater() {
    if (this._frame !== null || typeof globalThis.requestAnimationFrame !== 'function') return;
    this._frame = requestAnimationFrame(() => {
      this._frame = null;
      this._measure();
    });
  }

  /** Draws the plan again when it is shown at another scale than drawn with. */
  _measure() {
    if (!this._connected || !this._svg || !this._drawn || this._rescaling) return;
    const { width, height } = this._svg.getBoundingClientRect();
    // Not visible, or no layout engine (a test DOM): nothing to go by.
    if (!(width > 0 && height > 0)) return;
    const { view, scale } = this._drawn;
    // The plan keeps its proportions inside the element.
    const shown = Math.min(width / view.width, height / view.height);
    if (Math.abs(shown / scale - 1) <= RESCALE) return;
    this._scale = shown;
    // Once: a plan drawn for its scale is shown at that scale.
    this._rescaling = true;
    try {
      this._render();
    } finally {
      this._rescaling = false;
    }
  }

  getCardSize() {
    return 6;
  }

  // --- Subscription -------------------------------------------------------

  _start() {
    if (!this._connected || this._sub || this._retry) return;
    if (!this._config?.floor || !this._hass?.connection) return;
    if (this._status === 'unauthorized') return;
    // First: the live subscription stays the last one asked for.
    this._startPicture();
    const token = { unsub: null };
    this._sub = token;
    this._hass.connection
      .subscribeMessage((message) => this._sub === token && this._onMessage(message), {
        type: LIVE_COMMAND,
        entry_id: this._config.floor,
      })
      .then(
        (unsub) => {
          if (this._sub === token) token.unsub = unsub;
          else callUnsub(unsub);
        },
        (err) => {
          if (this._sub !== token) return;
          this._sub = null;
          this._fail(err?.code === 'unauthorized' ? 'unauthorized' : 'error');
        },
      );
  }

  /**
   * The picture behind the plan (ADR-0013). Any refusal, or a backend without
   * the command, means no picture and no message on the card.
   */
  _startPicture() {
    if (this._pictureSub) return;
    const token = { unsub: null };
    this._pictureSub = token;
    const drop = () => {
      if (this._pictureSub !== token) return;
      this._pictureSub = null;
      if (this._picture) {
        this._picture = null;
        this._render();
      }
    };
    try {
      Promise.resolve(
        this._hass.connection.subscribeMessage(
          (message) => this._pictureSub === token && this._onPicture(message),
          { type: PICTURE_COMMAND, entry_id: this._config.floor },
        ),
      ).then((unsub) => {
        if (this._pictureSub === token) token.unsub = unsub;
        else callUnsub(unsub);
      }, drop);
    } catch {
      drop();
      return;
    }
    // The signed address stays valid for a day: subscribe anew every 12 h.
    this._pictureTimer = setTimeout(() => {
      this._pictureTimer = null;
      this._stopPicture();
      this._startPicture();
    }, PICTURE_REFRESH_MS);
  }

  _stopPicture() {
    const token = this._pictureSub;
    this._pictureSub = null;
    if (token?.unsub) callUnsub(token.unsub);
    clearTimeout(this._pictureTimer);
    this._pictureTimer = null;
  }

  _onPicture(message) {
    this._picture = message && typeof message === 'object' ? message : null;
    this._render();
  }

  _stop() {
    this._stopPicture();
    const token = this._sub;
    this._sub = null;
    if (token?.unsub) callUnsub(token.unsub);
    clearTimeout(this._retry);
    this._retry = null;
  }

  _fail(status) {
    this._stop();
    // The timer would keep serving the map from before the reload.
    this._stopHeat();
    this._setStatus(status);
    this._clearState();
    if (status === 'unauthorized') return;
    // A reload may follow a refused heat map; the new layout asks again.
    this._heatStatus = '';
    this._retry = setTimeout(() => {
      this._retry = null;
      this._start();
    }, RETRY_MS);
  }

  _onMessage(message) {
    if (message?.type === 'layout') {
      this._layout = message;
      this._state = null;
      this._people = new Map();
      this._setStatus('');
      this._render();
      // Another version pauses the heat map; the right one brings it back.
      this._syncHeat();
    } else if (message?.type === 'state') {
      if (this._otherVersion()) return;
      this._applyState(message);
    } else if (message?.type === 'gone') {
      this._fail('gone');
    }
  }

  // --- Heat map -----------------------------------------------------------
  // Asked for when the heat map or coverage view opens and every
  // HEAT_REFRESH_MS while one of them stays open. The live subscription goes
  // on beside it: it brings the layout.

  /**
   * Whether the layout comes from an integration of another version, for
   * example on a page that stayed open during an update (ADR-0007, amendment
   * of 2027-01-01). The card then draws none of its messages.
   */
  _otherVersion() {
    return this._layout !== null && this._layout.version !== CARD_VERSION;
  }

  _heatWanted() {
    // An unauthorized floor or heat map is not polled: neither comes back.
    return (
      this._connected &&
      this._status !== 'unauthorized' &&
      this._heatStatus !== 'unauthorized' &&
      this._view !== 'live' &&
      !this._otherVersion() &&
      Boolean(this._config?.floor) &&
      typeof this._hass?.callWS === 'function'
    );
  }

  _syncHeat() {
    if (!this._heatWanted()) {
      this._stopHeat();
      return;
    }
    if (this._heatTimer) return;
    this._fetchHeat();
    this._scheduleHeat();
  }

  _scheduleHeat() {
    this._heatTimer = setTimeout(() => {
      this._heatTimer = null;
      this._syncHeat();
    }, HEAT_REFRESH_MS);
  }

  _stopHeat() {
    clearTimeout(this._heatTimer);
    this._heatTimer = null;
    // An answer still on its way is dropped.
    this._heatToken += 1;
  }

  _fetchHeat() {
    this._heatToken += 1;
    const token = this._heatToken;
    let request;
    try {
      request = Promise.resolve(
        this._hass.callWS({ type: HEAT_COMMAND, entry_id: this._config.floor }),
      );
    } catch (err) {
      request = Promise.reject(err);
    }
    request.then(
      (heat) => {
        if (token !== this._heatToken) return;
        this._heat = heat ?? null;
        this._heatStatus = '';
        this._render();
      },
      (err) => {
        if (token !== this._heatToken) return;
        this._heatStatus = err?.code === 'unauthorized' ? 'unauthorized' : 'heat_error';
        if (this._heatStatus === 'unauthorized') this._stopHeat();
        this._render();
      },
    );
  }

  _setView(view) {
    if (view === this._view) return;
    this._view = view;
    if (view === 'live') this._stopHeat();
    this._render();
    this._syncHeat();
  }

  _chooseSensor(id) {
    this._sensor = this._sensor === id ? null : id;
    this._render();
  }

  _toggleLayer(layer, on) {
    this._layers = { ...this._layers, [layer]: on };
    this._render();
  }

  // --- Drawing ------------------------------------------------------------

  _setStatus(status) {
    this._status = status;
    if (this._statusNode) {
      this._statusNode.textContent = status ? textsFor(this._hass)[status] : '';
    }
  }

  _render() {
    if (!this._config || !this._hass) return;
    const texts = textsFor(this._hass);
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    // A dark theme wants a place less opaque (style.js).
    this.classList.toggle('dark', isDarkTheme(this._hass));
    const focus = root.activeElement?.dataset?.focus;
    // ha-card and the view buttons are built once and stay: a button pressed
    // with the keyboard keeps its focus. Only what is below them is rebuilt.
    if (!this._card) {
      const style = document.createElement('style');
      style.textContent = STYLE;
      this._card = document.createElement('ha-card');
      this._content = document.createElement('div');
      this._content.className = 'card-content';
      this._body = document.createElement('div');
      this._body.className = 'body';
      this._bar = this._buildViews();
      // Two places only the page fills (ADR-0011): its floors above the plan and
      // its rooms beside it. The card knows nothing about what goes in them.
      this._top = document.createElement('div');
      this._top.className = 'top';
      const floors = document.createElement('slot');
      floors.name = 'floors';
      this._top.appendChild(floors);
      this._roomsSlot = document.createElement('slot');
      this._roomsSlot.name = 'rooms';
      this._content.append(this._top, this._body);
      this._card.appendChild(this._content);
      root.replaceChildren(style, this._card);
      this._observe();
    }
    const card = this._card;
    if (this._config.title) card.setAttribute('header', this._config.title);
    else card.removeAttribute('header');
    const body = this._body;
    body.replaceChildren();
    // Everything but the plan goes in one column, beside the plan or below it.
    const side = document.createElement('div');
    side.className = 'side';
    this._svg = null;
    this._drawn = null;
    this._dots = new Map();

    this._roomKey = this._roomKeyOf(this._hass);
    const room = this._room();
    this._shown = this._layout;
    let problem = !this._config.floor ? 'no_floor' : this._otherVersion() ? 'version' : room?.problem;
    if (!problem && room && this._layout) {
      this._shown = roomLayout(this._layout, room.id);
      if (!this._shown) problem = 'room_elsewhere';
    }
    if (problem) {
      this._bar.remove();
      body.textContent = texts[problem];
      this._statusNode = null;
      this._shown = null;
      return;
    }
    if (this._bar.parentNode !== this._top) this._top.appendChild(this._bar);
    this._updateViews(texts);
    const heat = this._view === 'live' ? null : this._heatToShow();
    const shown = this._shown;
    if (shown) {
      body.appendChild(this._buildPlan(shown, heat));
      if (this._view === 'live') side.appendChild(this._buildLegend(texts));
      else if (heat) side.appendChild(this._buildHeatLegend(texts, heat));
      // Not in Coverage: the moved sensor's coverage starts again by itself.
      const moved =
        this._view === 'heat_map' && heat ? movedText(texts, heat, languageOf(this._hass)) : '';
      if (moved) {
        const node = document.createElement('div');
        node.className = 'moved';
        node.textContent = moved;
        side.appendChild(node);
      }
      if (this._view === 'coverage' && heat && shown.rooms?.length) {
        side.appendChild(this._buildRoomCoverage(texts, shown, heat));
      }
      this._heatAria =
        this._view === 'heat_map'
          ? heatAriaText(texts, shown, this._roomHeat())
          : coverageAriaText(texts, shown, this._sensor);
    }
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = this._view === 'live' ? '' : this._heatNote(texts);
    // Only Live says something about now: Coverage has its own list.
    if (shown && this._view === 'live') side.appendChild(this._roomsSlot);
    side.appendChild(note);
    this._statusNode = document.createElement('div');
    this._statusNode.className = 'status';
    side.appendChild(this._statusNode);
    body.appendChild(side);
    this._setStatus(this._status);
    if (shown) this._draw();
    this._measure();
    // A rebuilt control (a check box, a sensor) gets the focus back, once
    // ha-card has rendered what is new in it.
    if (focus && root.activeElement?.dataset?.focus !== focus) {
      const refocus = () => root.querySelector(`[data-focus="${focus}"]`)?.focus();
      refocus();
      Promise.resolve(card.updateComplete).then(refocus, () => {});
    }
  }

  /** The heat map answer when there is something to draw in this view. */
  _heatToShow() {
    const heat = this._roomHeat();
    if (!heat?.enabled || heatIsEmpty(heat, this._view)) return null;
    return heat;
  }

  /** The heat map answer, cut to the room when the card shows one. */
  _roomHeat() {
    return this._shown && this._config?.room
      ? roomHeat(this._heat, this._shown.rooms[0])
      : this._heat;
  }

  /** The sentence under the plan in the heat map and coverage views. */
  _heatNote(texts) {
    if (this._heatStatus) return texts[this._heatStatus];
    const heat = this._roomHeat();
    if (!heat) return '';
    if (!heat.enabled) return texts.heat_off;
    return heatIsEmpty(heat, this._view) ? texts.heat_empty : '';
  }

  _buildViews() {
    const bar = document.createElement('div');
    bar.className = 'views';
    bar.setAttribute('role', 'group');
    for (const view of VIEWS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.view = view;
      button.dataset.focus = `view-${view}`;
      button.addEventListener('click', () => this._setView(view));
      bar.appendChild(button);
    }
    return bar;
  }

  /** The view buttons' texts and which one is pressed. */
  _updateViews(texts) {
    this._bar.setAttribute('aria-label', texts.views);
    for (const button of this._bar.children) {
      const view = button.dataset.view;
      button.textContent = texts[`view_${view}`];
      button.setAttribute('aria-pressed', String(view === this._view));
    }
  }

  /** The cells as an SVG image, one pixel per cell; null without a canvas. */
  _buildHeatImage(view, heat) {
    const cellM = heat.cell_m ?? CELL_M;
    let bounds;
    let pixels;
    const ramp = blueRamp(isDarkTheme(this._hass));
    if (this._view === 'heat_map') {
      bounds = cellBounds(view, cellM);
      pixels = heatMapPixels(heat.cells, bounds, this._layers, ramp);
    } else {
      const blocks = coverageBlocks(heat.coverage, cellM);
      bounds = cellBounds(view, blocks.cellM);
      pixels = coveragePixels(blocks.coverage, bounds, this._sensor, ramp);
    }
    const href = this._toDataUrl(pixels);
    if (!href) return null;
    const rect = boundsRect(bounds);
    const image = svg('image', {
      class: 'heat',
      href,
      preserveAspectRatio: 'none',
      style: 'image-rendering: pixelated',
      'aria-hidden': 'true',
    });
    setRect(image, rect);
    return image;
  }

  _toDataUrl(pixels) {
    this._canvas ??= document.createElement('canvas');
    const canvas = this._canvas;
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    let context = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      // No canvas (a test DOM, an old browser): the outlines stay.
    }
    if (!context) return null;
    const image = context.createImageData(pixels.width, pixels.height);
    image.data.set(pixels.data);
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }

  _buildHeatLegend(texts, heat) {
    const legend = document.createElement('div');
    legend.className = 'legend';
    const blues = blueRamp(isDarkTheme(this._hass));
    const swatch = (colour) => {
      const node = document.createElement('span');
      node.className = 'swatch';
      node.style.background = rgb(colour);
      return node;
    };
    const words = (text) => {
      const node = document.createElement('span');
      node.textContent = text;
      return node;
    };

    if (this._view === 'heat_map') {
      const layer = (key, text, ...rest) => {
        const label = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = this._layers[key];
        box.dataset.layer = key;
        box.dataset.focus = `layer-${key}`;
        box.addEventListener('change', () => this._toggleLayer(key, box.checked));
        label.append(box, words(text));
        const item = document.createElement('span');
        item.append(label, ...rest);
        legend.appendChild(item);
      };
      const ramp = document.createElement('span');
      ramp.className = 'ramp';
      ramp.style.background = rampGradient(blues);
      const { maxStay } = heatSummary(heat.cells);
      layer(
        'stay',
        texts.layer_stay,
        words(durationText(texts, STAY_MIN_S)),
        ramp,
        words(durationText(texts, Math.max(maxStay, STAY_MIN_S))),
      );
      layer('walk', texts.layer_walk, swatch(ORANGE), words(texts.walked_through));
      const since = sinceText(texts, heat.since, languageOf(this._hass));
      if (since) {
        const row = words(since);
        row.className = 'row';
        legend.appendChild(row);
      }
      return legend;
    }

    const item = (colour, text) => {
      const span = document.createElement('span');
      span.append(swatch(colour), words(text));
      legend.appendChild(span);
    };
    const chosen = (this._shown?.sensors ?? []).find((s) => s.id === this._sensor);
    if (chosen) {
      item(blues[1], format(texts.coverage_sensor, { sensor: chosen.name }));
    } else {
      item(blues[0], texts.coverage_1);
      item(blues[1], texts.coverage_2);
      item(blues[2], texts.coverage_3);
    }
    const hint = words(texts.coverage_hint);
    hint.className = 'row';
    legend.appendChild(hint);
    return legend;
  }

  /**
   * Below the coverage plan: how much of each room shown was seen so far, and
   * by which of the sensors in the room's `sensors`.
   */
  _buildRoomCoverage(texts, shown, heat) {
    const box = document.createElement('div');
    box.className = 'room-coverage';
    const intro = document.createElement('p');
    intro.textContent = texts.coverage_rooms;
    const list = document.createElement('ul');
    const rows = coverageByRoom(this._layout, shown.rooms, heat.coverage, heat.cell_m ?? CELL_M);
    for (const { room, all, sensors } of rows) {
      const item = document.createElement('li');
      item.dataset.room = room.id;
      const head = document.createElement('span');
      head.textContent = sensors.length
        ? format(texts.coverage_room, { room: room.name, percent: coveragePercent(all) })
        : format(texts.coverage_no_sensor, { room: room.name });
      item.appendChild(head);
      if (sensors.length) {
        const inner = document.createElement('ul');
        for (const { sensor, share } of sensors) {
          const line = document.createElement('li');
          line.dataset.sensor = sensor.id;
          line.textContent = format(texts.coverage_room_sensor, {
            sensor: sensor.name,
            percent: coveragePercent(share),
          });
          inner.appendChild(line);
        }
        item.appendChild(inner);
      }
      list.appendChild(item);
    }
    box.append(intro, list);
    return box;
  }

  /** The DOM of a layout, built once; a state only moves and recolours. */
  _buildPlan(layout, heat = null) {
    const shown = this._shownPicture();
    const view = viewBoxFor(layout, shown);
    // Pixels per metre: as measured last, or as if the plan were MIN_WIDTH_PX wide.
    const scale = this._scale ?? MIN_WIDTH_PX / view.width;
    this._drawn = { view, scale };
    const size = fontSizeFor(view, scale);
    const measure = this._measurer(size) ?? ((text, bold) => estimateWidth(text, size, bold));
    const names = labelLayout(layout, view, size, measure);
    const classes = ['plan'];
    if (shown) classes.push('pictured');
    if (this._view !== 'live') classes.push('quiet');
    if (this._view === 'coverage') classes.push('coverage');
    const plan = svg('svg', {
      class: classes.join(' '),
      role: 'img',
      viewBox: `${view.x} ${view.y} ${view.width} ${view.height}`,
      preserveAspectRatio: 'xMidYMid meet',
    });

    const defs = svg('defs');
    const hatch = hatchPattern('sw-hatch', size * 0.5);
    // A dark tint below the lines: unknown shows on a light picture too.
    if (shown) {
      const gap = round(size * 0.5);
      hatch.prepend(svg('rect', { class: 'hatch-back', x: 0, y: 0, width: gap, height: gap }));
    }
    defs.appendChild(hatch);
    const fan = svg('radialGradient', {
      id: 'sw-fan',
      gradientUnits: 'userSpaceOnUse',
      cx: 0,
      cy: 0,
      r: FAN_M,
    });
    fan.append(
      svg('stop', { class: 'fan-stop', offset: 0, 'stop-opacity': 0.3 }),
      svg('stop', { class: 'fan-stop', offset: 1, 'stop-opacity': 0 }),
    );
    defs.appendChild(fan);

    // Every name lies above everything else: no dot, wall or cell covers one.
    // Its title stays on the room or place: the names take no taps.
    const nameLayer = svg('g', { class: 'names' });
    // With a picture every name sits on a dark plate, as wide as the measured
    // text; the plates lie below all texts. CSS cannot measure text.
    const plates = shown ? svg('g', { class: 'plates' }) : null;
    if (plates) nameLayer.appendChild(plates);
    this._plates = new Map();
    const nameText = (spot, kind, after) => {
      const text = label('', spot.x, spot.y, size);
      text.setAttribute('class', kind);
      const name = svg('tspan', { class: 'name' });
      name.textContent = spot.text;
      const tail = svg('tspan', { class: after, dx: size * 0.4 });
      text.append(name, tail);
      nameLayer.appendChild(text);
      if (plates) {
        const height = size * 1.4;
        const pad = size * 0.5;
        const bold = kind === 'room-name';
        const plate = svg('rect', {
          class: `plate ${kind}`,
          x: round(spot.x - pad),
          y: round(spot.y - size * 1.05),
          height: round(height),
          rx: round(height / 2),
        });
        plates.appendChild(plate);
        // The count or "?" after the name widens the plate while it shows.
        const base = measure(spot.text, bold) + 2 * pad;
        const extra = size * 0.4 + measure('9', bold);
        this._plates.set(tail, { plate, base, extra });
        plate.setAttribute('width', round(base));
      }
      return tail;
    };

    // Every fill lies below every wall: a neighbour's fill does not cover
    // the wall between two rooms.
    this._rooms = new Map();
    const rooms = svg('g', { class: 'rooms' });
    const fills = svg('g', { class: 'room-fills' });
    rooms.appendChild(fills);
    const walls = svg('g', { class: 'walls' });
    for (const room of layout.rooms ?? []) {
      const fill = svg('path', { class: 'room-fill', d: boxesPath(room.boxes) });
      const outline = outlinePath(roomOutline(room.boxes));
      // A dark line under the room's light border, only with a picture.
      const casing = shown ? svg('path', { class: 'casing room-casing', d: outline }) : null;
      if (casing) fills.appendChild(casing);
      fills.appendChild(fill);
      // The light border runs along the outline only: a stroke of the fill would
      // also draw the shared edges of the room's boxes.
      const border = shown ? svg('path', { class: 'room-border', d: outline }) : null;
      if (border) fills.appendChild(border);
      const group = svg('g', { class: 'room' });
      group.append(titled(room.name), svg('path', { d: outline }));
      rooms.appendChild(group);
      walls.appendChild(svg('path', { class: 'wall', d: outline }));
      const spot = names.rooms.get(room.id);
      const mark = spot ? nameText(spot, 'room-name', 'mark') : null;
      this._rooms.set(room.id, { fill, mark, casing, border });
    }
    // Around everything: the rooms together, without the walls between them,
    // or the floor's box as long as there are no rooms.
    const outer = layout.rooms?.length
      ? layout.rooms.flatMap((room) => room.boxes ?? [])
      : layout.floor?.box
        ? [layout.floor.box]
        : [];
    if (outer.length) {
      walls.appendChild(svg('path', { class: 'wall outer', d: outlinePath(roomOutline(outer)) }));
    }

    // Unknown floor: hatched under everything else, and a "?" in its corner.
    const whole = layout.floor?.box ? boxToSvg(layout.floor.box) : view;
    this._floorUnknown = svg('rect', { class: 'floor-unknown', visibility: 'hidden' });
    setRect(this._floorUnknown, whole);
    this._floorMark = label('?', whole.x + whole.width - size * 0.4, whole.y + size * 1.2, size);
    this._floorMark.setAttribute('class', 'floor-mark');
    this._floorMark.setAttribute('visibility', 'hidden');

    this._places = new Map();
    const places = svg('g', { class: 'places' });
    const held = svg('g', { class: 'held-places' });
    for (const place of layout.places ?? []) {
      // Drawn where the box lies in its room; the whole box without one.
      const shape = placeShape(place, layout.rooms);
      const rect = shape.main;
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const group = svg('g', { class: 'place' });
      // The line leaves out what a wall draws already.
      group.append(titled(place.name), svg('path', { class: 'fill', d: shape.fill }));
      if (shown) group.appendChild(svg('path', { class: 'casing', d: shape.line }));
      group.appendChild(svg('path', { class: 'line', d: shape.line }));
      // Name and count where labelLayout put them: clear of the held circle
      // and the dot in the middle, of other places and names.
      const count = nameText(names.places.get(place.id), 'place-name', 'count');
      places.appendChild(group);
      const radius = heldRadius(rect, size);
      const circle = svg('circle', { class: 'held', cx, cy, r: radius, visibility: 'hidden' });
      const ring = shown
        ? svg('circle', { class: 'casing held-casing', cx, cy, r: radius, visibility: 'hidden' })
        : null;
      if (ring) held.appendChild(ring);
      held.appendChild(circle);
      this._places.set(place.id, { group, count, circle, ring });
    }

    this._sensors = new Map();
    const sensors = svg('g', { class: 'sensors' });
    const tap = TAP_PX / 2 / scale;
    for (const sensor of layout.sensors ?? []) {
      const group = svg('g', { class: 'sensor', transform: sensorTransform(sensor) });
      group.append(
        svg('path', { class: 'fan', d: fanPath() }),
        svg('circle', { class: 'dot', cx: 0, cy: 0, r: round(size * 0.5) }),
      );
      if (this._view === 'coverage') {
        group.appendChild(svg('circle', { class: 'tap', cx: 0, cy: 0, r: round(tap) }));
      }
      const title = svg('title');
      title.textContent = sensor.name;
      group.appendChild(title);
      if (this._view === 'coverage') this._makeChoosable(group, sensor);
      sensors.appendChild(group);
      this._sensors.set(sensor.id, group);
    }

    this._peopleLayer = svg('g', { class: 'people' });
    this._dotRadius = size * 0.8;
    // Back to front: the cells, an unknown floor, rooms, places, walls,
    // sensors, people, the held circles, then the names.
    // The defs draw nothing; they go last.
    const image = heat ? this._buildHeatImage(viewBoxFor(layout), heat) : null;
    if (image) {
      // On a floor with rooms nothing is drawn beyond an outer wall.
      const roomBoxes = (layout.rooms ?? []).flatMap((r) => r.boxes ?? []);
      if (roomBoxes.length) {
        const clip = svg('clipPath', { id: 'sw-rooms-clip' });
        clip.appendChild(svg('path', { d: boxesPath(roomBoxes) }));
        defs.appendChild(clip);
        image.setAttribute('clip-path', 'url(#sw-rooms-clip)');
      }
      plan.appendChild(image);
    }
    // The lowest layer; the picture has the walls, so they are not drawn.
    plan.append(
      this._floorUnknown,
      rooms,
      places,
      ...(shown ? [] : [walls]),
      sensors,
      this._peopleLayer,
      held,
      this._floorMark,
      nameLayer,
      defs,
    );
    // Below even the heat cells.
    if (shown) plan.prepend(this._buildPicture(shown, view, defs));
    this._svg = plan;
    return plan;
  }

  /** A plate is as wide as its name, and wider while a count or "?" follows. */
  _fitPlate(tail) {
    const entry = this._plates?.get(tail);
    if (!entry) return;
    // The heat map and coverage hide counts and marks.
    const wide = entry.base + (tail.textContent && this._view === 'live' ? entry.extra : 0);
    entry.plate.setAttribute('width', round(wide));
  }

  /** The picture to draw now, unless its address failed to load. */
  _shownPicture() {
    const shown = pictureToShow(this._picture, isDarkTheme(this._hass));
    return shown && !this._pictureFailed.has(shown.url) ? shown : null;
  }

  /** One SVG <image>, clipped to the view box; never inline content (ADR-0013). */
  _buildPicture(shown, view, defs) {
    const clip = svg('clipPath', { id: 'sw-view-clip' });
    clip.appendChild(svg('rect', { x: view.x, y: view.y, width: view.width, height: view.height }));
    defs.appendChild(clip);
    const image = svg('image', {
      class: 'picture',
      x: 0,
      y: 0,
      width: 1,
      height: shown.ratio,
      preserveAspectRatio: 'none',
      transform: `matrix(${shown.matrix.join(' ')})`,
    });
    image.setAttribute('href', shown.url);
    image.addEventListener('error', () => {
      // Takes the class and the picture away again.
      this._pictureFailed.add(shown.url);
      this._render();
    });
    // The clip is on a group: on the image it would move with the picture.
    const layer = svg('g', { class: 'picture-layer', 'clip-path': 'url(#sw-view-clip)' });
    layer.appendChild(image);
    return layer;
  }

  /**
   * Text widths at font size `size` from a canvas in the card's font; none
   * without a canvas, and labelLayout estimates them.
   */
  _measurer(size) {
    let context = null;
    try {
      this._textCanvas ??= document.createElement('canvas');
      context = this._textCanvas.getContext('2d');
    } catch {
      // No canvas: the estimate.
    }
    if (typeof context?.measureText !== 'function') return undefined;
    const style = globalThis.getComputedStyle?.(this);
    const family = style?.getPropertyValue('--ha-font-family-body')?.trim() || 'sans-serif';
    // Measured large and scaled: small canvas fonts are rounded to whole pixels.
    // A room's name is bold (weight 600, style.js).
    return (text, bold = false) => {
      context.font = `${bold ? 600 : 400} 100px ${family}`;
      return (context.measureText(text).width / 100) * size;
    };
  }

  /** In the coverage view a sensor is a toggle: only its cells, or all. */
  _makeChoosable(group, sensor) {
    const pressed = this._sensor === sensor.id;
    group.setAttribute('role', 'button');
    group.setAttribute('tabindex', '0');
    group.setAttribute('aria-pressed', String(pressed));
    group.setAttribute('aria-label', sensor.name);
    group.dataset.focus = `sensor-${sensor.id}`;
    group.classList.toggle('chosen', pressed);
    group.classList.toggle('dimmed', this._sensor !== null && !pressed);
    group.addEventListener('click', () => this._chooseSensor(sensor.id));
    group.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this._chooseSensor(sensor.id);
    });
  }

  _buildLegend(texts) {
    const legend = document.createElement('div');
    const pictured = Boolean(this._shownPicture());
    legend.className = pictured ? 'legend live pictured' : 'legend live';
    const item = (mark, text) => {
      const span = document.createElement('span');
      const icon = svg('svg', { viewBox: '0 0 14 14', 'aria-hidden': 'true' });
      icon.appendChild(mark);
      const words = document.createElement('span');
      words.textContent = text;
      span.append(icon, words);
      legend.appendChild(span);
    };
    item(svg('circle', { class: 'person', cx: 7, cy: 7, r: 5 }), texts.legend_person);
    const heldMark = svg('g');
    if (pictured) heldMark.appendChild(svg('circle', { class: 'casing', cx: 7, cy: 7, r: 5 }));
    heldMark.appendChild(svg('circle', { class: 'held', cx: 7, cy: 7, r: 5 }));
    item(heldMark, texts.legend_held);
    const fill = svg('g', { class: 'place occupied' });
    fill.append(...swatchPaths(pictured));
    item(fill, texts.legend_occupied);
    if (this._shown?.rooms?.length) {
      const room = svg('g');
      const d = 'M1 1h12v12h-12Z';
      if (pictured) {
        // A ground like the picture the plan lies on (light by day, dark by night), under the sign.
        const ground = this._shownPicture()?.night ? 'room-ground night' : 'room-ground';
        room.appendChild(svg('rect', { class: ground, x: 0, y: 0, width: 14, height: 14 }));
        room.appendChild(svg('path', { class: 'casing room-casing occupied', d }));
      }
      room.appendChild(svg('path', { class: 'room-fill occupied', d }));
      if (pictured) room.appendChild(svg('path', { class: 'room-border occupied', d }));
      item(room, texts.legend_room_occupied);
    }
    const unknown = svg('g', { class: 'place unknown' });
    const defs = svg('defs');
    defs.appendChild(hatchPattern('sw-hatch-legend', 4));
    const mark = svg('text', { x: 7, y: 10.5, 'font-size': 10, 'text-anchor': 'middle' });
    mark.textContent = '?';
    unknown.append(defs, ...swatchPaths(pictured), mark);
    item(unknown, texts.legend_unknown);
    const sensor = svg('g', { class: 'sensor', transform: 'translate(2 7)' });
    sensor.append(
      svg('path', { class: 'fan', d: fanPath(8) }),
      svg('circle', { class: 'dot', cx: 0, cy: 0, r: 2 }),
    );
    item(sensor, texts.legend_sensor);
    return legend;
  }

  _applyState(state) {
    this._state = state;
    this._people = trackPeople(this._people, state.people, this._now());
    this._draw();
  }

  _draw() {
    if (!this._svg) return;
    const layout = this._shown;
    const state = this._state;
    const room = this._config?.room ? layout.rooms[0] : null;
    const everybody = [...this._people.values()];
    // One room: the people the engine counts in it, whether they stand in its
    // boxes or up to its margin beside them.
    const people = room ? everybody.filter((person) => person.room === room.id) : everybody;
    const drawn = new Set(people.map((person) => person.id));

    for (const [id, nodes] of this._rooms) {
      const unknown = isRoomUnknown(state, id);
      nodes.fill.classList.toggle('occupied', isRoomOccupied(state, id));
      nodes.fill.classList.toggle('unknown', unknown);
      nodes.casing?.classList.toggle('occupied', isRoomOccupied(state, id));
      nodes.border?.classList.toggle('occupied', isRoomOccupied(state, id));
      if (nodes.mark) {
        nodes.mark.textContent = unknown ? '?' : '';
        this._fitPlate(nodes.mark);
      }
    }
    for (const place of layout.places ?? []) {
      const nodes = this._places.get(place.id);
      const occupied = isOccupied(state, place.id);
      const unknown = isUnknown(state, place.id);
      nodes.group.classList.toggle('occupied', occupied);
      nodes.group.classList.toggle('unknown', unknown);
      const count = state?.places?.[place.id]?.count;
      nodes.count.textContent = unknown ? '?' : occupied && count > 1 ? String(count) : '';
      this._fitPlate(nodes.count);
    }
    // One room: the whole plan is hatched when the room is unknown, whatever
    // the rest of the floor is.
    const floorIsUnknown = room ? isRoomUnknown(state, room.id) : floorUnknown(state);
    this._floorUnknown.setAttribute('visibility', floorIsUnknown ? 'visible' : 'hidden');
    this._floorMark.setAttribute('visibility', floorIsUnknown ? 'visible' : 'hidden');
    const held = new Set(heldPlaces(layout, state, everybody));
    for (const [id, nodes] of this._places) {
      nodes.circle.setAttribute('visibility', held.has(id) ? 'visible' : 'hidden');
      nodes.ring?.setAttribute('visibility', held.has(id) ? 'visible' : 'hidden');
    }

    const offline = new Set(state?.offline ?? []);
    for (const [id, group] of this._sensors) {
      group.classList.toggle('offline', offline.has(id));
    }

    for (const person of people) {
      let dot = this._dots.get(person.id);
      if (!dot) {
        dot = svg('circle', { class: 'person', cx: 0, cy: 0, r: this._dotRadius });
        this._dots.set(person.id, dot);
        this._peopleLayer.appendChild(dot);
      }
      // Drawn inside its room; the reported position stays what rules use.
      const at = dotPosition(person, layout, this._dotRadius);
      const p = toSvg(at.x, at.y);
      // A CSS transform, not cx/cy: only it glides in every browser.
      dot.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    for (const [id, dot] of this._dots) {
      if (drawn.has(id)) continue;
      this._dots.delete(id);
      dot.classList.add('gone');
      setTimeout(() => dot.remove(), FADE_MS);
    }

    // A room card does not speak of the floor: its unknown room says it all.
    const spoken = room && state ? { ...state, floor: null } : state;
    this._svg.setAttribute(
      'aria-label',
      this._view === 'live'
        ? ariaText(textsFor(this._hass), layout, spoken, people)
        : this._heatAria,
    );
  }

  // The state goes with the people: an old state without them would draw
  // every occupied place as held (a dashed circle) until the next message.
  _clearState() {
    this._state = null;
    this._people = new Map();
    if (this._svg) this._draw();
  }
}

/** A place in the legend: its fill and its line, as on the plan. */
function swatchPaths(casing = false) {
  const d = 'M1 1h12v12h-12Z';
  return [
    svg('path', { class: 'fill', d }),
    ...(casing ? [svg('path', { class: 'casing', d })] : []),
    svg('path', { class: 'line', d }),
  ];
}

function callUnsub(unsub) {
  try {
    // After `gone` the server has dropped the subscription already and
    // answers the unsubscribe with an error; nothing is left to do then.
    const result = unsub();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // Same: the connection may be closed already.
  }
}
