import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let client, dir;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'edgewise-mcp-'));
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: 'node', args: [new URL('../dist/server.js', import.meta.url).pathname] }));
});
after(() => client.close());
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { err: !!r.isError, text: r.content[0].text }; };
const CODE = 'title T\nWeb [icon: user] > API [icon: server]: calls\nAPI > DB [icon: db]';

test('lists its tools', async () => {
  const names = (await client.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['check_code', 'create_diagram', 'export_diagram', 'read_diagram', 'syntax_reference']);
});
test('check_code reports line numbers', async () => {
  assert.match((await call('check_code', { code: CODE })).text, /3 nodes, 0 groups, 2 edges/);
  const bad = await call('check_code', { code: 'A > B\nC [icon: nope]' });
  assert.ok(bad.err); assert.match(bad.text, /^Line 2: /);
});
test('create_diagram writes a file the app can open, and read_diagram gives the code back', async () => {
  const path = join(dir, 'd.json');
  assert.match((await call('create_diagram', { code: CODE, path })).text, /Wrote/);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).source, CODE);
  assert.equal((await call('read_diagram', { file: path })).text, CODE);
});
test('export_diagram writes SVG and PNG, from code or from a file', async () => {
  const svg = join(dir, 'a.svg'), png = join(dir, 'a.png'), png2 = join(dir, 'b.png');
  assert.ok(!(await call('export_diagram', { code: CODE, path: svg, background: 'transparent' })).err);
  assert.match(await readFile(svg, 'utf8'), /^<svg[^>]*>/);
  assert.ok(!(await call('export_diagram', { code: CODE, path: png })).err);
  assert.deepEqual([...(await readFile(png)).subarray(1, 4)], [0x50, 0x4e, 0x47]);
  assert.ok(!(await call('export_diagram', { file: join(dir, 'd.json'), path: png2, theme: 'dark' })).err);
  assert.ok((await stat(png2)).size > 1000);
});
test('refuses bad input with a message instead of crashing', async () => {
  assert.ok((await call('export_diagram', { code: CODE, path: join(dir, 'x.txt') })).err);
  assert.ok((await call('export_diagram', { path: join(dir, 'x.svg') })).err);
  assert.ok((await call('export_diagram', { code: CODE, path: join(dir, 'x.svg'), background: 'red' })).err);
  assert.ok((await call('read_diagram', { file: join(dir, 'missing.json') })).err);
});
