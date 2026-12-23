import { validConnector, validShape } from './validate';
import type { Connector, Doc, End, Shape } from './types';

export interface Clip { shapes: Shape[]; connectors: Connector[] }

/** Clipboard text for the selected shapes. A connector goes along only if both its ends are in the selection. */
export function buildClip(doc: Doc, ids: Set<string>): string | null {
  const shapes = doc.shapes.filter(s => ids.has(s.id));
  if (!shapes.length) return null;
  const inside = (e: End) => 'shapeId' in e && ids.has(e.shapeId);
  const connectors = doc.connectors.filter(c => inside(c.from) && inside(c.to));
  return JSON.stringify({ edgewise: 1, shapes, connectors });
}

/** Null for anything that isn't a valid EdgeWise clip, so ordinary pasted text is left alone. */
export function parseClip(text: string): Clip | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  if (typeof v !== 'object' || v === null) return null;
  const o = v as { edgewise?: unknown; shapes?: unknown; connectors?: unknown };
  if (o.edgewise !== 1 || !Array.isArray(o.shapes) || !Array.isArray(o.connectors)) return null;
  if (!o.shapes.every(validShape) || !o.connectors.every(validConnector)) return null;
  return { shapes: o.shapes as Shape[], connectors: o.connectors as Connector[] };
}

/** Fresh copies with new ids: shape ids, group ids and connector ends are remapped together, nothing is shared with the source. */
export function instantiate(clip: Clip, offset: number, newId: () => string = () => crypto.randomUUID()): Clip {
  const ids = new Map<string, string>(), groups = new Map<string, string>();
  const shapes = clip.shapes.map(s => {
    const id = newId();
    ids.set(s.id, id);
    const c: Shape = { ...s, id, x: s.x + offset, y: s.y + offset, style: { ...s.style } };
    if (s.groupId) {
      if (!groups.has(s.groupId)) groups.set(s.groupId, newId());
      c.groupId = groups.get(s.groupId);
    }
    return c;
  });
  const end = (e: End): End | null =>
    'shapeId' in e ? (ids.has(e.shapeId) ? { shapeId: ids.get(e.shapeId)!, port: e.port } : null) : { x: e.x + offset, y: e.y + offset };
  const connectors = clip.connectors.flatMap(c => {
    const from = end(c.from), to = end(c.to);
    return from && to
      ? [{ ...c, id: newId(), from, to, style: { ...c.style }, startArrow: { ...c.startArrow }, endArrow: { ...c.endArrow } }]
      : [];
  });
  return { shapes, connectors };
}
