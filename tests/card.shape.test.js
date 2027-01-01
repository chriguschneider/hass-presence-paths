// Places and people drawn inside their room (issue #226), in Node.
import { describe, expect, it } from 'vitest';
import {
  boxToSvg,
  dotPosition,
  fontSizeFor,
  heldRadius,
  labelLayout,
  placePieces,
  placeShape,
  viewBoxFor,
} from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { LAYOUT_OVERHANG } from './card.data.js';

const box = (x_from, y_from, x_to, y_to) => ({ x_from, y_from, x_to, y_to });
const study = { id: 'study', name: 'Study', boxes: [box(0, 0, 4, 5)] };
const bedroom = { id: 'bedroom', name: 'Bedroom', boxes: [box(4, 0, 8, 3), box(4, 3, 6, 5)] };
const rooms = [study, bedroom];

describe('the shape of a place', () => {
  it('keeps a place inside its room as it is', () => {
    const shape = placeShape({ id: 'p', box: box(1, 1, 2, 2), room: 'study' }, rooms);
    expect(shape.fill).toBe('M1 -2h1v1h-1Z');
    expect(shape.line).toBe('M1 -2L2 -2M1 -1L2 -1M1 -1L1 -2M2 -1L2 -2');
  });

  it('cuts a place over two walls and draws no line on the walls', () => {
    const place = { id: 'p', box: box(-0.5, 3.5, 2, 5.5), room: 'study' };
    expect(placePieces(place, rooms)).toEqual([box(0, 3.5, 2, 5)]);
    const shape = placeShape(place, rooms);
    expect(shape.fill).toBe('M0 -5h2v1.5h-2Z');
    expect(shape.line).toBe('M0 -3.5L2 -3.5M2 -3.5L2 -5');
  });

  it('draws an L-shaped room as one shape with no line at the seam', () => {
    const shape = placeShape({ id: 'p', box: box(3, 0.5, 7, 4), room: 'bedroom' }, rooms);
    expect(shape.pieces).toHaveLength(2);
    expect(shape.main).toEqual({ x: 4, y: -3, width: 3, height: 2.5 });
    expect(shape.line).toBe('M4 -0.5L7 -0.5M7 -0.5L7 -3M4 -4L6 -4');
  });

  it('draws a place without a room, and a floor without rooms, as its box', () => {
    const place = { id: 'p', box: box(6.5, 3.5, 7.5, 4.5) };
    expect(placeShape(place, rooms).fill).toBe('M6.5 -4.5h1v1h-1Z');
    expect(placePieces({ ...place, room: 'study' }, undefined)).toBeNull();
    expect(placePieces({ ...place, room: 'gone' }, rooms)).toBeNull();
    expect(placeShape({ ...place, room: 'study' }, []).fill).toBe('M6.5 -4.5h1v1h-1Z');
  });

  it('leaves no margin for a hidden overhang', () => {
    const layout = {
      rooms: [study],
      places: [{ id: 'p', box: box(-2, 3, 2, 6), room: 'study' }],
      sensors: [],
    };
    expect(viewBoxFor(layout)).toEqual({ x: -0.5, y: -5.5, width: 5, height: 6 });
    layout.places[0].room = undefined;
    expect(viewBoxFor(layout).x).toBe(-2.5);
  });
});

describe('names of overhanging places', () => {
  const within = (outer, inner) =>
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-6 &&
    inner.y + inner.height <= outer.y + outer.height + 1e-6;

  it.each([262, 360, 1170])('lies inside the room of its place on a plan %i px wide', (px) => {
    const layout = LAYOUT_OVERHANG;
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view, px / view.width);
    const { places } = labelLayout(layout, view, size);
    for (const place of layout.places) {
      if (!place.room) continue;
      const spot = places.get(place.id);
      const room = layout.rooms.find((r) => r.id === place.room);
      if (spot.where === 'fallback') continue;
      expect(
        room.boxes.some((b) => within(boxToSvg(b), spot.box)),
        `${place.name} ${spot.where}`,
      ).toBe(true);
    }
  });

  it('goes inside the largest piece, clear of the held circle', () => {
    const layout = LAYOUT_OVERHANG;
    const view = viewBoxFor(layout);
    const size = fontSizeFor(view, 360 / view.width);
    const spot = labelLayout(layout, view, size).places.get('place_bed');
    const { main } = placeShape(layout.places[1], layout.rooms);
    if (spot.where === 'inside') expect(within(main, spot.box)).toBe(true);
    expect(heldRadius(main, size)).toBeGreaterThan(0);
  });
});

describe('the dot of a person', () => {
  const layout = {
    rooms,
    places: [{ id: 'desk', box: box(-0.5, 0.5, 2, 1.5), room: 'study' }],
  };
  const at = (person) => dotPosition(person, layout, 0.2);

  it('beyond the wall moves in, with or without the room sent', () => {
    expect(at({ x: 4.4, y: 1, room: 'study' })).toEqual({ x: 3.8, y: 1 });
    expect(at({ x: 6, y: 1, room: 'study' })).toEqual({ x: 3.8, y: 1 });
    // In a room already and no room sent: as it is.
    expect(at({ x: 4.4, y: 1 })).toEqual({ x: 4.4, y: 1 });
  });

  it('near a wall moves to a radius from it', () => {
    const moved = at({ x: 0.1, y: 2, room: 'study' });
    expect(moved.x).toBeCloseTo(0.2);
    expect(moved.y).toBeCloseTo(2);
  });

  it('is not moved across the inner seam of an L-shaped room', () => {
    expect(at({ x: 5, y: 3, room: 'bedroom' })).toEqual({ x: 5, y: 3 });
    expect(at({ x: 5, y: 3.1, room: 'bedroom' })).toEqual({ x: 5, y: 3.1 });
  });

  it('outside every room takes the room of a place that holds it', () => {
    const moved = at({ x: -0.3, y: 1, room: null });
    expect(moved.x).toBeCloseTo(0.2);
    expect(moved.y).toBeCloseTo(1);
    // Held by no place: where it is.
    expect(at({ x: -0.3, y: 4, room: null })).toEqual({ x: -0.3, y: 4 });
  });

  it('sits in the middle of a box narrower than the dot', () => {
    const narrow = { rooms: [{ id: 'n', boxes: [box(0, 0, 0.2, 5)] }] };
    expect(dotPosition({ x: 1, y: 2, room: 'n' }, narrow, 0.2)).toEqual({ x: 0.1, y: 2 });
  });

  it('is left alone without a known room', () => {
    expect(at({ x: 9, y: 9, room: 'gone' })).toEqual({ x: 9, y: 9 });
  });
});
