import { portPoint, shapePath } from './shapes';
import { DEFAULT_TEXT_COLOUR, type Arrow, type Connector, type Doc, type End, type View } from './types';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function marker(id: string, a: Arrow, color: string): string {
  if (a.type === 'none') return '';
  const s = a.size;
  const body = {
    triangle: `<path d="M0 0L10 5L0 10Z" fill="${color}"/>`,
    open: `<path d="M0 0L10 5L0 10" fill="none" stroke="${color}" stroke-width="1.5"/>`,
    diamond: `<path d="M0 5L5 0L10 5L5 10Z" fill="${color}"/>`,
    circle: `<circle cx="5" cy="5" r="4.5" fill="${color}"/>`,
  }[a.type];
  return `<marker id="${id}" viewBox="0 0 10 10" refX="${a.type === 'triangle' || a.type === 'open' ? 10 : 5}" refY="5" ` +
    `markerWidth="${s}" markerHeight="${s}" markerUnits="userSpaceOnUse" orient="auto-start-reverse">${body}</marker>`;
}

export function point(doc: Doc, e: End): { x: number; y: number } | null {
  if ('shapeId' in e) {
    const s = doc.shapes.find(s => s.id === e.shapeId);
    return s ? portPoint(s, e.port) : null;
  }
  return e;
}

/** Path data for a connector, or null if an end points at a shape that no longer exists. */
export function connectorD(doc: Doc, c: Connector): string | null {
  const a = point(doc, c.from), b = point(doc, c.to);
  if (!a || !b) return null;
  if (c.route === 'elbow') {
    const vertical = 'shapeId' in c.from && (c.from.port === 'top' || c.from.port === 'bottom');
    return vertical
      ? `M${a.x} ${a.y}V${(a.y + b.y) / 2}H${b.x}V${b.y}`
      : `M${a.x} ${a.y}H${(a.x + b.x) / 2}V${b.y}H${b.x}`;
  }
  return `M${a.x} ${a.y}L${b.x} ${b.y}`;
}

function connector(doc: Doc, c: Connector): { defs: string; el: string } {
  const d = connectorD(doc, c);
  if (!d) return { defs: '', el: '' }; // dangling connector: skip rather than crash
  const sid = `m-${c.id}-s`, eid = `m-${c.id}-e`;
  const st = c.style;
  return {
    defs: marker(sid, c.startArrow, st.stroke) + marker(eid, c.endArrow, st.stroke),
    el: `<path data-id="${c.id}" d="${d}" fill="none" stroke="${st.stroke}" stroke-width="${st.strokeWidth}"` +
      (st.dash ? ` stroke-dasharray="${st.dash}"` : '') +
      (c.startArrow.type !== 'none' ? ` marker-start="url(#${sid})"` : '') +
      (c.endArrow.type !== 'none' ? ` marker-end="url(#${eid})"` : '') + '/>',
  };
}

/** The diagram only, no grid or editing handles: this is also what gets exported. */
export function diagramMarkup(doc: Doc): string {
  const cs = doc.connectors.map(c => connector(doc, c));
  const shapes = doc.shapes.map(s => {
    const fill = s.type === 'text' ? 'none' : s.style.fill;
    const stroke = s.type === 'text' ? 'none' : s.style.stroke;
    return `<g data-id="${s.id}" transform="translate(${s.x} ${s.y})">` +
      `<path d="${shapePath(s.type, s.w, s.h)}" pointer-events="all" fill="${fill}" stroke="${stroke}" stroke-width="${s.style.strokeWidth}"/>` +
      (s.text ? `<text x="${s.w / 2}" y="${s.h / 2}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-size="14" fill="${s.style.textColor ?? DEFAULT_TEXT_COLOUR}">${esc(s.text)}</text>` : '') +
      '</g>';
  });
  return `<defs>${cs.map(c => c.defs).join('')}</defs>${shapes.join('')}${cs.map(c => c.el).join('')}`;
}

export function render(svg: SVGSVGElement, doc: Doc, view: View): void {
  svg.innerHTML =
    // Design system: canvas dots, 1.5px, every 16px (four corner circles so each dot is whole across tiles).
    `<defs><pattern id="grid" width="16" height="16" patternUnits="userSpaceOnUse" style="fill:var(--grid)">` +
    `<circle cx="0" cy="0" r=".75"/><circle cx="16" cy="0" r=".75"/><circle cx="0" cy="16" r=".75"/><circle cx="16" cy="16" r=".75"/></pattern></defs>` +
    `<g id="vp" transform="translate(${view.x} ${view.y}) scale(${view.k})">` +
    `<rect id="grid-layer" x="-100000" y="-100000" width="200000" height="200000" fill="url(#grid)"/>` +
    `<g id="diagram">${diagramMarkup(doc)}</g><g id="ui"></g></g>`;
}
