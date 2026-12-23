import { expect, test } from 'vitest';
import { exportBox, svgString } from './export';
import { newDoc, type Doc } from './types';

const doc = (): Doc => {
  const d = newDoc();
  d.shapes = [
    { id: 'a', type: 'rect', x: 100, y: 50, w: 128, h: 64, text: 'A <&> "b"', style: { fill: '#ffffff', stroke: '#7a8194', strokeWidth: 1.5, textColor: '#ffffff' } },
    { id: 'b', type: 'ellipse', x: 400, y: 200, w: 64, h: 64, text: '', style: { fill: '#e8e5ff', stroke: '#5b4bdb', strokeWidth: 1.5 } },
  ];
  d.connectors = [{ id: 'c', from: { shapeId: 'a', port: 'right' }, to: { shapeId: 'b', port: 'top' }, route: 'elbow',
    style: { stroke: '#7a8194', strokeWidth: 1.5, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'open', size: 12 } }];
  return d;
};

test('an empty canvas has nothing to export', () => {
  expect(exportBox(newDoc())).toBeNull();
  expect(svgString(newDoc(), null)).toBeNull();
});
test('the viewBox is the content plus padding', () => {
  expect(exportBox(doc())).toEqual({ x: 76, y: 26, w: 412, h: 262 });
});
test('transparent export has no background rectangle, opaque has one covering the whole box', () => {
  const t = svgString(doc(), null)!;
  expect(t.svg.match(/<rect/g)).toBeNull();
  const o = svgString(doc(), '#ffffff')!;
  expect(o.svg).toContain('<rect x="76" y="26" width="412" height="262" fill="#ffffff"/>');
  expect(o.svg.indexOf('<rect')).toBeLessThan(o.svg.indexOf('<path')); // behind everything
});
test('text is exported in the colour it is shown in, with the ink default when unset', () => {
  const d = doc();
  d.shapes[1].text = 'B';
  const { svg } = svgString(d, null)!;
  expect(svg).toContain('fill="#ffffff">A &lt;');
  expect(svg).toContain('fill="#14213d">B<');
});
test('the export carries the diagram only, escaped, with no editor attributes', () => {
  const { svg } = svgString(doc(), null)!;
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  expect(svg).toContain('A &lt;&amp;&gt; &quot;b&quot;');
  for (const editorOnly of ['id="grid"', 'data-handle', 'data-port', 'data-id', 'pointer-events', 'var(--']) expect(svg).not.toContain(editorOnly);
});
