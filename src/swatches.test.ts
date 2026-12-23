import { expect, test } from 'vitest';
import { FILL, STROKE, parseHex, recolor } from './swatches';
import { validShape } from './validate';
import { newConnector, newShape } from './defaults';
import { newDoc } from './types';

const snap = (v: number) => v;

test('every swatch is a value the file format accepts, in both themes', () => {
  const base = newShape('rect', 'a', 0, 0, snap, false);
  for (const s of [...STROKE, ...FILL]) for (const v of [s.light, s.dark]) {
    expect(validShape({ ...base, style: { ...base.style, fill: v, stroke: v === 'none' ? '#000000' : v, textColor: v === 'none' ? '#000000' : v } }), `${s.name} ${v}`).toBe(true);
  }
});
test('swatch names are unique within a palette, and only Fill has None', () => {
  for (const p of [STROKE, FILL]) expect(new Set(p.map(s => s.name)).size).toBe(p.length);
  expect(STROKE.some(s => s.light === 'none')).toBe(false);
  expect(FILL[0].light).toBe('none');
});
test('typed colors are normalised or refused', () => {
  expect(parseHex('00758F')).toBe('#00758f');
  expect(parseHex(' #ABC ')).toBe('#abc');
  expect(parseHex('#11223344')).toBe('#11223344');
  expect(parseHex('red')).toBeNull();
  expect(parseHex('#12')).toBeNull();
  expect(parseHex('#12345g')).toBeNull();
});

test('switching theme swaps swatch colors for their counterpart and leaves the rest', () => {
  const doc = newDoc();
  const node = newShape('rect', 'n', 0, 0, snap, false), box = newShape('container', 'k', 0, 0, snap, false);
  node.style.stroke = '#5b4bdb'; node.style.fill = '#e8e5ff'; // violet and its tint
  const custom = newShape('rect', 'c', 0, 0, snap, false); custom.style.stroke = '#123456';
  const edge = newConnector('e', { x: 0, y: 0 }, { x: 9, y: 9 }, false);
  doc.shapes.push(node, box, custom); doc.connectors.push(edge);
  expect(recolor(doc, true)).toBe(true);
  expect([node.style.stroke, node.style.fill, node.style.textColor]).toEqual(['#a79bff', '#2a2559', '#edebe4']);
  expect([box.style.stroke, box.style.fill, box.style.textColor]).toEqual(['#22d3ee', '#0b3a448c', '#22d3ee']); // the 55% alpha is kept
  expect([edge.style.stroke, edge.style.textColor]).toEqual(['#8a93a8', '#edebe4']);
  expect(custom.style.stroke).toBe('#123456'); // typed by hand: no counterpart
  expect(node.style.fill === 'none' || newShape('rect', 'x', 0, 0, snap, false).style.fill === 'none').toBe(true);
  expect(recolor(doc, false)).toBe(true); // and back again, exactly as it was
  expect([node.style.stroke, node.style.fill, box.style.fill, edge.style.stroke]).toEqual(['#5b4bdb', '#e8e5ff', '#d4f4fa8c', '#7a8194']);
  expect(recolor(doc, false)).toBe(false); // nothing left to change
});
