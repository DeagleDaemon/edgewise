import type { Connector, End, Shape, ShapeType } from './types';

/** Default sizes, all on the 8px grid. A node is 40px tall (the button height), 120px wide at least. */
export const SIZES: Record<ShapeType, [number, number]> = {
  rect: [120, 40], rounded: [120, 40], parallelogram: [120, 40], ellipse: [120, 48], diamond: [120, 72],
  triangle: [96, 80], cylinder: [96, 72], container: [320, 192], text: [120, 32],
};

// Stored colors are literal, so new things take the palette of the theme they are made in
// (readable on that canvas). They are not recolored if the theme changes later.
const PALETTE = {
  light: { line: '#7a8194', ink: '#14213d', accent: '#00758f', tint: '#d4f4fa8c' },
  dark: { line: '#8a93a8', ink: '#edebe4', accent: '#22d3ee', tint: '#0b3a448c' },
};

/** A new shape centred on (cx, cy). Nodes start with no fill, no icon and no shadow. */
export function newShape(type: ShapeType, id: string, cx: number, cy: number, snap: (v: number) => number, dark: boolean): Shape {
  const c = dark ? PALETTE.dark : PALETTE.light;
  const [w, h] = SIZES[type];
  const base = { id, type, x: snap(cx - w / 2), y: snap(cy - h / 2), w, h };
  if (type === 'container') {
    return { ...base, text: 'Group', style: { fill: c.tint, stroke: c.accent, strokeWidth: 1, textColor: c.accent, dash: '4 3' } };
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
