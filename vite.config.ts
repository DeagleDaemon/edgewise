import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const API = 'http://127.0.0.1:8787';

/**
 * `npm run dev` with the same sign-in as the live site. The account service (mcp/) runs inside the dev server, and a gate in front
 * of Vite sends anyone without a session to /login, the same rule as mcp/app.ts. If the service cannot start, everything is closed.
 */
function accounts(): Plugin {
  return {
    name: 'edgewise-accounts',
    apply: (_config, env) => env.command === 'serve' && !process.env.VITEST, // not for the build, and not for the unit tests (vitest starts a dev server too)
    config: () => ({ server: { proxy: { '/api': API, '/mcp': API } } }),
    async configureServer(server) {
      let problem = '';
      let signedIn: (cookie?: string) => Promise<boolean> = async () => false;
      try {
        if (existsSync('.env')) process.loadEnvFile('.env');
        if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set in .env.');
        const dist = (f: string) => pathToFileURL(resolve('mcp/dist', f)).href;
        if (!existsSync('mcp/dist/app.js')) throw new Error('The account service is not built: run npm --prefix mcp install && npm --prefix mcp run build.');
        const { createApp } = await import(dist('app.js'));
        const { mysqlStore } = await import(dist('store.js'));
        const { sha256 } = await import(dist('auth.js'));
        const store = mysqlStore(process.env.DATABASE_URL);
        await store.migrate();
        const port = server.config.server.port;
        const origins = ['localhost', '127.0.0.1', '[::1]'].map(h => `http://${h}:${port}`);
        const app = createApp({ store, publicOrigin: origins, secureCookies: false });
        app.listen(8787, '127.0.0.1');
        // Asked for every module Vite serves, so it goes straight to the store (cached briefly) rather than through the rate-limited API.
        const seen = new Map<string, { ok: boolean; until: number }>();
        signedIn = async (cookie = '') => {
          const token = /(?:^|;\s*)ew_session=([\w-]+)/.exec(cookie)?.[1];
          if (!token) return false;
          const hash = sha256(token), hit = seen.get(hash);
          if (hit && hit.until > Date.now()) return hit.ok;
          const ok = !!(await store.sessionUser(hash));
          seen.set(hash, { ok, until: Date.now() + 5_000 });
          return ok;
        };
        server.httpServer?.on('close', () => { app.close(); void store.close(); });
      } catch (e) { problem = (e as Error).message; console.error(`\n  Sign-in is not available, so the app stays closed. ${problem}\n`); }

      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0];
        if (path.startsWith('/api/') || path === '/mcp') return next(); // proxied to the service, which checks sign-in itself
        if (problem) return void res.writeHead(503, { 'content-type': 'text/plain' }).end(`Sign-in is not available. ${problem}`);
        const ok = await signedIn(req.headers.cookie).catch(() => false);
        if (path === '/login') {
          if (ok) return void res.writeHead(302, { location: '/' }).end();
          req.url = '/login.html'; return next();
        }
        if (!ok) return void res.writeHead(302, { location: '/login' }).end();
        next();
      });
    },
  };
}

// `mcp/` has its own tests (node:test), so the unit tests are only the ones under src.
export default defineConfig({ plugins: [accounts()], test: { include: ['src/**/*.test.ts'] } } as Parameters<typeof defineConfig>[0]);
