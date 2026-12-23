import { expect, test } from 'vitest';
import { connectorD, diagramMarkup, endPoint, labelPoint, routePoints } from './render';
import { newDoc, type Connector } from './types';

const base = (from: Connector['from'], route: Connector['route']): Connector => ({
  id: 'c', from, to: { x: 200, y: 200 }, route,
  style: { stroke: '#000', strokeWidth: 2, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'triangle', size: 12 },
});

test('elbow leaves a top/bottom port vertically and a side port horizontally', () => {
  const doc = newDoc();
  doc.shapes.push({ id: 's', type: 'rect', x: 0, y: 0, w: 100, h: 60, text: '', style: { fill: '#fff', stroke: '#000', strokeWidth: 1 } });
  expect(routePoints(doc, base({ shapeId: 's', port: 'bottom' }, 'elbow'))).toEqual([{ x: 50, y: 60 }, { x: 50, y: 130 }, { x: 200, y: 130 }, { x: 200, y: 200 }]);
  expect(routePoints(doc, base({ shapeId: 's', port: 'right' }, 'elbow'))).toEqual([{ x: 100, y: 30 }, { x: 150, y: 30 }, { x: 150, y: 200 }, { x: 200, y: 200 }]);
  // the bends are rounded with a radius of 8, and the ends stay where they were
  expect(connectorD(doc, base({ shapeId: 's', port: 'bottom' }, 'elbow'))).toBe('M50 60L50 122Q50 130 58 130L192 130Q200 130 200 138L200 200');
});
test('a connector to a missing shape is skipped', () => {
  expect(connectorD(newDoc(), base({ shapeId: 'gone', port: 'top' }, 'straight'))).toBeNull();
});
test('elbow arrives along the end port: vertically at top/bottom, horizontally at left/right', () => {
  const doc = newDoc();
  const box = (id: string, x: number, y: number) => ({ id, type: 'rect' as const, x, y, w: 100, h: 60, text: '', style: { fill: '#fff', stroke: '#000', strokeWidth: 1 } });
  doc.shapes.push(box('a', 0, 0), box('b', 200, 200));
  const c = (fp: 'right' | 'bottom', tp: 'top' | 'left'): Connector => ({ ...base({ shapeId: 'a', port: fp }, 'elbow'), to: { shapeId: 'b', port: tp } });
  const last = (cc: Connector) => routePoints(doc, cc)!.slice(-2);
  expect(last(c('right', 'top'))).toEqual([{ x: 250, y: 30 }, { x: 250, y: 200 }]);   // ends going down into the top
  expect(last(c('bottom', 'left'))).toEqual([{ x: 50, y: 230 }, { x: 200, y: 230 }]); // ends going right into the left side
  expect(routePoints(doc, c('right', 'left'))!.length).toBe(4);
  expect(routePoints(doc, c('bottom', 'top'))!.length).toBe(4);
});
test('a short segment shrinks the corner radius instead of overshooting', () => {
  const doc = newDoc();
  const d = connectorD(doc, { ...base({ x: 0, y: 0 }, 'elbow'), to: { x: 10, y: 4 } })!;
  expect(d).toBe('M0 0L3 0Q5 0 5 2L5 2Q5 4 7 4L10 4'); // the 4-long middle segment allows a radius of 2
});
test('a label sits at the middle of the route and the line is masked behind it', () => {
  const doc = newDoc();
  const c: Connector = { ...base({ x: 0, y: 0 }, 'straight'), to: { x: 100, y: 0 }, label: 'calls <API>' };
  doc.connectors.push(c);
  expect(labelPoint(routePoints(doc, c)!)).toEqual({ x: 50, y: 0 });
  const m = diagramMarkup(doc);
  expect(m).toContain('mask="url(#k-c)"');
  expect(m).toContain('calls &lt;API&gt;');
  expect(diagramMarkup({ ...doc, connectors: [{ ...c, label: undefined }] })).not.toContain('mask');
});
test('connectors that share a side are spread along it, ordered by their other ends', () => {
  const doc = newDoc();
  const box = (id: string, x: number, y: number) => ({ id, type: 'rect' as const, x, y, w: 100, h: 40, text: '', style: { fill: '#fff', stroke: '#000', strokeWidth: 1 } });
  doc.shapes.push(box('a', 0, 100), box('up', 300, 0), box('down', 300, 200), box('mid', 300, 100));
  const link = (id: string, to: string): Connector => ({ ...base({ shapeId: 'a', port: 'right' }, 'elbow'), id, to: { shapeId: to, port: 'left' } });
  doc.connectors.push(link('c1', 'down'), link('c2', 'up'));
  const ys = doc.connectors.map(c => endPoint(doc, c, 'from')!.y);
  expect(ys).toEqual([127, 114]); // 'down' is below, so it leaves lower; the side's middle is 120, step 13, so 120 +/- 6.5 rounded
  doc.connectors.push(link('c3', 'mid'));
  expect(doc.connectors.map(c => endPoint(doc, c, 'from')!.y)).toEqual([130, 110, 120]); // three: step 10, the middle one stays put
  expect(doc.connectors.map(c => endPoint(doc, c, 'to')!.y).every(y => [20, 220, 120].includes(y))).toBe(true); // lone ends stay at the middle
  const only = { ...doc, connectors: [doc.connectors[0]] };
  expect(endPoint(only, only.connectors[0], 'from')).toEqual({ x: 100, y: 120 }); // a lone connector keeps the middle
});
