import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Resvg } from '@resvg/resvg-js';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { z } from 'zod';
import { compile } from '../src/dsl/build';
import { describe } from '../src/dsl/describe';
import { SYNTAX } from '../src/dsl/reference';
import { svgString } from '../src/export';
import { parseDoc, serialize } from '../src/file';
import type { Doc } from '../src/types';

/**
 * `local` runs on your machine over stdio and reads and writes files at the paths it is given.
 * `remote` is the public server: it touches no files, takes code or file contents as text, and returns the result as text or an image.
 */
export type Mode = 'local' | 'remote';

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError } : {}) });
const MAX_BYTES = 10_000_000;
const LIMITS = { local: { code: 100_000, nodes: undefined, edges: undefined, px: 8192, scale: 4 }, remote: { code: 20_000, nodes: 300, edges: 600, px: 4096, scale: 3 } };

/** Relative paths resolve against the folder Claude Code was started in. Only the file types this server writes are allowed. */
function target(path: string, ext: string[]): string {
  const p = resolve(path);
  if (!ext.includes(extname(p).toLowerCase())) throw new Error(`The file must end in ${ext.join(' or ')}.`);
  return p;
}
const problems = (errors: { line: number; message: string }[]) => errors.map(e => `Line ${e.line}: ${e.message}`).join('\n');
const summary = (d: Doc) => `${d.shapes.filter(s => s.type !== 'container' && s.type !== 'text').length} nodes, ${d.shapes.filter(s => s.type === 'container').length} groups, ${d.connectors.length} edges`;

// Some servers (Amazon Linux) have fonts installed that the rasteriser's system scan does not find, so known files are loaded by path.
const FONT_FILES = (process.env.EDGEWISE_FONT_FILES?.split(',') ?? [
  '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf', '/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf', '/usr/share/fonts/dejavu-sans-mono-fonts/DejaVuSansMono.ttf',
]).filter(f => existsSync(f));

function raster(svg: { svg: string; w: number; h: number }, scale: number, px: number): { png: Buffer; w: number; h: number } {
  const k = Math.min(scale, px / Math.max(svg.w, svg.h));
  const files = FONT_FILES.length > 0, font = process.env.EDGEWISE_FONT ?? (files ? 'DejaVu Sans' : 'Helvetica');
  const png = new Resvg(svg.svg, {
    fitTo: { mode: 'zoom', value: k },
    font: { loadSystemFonts: !files, fontFiles: FONT_FILES, defaultFontFamily: font, sansSerifFamily: font, monospaceFamily: process.env.EDGEWISE_MONO_FONT ?? (files ? 'DejaVu Sans Mono' : 'Menlo') },
  }).render().asPng();
  return { png, w: Math.ceil(svg.w * k), h: Math.ceil(svg.h * k) };
}

/** Stores a finished diagram against the signed-in account. Only the public server has one: it is given the person the access token belongs to, and never a file path. */
export type SaveDiagram = (name: string, doc: Doc) => Promise<{ id: number } | { error: string }>;

