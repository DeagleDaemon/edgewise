import { expect, test } from 'vitest';
import { parseDoc, serialize } from '../file';
import { diagramMarkup } from '../render';
import { compile } from './build';
import { parse } from './parse';

const FULL = `// a comment
title Cloud
Lambda [icon: aws-lambda]
S3 [icon: aws-s3]
VPC Subnet [color: violet] {
  Main Server {
    Server [icon: server]
    Data [icon: db]
  }
  Queue [icon: box]
  Compute Nodes [color: red] {
    Worker1
    Worker2
  }
}
Analytics [icon: aws-redshift]
Server > Queue
Queue > Worker1, Worker2
S3 < Data
Compute Nodes > Analytics: results [style: dashed]
Lambda - S3
Server <> Data
`;
const ok = (src: string, o = {}) => { const r = compile(src, o); if (!('doc' in r)) throw new Error(JSON.stringify(r.errors)); return r.doc; };
const errs = (src: string) => { const r = compile(src); if ('doc' in r) throw new Error('expected errors'); return r.errors; };

test('parses nodes, nested groups and every edge operator', () => {
  const p = parse(FULL);
  expect(p.errors).toEqual([]);
  expect(p.title).toBe('Cloud');
  expect(p.nodes.get('Worker1')!.parent!.name).toBe('Compute Nodes');
  expect(p.nodes.get('Main Server')!.group).toBe(true);
  const e = (a: string, b: string) => p.edges.find(x => x.from === a && x.to === b)!;
  expect(e('Server', 'Queue')).toMatchObject({ start: false, end: true });
  expect(e('Data', 'S3')).toMatchObject({ end: true }); // "<" points the other way
  expect(e('Lambda', 'S3')).toMatchObject({ start: false, end: false });
  expect(e('Server', 'Data')).toMatchObject({ start: true, end: true });
  expect(e('Compute Nodes', 'Analytics')).toMatchObject({ label: 'results', props: { style: 'dashed' } });
  expect(p.edges.filter(x => x.from === 'Queue')).toHaveLength(2);
});
test('a hyphen inside a name is a name, a spaced hyphen is an edge', () => {
  const p = parse('Auto-scaling > Load balancer - DB');
  expect([...p.nodes.keys()]).toEqual(['Auto-scaling', 'Load balancer', 'DB']);
  expect(p.edges).toHaveLength(2);
});
test('quoted names keep commas and operators', () => {
  const p = parse('"A, B" > "C > D"');
  expect([...p.nodes.keys()]).toEqual(['A, B', 'C > D']);
});
test('errors carry their line number and say what to do', () => {
  expect(errs('A > ')).toEqual([{ line: 1, message: 'The > needs a name after it.' }]);
  expect(errs('A\n}')[0]).toMatchObject({ line: 2 });
  expect(errs('G {\nA')[0].message).toMatch(/never closed/);
  expect(errs('A [icon: nope]')[0].message).toMatch(/is not an icon/);
  expect(errs('A [color: red]')[0].message).toMatch(/not a node property/);
  expect(errs('G [color: pink] {\n}')[0].message).toMatch(/not a color/);
  expect(errs('direction left')[0].message).toMatch(/right or down/);
  expect(errs('A > B [style: wavy]: x')[0].line).toBe(1);
});
test('the compiled document is valid, on the 8px grid, and round trips through the file format', () => {
  const doc = ok(FULL);
  const back = parseDoc(serialize(doc));
  expect('doc' in back && back.doc).toEqual(JSON.parse(JSON.stringify(doc)));
  for (const s of doc.shapes) expect([s.id, s.x % 8, s.y % 8, s.w % 8, s.h % 8]).toEqual([s.id, 0, 0, 0, 0]);
  expect(doc.source).toBe(FULL);
  expect(doc.connectors).toHaveLength(parse(FULL).edges.length);
});
test('children sit inside their group and nodes in different ranks do not overlap', () => {
  const doc = ok(FULL);
  const by = (t: string) => doc.shapes.find(s => s.text === t)!;
  const inside = (a: typeof doc.shapes[0], g: typeof doc.shapes[0]) => a.x >= g.x && a.y >= g.y && a.x + a.w <= g.x + g.w && a.y + a.h <= g.y + g.h;
  expect(inside(by('Worker1'), by('Compute Nodes'))).toBe(true);
  expect(inside(by('Compute Nodes'), by('VPC Subnet'))).toBe(true);
  expect(inside(by('Server'), by('Main Server'))).toBe(true);
  const leaves = doc.shapes.filter(s => s.type !== 'container' && s.type !== 'text');
  for (const a of leaves) for (const b of leaves) if (a !== b) {
    expect([a.text, b.text, a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h]).toEqual([a.text, b.text, false]);
  }
});
test('edges run in the direction of the layout, and down mode stacks ranks vertically', () => {
  const r = ok('A > B > C');
  const x = (n: string) => r.shapes.find(s => s.text === n)!.x;
  expect(x('A')).toBeLessThan(x('B')); expect(x('B')).toBeLessThan(x('C'));
  const d = ok('direction down\nA > B');
  expect(d.shapes[1].y).toBeGreaterThan(d.shapes[0].y);
  expect(d.connectors[0].from).toMatchObject({ port: 'bottom' });
});
test('a cycle still lays out', () => {
  const d = ok('A > B > C > A');
  expect(d.shapes).toHaveLength(3);
});
test('groups take category colors per theme, and the output renders without a grid', () => {
  const light = ok('G [color: red] {\n A\n}'), dark = ok('G [color: red] {\n A\n}', { dark: true });
  expect(light.shapes[0].style.stroke).not.toBe(dark.shapes[0].style.stroke);
  expect(diagramMarkup(ok(FULL))).toContain('data-id="n-lambda"');
});
test('referring to a node before declaring it moves it into the group that declares it', () => {
  const p = parse('A > B\nG {\n B\n}');
  expect(p.nodes.get('B')!.parent!.name).toBe('G');
  expect(p.roots.map(n => n.name)).toEqual(['A', 'G']);
});

test('describe turns a drawn diagram back into code that builds the same structure', async () => {
  const { describe } = await import('./describe');
  const first = ok(FULL);
  first.source = undefined as never; delete first.source;
  const code = describe(first);
  const again = ok(code);
  const key = (d: typeof first) => ({
    nodes: d.shapes.filter(s => s.type !== 'text').map(s => [s.text, s.type, s.icon ?? null]).sort(),
    edges: d.connectors.map(c => [(c.from as { shapeId: string }).shapeId, (c.to as { shapeId: string }).shapeId, c.label ?? null, c.startArrow.type, c.endArrow.type]).length,
  });
  expect(key(again).nodes).toEqual(key(first).nodes);
  expect(key(again).edges).toBe(key(first).edges);
  expect(parse(code).nodes.get('Worker1')!.parent!.name).toBe('Compute Nodes');
});
