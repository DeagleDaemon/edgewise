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

type Pt = { x: number; y: number };
const CORNER = 8; // radius of an elbow's bends, one grid step

/** The corner points of a connector's route, or null if an end points at a shape that no longer exists. */
export function routePoints(doc: Doc, c: Connector): Pt[] | null {
  const a = point(doc, c.from), b = point(doc, c.to);
  if (!a || !b) return null;
  let pts: Pt[];
  if (c.route === 'elbow') {
    // The last segment runs along the end port's axis, so the arrowhead points into the side it meets.
    const axis = (e: End) => ('shapeId' in e && (e.port === 'top' || e.port === 'bottom') ? 'v' : 'h');
    const from = axis(c.from), to = 'shapeId' in c.to ? axis(c.to) : from; // a free end keeps the start's axis
    if (from === 'h' && to === 'v') pts = [a, { x: b.x, y: a.y }, b];
    else if (from === 'v' && to === 'h') pts = [a, { x: a.x, y: b.y }, b];
    else if (from === 'v') pts = [a, { x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }, b];
    else pts = [a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b];
  } else pts = [a, b];
  // Drop repeated and straight-through points so each remaining one is a real bend.
  return pts.filter((p, i) => {
    const q = pts[i - 1], n = pts[i + 1];
    if (q && q.x === p.x && q.y === p.y) return false;
    return !(q && n && (p.x - q.x) * (n.y - p.y) === (p.y - q.y) * (n.x - p.x));
  });
}

/** Path data for a connector: straight lines, with each bend of an elbow rounded. */
export function connectorD(doc: Doc, c: Connector): string | null {
  const pts = routePoints(doc, c);
  if (!pts) return null;
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], q = pts[i - 1], n = pts[i + 1];
    const lin = Math.hypot(p.x - q.x, p.y - q.y), lout = Math.hypot(n.x - p.x, n.y - p.y);
    const r = Math.min(CORNER, lin / 2, lout / 2);
    d += `L${p.x + ((q.x - p.x) / lin) * r} ${p.y + ((q.y - p.y) / lin) * r}Q${p.x} ${p.y} ${p.x + ((n.x - p.x) / lout) * r} ${p.y + ((n.y - p.y) / lout) * r}`;
  }
  const e = pts[pts.length - 1];
  return d + `L${e.x} ${e.y}`;
}

/** The point halfway along the route, where a connector's label sits. */
export function labelPoint(pts: Pt[]): Pt {
  const len = (i: number) => Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  let left = pts.slice(1).reduce((t, _, i) => t + len(i), 0) / 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = len(i);
    if (left <= l || i === pts.length - 2) { const t = l ? left / l : 0; return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }; }
    left -= l;
  }
  return pts[0];
}

function connector(doc: Doc, c: Connector): { defs: string; el: string } {
  const d = connectorD(doc, c), pts = routePoints(doc, c);
  if (!d || !pts) return { defs: '', el: '' }; // dangling connector: skip rather than crash
  const sid = `m-${c.id}-s`, eid = `m-${c.id}-e`, kid = `k-${c.id}`;
  const st = c.style;
  let defs = marker(sid, c.startArrow, st.stroke, st.strokeWidth) + marker(eid, c.endArrow, st.stroke, st.strokeWidth), text = '', mask = '';
  if (c.label) {
    const m = labelPoint(pts), w = c.label.length * 6.4 + 12, h = 20; // a rough width: the system font is not measured
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs, m.x - w / 2) - 20, y0 = Math.min(...ys, m.y - h / 2) - 20;
    const bw = Math.max(...xs, m.x + w / 2) + 20 - x0, bh = Math.max(...ys, m.y + h / 2) + 20 - y0;
    // The line is cut out behind the label with a mask, so it needs no background color and exports on a transparent canvas.
    defs += `<mask id="${kid}" maskUnits="userSpaceOnUse" x="${x0}" y="${y0}" width="${bw}" height="${bh}">` +
      `<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" fill="#fff"/><rect x="${m.x - w / 2}" y="${m.y - h / 2}" width="${w}" height="${h}" fill="#000"/></mask>`;
    mask = ` mask="url(#${kid})"`;
    text = `<text x="${m.x}" y="${m.y}" text-anchor="middle" dominant-baseline="central" font-family="sans-serif" font-size="12" font-weight="500" fill="${st.textColor ?? DEFAULT_TEXT_COLOR}">${esc(c.label)}</text>`;
  }
  return {
    defs,
    el: `<path data-id="${c.id}" d="${d}" fill="none" stroke="${st.stroke}" stroke-width="${st.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${mask}` +
      (st.dash ? ` stroke-dasharray="${st.dash}"` : '') +
      (c.startArrow.type !== 'none' ? ` marker-start="url(#${sid})"` : '') +
      (c.endArrow.type !== 'none' ? ` marker-end="url(#${eid})"` : '') + '/>' + text,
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
