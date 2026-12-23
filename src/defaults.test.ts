import { expect, test } from 'vitest';
import { CATEGORIES, SIZES, containerCategory, containerColors, newConnector, newShape, orderShapes } from './defaults';
import { SHAPE_LABELS } from './shapes';
import type { ShapeType } from './types';
import { validConnector, validShape } from './validate';

const snap = (v: number) => Math.round(v / 8) * 8;
const types = Object.keys(SHAPE_LABELS) as ShapeType[];

test('every shape type has a default size on the 8px grid', () => {
  for (const t of types) {
    const [w, h] = SIZES[t];
    expect([t, w % 8, h % 8]).toEqual([t, 0, 0]);
  }
});
test('a node is 120 by 40 and starts with no fill, icon or shadow', () => {
  const s = newShape('rect', 'a', 200, 100, snap, false);
  expect([s.w, s.h]).toEqual([120, 40]);
  expect(s.style.fill).toBe('none');
  expect('icon' in s).toBe(false);
  expect('shadow' in s.style).toBe(false);
  expect(s.x % 8 === 0 && s.y % 8 === 0).toBe(true);
});
test('every default is valid and survives import validation', () => {
  for (const dark of [false, true]) {
    for (const t of types) expect(validShape(newShape(t, 'a', 0, 0, snap, dark))).toBe(true);
    expect(validConnector(newConnector('c', { x: 0, y: 0 }, { x: 10, y: 10 }, dark))).toBe(true);
  }
});
test('new shapes take the palette of the current theme so text stays readable', () => {
  expect(newShape('rect', 'a', 0, 0, snap, false).style.textColor).toBe('#14213d');
  expect(newShape('rect', 'a', 0, 0, snap, true).style.textColor).toBe('#edebe4');
  expect(newConnector('c', { x: 0, y: 0 }, { x: 1, y: 1 }, true).style.stroke).toBe('#8a93a8');
});
test('a container is a dashed accent frame with a faint tint and a label', () => {
  const c = newShape('container', 'a', 0, 0, snap, false);
  expect(c.style).toMatchObject({ fill: '#d4f4fa8c', stroke: '#00758f', strokeWidth: 1, dash: '4 3' });
  expect(c.text).toBe('Group');
});

test('a container takes a category color and it is recognised again in either theme', () => {
  for (const dark of [false, true]) for (const [c] of CATEGORIES) {
    const col = containerColors(c, dark);
    expect(containerCategory(col.stroke)).toBe(c);
    expect(validShape({ ...newShape('container', 'k', 0, 0, snap, dark), style: { ...col, strokeWidth: 1, dash: '4 3' } })).toBe(true);
  }
  expect(containerCategory('#123456')).toBe('');
  expect(newShape('container', 'k', 0, 0, snap, false).style.stroke).toBe(containerColors('cyan', false).stroke);
});
test('containers are ordered behind other shapes, larger ones behind smaller', () => {
  const big = { ...newShape('container', 'big', 0, 0, snap, false), w: 400, h: 300 };
  const small = { ...newShape('container', 'small', 0, 0, snap, false), w: 100, h: 80 };
  const node = newShape('rect', 'n', 0, 0, snap, false);
  expect(orderShapes([node, small, big]).map(s => s.id)).toEqual(['big', 'small', 'n']);
});
