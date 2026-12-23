import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const start = async (port, env = {}) => {
  const p = spawn('node', [new URL('../dist/http.js', import.meta.url).pathname], { env: { ...process.env, PORT: String(port), ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  await new Promise(r => p.stderr.once('data', r));
  return p;
};
const procs = [];
let client;
before(async () => {
  procs.push(await start(18787, { RATE_BURST: '200' }));
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:18787/mcp')));
});
after(async () => { await client.close(); procs.forEach(p => p.kill()); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { err: !!r.isError, content: r.content }; };
const CODE = 'A [icon: server] > B: hi\nG [color: green] {\n  C\n}\nB > C';
const post = (body, headers = {}, port = 18787, path = '/mcp') => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.' + Math.floor(Math.random() * 250), 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('offers the file-free tools only', async () => {
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(t => t.name).sort(), ['check_code', 'create_diagram', 'export_diagram', 'read_diagram', 'syntax_reference']);
  for (const t of tools) assert.ok(!('path' in (t.inputSchema.properties ?? {})) && !('file' in (t.inputSchema.properties ?? {})), t.name);
});
test('returns results as text and images, writing nothing', async () => {
  assert.match((await call('check_code', { code: CODE })).content[0].text, /3 nodes, 1 groups, 2 edges/);
  assert.match((await call('export_diagram', { code: CODE, format: 'svg', background: 'transparent' })).content[0].text, /^<svg/);
  const png = (await call('export_diagram', { code: CODE, format: 'png' })).content[0];
  assert.equal(png.type, 'image'); assert.equal(png.mimeType, 'image/png');
  assert.deepEqual([...Buffer.from(png.data, 'base64').subarray(1, 4)], [0x50, 0x4e, 0x47]);
  const json = (await call('create_diagram', { code: CODE })).content[0].text;
  assert.equal(JSON.parse(json).source, CODE);
  assert.equal((await call('read_diagram', { json })).content[0].text, CODE);
});
test('rejects input over the limits with a message', async () => {
  const long = await call('check_code', { code: 'A > B\n'.repeat(5000) });
  assert.ok(long.err); assert.match(long.content[0].text, /20000/);
  const many = Array.from({ length: 301 }, (_, i) => `N${i}`).join('\n');
  const r = await call('check_code', { code: many });
  assert.ok(r.err); assert.match(r.content[0].text, /limit here is 300/);
  assert.ok((await call('export_diagram', { code: CODE, background: 'red' })).err);
});
test('only POST /mcp, no browsers, JSON only', async () => {
  assert.equal((await fetch('http://127.0.0.1:18787/mcp')).status, 405);
  assert.equal((await fetch('http://127.0.0.1:18787/nope')).status, 404);
  assert.equal((await fetch('http://127.0.0.1:18787/healthz')).status, 200);
  assert.equal((await post({}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('x', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('{not json')).status, 400);
  assert.equal((await post('x'.repeat(200_000).replace(/^/, '"')+'"')).status, 413);
});
test('limits each client address, and a different address is not affected', async () => {
  const p = await start(18788, { RATE_BURST: '3', RATE_PER_MIN: '1' });
  procs.push(p);
  const ping = (ip) => post({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-forwarded-for': ip }, 18788);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await ping('203.0.113.9')).status);
  assert.deepEqual(codes.slice(0, 3).every(c => c !== 429), true, codes);
  assert.equal(codes[4], 429);
  assert.notEqual((await ping('203.0.113.10')).status, 429);
});
