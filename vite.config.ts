import { defineConfig } from 'vite';

// `mcp/` has its own tests (node:test), so the unit tests are only the ones under src.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } } as Parameters<typeof defineConfig>[0]);
