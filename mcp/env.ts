import { existsSync } from 'node:fs';

/** Reads ./.env (or ../.env when run from mcp/) for local runs; on the server the service gets its settings from systemd. */
export function loadEnv(): void {
  for (const f of ['.env', '../.env']) if (existsSync(f)) { process.loadEnvFile(f); return; }
}
