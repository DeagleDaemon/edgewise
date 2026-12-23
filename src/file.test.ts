import { expect, test } from 'vitest';
import { parseDoc, serialize } from './file';
import { newDoc, type Doc } from './types';

const sample = (): Doc => {
  const d = newDoc();
  d.grid.snap = false;
  d.shapes = [
    { id: 'a', type: 'rounded', x: 8, y: 16, w: 128, h: 64, text: 'Quote " and <b> & ünï', style: { fill: '#fde3db', stroke: '#e8431f', strokeWidth: 2.5, textColor: '#ffffff' }, groupId: 'g' },
    { id: 'b', type: 'cylinder', x: 300.5, y: -40, w: 64, h: 96, text: '', style: { fill: '#ffffff', stroke: '#7a8194', strokeWidth: 0 }, groupId: 'g' },
    { id: 'c', type: 'text', x: 0, y: 200, w: 96, h: 32, text: 'Text', style: { fill: '#ffffff', stroke: '#7a8194', strokeWidth: 1.5 } },
  ];
  d.connectors = [
    { id: 'x', from: { shapeId: 'a', port: 'right' }, to: { shapeId: 'b', port: 'left' }, route: 'elbow', style: { stroke: '#7a8194', strokeWidth: 1.5, dash: '8 6' }, startArrow: { type: 'diamond', size: 14 }, endArrow: { type: 'open', size: 12 } },
    { id: 'y', from: { shapeId: 'c', port: 'top' }, to: { x: 120.5, y: 330 }, route: 'straight', style: { stroke: '#00758f', strokeWidth: 2.5, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'circle', size: 12 } },
  ];
  return d;
};

test('save then open gives back exactly the same data', () => {
  const d = sample();
  const text = serialize(d);
  const r = parseDoc(text);
  if ('error' in r) throw new Error(r.error);
  expect(r.doc).toEqual(d);
  expect(serialize(r.doc)).toBe(text); // and saving again changes nothing
});
test('an empty diagram round-trips', () => {
  const r = parseDoc(serialize(newDoc()));
  expect('doc' in r && r.doc).toEqual(newDoc());
});

const withEdit = (f: (d: Doc) => void) => { const d = sample(); f(d); return parseDoc(JSON.stringify(d)); };
const err = (r: ReturnType<typeof parseDoc>) => ('error' in r ? r.error : null);

test('rejects files that are not diagrams', () => {
  expect(err(parseDoc('nope'))).toBe('It is not valid JSON.');
  expect(err(parseDoc('{"a":1}'))).toBe('It is not an Edgewise diagram.');
  expect(err(parseDoc('[]'))).toBe('It is not an Edgewise diagram.');
});
test('rejects a newer version', () => {
  expect(err(parseDoc(JSON.stringify({ ...sample(), version: 2 })))).toBe('It was saved by a newer version of Edgewise.');
});
test('names the bad shape and connector', () => {
  expect(err(withEdit(d => { d.shapes[1].w = -1; }))).toBe('Shape 2 is invalid.');
  expect(err(withEdit(d => { d.connectors[1].route = 'wavy' as never; }))).toBe('Connector 2 is invalid.');
});
test('rejects duplicate ids and dangling connectors', () => {
  expect(err(withEdit(d => { d.shapes[1].id = 'a'; }))).toBe('Two items share the same id.');
  expect(err(withEdit(d => { d.shapes.pop(); }))).toBe('A connector points at a shape that is not in the file.');
});
test('rejects markup in the text colour', () => {
  expect(err(withEdit(d => { d.shapes[0].style.textColor = '#fff" onload="alert(1)'; }))).toBe('Shape 1 is invalid.');
});
test('rejects markup in colours', () => {
  expect(err(withEdit(d => { d.shapes[0].style.fill = '#fff" onload="alert(1)'; }))).toBe('Shape 1 is invalid.');
});