export function buildServer(mode: Mode, saveDiagram?: SaveDiagram): McpServer {
  const L = LIMITS[mode];
  const server = new McpServer({ name: 'edgewise', version: '0.1.0' });
  const code = z.string().max(L.code).describe('Edgewise diagram code. Call syntax_reference if unsure.');
  const theme = z.enum(['light', 'dark']).default('light').describe('Colors are stored literally, so pick the theme the diagram will be shown on.');
  const opts = (dark: boolean) => ({ dark, maxNodes: L.nodes, maxEdges: L.edges });
  const build = (src: string, dark: boolean): { doc: Doc } | { error: string } => {
    const r = compile(src, opts(dark));
    return 'doc' in r ? r : { error: `The code has problems:\n${problems(r.errors)}` };
  };
  const bgFor = (background: string, dark: boolean): string | null | Error => {
    const bg = background === 'transparent' ? null : background === 'white' ? (dark ? '#0f1420' : '#ffffff') : background;
    return bg && !/^#[0-9a-fA-F]{3,8}$/.test(bg) ? new Error(`"${background}" is not a background. Use transparent, white or a hex color.`) : bg;
  };
  const bgHelp = '"transparent", "white" (the dark theme default is its canvas color) or a hex color like #fcfbf9.';
  const scaleSchema = z.number().min(0.5).max(L.scale).default(2).describe('PNG only: pixels per diagram unit.');

  server.registerTool('syntax_reference', {
    title: 'Diagram code syntax',
    description: 'The Edgewise diagram language: nodes, groups, edges, icons, colors. Read this before writing diagram code.',
    inputSchema: {},
  }, async () => text(SYNTAX));

  server.registerTool('check_code', {
    title: 'Check diagram code',
    description: 'Validate diagram code without making anything. Returns each problem with its line number, or a count of what the code makes.',
    inputSchema: { code },
  }, async ({ code }) => {
    const r = compile(code, opts(false));
    return 'doc' in r ? text(`The code is valid: ${summary(r.doc)}.`) : text(problems(r.errors), true);
  });

  if (mode === 'local') {
    const loadFile = async (file: string): Promise<{ doc: Doc } | { error: string }> => {
      const raw = await readFile(target(file, ['.json'])).catch(() => null);
      if (!raw) return { error: `Could not read ${file}.` };
      if (raw.length > MAX_BYTES) return { error: 'The file is over 10 MB.' };
      const r = parseDoc(raw.toString('utf8'));
      return 'doc' in r ? r : { error: `Could not open the file. ${r.error}` };
    };
    server.registerTool('create_diagram', {
      title: 'Create a diagram file',
      description: 'Turn diagram code into an Edgewise diagram file (.json) that opens in the Edgewise app with Open and keeps the code for editing. Layout is automatic.',
      inputSchema: { code, path: z.string().describe('Where to write it, ending in .json. Relative paths start in the current project folder.'), theme },
    }, async ({ code, path, theme }) => {
      const r = build(code, theme === 'dark');
      if ('error' in r) return text(r.error, true);
      const file = target(path, ['.json']);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, serialize(r.doc));
      return text(`Wrote ${file} (${summary(r.doc)}).`);
    });
    server.registerTool('export_diagram', {
      title: 'Export a diagram as SVG or PNG',
      description: 'Render diagram code, or a saved .json diagram, to an SVG or PNG image file. Give code or file, not both.',
      inputSchema: {
        code: code.optional(),
        file: z.string().optional().describe('A saved Edgewise .json diagram, instead of code.'),
        path: z.string().describe('Where to write the image, ending in .svg or .png.'),
        theme,
        background: z.string().default('white').describe(bgHelp),
        scale: scaleSchema,
      },
    }, async ({ code, file, path, theme, background, scale }) => {
      if ((code === undefined) === (file === undefined)) return text('Give either code or file, not both.', true);
      const dark = theme === 'dark';
      const r = code !== undefined ? build(code, dark) : await loadFile(file!);
      if ('error' in r) return text(r.error, true);
      const out = target(path, ['.svg', '.png']);
      const bg = bgFor(background, dark);
      if (bg instanceof Error) return text(bg.message, true);
      const svg = svgString(r.doc, bg);
      if (!svg) return text('The diagram is empty, so there is nothing to export.', true);
      await mkdir(dirname(out), { recursive: true });
      if (extname(out).toLowerCase() === '.svg') { await writeFile(out, svg.svg); return text(`Wrote ${out} (${Math.round(svg.w)} x ${Math.round(svg.h)}).`); }
      const p = raster(svg, scale, L.px);
      await writeFile(out, p.png);
      return text(`Wrote ${out} (${p.w} x ${p.h} px).`);
    });
    server.registerTool('read_diagram', {
      title: 'Read a saved diagram as code',
      description: 'Open a saved Edgewise .json diagram and return its diagram code so it can be edited and created again. Uses the code the diagram was made from; for one drawn by hand it describes the structure, which loses positions.',
      inputSchema: { file: z.string().describe('A saved Edgewise .json diagram.') },
    }, async ({ file }) => {
      const r = await loadFile(file);
      if ('error' in r) return text(r.error, true);
      return text(r.doc.source !== undefined ? r.doc.source : `// Described from the drawing: positions are not kept.\n${describe(r.doc)}`);
    });
  } else {
    server.registerTool('create_diagram', {
      title: 'Create a diagram file',
      description: 'Turn diagram code into the contents of an Edgewise diagram file (.json). Save the returned text as a .json file, then open it in the Edgewise app with Open; the code is kept inside it for editing.',
      inputSchema: { code, theme },
    }, async ({ code, theme }) => {
      const r = build(code, theme === 'dark');
      return 'error' in r ? text(r.error, true) : text(serialize(r.doc));
    });
    server.registerTool('export_diagram', {
      title: 'Export a diagram as SVG or PNG',
      description: 'Render diagram code to an image. SVG comes back as text to save as a .svg file; PNG comes back as an image.',
      inputSchema: { code, format: z.enum(['svg', 'png']).default('svg'), theme, background: z.string().default('white').describe(bgHelp), scale: scaleSchema },
    }, async ({ code, format, theme, background, scale }) => {
      const dark = theme === 'dark';
      const r = build(code, dark);
      if ('error' in r) return text(r.error, true);
      const bg = bgFor(background, dark);
      if (bg instanceof Error) return text(bg.message, true);
      const svg = svgString(r.doc, bg);
      if (!svg) return text('The diagram is empty, so there is nothing to export.', true);
      if (format === 'svg') return text(svg.svg);
      const p = raster(svg, scale, L.px);
      return { content: [{ type: 'image' as const, data: p.png.toString('base64'), mimeType: 'image/png' }, { type: 'text' as const, text: `PNG, ${p.w} x ${p.h} px.` }] };
    });
    server.registerTool('read_diagram', {
      title: 'Read a saved diagram as code',
      description: 'Give the contents of a saved Edgewise .json diagram and get its diagram code back, so it can be edited and created again. A diagram drawn by hand is described from its structure, which loses positions.',
      inputSchema: { json: z.string().max(1_000_000).describe('The text of an Edgewise .json file.') },
    }, async ({ json }) => {
      const r = parseDoc(json);
      if ('error' in r) return text(`Could not open the diagram. ${r.error}`, true);
      return text(r.doc.source !== undefined ? r.doc.source : `// Described from the drawing: positions are not kept.\n${describe(r.doc)}`);
    });
  }
  if (mode === 'remote' && saveDiagram) {
    server.registerTool('save_diagram', {
      title: 'Save a diagram to the account',
      description: 'Turn diagram code into a diagram and store it in the signed-in Edgewise account, so it appears on the dashboard in the app to open, edit and delete. Always creates a new diagram; it never replaces one. Use create_diagram instead for a file.',
      inputSchema: { code, name: z.string().trim().min(1).max(120).describe('The diagram name shown on the dashboard.'), theme },
    }, async ({ code, name, theme }) => {
      const r = build(code, theme === 'dark');
      if ('error' in r) return text(r.error, true);
      const saved = await saveDiagram(name, r.doc);
      return 'error' in saved ? text(saved.error, true) : text(`Saved "${name}" to your Edgewise account (${summary(r.doc)}). Open it from the dashboard in the app.`);
    });
  }
  return server;
}
