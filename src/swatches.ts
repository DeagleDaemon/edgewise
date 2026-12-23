import { CAT, CATEGORIES } from './defaults';
import type { Doc } from './types';

/** A named color with its value in each theme. Diagrams store the literal value, so picking one fixes it for that theme. */
export interface Swatch { name: string; light: string; dark: string }

/** For text, outlines and lines: the neutrals, then the five category colors. */
export const STROKE: Swatch[] = [
  { name: 'Ink', light: '#14213d', dark: '#edebe4' },
  { name: 'Line', light: '#7a8194', dark: '#8a93a8' },
  ...CATEGORIES.map(([c, name]) => ({ name, light: CAT.light[c][0], dark: CAT.dark[c][0] })),
];

/** For fills: none, the surface, then each category's tint. */
export const FILL: Swatch[] = [
  { name: 'None', light: 'none', dark: 'none' },
  { name: 'Surface', light: '#ffffff', dark: '#171e2d' },
  ...CATEGORIES.map(([c, name]) => ({ name: `${name} tint`, light: CAT.light[c][1], dark: CAT.dark[c][1] })),
];

/** A typed color: #rgb, #rrggbb or #rrggbbaa, with or without the #. Null if it is anything else. */
export function parseHex(text: string): string | null {
  const t = text.trim().replace(/^#?/, '#').toLowerCase();
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(t) ? t : null;
}

/**
 * Switching theme: every color that is exactly a swatch's value in the old theme becomes its value in the new one (a container's
 * 55% tint keeps its alpha). Colors typed by hand have no counterpart and stay as they are. Returns whether anything changed.
 */
export function recolor(doc: Pick<Doc, 'shapes' | 'connectors'>, toDark: boolean): boolean {
  const map = new Map<string, string>();
  for (const s of [...STROKE, ...FILL]) if (s.light !== 'none') map.set((toDark ? s.light : s.dark).toLowerCase(), toDark ? s.dark : s.light);
  const swap = (v: string): string => {
    const lower = v.toLowerCase(), alpha = lower.length === 9 ? lower.slice(7) : '';
    const to = map.get(alpha ? lower.slice(0, 7) : lower);
    return to ? to + alpha : v;
  };
  let changed = false;
  const fix = (o: { [k: string]: unknown }, keys: string[]) => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === 'string' && v !== 'none') { const n = swap(v); if (n !== v) { o[k] = n; changed = true; } }
    }
  };
  for (const s of doc.shapes) fix(s.style as never, ['fill', 'stroke', 'textColor']);
  for (const c of doc.connectors) fix(c.style as never, ['stroke', 'textColor']);
  return changed;
}
