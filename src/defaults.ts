import type { Connector, End, Shape, ShapeType } from './types';

/** Default sizes, all on the 8px grid. A node is 40px tall (the button height), 120px wide at least. */
export const SIZES: Record<ShapeType, [number, number]> = {
  rect: [120, 40], rounded: [120, 40], parallelogram: [120, 40], ellipse: [120, 48], diamond: [120, 72],
  triangle: [96, 80], cylinder: [96, 72], container: [320, 192], text: [120, 32],
};

// Stored colors are literal, so new things take the palette of the theme they are made in
// (readable on that canvas). Switching theme later swaps the ones that match a swatch (see recolor in swatches.ts).
const PALETTE = {
  light: { line: '#7a8194', ink: '#14213d' },
  dark: { line: '#8a93a8', ink: '#edebe4' },
};

/** A container's category colors from the design system: the full color for outline and label, its tint (55% opaque) for the fill. */
export const CATEGORIES = [['cyan', 'Cyan'], ['violet', 'Violet'], ['green', 'Green'], ['amber', 'Amber'], ['coral', 'Coral']] as const;
export type Category = (typeof CATEGORIES)[number][0];
export const CAT: Record<'light' | 'dark', Record<Category, [string, string]>> = { // [color, tint]
  light: { cyan: ['#00758f', '#d4f4fa'], violet: ['#5b4bdb', '#e8e5ff'], green: ['#218a4f', '#dcf3e4'], amber: ['#b7791f', '#fbebcb'], coral: ['#e8431f', '#fde3db'] },
  dark: { cyan: ['#22d3ee', '#0b3a44'], violet: ['#a79bff', '#2a2559'], green: ['#5ad18b', '#14382a'], amber: ['#f2b84b', '#3e3016'], coral: ['#ff7a5c', '#43211a'] },
};
export function containerColors(cat: Category, dark: boolean): { fill: string; stroke: string; textColor: string } {
  const [color, tint] = CAT[dark ? 'dark' : 'light'][cat];
  return { fill: tint + '8c', stroke: color, textColor: color };
}
/** Which category a container's outline belongs to, in either theme, or '' if it was colored by hand. */
export function containerCategory(stroke: string): Category | '' {
  for (const t of ['light', 'dark'] as const) for (const [c] of CATEGORIES) if (CAT[t][c][0] === stroke) return c;
  return '';
}

/** Containers go behind everything, larger ones behind smaller, so a nested container is drawn and clicked above the one around it. */
export const orderShapes = (shapes: Shape[]): Shape[] => [
  ...shapes.filter(s => s.type === 'container').sort((a, b) => b.w * b.h - a.w * a.h),
  ...shapes.filter(s => s.type !== 'container'),
];

/** A new shape centred on (cx, cy). Nodes start with no fill, no icon and no shadow. */
export function newShape(type: ShapeType, id: string, cx: number, cy: number, snap: (v: number) => number, dark: boolean): Shape {
  const c = dark ? PALETTE.dark : PALETTE.light;
  const [w, h] = SIZES[type];
  const base = { id, type, x: snap(cx - w / 2), y: snap(cy - h / 2), w, h };
  if (type === 'container') {
    return { ...base, text: 'Group', style: { ...containerColors('cyan', dark), strokeWidth: 1, dash: '4 3' } };
  }
  return { ...base, text: type === 'text' ? 'Text' : '', style: { fill: 'none', stroke: c.line, strokeWidth: 1.5, textColor: c.ink } };
}

export function newConnector(id: string, from: End, to: End, dark: boolean): Connector {
  return {
    id, from, to, route: 'elbow',
    style: { stroke: (dark ? PALETTE.dark : PALETTE.light).line, strokeWidth: 1.5, dash: '', textColor: (dark ? PALETTE.dark : PALETTE.light).ink },
    startArrow: { type: 'none', size: 12 }, endArrow: { type: 'open', size: 12 },
  };
}
