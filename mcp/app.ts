// The whole application: accounts, sign-in, the MCP endpoint and the app's own files, behind a reverse proxy that only adds TLS.
//   /api/login, /api/logout, /api/me, /api/password, /api/tokens   sign in with a session cookie
//   /api/diagrams[/id]                                              the signed-in person's stored diagrams (own only)
//   /mcp                                                            Streamable HTTP, needs an access token (Authorization: Bearer ...)
//   everything else                                                 the built app, served only to a signed-in browser (/login is the one public page)
// The MCP tools are file-free. Diagram code, passwords and tokens are never logged.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { checkPassword, hashPassword, newSecret, normalizeEmail, passwordProblem, sha256 } from './auth';
import type { Store, User } from './store';
import { buildServer } from './tools';

export interface AppOptions {
  store: Store;
  /** The site's own origin, for example https://edgewise.example (or several, for local development). Requests that change things must come from it. */
  publicOrigin: string | string[];
  /** The built app (vite's dist). Served only to signed-in browsers; without it the server has no pages. */
  staticDir?: string;
  secureCookies?: boolean;
  burst?: number; perMin?: number; allPerMin?: number; // request limits per client address, then across everyone
}

const MAX_BODY = 100_000, MAX_API_BODY = 10_000, MAX_DIAGRAM = 1_000_000, MAX_DIAGRAMS = 200, MAX_BUSY = 4, SESSION_MS = 14 * 86_400_000, MAX_TOKENS = 10;
const COOKIE = 'ew_session';
const ACTIVITY = ['open_file', 'save_file', 'export_svg', 'export_png', 'generate_code'];

interface Bucket { n: number; t: number }
function take(b: Bucket, burst: number, perMin: number): boolean {
  const now = Date.now();
  b.n = Math.min(burst, b.n + ((now - b.t) / 60_000) * perMin); b.t = now;
  if (b.n < 1) return false;
  b.n -= 1; return true;
}

