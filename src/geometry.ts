import { PORTS, portPoint } from './shapes';
import type { End, Shape } from './types';

export const MIN_SIZE = 20;
export type Box = { x: number; y: number; w: number; h: number };
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** New box when `handle` is dragged to world point `p`. The opposite edges stay fixed. */
export function resizeBox(o: Box, handle: Handle, p: { x: number; y: number }, snap: (v: number) => number, keepRatio: boolean): Box {
  let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
  if (handle.includes('w')) x0 = Math.min(snap(p.x), x1 - MIN_SIZE);
  if (handle.includes('e')) x1 = Math.max(snap(p.x), x0 + MIN_SIZE);
  if (handle.includes('n')) y0 = Math.min(snap(p.y), y1 - MIN_SIZE);
  if (handle.includes('s')) y1 = Math.max(snap(p.y), y0 + MIN_SIZE);
  if (keepRatio && handle.length === 2) {
    const k = Math.max((x1 - x0) / o.w, (y1 - y0) / o.h);
    const w = o.w * k, h = o.h * k;
    if (handle.includes('w')) x0 = x1 - w; else x1 = x0 + w;
    if (handle.includes('n')) y0 = y1 - h; else y1 = y0 + h;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const intersects = (a: Box, b: Box) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * Where a dragged connector end lands: a port within `tol`, else the nearest port of the
 * shape under the pointer, else a free point. Top-most shape wins; `exclude` skips one shape.
 */
export function resolveEnd(shapes: Shape[], p: { x: number; y: number }, tol: number, snap: (v: number) => number, exclude?: string): End {
  const cands = shapes.filter(s => s.id !== exclude).reverse();
  const dist = (s: Shape, port: (typeof PORTS)[number]) => { const q = portPoint(s, port); return Math.hypot(q.x - p.x, q.y - p.y); };
  for (const s of cands) for (const port of PORTS) if (dist(s, port) <= tol) return { shapeId: s.id, port };
  const s = cands.find(s => p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h);
  if (s) return { shapeId: s.id, port: PORTS.reduce((a, b) => (dist(s, b) < dist(s, a) ? b : a)) };
  return { x: snap(p.x), y: snap(p.y) };
}

export type GuideLine = { x1: number; y1: number; x2: number; y2: number };

/**
 * Smart guides: nudge the moving box so its left/centre/right (top/middle/bottom) lines up with
 * any other box's, when within `tol`. Also returns a line for every alignment that holds afterwards.
 */
export function snapToGuides(m: Box, others: Box[], tol: number): { dx: number; dy: number; lines: GuideLine[] } {
  const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];
  const nearest = (mine: number[], theirs: (b: Box) => number[]) => {
    let d = Infinity;
    for (const o of others) for (const t of theirs(o)) for (const v of mine) if (Math.abs(t - v) < Math.abs(d)) d = t - v;
    return Math.abs(d) <= tol ? d : 0;
  };
  const dx = nearest(xs(m), xs), dy = nearest(ys(m), ys);
  const f = { x: m.x + dx, y: m.y + dy, w: m.w, h: m.h };
  const lines: GuideLine[] = [];
  for (const o of others) {
    const top = Math.min(f.y, o.y), bottom = Math.max(f.y + f.h, o.y + o.h);
    const left = Math.min(f.x, o.x), right = Math.max(f.x + f.w, o.x + o.w);
    for (const t of xs(o)) if (xs(f).some(v => Math.abs(v - t) < 0.5)) lines.push({ x1: t, y1: top, x2: t, y2: bottom });
    for (const t of ys(o)) if (ys(f).some(v => Math.abs(v - t) < 0.5)) lines.push({ x1: left, y1: t, x2: right, y2: t });
  }
  return { dx, dy, lines };
}
