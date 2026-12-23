// Local server: Claude Code starts this over stdio and it reads and writes files on this machine.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from './tools';

await buildServer('local').connect(new StdioServerTransport());
