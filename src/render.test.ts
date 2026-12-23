import { expect, test } from 'vitest';
import { connectorD } from './render';
import { newDoc, type Connector } from './types';

const base = (from: Connector['from'], route: Connector['route']): Connector => ({
  id: 'c', from, to: { x: 200, y: 200 }, route,
  style: { stroke: '#000', strokeWidth: 2, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'triangle', size: 12 },
});

test('elbow leaves a top/bottom port vertically and a side port horizontally', () => {
  const doc = newDoc();
  doc.shapes.push({ id: 's', type: 'rect', x: 0, y: 0, w: 100, h: 60, text: '', style: { fill: '#fff', stroke: '#000', strokeWidth: 1 } });
  expect(connectorD(doc, base({ shapeId: 's', port: 'bottom' }, 'elbow'))).toBe('M50 60V130H200V200');
  expect(connectorD(doc, base({ shapeId: 's', port: 'right' }, 'elbow'))).toBe('M100 30H150V200H200');
});
test('a connector to a missing shape is skipped', () => {
  expect(connectorD(newDoc(), base({ shapeId: 'gone', port: 'top' }, 'straight'))).toBeNull();
});
