import { resolve } from 'node:path';
import { createApp } from './app';
import { loadEnv } from './env';
import { mysqlStore } from './store';

loadEnv();
const url = process.env.DATABASE_URL, origin = process.env.PUBLIC_ORIGIN;
if (!url || !origin) { console.error('DATABASE_URL and PUBLIC_ORIGIN (for example https://edgewise.example) are needed. Nobody can sign in without them, so the server will not start.'); process.exit(1); }

const store = mysqlStore(url);
await store.migrate();
const PORT = Number(process.env.PORT ?? 8787), HOST = process.env.HOST ?? '127.0.0.1'; // only the reverse proxy on this machine should reach it
createApp({
  store, staticDir: process.env.STATIC_DIR ? resolve(process.env.STATIC_DIR) : undefined, publicOrigin: origin.replace(/\/$/, ''), secureCookies: process.env.INSECURE_COOKIES !== '1',
  burst: Number(process.env.RATE_BURST ?? 20), perMin: Number(process.env.RATE_PER_MIN ?? 60), allPerMin: Number(process.env.RATE_ALL_PER_MIN ?? 600),
}).listen(PORT, HOST, () => console.error(`edgewise listening on ${HOST}:${PORT}`));
