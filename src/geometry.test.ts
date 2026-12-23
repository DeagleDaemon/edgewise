import { expect, test } from 'vitest';
import { intersects, resizeBox } from './geometry';

const box = { x: 100, y: 100, w: 100, h: 60 };
const snap20 = (v: number) => Math.round(v / 20) * 20;

test('se handle grows and snaps, top-left stays', () => {
  expect(resizeBox(box, 'se', { x: 251, y: 197 }, snap20, false)).toEqual({ x: 100, y: 100, w: 160, h: 100 });
});
test('w handle keeps the right edge and clamps to the minimum width', () => {
  const r = resizeBox(box, 'w', { x: 500, y: 0 }, v => v, false);
  expect(r.x + r.w).toBe(200);
  expect(r.w).toBe(20);
});
test('shift on a corner keeps the aspect ratio and the opposite corner', () => {
  const r = resizeBox(box, 'nw', { x: 0, y: 100 }, v => v, true);
  expect(r.w / r.h).toBeCloseTo(100 / 60);
  expect(r.x + r.w).toBe(200);
  expect(r.y + r.h).toBe(160);
});
test('intersects', () => {
  expect(intersects(box, { x: 190, y: 150, w: 50, h: 50 })).toBe(true);
  expect(intersects(box, { x: 200, y: 100, w: 50, h: 50 })).toBe(false);
});

import { resolveEnd } from './geometry';
import type { Shape } from './types';

const sh = (id: string, x: number): Shape => ({ id, type: 'rect', x, y: 0, w: 100, h: 60, text: '', style: { fill: '#fff', stroke: '#000', strokeWidth: 1 } });
const id = (v: number) => v;

test('resolveEnd: near a port snaps to it', () => {
  expect(resolveEnd([sh('a', 0)], { x: 103, y: 31 }, 16, id)).toEqual({ shapeId: 'a', port: 'right' });
});
test('resolveEnd: inside a shape picks the nearest port, outside is a free point', () => {
  expect(resolveEnd([sh('a', 0)], { x: 50, y: 5 }, 4, id)).toEqual({ shapeId: 'a', port: 'top' });
  expect(resolveEnd([sh('a', 0)], { x: 500, y: 500 }, 16, id)).toEqual({ x: 500, y: 500 });
});
test('resolveEnd: excluded shape is ignored', () => {
  expect(resolveEnd([sh('a', 0)], { x: 50, y: 30 }, 16, id, 'a')).toEqual({ x: 50, y: 30 });
});

import { snapToGuides } from './geometry';

test('guides: left edge snaps to another left edge and draws the line', () => {
  const r = snapToGuides({ x: 103, y: 0, w: 50, h: 50 }, [{ x: 100, y: 200, w: 80, h: 40 }], 6);
  expect(r.dx).toBe(-3);
  expect(r.dy).toBe(0);
  expect(r.lines).toEqual([{ x1: 100, y1: 0, x2: 100, y2: 240 }]);
});
test('guides: centre to centre and top to top, with a line for each', () => {
  const r = snapToGuides({ x: 223, y: 303, w: 40, h: 40 }, [{ x: 200, y: 300, w: 80, h: 60 }], 6);
  expect([r.dx, r.dy]).toEqual([-3, -3]);
  expect(r.lines).toEqual([{ x1: 240, y1: 300, x2: 240, y2: 360 }, { x1: 200, y1: 300, x2: 280, y2: 300 }]);
});
test('guides: nothing within tolerance means no snap and no lines', () => {
  expect(snapToGuides({ x: 0, y: 0, w: 10, h: 10 }, [{ x: 500, y: 500, w: 10, h: 10 }], 6)).toEqual({ dx: 0, dy: 0, lines: [] });
});
