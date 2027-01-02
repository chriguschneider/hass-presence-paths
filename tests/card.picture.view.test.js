// The view reaches over the floor's box as far as the picture does (issue #273).
import { describe, expect, it } from 'vitest';
import { viewBoxFor } from '../custom_components/silly_walks/frontend/silly-walks-card.js';
import { pictureToShow } from '../custom_components/silly_walks/frontend/picture.js';

const layout = { floor: { name: 'Floor', box: { x_from: 0, y_from: 0, x_to: 4, y_to: 5 } }, rooms: [] };
// The box as SVG: x 0, y -5, 4 wide, 5 high.

/** A picture covering the SVG rectangle `x0, y0, width, height`. */
const covering = (x0, y0, width, height) => ({
  ratio: height / width,
  matrix: [width, 0, 0, width, x0, y0],
});

const near = (view, expected) => {
  for (const key of ['x', 'y', 'width', 'height']) expect(view[key]).toBeCloseTo(expected[key], 9);
};

describe('the view with a picture', () => {
  it('grows by the margin of the picture on each side', () => {
    near(viewBoxFor(layout, covering(-0.35, -5.35, 4.7, 5.7)), {
      x: -0.35, y: -5.35, width: 4.7, height: 5.7,
    });
  });

  it('grows by 0.75 m at most for a site plan', () => {
    near(viewBoxFor(layout, covering(-10, -20, 40, 40)), {
      x: -0.75, y: -5.75, width: 5.5, height: 6.5,
    });
  });

  it('is the box for a picture smaller than the box', () => {
    expect(viewBoxFor(layout, covering(1, -4, 2, 3))).toEqual({ x: 0, y: -5, width: 4, height: 5 });
  });

  it('is unchanged without a picture or with one that is not aligned', () => {
    const box = { x: 0, y: -5, width: 4, height: 5 };
    expect(viewBoxFor(layout)).toEqual(box);
    expect(viewBoxFor(layout, null)).toEqual(box);
    const message = { day: { url: '/p.png', width: 100, height: 80 }, points: [] };
    expect(pictureToShow(message, false)).toBeNull();
    expect(viewBoxFor(layout, pictureToShow(message, false))).toEqual(box);
  });

  it('is the same for the day and the night picture', () => {
    const message = {
      day: { url: '/day.png', width: 100, height: 100 },
      night: { url: '/night.png', width: 100, height: 100 },
      points: [
        { picture: [0, 0], plan: [-0.35, 5.35] },
        { picture: [1, 0], plan: [4.35, 5.35] },
      ],
    };
    const day = pictureToShow(message, false);
    const night = pictureToShow(message, true);
    expect(day.night).toBe(false);
    expect(night.night).toBe(true);
    expect(viewBoxFor(layout, night)).toEqual(viewBoxFor(layout, day));
  });
});
