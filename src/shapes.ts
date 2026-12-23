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
