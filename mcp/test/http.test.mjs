import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../dist/app.js';
import { hashPassword } from '../dist/auth.js';
import { memoryStore } from '../dist/store.js';

const ORIGIN = 'https://edgewise.test', PW = 'correct horse battery';
const store = memoryStore();
let srv, base, ip = 0;
const site = mkdtempSync(join(tmpdir(), 'ew-site-'));
mkdirSync(join(site, 'public', 'assets'), { recursive: true });
writeFileSync(join(site, 'secret.txt'), 'outside the site');
writeFileSync(join(site, 'public', 'index.html'), '<title>the app</title>');
writeFileSync(join(site, 'public', 'login.html'), '<title>sign in</title>');
writeFileSync(join(site, 'public', 'assets', 'a.js'), 'console.log(1)');
const fresh = () => `198.51.100.${++ip}`; // each test is a different client address, so one test's tries do not limit another
before(async () => {
  await store.createUser('ann@example.com', await hashPassword(PW));
  srv = createApp({ store, publicOrigin: ORIGIN, staticDir: join(site, 'public'), secureCookies: false, burst: 200, perMin: 6000 });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const req = (path, { method = 'POST', body, headers = {}, origin = ORIGIN, from = fresh() } = {}) => fetch(base + path, {
  method, redirect: 'manual',
  headers: { 'x-forwarded-for': from, ...(origin ? { origin } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
  body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
});
const login = async (email = 'ann@example.com', password = PW, from) => {
  const r = await req('/api/login', { body: { email, password }, from });
  return { r, cookie: r.headers.get('set-cookie')?.split(';')[0] };
};

test('the app itself is closed: every page redirects to /login until you sign in', async () => {
  for (const p of ['/', '/index.html', '/assets/a.js', '/anything', '/../secret.txt', '/%2e%2e/secret.txt', '/login.html']) {
    const r = await req(p, { method: 'GET', origin: null });
    assert.equal(r.status, 302, p); assert.equal(r.headers.get('location'), '/login', p);
    assert.equal(await r.text(), '', p);
  }
  assert.equal((await req('/', { method: 'GET', origin: null, headers: { cookie: 'ew_session=nope' } })).status, 302);
  assert.equal((await req('/', { method: 'HEAD', origin: null })).status, 302);
});
test('/login is the one public page, and sends a signed-in browser on to the app', async () => {
  const r = await req('/login', { method: 'GET', origin: null });
  assert.equal(r.status, 200); assert.equal(await r.text(), '<title>sign in</title>');
  assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const { cookie } = await login();
  const again = await req('/login', { method: 'GET', origin: null, headers: { cookie } });
  assert.equal(again.status, 302); assert.equal(again.headers.get('location'), '/');
});
test('once signed in the app is served, and nothing outside its folder is', async () => {
  const { cookie } = await login(), get = p => req(p, { method: 'GET', origin: null, headers: { cookie } });
  const home = await get('/');
  assert.equal(home.status, 200); assert.equal(await home.text(), '<title>the app</title>'); assert.equal(home.headers.get('cache-control'), 'no-cache');
  const js = await get('/assets/a.js');
  assert.equal(js.status, 200); assert.match(js.headers.get('content-type'), /javascript/); assert.match(js.headers.get('cache-control'), /immutable/);
  for (const p of ['/missing.html', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/%00', '/%zz']) assert.ok([400, 404].includes((await get(p)).status), p);
  assert.equal((await req('/', { body: {}, headers: { cookie } })).status, 405);
  await req('/api/logout', { body: {}, headers: { cookie } });
  assert.equal((await req('/', { method: 'GET', origin: null, headers: { cookie } })).status, 302); // signed out means closed again
});
test('sign-in sets a locked-down cookie and says the same thing for a wrong email and a wrong password', async () => {
  const { r, cookie } = await login();
  assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; Path=\//);
  assert.deepEqual(await (await req('/api/me', { method: 'GET', origin: null, headers: { cookie } })).json(), { email: 'ann@example.com', admin: false });
  const a = await login('ann@example.com', 'wrong password!!'), b = await login('nobody@example.com', 'wrong password!!');
  assert.equal(a.r.status, 401); assert.equal(b.r.status, 401);
  assert.equal((await a.r.json()).error, (await b.r.json()).error);
  assert.equal(a.cookie, undefined);
});
test('sign-in is case-insensitive on the email and refuses a disabled account', async () => {
  assert.equal((await login('ANN@Example.com')).r.status, 200);
  const u = await store.createUser('off@example.com', await hashPassword(PW));
  await store.setDisabled(u.id, true);
  assert.equal((await login('off@example.com')).r.status, 401);
});
test('things that change need the site as the origin and JSON', async () => {
  const { cookie } = await login();
  assert.equal((await req('/api/logout', { body: {}, origin: 'https://evil.example', headers: { cookie } })).status, 403);
  assert.equal((await req('/api/logout', { body: {}, origin: null, headers: { cookie } })).status, 403);
  assert.equal((await req('/api/tokens', { body: 'x', headers: { cookie, 'content-type': 'text/plain' } })).status, 415);
});
test('logging out ends the session', async () => {
  const { cookie } = await login();
  assert.equal((await req('/api/logout', { body: {}, headers: { cookie } })).status, 200);
  assert.equal((await req('/api/me', { method: 'GET', origin: null, headers: { cookie } })).status, 401);
});
test('repeated wrong passwords lock that email for a while, but not other accounts', async () => {
  await store.createUser('bob@example.com', await hashPassword(PW));
  const from = fresh();
  for (let i = 0; i < 5; i++) assert.equal((await login('bob@example.com', 'nope nope nope', from)).r.status, 401);
  const locked = await login('bob@example.com', PW, from);
  assert.equal(locked.r.status, 429); assert.ok(locked.r.headers.get('retry-after'));
  assert.equal((await login('ann@example.com', PW, from)).r.status, 200);
});
test('changing the password needs the current one and signs everything out', async () => {
  await store.createUser('cy@example.com', await hashPassword(PW));
  const { cookie } = await login('cy@example.com');
  assert.equal((await req('/api/password', { body: { current: 'wrong', next: 'a new password here' }, headers: { cookie } })).status, 401);
  assert.equal((await req('/api/password', { body: { current: PW, next: 'short' }, headers: { cookie } })).status, 400);
  assert.equal((await req('/api/password', { body: { current: PW, next: 'a new password here' }, headers: { cookie } })).status, 200);
  assert.equal((await req('/api/me', { method: 'GET', origin: null, headers: { cookie } })).status, 401);
  assert.equal((await login('cy@example.com', PW)).r.status, 401);
  assert.equal((await login('cy@example.com', 'a new password here')).r.status, 200);
});
test('tokens: created once, listed without the secret, revoked on request', async () => {
  const { cookie } = await login();
  const made = await (await req('/api/tokens', { body: { name: 'laptop' }, headers: { cookie } })).json();
  assert.match(made.token, /^ew_pat_/);
  const list = await (await req('/api/tokens', { method: 'GET', origin: null, headers: { cookie } })).json();
  assert.ok(list.tokens.some(t => t.name === 'laptop')); assert.ok(!JSON.stringify(list).includes(made.token));
  assert.equal((await req('/api/tokens', { body: { name: '' }, headers: { cookie } })).status, 400);
  assert.equal((await req(`/api/tokens/${made.id}`, { method: 'DELETE', headers: { cookie } })).status, 200);
  assert.equal((await req(`/api/tokens/${made.id}`, { method: 'DELETE', headers: { cookie } })).status, 404);
});
test('another account cannot revoke a token that is not theirs', async () => {
  const a = await login(), made = await (await req('/api/tokens', { body: { name: 'mine' }, headers: { cookie: a.cookie } })).json();
  await store.createUser('eve@example.com', await hashPassword(PW));
  const b = await login('eve@example.com');
  assert.equal((await req(`/api/tokens/${made.id}`, { method: 'DELETE', headers: { cookie: b.cookie } })).status, 404);
});

// ---- the MCP endpoint ----
const makeToken = async () => {
  const { cookie } = await login();
  return (await (await req('/api/tokens', { body: { name: 't' }, headers: { cookie } })).json());
};
const rpc = (headers = {}, from = fresh(), body = { jsonrpc: '2.0', id: 1, method: 'ping' }) => req('/mcp', { body, origin: null, from, headers: { accept: 'application/json, text/event-stream', ...headers } });

test('/mcp refuses a request with no token, a wrong token or only a session cookie', async () => {
  const none = await rpc();
  assert.equal(none.status, 401); assert.match(none.headers.get('www-authenticate'), /Bearer/);
  assert.equal((await rpc({ authorization: 'Bearer ew_pat_' + 'x'.repeat(43) })).status, 401);
  assert.equal((await rpc({ authorization: 'Bearer nonsense' })).status, 401);
  const { cookie } = await login();
  assert.equal((await rpc({ cookie })).status, 401);
});
test('a revoked token or a disabled account stops working at once', async () => {
  const { id, token } = await makeToken();
  assert.equal((await rpc({ authorization: `Bearer ${token}` })).status, 200);
  const { cookie } = await login();
  await req(`/api/tokens/${id}`, { method: 'DELETE', headers: { cookie } });
  assert.equal((await rpc({ authorization: `Bearer ${token}` })).status, 401);
  const u = await store.createUser('dee@example.com', await hashPassword(PW));
  const c = await login('dee@example.com'), t2 = await (await req('/api/tokens', { body: { name: 'x' }, headers: { cookie: c.cookie } })).json();
  await store.setDisabled(u.id, true);
  assert.equal((await rpc({ authorization: `Bearer ${t2.token}` })).status, 401);
});
test('with a token, a real MCP client gets the file-free tools', async () => {
  const { token } = await makeToken();
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': fresh() } } }));
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(t => t.name).sort(), ['check_code', 'create_diagram', 'export_diagram', 'read_diagram', 'save_diagram', 'syntax_reference']);
  for (const t of tools) assert.ok(!('path' in (t.inputSchema.properties ?? {})) && !('file' in (t.inputSchema.properties ?? {})), t.name);
  const CODE = 'A [icon: server] > B: hi\nG [color: green] {\n  C\n}\nB > C';
  const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { err: !!r.isError, content: r.content }; };
  assert.match((await call('check_code', { code: CODE })).content[0].text, /3 nodes, 1 groups, 2 edges/);
  assert.match((await call('export_diagram', { code: CODE, format: 'svg', background: 'transparent' })).content[0].text, /^<svg/);
  const png = (await call('export_diagram', { code: CODE, format: 'png' })).content[0];
  assert.equal(png.type, 'image'); assert.deepEqual([...Buffer.from(png.data, 'base64').subarray(1, 4)], [0x50, 0x4e, 0x47]);
  const json = (await call('create_diagram', { code: CODE })).content[0].text;
  assert.equal(JSON.parse(json).source, CODE);
  assert.equal((await call('read_diagram', { json })).content[0].text, CODE);
  const long = await call('check_code', { code: 'A > B\n'.repeat(5000) });
  assert.ok(long.err); assert.match(long.content[0].text, /20000/);
  const many = await call('check_code', { code: Array.from({ length: 301 }, (_, i) => `N${i}`).join('\n') });
  assert.ok(many.err); assert.match(many.content[0].text, /limit here is 300/);
  assert.ok((await call('export_diagram', { code: CODE, background: 'red' })).err);
  await client.close();
});
test('only POST on /mcp, no browsers, JSON only, bounded bodies', async () => {
  const { token } = await makeToken(), auth = { authorization: `Bearer ${token}` };
  assert.equal((await req('/mcp', { method: 'GET', origin: null })).status, 405);
  assert.equal((await req('/nope', { method: 'GET', origin: null })).status, 302); // signed out: even a missing page only says go to /login
  assert.equal((await req('/healthz', { method: 'GET', origin: null })).status, 200);
  assert.equal((await req('/mcp', { body: {}, origin: 'https://evil.example', headers: auth })).status, 403);
  assert.equal((await req('/mcp', { body: 'x', origin: null, headers: { ...auth, 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await rpc(auth, fresh(), '{not json')).status, 400);
  assert.equal((await rpc(auth, fresh(), '"' + 'x'.repeat(200_000) + '"')).status, 413);
});
test('limits each client address on /mcp, and a different address is not affected', async () => {
  const lim = createApp({ store, publicOrigin: ORIGIN, secureCookies: false, burst: 3, perMin: 1 });
  await new Promise(r => lim.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${lim.address().port}/mcp`;
  const ping = from => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': from }, body: '{}' });
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await ping('203.0.113.9')).status);
  assert.ok(codes.slice(0, 3).every(c => c !== 429), codes); assert.equal(codes[4], 429);
  assert.notEqual((await ping('203.0.113.10')).status, 429);
  lim.close();
});

// ---- the audit log ----
test('the audit log records sign-ins, token changes, tool use and app activity, and never secrets or diagram code', async () => {
  const email = 'audit@example.com', from = fresh();
  await store.createUser(email, await hashPassword(PW));
  const bad = await login(email, 'my secret wrong guess', from);
  assert.equal(bad.r.status, 401);
  await login('ghost@example.com', 'another wrong guess', from);
  const { cookie, r } = await login(email, PW, from);
  assert.equal(r.status, 200);
  const made = await (await req('/api/tokens', { body: { name: 'audit laptop' }, headers: { cookie }, from })).json();
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { authorization: `Bearer ${made.token}`, 'x-forwarded-for': from } } }));
  await client.callTool({ name: 'check_code', arguments: { code: 'SecretNode > OtherSecret' } });
  await client.close();
  assert.equal((await req('/api/activity', { body: { action: 'export_png' }, headers: { cookie }, from })).status, 200);
  assert.equal((await req('/api/activity', { body: { action: 'drop tables' }, headers: { cookie }, from })).status, 400);
  await req(`/api/tokens/${made.id}`, { method: 'DELETE', headers: { cookie }, from });
  await req('/api/logout', { body: {}, headers: { cookie }, from });
  await rpc({ authorization: 'Bearer ew_pat_' + 'y'.repeat(43) }, from);

  const mine = (await store.auditList({ email, limit: 100 })).reverse().map(x => [x.action, x.detail]);
  assert.deepEqual(mine, [
    ['login_failed', 'wrong password'], ['login', null], ['token_created', 'audit laptop'], ['mcp_tool', 'check_code'],
    ['app_export_png', null], ['token_revoked', 'audit laptop'], ['logout', null],
  ]);
  const ghost = await store.auditList({ email: 'ghost@example.com', limit: 5 });
  assert.deepEqual(ghost.map(x => [x.action, x.detail, x.userId]), [['login_failed', 'unknown email', null]]);
  const all = JSON.stringify(await store.auditList({ limit: 1000 }));
  for (const secret of [PW, 'my secret wrong guess', 'another wrong guess', made.token, 'SecretNode', 'OtherSecret']) assert.ok(!all.includes(secret), secret);
  assert.ok((await store.auditList({ limit: 1000 })).every(x => typeof x.at === 'number' && x.at > 1e12));
  assert.ok((await store.auditList({ limit: 1000 })).some(x => x.action === 'mcp_denied' && x.ip === from));
  assert.ok(mine.length === 7 && (await store.auditList({ email, limit: 100 })).every(x => x.ip === from));
});

test('only an administrator can read the audit log, and reading it is itself logged', async () => {
  const from = fresh(), boss = 'boss@example.com';
  await store.setAdmin((await store.createUser(boss, await hashPassword(PW))).id, true);
  const plain = await login('ann@example.com', PW, from), admin = await login(boss, PW, from);
  const get = (path, cookie) => req(path, { method: 'GET', headers: cookie ? { cookie } : {}, from });
  assert.equal((await get('/api/audit')).status, 401); // signed out
  assert.equal((await get('/api/audit', plain.cookie)).status, 403);
  assert.equal((await (await get('/api/me', plain.cookie)).json()).admin, false);
  assert.equal((await (await get('/api/me', admin.cookie)).json()).admin, true);
  const r = await get('/api/audit?days=7&email=' + boss, admin.cookie);
  assert.equal(r.status, 200);
  const { rows } = await r.json();
  assert.ok(rows.length >= 1 && rows.every(x => x.email === boss) && rows[0].at > 1e12);
  assert.equal((await get('/api/audit?email=not-an-email', admin.cookie)).status, 400);
  assert.ok((await store.auditList({ email: boss, limit: 50 })).some(x => x.action === 'audit_viewed'));
});

// ---- stored diagrams ----
test('stored diagrams belong to one account: create, list, open, update, delete, and nobody else can reach them', async () => {
  const from = fresh(), doc = { version: 1, grid: { size: 8, snap: true }, shapes: [{ id: 'a', secretLabel: 'quarterly numbers' }], connectors: [] };
  const a = await login('ann@example.com', PW, from), b = await login('boss@example.com', PW, from);
  const send = (method, path, cookie, body) => req(path, { method, headers: { cookie }, body, from });
  assert.equal((await req('/api/diagrams', { method: 'GET', from })).status, 401);

  const made = await send('POST', '/api/diagrams', a.cookie, { name: '  First  ', doc });
  assert.equal(made.status, 201);
  const { id } = await made.json();
  const list = (await (await send('GET', '/api/diagrams', a.cookie)).json()).diagrams;
  assert.deepEqual(list.map(d => d.name), ['First']);
  assert.ok(list[0].createdAt > 1e12 && list[0].updatedAt >= list[0].createdAt && !('doc' in list[0]));
  assert.deepEqual((await (await send('GET', `/api/diagrams/${id}`, a.cookie)).json()).doc, doc);

  assert.equal((await send('PUT', `/api/diagrams/${id}`, a.cookie, { name: 'Renamed', doc: { ...doc, shapes: [] } })).status, 200);
  const after = (await (await send('GET', '/api/diagrams', a.cookie)).json()).diagrams[0];
  assert.equal(after.name, 'Renamed'); assert.equal(after.createdAt, list[0].createdAt);

  // another account sees none of it and cannot change or delete it
  assert.deepEqual((await (await send('GET', '/api/diagrams', b.cookie)).json()).diagrams, []);
  for (const [m, body] of [['GET'], ['PUT', { name: 'x', doc }], ['DELETE']]) assert.equal((await send(m, `/api/diagrams/${id}`, b.cookie, body)).status, 404, m);
  // bad input is refused
  assert.equal((await send('POST', '/api/diagrams', a.cookie, { name: '', doc })).status, 400);
  assert.equal((await send('POST', '/api/diagrams', a.cookie, { name: 'x'.repeat(121), doc })).status, 400);
  assert.equal((await send('POST', '/api/diagrams', a.cookie, { name: 'x', doc: { version: 2 } })).status, 400);
  assert.equal((await send('POST', '/api/diagrams', a.cookie, { name: 'big', doc: { ...doc, pad: 'x'.repeat(1_100_000) } })).status, 413);
  assert.equal((await req('/api/diagrams', { body: { name: 'x', doc }, headers: { cookie: a.cookie }, origin: 'https://evil.example', from })).status, 403);

  assert.equal((await send('DELETE', `/api/diagrams/${id}`, a.cookie)).status, 200);
  assert.equal((await send('DELETE', `/api/diagrams/${id}`, a.cookie)).status, 404);
  assert.deepEqual((await (await send('GET', '/api/diagrams', a.cookie)).json()).diagrams, []);

  const rows = (await store.auditList({ email: 'ann@example.com', limit: 100 })).filter(x => x.action.startsWith('diagram_')).reverse();
  assert.deepEqual(rows.map(x => x.action), ['diagram_created', 'diagram_opened', 'diagram_updated', 'diagram_deleted']);
  assert.ok(!JSON.stringify(rows).includes('quarterly') && !JSON.stringify(rows).includes('Renamed') && rows.every(x => x.detail === `id ${id}`));
});

test('save_diagram stores a diagram in the token owner\'s account, and nobody else\'s', async () => {
  const from = fresh();
  const mine = await login('ann@example.com', PW, from), other = await login('boss@example.com', PW, from);
  const token = async cookie => (await (await req('/api/tokens', { body: { name: 'save test' }, headers: { cookie }, from })).json()).token;
  const connect = async t => {
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers: { authorization: `Bearer ${t}`, 'x-forwarded-for': from } } }));
    return c;
  };
  const c = await connect(await token(mine.cookie));
  assert.ok((await c.listTools()).tools.some(t => t.name === 'save_diagram'));
  const ok = await c.callTool({ name: 'save_diagram', arguments: { code: 'Web > Api > Db', name: 'From Claude' } });
  assert.ok(!ok.isError, JSON.stringify(ok));
  assert.equal((await c.callTool({ name: 'save_diagram', arguments: { code: 'Web >', name: 'Broken' } })).isError, true);
  assert.equal((await c.callTool({ name: 'save_diagram', arguments: { code: 'A > B', name: '   ' } })).isError, true);
  await c.close();

  const get = (cookie, path = '/api/diagrams') => req(path, { method: 'GET', headers: { cookie }, from }).then(r => r.json());
  const { diagrams } = await get(mine.cookie);
  assert.deepEqual(diagrams.map(d => d.name), ['From Claude']);
  const opened = await get(mine.cookie, `/api/diagrams/${diagrams[0].id}`);
  assert.equal(opened.doc.version, 1);
  assert.equal(opened.doc.shapes.length, 3);
  assert.equal(opened.doc.source, 'Web > Api > Db');
  assert.deepEqual((await get(other.cookie)).diagrams.filter(d => d.name === 'From Claude'), []);

  const rows = (await store.auditList({ email: 'ann@example.com', limit: 50 })).filter(x => x.action === 'diagram_created');
  assert.ok(rows.some(x => x.detail === `id ${diagrams[0].id}, from MCP`) && !JSON.stringify(rows).includes('From Claude'));
  await req(`/api/diagrams/${diagrams[0].id}`, { method: 'DELETE', headers: { cookie: mine.cookie }, from });
});
