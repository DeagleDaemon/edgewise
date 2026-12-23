import { obj, num, validConnector, validShape } from './validate';
import type { Doc } from './types';

/** The saved file. Built field by field so the key order is the same every time. */
export const serialize = (doc: Doc): string =>
  JSON.stringify({ version: doc.version, grid: doc.grid, shapes: doc.shapes, connectors: doc.connectors, ...(doc.source !== undefined ? { source: doc.source } : {}) }, null, 2) + '\n';

/** Parse and fully validate a saved file. The message is written for the person opening it. */
export function parseDoc(text: string): { doc: Doc } | { error: string } {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { error: 'It is not valid JSON.' }; }
  if (!obj(v) || typeof v.version !== 'number') return { error: 'It is not an Edgewise diagram.' };
  if (v.version > 1) return { error: 'It was saved by a newer version of Edgewise.' };
  if (v.version !== 1) return { error: 'It is not an Edgewise diagram.' };
  const g = v.grid;
  if (!obj(g) || !num(g.size) || g.size <= 0 || typeof g.snap !== 'boolean') return { error: 'Its grid settings are invalid.' };
  if (!Array.isArray(v.shapes) || !Array.isArray(v.connectors)) return { error: 'It is missing its nodes or edges.' };
  const bad = v.shapes.findIndex(s => !validShape(s));
  if (bad >= 0) return { error: `Node ${bad + 1} is invalid.` };
  const badC = v.connectors.findIndex(c => !validConnector(c));
  if (badC >= 0) return { error: `Edge ${badC + 1} is invalid.` };

  if (v.source !== undefined && (typeof v.source !== 'string' || v.source.length > 100_000)) return { error: 'Its diagram code is invalid.' };

  const doc = v as unknown as Doc;
  const ids = new Set<string>();
  for (const x of [...doc.shapes, ...doc.connectors]) {
    if (ids.has(x.id)) return { error: 'Two items share the same id.' };
    ids.add(x.id);
  }
  const shapeIds = new Set(doc.shapes.map(s => s.id));
  for (const c of doc.connectors) {
    for (const e of [c.from, c.to]) if ('shapeId' in e && !shapeIds.has(e.shapeId)) return { error: 'An edge points at a node that is not in the file.' };
  }
  return { doc };
}
