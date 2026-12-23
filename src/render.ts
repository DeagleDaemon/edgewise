import { ICONS } from './icons';
import { portPoint, shapePath } from './shapes';
import { DEFAULT_TEXT_COLOR, type Arrow, type Connector, type Doc, type End, type Shape, type View } from './types';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function marker(id: string, a: Arrow, color: string, weight: number): string {
  if (a.type === 'none') return '';
  const s = a.size;
  const body = {
    triangle: `<path d="M0 0L10 5L0 10Z" fill="${color}"/>`,
    open: `<path d="M0 0L10 5L0 10" fill="none" stroke="${color}" stroke-width="${(weight * 10) / s}" stroke-linecap="round" stroke-linejoin="round"/>`, // same weight as the line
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
    defs: marker(sid, c.startArrow, st.stroke, st.strokeWidth) + marker(eid, c.endArrow, st.stroke, st.strokeWidth),
    el: `<path data-id="${c.id}" d="${d}" fill="none" stroke="${st.stroke}" stroke-width="${st.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"` +
      (st.dash ? ` stroke-dasharray="${st.dash}"` : '') +
      (c.startArrow.type !== 'none' ? ` marker-start="url(#${sid})"` : '') +
      (c.endArrow.type !== 'none' ? ` marker-end="url(#${eid})"` : '') + '/>',
  };
}

const SHADOW = '<filter id="shadow-node" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="1" stdDeviation="1" flood-color="#14213d" flood-opacity="0.14"/></filter>';

function shapeMarkup(s: Shape): string {
  const st = s.style, isText = s.type === 'text', textColor = st.textColor ?? DEFAULT_TEXT_COLOR;
  const box = `<path d="${shapePath(s.type, s.w, s.h)}" pointer-events="all" fill="${isText ? 'none' : st.fill}" stroke="${isText ? 'none' : st.stroke}" stroke-width="${st.strokeWidth}"` +
    (st.dash && !isText ? ` stroke-dasharray="${st.dash}"` : '') + (st.shadow && !isText ? ' filter="url(#shadow-node)"' : '') + '/>';
  const icon = s.icon ? ICONS[s.icon] : undefined;
  const chip = icon
    ? `<rect x="12" y="${(s.h - 20) / 2}" width="20" height="20" rx="4" fill="${icon.bg}"/>` +
      `<g transform="translate(14 ${(s.h - 16) / 2})" fill="none" stroke="${icon.fg}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${icon.glyph}</g>`
    : '';
  let label = '';
  if (s.text && s.type === 'container') { // the design system's eyebrow: mono, uppercase, top left
    label = `<text x="12" y="8" dominant-baseline="hanging" font-family="ui-monospace, monospace" font-size="11" font-weight="500" letter-spacing="0.88" fill="${textColor}">${esc(s.text.toUpperCase())}</text>`;
  } else if (s.text) {
    const left = !!icon; // with an icon the label sits after the chip, as in the design system
    label = `<text x="${left ? 40 : s.w / 2}" y="${s.h / 2}" text-anchor="${left ? 'start' : 'middle'}" dominant-baseline="central" font-family="sans-serif" font-size="${isText ? 14 : 12}"${isText ? '' : ' font-weight="500"'} fill="${textColor}">${esc(s.text)}</text>`;
  }
  return `<g data-id="${s.id}" transform="translate(${s.x} ${s.y})">${box}${chip}${label}</g>`;
}

/** The diagram only, no grid or editing handles: this is also what gets exported. */
export function diagramMarkup(doc: Doc): string {
  const cs = doc.connectors.map(c => connector(doc, c));
  const shadow = doc.shapes.some(s => s.style.shadow && s.type !== 'text') ? SHADOW : '';
  return `<defs>${shadow}${cs.map(c => c.defs).join('')}</defs>${doc.shapes.map(shapeMarkup).join('')}${cs.map(c => c.el).join('')}`;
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