export function createApp(o: AppOptions): Server {
  const { store } = o;
  const BURST = o.burst ?? 20, PER_MIN = o.perMin ?? 60, ALL = o.allPerMin ?? 600;
  const buckets = new Map<string, Bucket>(), everyone: Bucket = { n: ALL, t: Date.now() };
  const fails = new Map<string, { n: number; until: number }>(); // failed sign-ins by address and by email
  const sessionCache = new Map<string, { user: User; until: number }>();
  let busy = 0, hashing = 0;
  const sweep = setInterval(() => {
    const old = Date.now() - 600_000, now = Date.now();
    for (const [k, b] of buckets) if (b.t < old) buckets.delete(k);
    for (const [k, f] of fails) if (f.until < now) fails.delete(k);
    for (const [k, s] of sessionCache) if (s.until < now) sessionCache.delete(k);
  }, 60_000);
  sweep.unref();

  /** Never lets a failed log write break the request it describes. Details are short labels: no passwords, tokens or diagram code. */
  const audit = (req: IncomingMessage, e: { user?: User | null; email?: string; action: string; detail?: string }) =>
    store.audit({ userId: e.user?.id, email: e.user?.email ?? e.email, action: e.action, detail: e.detail, ip: clientIp(req) }).catch(() => console.error('audit write failed'));

  const limited = (key: string) => {
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { n: BURST, t: Date.now() }));
    return !take(b, BURST, PER_MIN);
  };
  // The proxy sets X-Forwarded-For to the real address and nothing else can reach this port, so its first entry is trusted.
  const clientIp = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();

  const send = (res: ServerResponse, code: number, body: unknown, headers: Record<string, string | number | string[]> = {}) =>
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }).end(JSON.stringify(body));
  const fail = (res: ServerResponse, code: number, error: string, headers?: Record<string, string | number | string[]>) => send(res, code, { error }, headers);
  const rpcError = (res: ServerResponse, code: number, message: string, headers?: Record<string, string | number | string[]>) =>
    send(res, code, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers);

  function readBody(req: IncomingMessage, max: number): Promise<unknown> {
    return new Promise((ok, no) => {
      let size = 0, over = false; const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => { size += c.length; if (size > max) { if (!over) { over = true; no(Object.assign(new Error('too big'), { status: 413 })); } } else chunks.push(c); });
      req.on('end', () => { if (over) return; try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { no(Object.assign(new Error('bad json'), { status: 400 })); } });
      req.on('error', no);
    });
  }

  /** A stored diagram is the saved file. The browser checks every part when it opens one, so here it only has to be the right shape and size. */
  function diagramBody(b: Record<string, unknown>): { name: string; data: string } | { error: string } {
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 120) return { error: 'Give the diagram a name of up to 120 characters.' };
    const d = b.doc as Record<string, unknown> | undefined;
    if (typeof d !== 'object' || d === null || d.version !== 1 || !Array.isArray(d.shapes) || !Array.isArray(d.connectors) || typeof d.grid !== 'object') return { error: 'That is not an Edgewise diagram.' };
    return { name, data: JSON.stringify(d) };
  }

  const cookieOf = (req: IncomingMessage) => /(?:^|;\s*)ew_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const setCookie = (value: string, maxAge: number) =>
    `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${o.secureCookies === false ? '' : '; Secure'}`;
  async function sessionUser(req: IncomingMessage): Promise<{ user: User; hash: string } | undefined> {
    const token = cookieOf(req);
    if (!token) return undefined;
    const hash = sha256(token), hit = sessionCache.get(hash);
    if (hit && hit.until > Date.now()) return { user: hit.user, hash };
    if (limited('s:' + clientIp(req))) return undefined; // guessing cookies is limited like guessing passwords
    const user = await store.sessionUser(hash);
    if (!user) return undefined;
    sessionCache.set(hash, { user, until: Date.now() + 30_000 }); // a disabled account stays signed in for at most this long
    return { user, hash };
  }

  /** Requests from a page must come from the site itself, so another site cannot make a signed-in browser change things. */
  const origins = [o.publicOrigin].flat();
  const sameOrigin = (req: IncomingMessage) => origins.includes(String(req.headers.origin));

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? 'GET';
    if (method !== 'GET' && !sameOrigin(req)) return fail(res, 403, 'This request did not come from the site.');
    const hasBody = method === 'POST' || method === 'PUT';
    if (hasBody && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return fail(res, 415, 'Send JSON.');
    const body = !hasBody ? {} : ((await readBody(req, path.startsWith('/api/diagrams') ? MAX_DIAGRAM : MAX_API_BODY)) as Record<string, unknown>);
    if (typeof body !== 'object' || body === null) return fail(res, 400, 'The request is not valid.');

    if (path === '/api/login' && method === 'POST') {
      const ip = clientIp(req), email = normalizeEmail(body.email), password = body.password;
      if (!email || typeof password !== 'string' || password.length > 1000) return fail(res, 400, 'Enter your email and password.');
      const now = Date.now(), byIp = fails.get('ip:' + ip), byEmail = fails.get('em:' + email);
      if ((byIp && byIp.n >= 10 && byIp.until > now) || (byEmail && byEmail.n >= 5 && byEmail.until > now))
        { await audit(req, { email, action: 'login_blocked', detail: 'too many failed tries' }); return fail(res, 429, 'Too many tries. Wait 15 minutes and try again.', { 'retry-after': 900 }); }
      if (hashing >= 2) return fail(res, 503, 'The server is busy. Try again in a moment.', { 'retry-after': 2 });
      hashing++;
      let user: User | undefined, ok = false;
      try { user = await store.userByEmail(email); ok = (await checkPassword(password, user?.passwordHash)) && !!user && !user.disabled; } finally { hashing--; }
      if (!ok || !user) {
        for (const k of ['ip:' + ip, 'em:' + email]) { const f = fails.get(k); fails.set(k, { n: (f && f.until > now ? f.n : 0) + 1, until: now + 900_000 }); }
        await audit(req, { user, email, action: 'login_failed', detail: !user ? 'unknown email' : user.disabled ? 'account disabled' : 'wrong password' });
        return fail(res, 401, 'The email or password is not right.');
      }
      fails.delete('em:' + email);
      const token = newSecret('');
      await store.createSession(sha256(token), user.id, now + SESSION_MS);
      await audit(req, { user, action: 'login' });
      return send(res, 200, { email: user.email }, { 'set-cookie': setCookie(token, SESSION_MS / 1000) });
    }

    const s = await sessionUser(req);
    if (!s) return fail(res, 401, 'Sign in first.');
    const { user, hash } = s;

    if (path === '/api/logout' && method === 'POST') {
      sessionCache.delete(hash); await store.deleteSession(hash);
      await audit(req, { user, action: 'logout' });
      return send(res, 200, { ok: true }, { 'set-cookie': setCookie('', 0) });
    }
    if (path === '/api/me' && method === 'GET') return send(res, 200, { email: user.email, admin: user.admin });
    if (path === '/api/password' && method === 'POST') {
      const { current, next } = body;
      if (typeof current !== 'string' || typeof next !== 'string') return fail(res, 400, 'Enter your current and new password.');
      const problem = passwordProblem(next, user.email);
      if (problem) return fail(res, 400, problem);
      if (hashing >= 2) return fail(res, 503, 'The server is busy. Try again in a moment.', { 'retry-after': 2 });
      hashing++;
      try {
        if (!(await checkPassword(current, user.passwordHash))) { await audit(req, { user, action: 'password_change_failed', detail: 'wrong current password' }); return fail(res, 401, 'The current password is not right.'); }
        await store.setPassword(user.id, await hashPassword(next)); // signs this browser out too, so it asks for the new password
      } finally { hashing--; }
      sessionCache.clear();
      await audit(req, { user, action: 'password_changed', detail: 'signed out everywhere' });
      return send(res, 200, { ok: true }, { 'set-cookie': setCookie('', 0) });
    }
    if (path === '/api/tokens' && method === 'GET') return send(res, 200, { tokens: await store.listTokens(user.id) });
    if (path === '/api/tokens' && method === 'POST') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name || name.length > 80) return fail(res, 400, 'Give the token a name of up to 80 characters.');
      if ((await store.listTokens(user.id)).length >= MAX_TOKENS) return fail(res, 400, `You can have ${MAX_TOKENS} tokens. Revoke one first.`);
      const token = newSecret('ew_pat_');
      const id = await store.createToken(user.id, name, sha256(token));
      await audit(req, { user, action: 'token_created', detail: name });
      return send(res, 201, { id, name, token }); // the only time the token is shown
    }
    const m = /^\/api\/tokens\/(\d{1,10})$/.exec(path);
    if (m && method === 'DELETE') {
      const name = (await store.listTokens(user.id)).find(x => x.id === Number(m[1]))?.name;
      if (!(await store.revokeToken(user.id, Number(m[1])))) return fail(res, 404, 'There is no such token.');
      await audit(req, { user, action: 'token_revoked', detail: name });
      return send(res, 200, { ok: true });
    }
    if (path === '/api/audit' && method === 'GET') { // administrators only; the rows hold labels, never content
      if (!user.admin) return fail(res, 403, 'Only an administrator can read the audit log.');
      const q = new URL(req.url ?? '/', 'http://x').searchParams;
      const email = q.get('email') ? normalizeEmail(q.get('email')) : undefined;
      if (q.get('email') && !email) return fail(res, 400, 'Enter a full email address, or leave it empty for everyone.');
      const days = Math.min(Math.max(Number(q.get('days')) || 30, 1), 3650);
      const rows = await store.auditList({ email, since: Date.now() - days * 86_400_000, limit: 500 });
      await audit(req, { user, action: 'audit_viewed', detail: `${days} days${email ? ', one account' : ''}` });
      return send(res, 200, { rows });
    }
    if (path === '/api/diagrams' && method === 'GET') return send(res, 200, { diagrams: await store.diagramList(user.id) });
    if (path === '/api/diagrams' && method === 'POST') {
      const d = diagramBody(body);
      if ('error' in d) return fail(res, 400, d.error);
      if ((await store.diagramList(user.id)).length >= MAX_DIAGRAMS) return fail(res, 400, `You can store ${MAX_DIAGRAMS} diagrams. Delete one first.`);
      const id = await store.diagramCreate(user.id, d.name, d.data);
      await audit(req, { user, action: 'diagram_created', detail: `id ${id}` });
      return send(res, 201, { id });
    }
    const dm = /^\/api\/diagrams\/(\d{1,10})$/.exec(path);
    if (dm) {
      const id = Number(dm[1]);
      if (method === 'GET') {
        const d = await store.diagramGet(user.id, id);
        if (!d) return fail(res, 404, 'There is no such diagram.');
        await audit(req, { user, action: 'diagram_opened', detail: `id ${id}` });
        return send(res, 200, { id, name: d.name, doc: JSON.parse(d.data), createdAt: d.createdAt, updatedAt: d.updatedAt });
      }
      if (method === 'PUT') {
        const d = diagramBody(body);
        if ('error' in d) return fail(res, 400, d.error);
        if (!(await store.diagramUpdate(user.id, id, d.name, d.data))) return fail(res, 404, 'There is no such diagram.');
        await audit(req, { user, action: 'diagram_updated', detail: `id ${id}` });
        return send(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        if (!(await store.diagramDelete(user.id, id))) return fail(res, 404, 'There is no such diagram.');
        await audit(req, { user, action: 'diagram_deleted', detail: `id ${id}` });
        return send(res, 200, { ok: true });
      }
    }
    if (path === '/api/activity' && method === 'POST') { // what the app did in this browser: only these labels are accepted, never content
      const a = typeof body.action === 'string' ? body.action : '';
      if (!ACTIVITY.includes(a)) return fail(res, 400, 'Unknown action.');
      await audit(req, { user, action: 'app_' + a });
      return send(res, 200, { ok: true });
    }
    return fail(res, 404, 'Not found.');
  }

  async function mcp(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'POST') return rpcError(res, 405, 'Method not allowed. This server is stateless: send JSON-RPC with POST.', { allow: 'POST' });
    if (req.headers.origin) return rpcError(res, 403, 'Browsers are not allowed to call this server.'); // DNS rebinding guard; MCP clients send no Origin
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return rpcError(res, 415, 'Send Content-Type: application/json.');
    if (limited('ip:' + clientIp(req)) || !take(everyone, ALL, ALL)) return rpcError(res, 429, 'Too many requests. Wait a little and try again.', { 'retry-after': 5 });
    const bearer = /^Bearer (ew_pat_[\w-]{20,100})$/.exec(String(req.headers.authorization ?? ''))?.[1];
    const user = bearer ? await store.tokenUser(sha256(bearer)) : undefined;
    if (!user && bearer) await audit(req, { action: 'mcp_denied', detail: 'unknown or revoked token' });
    if (!user) return rpcError(res, 401, 'Sign in required. Create an access token in Edgewise (Account) and send it as Authorization: Bearer <token>.', { 'www-authenticate': 'Bearer realm="edgewise"' });
    if (limited('user:' + user.id)) return rpcError(res, 429, 'Too many requests. Wait a little and try again.', { 'retry-after': 5 });
    if (busy >= MAX_BUSY) return rpcError(res, 503, 'The server is busy. Try again in a moment.', { 'retry-after': 2 });
    busy++;
    try {
      const body = await readBody(req, MAX_BODY);
      for (const m of [body].flat()) { // which tools were used, by name only
        const call = m as { method?: unknown; params?: { name?: unknown } };
        if (call?.method === 'tools/call' && typeof call.params?.name === 'string') await audit(req, { user, action: 'mcp_tool', detail: call.params.name });
      }
      const server = buildServer('remote', async (name, doc) => {
        if ((await store.diagramList(user.id)).length >= MAX_DIAGRAMS) return { error: `The account already has ${MAX_DIAGRAMS} diagrams. Delete one in the app first.` };
        const id = await store.diagramCreate(user.id, name, JSON.stringify(doc));
        await audit(req, { user, action: 'diagram_created', detail: `id ${id}, from MCP` });
        return { id };
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } finally { busy--; }
  }

  const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
    '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
  };
  const PAGE_HEADERS = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin' };
  const redirect = (res: ServerResponse, to: string) => res.writeHead(302, { location: to, 'cache-control': 'no-store', ...PAGE_HEADERS }).end();

  /** The app's files. Nothing is read from disk before the session is checked, so a signed-out visitor learns nothing about what exists. */
  async function pages(req: IncomingMessage, res: ServerResponse, path: string) {
    if (!o.staticDir) return send(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed.', { allow: 'GET, HEAD' });
    const signedIn = !!(await sessionUser(req));
    const login = path === '/login';
    if (login && signedIn) return redirect(res, '/');
    if (!login && !signedIn) return redirect(res, '/login');
    let rel: string;
    try { rel = login ? '/login.html' : decodeURIComponent(path); } catch { return fail(res, 400, 'Bad address.'); }
    const root = resolve(o.staticDir);
    let file = resolve(root, '.' + rel);
    if (rel.includes('\0') || (file !== root && !file.startsWith(root + sep))) return fail(res, 404, 'Not found.');
    try { if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html'); } catch { return fail(res, 404, 'Not found.'); }
    let data: Buffer;
    try { data = await readFile(file); } catch { return fail(res, 404, 'Not found.'); }
    const immutable = file.startsWith(resolve(root, 'assets') + sep);
    res.writeHead(200, {
      'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': data.length, ...PAGE_HEADERS,
      'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-cache',
    }).end(req.method === 'HEAD' ? undefined : data);
  }

  const http = createServer(async (req, res) => {
    try {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/healthz') return send(res, 200, { ok: true });
      if (path === '/mcp') return await mcp(req, res);
      if (path.startsWith('/api/')) {
        if (limited('ip:' + clientIp(req))) return fail(res, 429, 'Too many requests. Wait a little and try again.', { 'retry-after': 5 });
        return await api(req, res, path);
      }
      return await pages(req, res, path);
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500;
      const message = status === 413 ? 'The request is too large.' : status === 400 ? 'The request is not valid JSON.' : 'Something went wrong.';
      if (!res.headersSent) {
        if ((req.url ?? '').startsWith('/mcp')) rpcError(res, status, message, status === 413 ? { connection: 'close' } : undefined); else fail(res, status, message, status === 413 ? { connection: 'close' } : undefined);
      }
      if (status === 413) res.once('finish', () => req.destroy()); // stop reading the rest of an oversized body once the answer is out
      if (status === 500) console.error('request failed:', (e as Error).message);
    }
  });
  http.requestTimeout = 30_000; http.headersTimeout = 10_000;
  http.on('close', () => clearInterval(sweep));
  return http;
}
