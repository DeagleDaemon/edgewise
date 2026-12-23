// Public server: Streamable HTTP at POST /mcp, behind a reverse proxy that adds TLS. Stateless and file-free, so anyone can use it.
// Diagram code is never logged: it can be private.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { buildServer } from './tools';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1'; // only the reverse proxy on this machine should reach it
const MAX_BODY = 100_000;
const BURST = Number(process.env.RATE_BURST ?? 20), PER_MIN = Number(process.env.RATE_PER_MIN ?? 60); // per client address
const ALL_PER_MIN = Number(process.env.RATE_ALL_PER_MIN ?? 600); // across everyone
const MAX_BUSY = 4; // requests being handled at once

const buckets = new Map<string, { n: number; t: number }>();
const global = { n: ALL_PER_MIN, t: Date.now() };
function take(b: { n: number; t: number }, burst: number, perMin: number): boolean {
  const now = Date.now();
  b.n = Math.min(burst, b.n + ((now - b.t) / 60_000) * perMin); b.t = now;
  if (b.n < 1) return false;
  b.n -= 1; return true;
}
setInterval(() => { const old = Date.now() - 600_000; for (const [k, b] of buckets) if (b.t < old) buckets.delete(k); }, 60_000).unref();
// The proxy sets X-Forwarded-For to the real address; nothing else can reach this port, so its first entry is trusted.
const client = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();

const send = (res: ServerResponse, code: number, body: unknown, headers: Record<string, string | number> = {}) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(body));
};
const rpcError = (res: ServerResponse, code: number, message: string, headers?: Record<string, string | number>) =>
  send(res, code, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers);

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((ok, fail) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { if (size - c.length <= MAX_BODY) fail(Object.assign(new Error('too big'), { status: 413 })); } else chunks.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { fail(Object.assign(new Error('bad json'), { status: 400 })); } });
    req.on('error', fail);
  });
}

let busy = 0;
export const http = createServer(async (req, res) => {
  const path = (req.url ?? '').split('?')[0];
  if (path === '/healthz') return send(res, 200, { ok: true });
  if (path !== '/mcp') return send(res, 404, { error: 'Not found' });
  if (req.method !== 'POST') return rpcError(res, 405, 'Method not allowed. This server is stateless: send JSON-RPC with POST.', { allow: 'POST' });
  if (req.headers.origin) return rpcError(res, 403, 'Browsers are not allowed to call this server.'); // DNS rebinding guard; MCP clients send no Origin
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return rpcError(res, 415, 'Send Content-Type: application/json.');
  const ip = client(req);
  let b = buckets.get(ip);
  if (!b) buckets.set(ip, (b = { n: BURST, t: Date.now() }));
  if (!take(b, BURST, PER_MIN) || !take(global, ALL_PER_MIN, ALL_PER_MIN)) return rpcError(res, 429, 'Too many requests. Wait a little and try again.', { 'retry-after': 5 });
  if (busy >= MAX_BUSY) return rpcError(res, 503, 'The server is busy. Try again in a moment.', { 'retry-after': 2 });
  busy++;
  try {
    const body = await readBody(req);
    const server = buildServer('remote');
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    if (!res.headersSent) rpcError(res, status, status === 413 ? 'The request is too large.' : status === 400 ? 'The request is not valid JSON.' : 'Something went wrong.', status === 413 ? { connection: 'close' } : undefined);
    if (status === 413) res.once('finish', () => req.destroy()); // stop reading the rest of an oversized body once the answer is out
    if (status === 500) console.error('request failed:', (e as Error).message);
  } finally { busy--; }
});
http.requestTimeout = 30_000; http.headersTimeout = 10_000;
http.listen(PORT, HOST, () => console.error(`edgewise mcp listening on ${HOST}:${PORT}`));
