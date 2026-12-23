import type { Port, Shape, ShapeType } from './types';

export const SHAPE_LABELS: Record<ShapeType, string> = {
  rect: 'Rectangle', rounded: 'Rounded', ellipse: 'Ellipse', diamond: 'Diamond',
  triangle: 'Triangle', parallelogram: 'Parallelogram', cylinder: 'Cylinder', container: 'Container', text: 'Text',
};

/** SVG path for a shape drawn in a w x h box at the origin. */
export function shapePath(type: ShapeType, w: number, h: number): string {
  const r = Math.min(6, w / 4, h / 4); // radius-node
  switch (type) {
    case 'rect': case 'text': return `M0 0H${w}V${h}H0Z`;
    case 'rounded': case 'container': return `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;
    case 'ellipse': return `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 0 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 0 0 ${h / 2}Z`;
    case 'diamond': return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    case 'triangle': return `M${w / 2} 0L${w} ${h}L0 ${h}Z`;
    case 'parallelogram': { const o = w * 0.2; return `M${o} 0H${w}L${w - o} ${h}H0Z`; }
    case 'cylinder': {
      const e = Math.min(h / 4, 20);
      return `M0 ${e}A${w / 2} ${e} 0 0 1 ${w} ${e}V${h - e}A${w / 2} ${e} 0 0 1 0 ${h - e}Z` +
        // Wound the same way as the body (right to left, sweep 1): the opposite way cancels the fill and leaves the lid a hole.
        `M${w} ${e}A${w / 2} ${e} 0 0 1 0 ${e}`;
    }
  }
}

export function portPoint(s: Shape, port: Port): { x: number; y: number } {
  switch (port) {
    case 'top': return { x: s.x + s.w / 2, y: s.y };
    case 'bottom': return { x: s.x + s.w / 2, y: s.y + s.h };
    case 'left': return { x: s.x, y: s.y + s.h / 2 };
    case 'right': return { x: s.x + s.w, y: s.y + s.h / 2 };
  }
}

export const PORTS: Port[] = ['top', 'right', 'bottom', 'left'];

/** The palette's 16px glyphs (1.4px stroke, round caps), drawn for the design system's icon style. */
export const SHAPE_ICONS: Record<ShapeType, string> = {
  rect: '<rect x="2.5" y="4" width="11" height="8"/>',
  rounded: '<rect x="2.5" y="4" width="11" height="8" rx="2.5"/>',
  ellipse: '<ellipse cx="8" cy="8" rx="5.5" ry="4"/>',
  diamond: '<path d="M8 2.5L13.5 8 8 13.5 2.5 8z"/>',
  triangle: '<path d="M8 3L13.5 13h-11z"/>',
  parallelogram: '<path d="M5 4h8.5L11 12H2.5z"/>',
  cylinder: '<ellipse cx="8" cy="4.5" rx="4.5" ry="1.8"/><path d="M3.5 4.5v7c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8v-7"/>',
  container: '<rect x="2" y="2.5" width="12" height="11" rx="2" stroke-dasharray="2.5 2"/><rect x="5" y="6" width="6" height="4" rx="1"/>',
  text: '<path d="M3.5 4V3h9v1M8 3v10M6 13h4"/>',
};
