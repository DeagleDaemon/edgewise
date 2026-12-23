import { diagramMarkup, endPoint } from './render';
import type { Doc } from './types';

export interface Box { x: number; y: number; w: number; h: number }

/** The content's bounds plus room for stroke and arrowheads. Null for an empty canvas. */
export function exportBox(doc: Doc): Box | null {
  const xs: number[] = [], ys: number[] = [];
  for (const s of doc.shapes) { xs.push(s.x, s.x + s.w); ys.push(s.y, s.y + s.h); }
  for (const c of doc.connectors) {
    for (const e of ['from', 'to'] as const) { const p = endPoint(doc, c, e); if (p) { xs.push(p.x); ys.push(p.y); } }
  }
  if (!xs.length) return null;
  const arrow = Math.max(0, ...doc.connectors.flatMap(c => [c.startArrow.size, c.endArrow.size]));
  const pad = Math.max(24, arrow / 2 + 4);
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
}

/**
 * Standalone SVG of the diagram only (no grid, handles or guides), sized 1:1 to the content.
 * `background` is a color for an opaque export, or null for a transparent one.
 */
export function svgString(doc: Doc, background: string | null): { svg: string; w: number; h: number } | null {
  const b = exportBox(doc);
  if (!b) return null;
  const inner = diagramMarkup(doc).replace(/ data-id="[^"]*"/g, '').replace(/ pointer-events="all"/g, '');
  const bg = background ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${background}"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">${bg}${inner}</svg>\n`;
  return { svg, w: b.w, h: b.h };
}

/** Rasterise an exported SVG. The background, if any, is already in the SVG, so a transparent one stays transparent. */
export async function pngBlob(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const k = Math.min(scale, 8192 / Math.max(w, h)); // stay inside common canvas size limits
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * k); canvas.height = Math.ceil(h * k);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('Could not encode PNG'))), 'image/png'));
}
