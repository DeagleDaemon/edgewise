import { expect, test } from 'vitest';
import { buildClip, instantiate, parseClip } from './clipboard';
import { newDoc, type Connector, type Shape } from './types';

const sh = (id: string, x: number, groupId?: string): Shape => ({
  id, type: 'rect', x, y: 0, w: 64, h: 32, text: `box ${id}`, style: { fill: '#ffffff', stroke: '#7a8194', strokeWidth: 1.5 }, ...(groupId ? { groupId } : {}),
});
const cn = (id: string, from: string, to: string): Connector => ({
  id, from: { shapeId: from, port: 'right' }, to: { shapeId: to, port: 'left' }, route: 'elbow',
  style: { stroke: '#7a8194', strokeWidth: 1.5, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'open', size: 12 },
});
const docOf = () => {
  const d = newDoc();
  d.shapes = [sh('a', 0, 'g1'), sh('b', 100, 'g1'), sh('c', 200)];
  d.connectors = [cn('ab', 'a', 'b'), cn('bc', 'b', 'c')];
  return d;
};
let n = 0;
const nid = () => `new${++n}`;

test('copy keeps only connectors with both ends selected', () => {
  const clip = parseClip(buildClip(docOf(), new Set(['a', 'b']))!)!;
  expect(clip.shapes.map(s => s.id)).toEqual(['a', 'b']);
  expect(clip.connectors.map(c => c.id)).toEqual(['ab']);
});
test('paste remaps shape, group and connector ids and offsets positions', () => {
  const clip = parseClip(buildClip(docOf(), new Set(['a', 'b']))!)!;
  const p = instantiate(clip, 16, nid);
  expect(p.shapes.map(s => s.x)).toEqual([16, 116]);
  expect(p.shapes[0].groupId).toBeDefined();
  expect(p.shapes[0].groupId).toBe(p.shapes[1].groupId);
  expect(p.shapes[0].groupId).not.toBe('g1');
  const c = p.connectors[0];
  expect(c.from).toEqual({ shapeId: p.shapes[0].id, port: 'right' });
  expect(c.to).toEqual({ shapeId: p.shapes[1].id, port: 'left' });
  expect(JSON.stringify(p)).not.toMatch(/"(a|b|g1|ab)"/); // no old id leaks through
});
test('paste drops a connector whose end is not in the clip', () => {
  const clip = { shapes: [sh('a', 0)], connectors: [cn('ab', 'a', 'b')] };
  expect(instantiate(clip, 16, nid).connectors).toEqual([]);
});
test('ungrouped shapes stay ungrouped', () => {
  const p = instantiate({ shapes: [sh('c', 0)], connectors: [] }, 0, nid);
  expect('groupId' in p.shapes[0]).toBe(false);
});
test('parseClip rejects plain text and markup injection', () => {
  expect(parseClip('hello')).toBeNull();
  expect(parseClip('{"edgewise":2,"shapes":[],"connectors":[]}')).toBeNull();
  const bad = { edgewise: 1, shapes: [{ ...sh('a', 0), style: { fill: 'red" onload="x', stroke: '#000', strokeWidth: 1 } }], connectors: [] };
  expect(parseClip(JSON.stringify(bad))).toBeNull();
  const badId = { edgewise: 1, shapes: [{ ...sh('a"><script>', 0) }], connectors: [] };
  expect(parseClip(JSON.stringify(badId))).toBeNull();
});
