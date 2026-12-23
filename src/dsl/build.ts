import { CAT, containerColors, newConnector, newShape, orderShapes, SIZES, type Category } from '../defaults';
import { STROKE, parseHex } from '../swatches';
import { ICON_NAMES, type Connector, type Doc, type IconName, type Port, type Shape, type ShapeType } from '../types';
import { GAP_MAIN, layered, type Item } from './layout';
import { parse, type DNode, type ParseError } from './parse';

export interface BuildOptions { dark?: boolean; maxNodes?: number; maxEdges?: number }
export type BuildResult = { doc: Doc } | { errors: ParseError[] };

const up8 = (v: number) => Math.ceil(v / 8) * 8;
const snap = (v: number) => Math.round(v / 8) * 8;
const PAD = 24, HEAD = 40; // inside a group: side and bottom padding, room for the label on top

const COLOR_NAMES: Record<string, Category> = {
  cyan: 'cyan', blue: 'cyan', violet: 'violet', purple: 'violet', green: 'green', amber: 'amber', orange: 'amber', yellow: 'amber', coral: 'coral', red: 'coral',
};
/** Eraser-style icon names and a few plain ones, mapped onto the six built-in icons. */
const ICON_ALIASES: Record<string, IconName> = {
  gateway: 'server', compute: 'server', 'aws-ec2': 'server', 'aws-lambda': 'server', 'aws-api-gateway': 'server',
  service: 'box', 'aws-ecs': 'box', 'aws-eks': 'box', 'aws-sqs': 'box', 'aws-auto-scaling': 'box',
  database: 'db', 'aws-rds': 'db', 'aws-dynamodb': 'db', 'aws-s3': 'db', 'aws-simple-storage-service': 'db', 'aws-redshift': 'db',
  person: 'user', users: 'user', external: 'card', payment: 'card', risk: 'lock', security: 'lock', 'aws-iam': 'lock',
};
const SHAPES: ShapeType[] = ['rect', 'rounded', 'ellipse', 'diamond', 'triangle', 'parallelogram', 'cylinder'];
const NODE_KEYS = ['icon', 'shape', 'label'], GROUP_KEYS = ['color', 'label'], EDGE_KEYS = ['color', 'style', 'route'];
export const ICON_HELP = `${ICON_NAMES.join(', ')}, or an Eraser name such as aws-ec2 or aws-rds`;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'node';

export function compile(source: string, opts: BuildOptions = {}): BuildResult {
  const dark = !!opts.dark, p = parse(source), errors = [...p.errors];
  const bad = (line: number, message: string) => errors.push({ line, message });
  if (opts.maxNodes !== undefined && p.nodes.size > opts.maxNodes) return { errors: [{ line: 1, message: `There are ${p.nodes.size} nodes and groups. The limit here is ${opts.maxNodes}.` }] };
  if (opts.maxEdges !== undefined && p.edges.length > opts.maxEdges) return { errors: [{ line: 1, message: `There are ${p.edges.length} edges. The limit here is ${opts.maxEdges}.` }] };
  const unknown = (props: Record<string, string>, ok: string[], line: number, what: string) => {
    for (const k of Object.keys(props)) if (!ok.includes(k)) bad(line, `"${k}" is not a ${what} property. Use: ${ok.join(', ')}.`);
  };

  // resolve each node's look up front, so every error is reported in one pass
  const look = new Map<DNode, { type: ShapeType; icon?: IconName; text: string; fill?: string; stroke?: string; textColor?: string }>();
  for (const n of p.nodes.values()) {
    const pr = n.props, text = pr.label ?? n.name;
    if (n.group) {
      unknown(pr, GROUP_KEYS, n.line, 'group');
      let c: { fill: string; stroke: string; textColor: string } | undefined;
      if (pr.color) {
        const cat = COLOR_NAMES[pr.color.toLowerCase()], hex = parseHex(pr.color);
        if (cat) c = containerColors(cat, dark);
        else if (hex && /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) { const h6 = hex.length === 4 ? '#' + [...hex.slice(1)].map(x => x + x).join('') : hex; c = { fill: h6 + '26', stroke: h6, textColor: h6 }; }
        else bad(n.line, `"${pr.color}" is not a color. Use ${Object.keys(COLOR_NAMES).join(', ')} or a hex value.`);
      }
      look.set(n, { type: 'container', text, ...c });
    } else {
      unknown(pr, NODE_KEYS, n.line, 'node');
      let icon: IconName | undefined;
      if (pr.icon) {
        const k = pr.icon.toLowerCase();
        icon = (ICON_NAMES as readonly string[]).includes(k) ? (k as IconName) : ICON_ALIASES[k];
        if (!icon) bad(n.line, `"${pr.icon}" is not an icon. Use ${ICON_HELP}.`);
      }
      let type: ShapeType = 'rect';
      if (pr.shape) {
        if ((SHAPES as string[]).includes(pr.shape)) type = pr.shape as ShapeType;
        else bad(n.line, `"${pr.shape}" is not a shape. Use: ${SHAPES.join(', ')}.`);
      }
      look.set(n, { type, icon, text });
    }
  }
  const strokeFor = (v: string | undefined, line: number): string | undefined => {
    if (!v) return undefined;
    const k = v.toLowerCase(), cat = COLOR_NAMES[k], hex = parseHex(v);
    if (cat) return CAT[dark ? 'dark' : 'light'][cat][0];
    const sw = STROKE.find(s => s.name.toLowerCase() === k);
    if (sw) return dark ? sw.dark : sw.light;
    if (hex && /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) return hex;
    bad(line, `"${v}" is not a color. Use ink, line, ${Object.keys(COLOR_NAMES).join(', ')} or a hex value.`);
    return undefined;
  };
  for (const e of p.edges) {
    unknown(e.props, EDGE_KEYS, e.line, 'edge');
    if (e.props.style && !['solid', 'dashed', 'dotted'].includes(e.props.style)) bad(e.line, `"${e.props.style}" is not an edge style. Use solid, dashed or dotted.`);
    if (e.props.route && !['elbow', 'straight'].includes(e.props.route)) bad(e.line, `"${e.props.route}" is not a route. Use elbow or straight.`);
  }
  if (errors.length) return { errors: errors.sort((a, b) => a.line - b.line) };

  // sizes of leaves, then each group is laid out from its children, innermost first
  const size = new Map<DNode, { w: number; h: number }>(), rel = new Map<DNode, { x: number; y: number }>();
  const chain = (n: DNode) => { const c: DNode[] = []; for (let x: DNode | undefined = n; x; x = x.parent) c.unshift(x); return c; };
  // an edge joins the two items that sit side by side just below the groups the ends share
  const lifted = new Map<DNode | null, [string, string][]>(), labelLen = new Map<DNode | null, number>();
  for (const e of p.edges) {
    const a = chain(p.nodes.get(e.from)!), b = chain(p.nodes.get(e.to)!);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (i === a.length || i === b.length) continue; // one end is inside the other
    const key = i === 0 ? null : a[i - 1];
    (lifted.get(key) ?? lifted.set(key, []).get(key)!).push([a[i].name, b[i].name]);
    labelLen.set(key, Math.max(labelLen.get(key) ?? 0, e.label?.length ?? 0));
  }
  const laidOut = (kids: DNode[], parent: DNode | null) => {
    const items: Item[] = kids.map(k => ({ id: k.name, ...(size.get(k) ?? leafSize(k)) }));
    // a labelled edge needs room for its text between the two ends
    const gap = Math.max(GAP_MAIN, up8((labelLen.get(parent) ?? 0) * 6.4 + 48));
    return layered(items, lifted.get(parent) ?? [], p.direction, p.direction === 'right' ? gap : GAP_MAIN);
  };
  const leafSize = (n: DNode) => {
    const l = look.get(n)!, [bw, bh] = SIZES[l.type];
    const s = { w: Math.max(bw, up8(l.text.length * 6.8 + 24 + (l.icon ? 28 : 0))), h: bh };
    size.set(n, s);
    return s;
  };
  const measure = (n: DNode) => {
    for (const k of n.children) if (k.group) measure(k);
    const lay = laidOut(n.children, n);
    for (const k of n.children) { const q = lay.pos.get(k.name)!; rel.set(k, { x: q.x + PAD, y: q.y + HEAD }); }
    const label = up8(look.get(n)!.text.length * 8.4 + 24);
    size.set(n, { w: Math.max(up8(lay.w + 2 * PAD), label, 128), h: up8(lay.h + HEAD + PAD) });
  };
  for (const r of p.roots) if (r.group) measure(r);
  const top = laidOut(p.roots, null);
  const title = p.title ? 48 : 0;
  for (const r of p.roots) { const q = top.pos.get(r.name)!; rel.set(r, { x: q.x, y: q.y + title }); }

  // absolute positions, then shapes
  const shapes: Shape[] = [], byName = new Map<string, Shape>(), used = new Set<string>(['title']);
  const make = (n: DNode, ox: number, oy: number) => {
    const l = look.get(n)!, r = rel.get(n)!, s = size.get(n)!;
    let id = 'n-' + slug(n.name);
    for (let i = 2; used.has(id); i++) id = `n-${slug(n.name)}-${i}`;
    used.add(id);
    const sh: Shape = { ...newShape(l.type, id, 0, 0, snap, dark), x: ox + r.x, y: oy + r.y, w: s.w, h: s.h, text: l.text };
    if (l.fill) sh.style.fill = l.fill;
    if (l.stroke) sh.style.stroke = l.stroke;
    if (l.textColor) sh.style.textColor = l.textColor;
    if (l.icon) sh.icon = l.icon;
    shapes.push(sh); byName.set(n.name, sh);
    for (const k of n.children) make(k, sh.x, sh.y);
  };
  for (const r of p.roots) make(r, 0, 0);
  if (p.title) {
    const t = newShape('text', 'title', 0, 0, snap, dark);
    shapes.push({ ...t, x: 0, y: 0, w: up8(p.title.length * 7.6 + 16), h: 32, text: p.title });
  }

  const connectors: Connector[] = p.edges.map((e, i) => {
    const a = byName.get(e.from)!, b = byName.get(e.to)!;
    const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
    const ports: [Port, Port] = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? ['right', 'left'] : ['left', 'right']) : (dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']);
    const c = newConnector(`e${i + 1}`, { shapeId: a.id, port: ports[0] }, { shapeId: b.id, port: ports[1] }, dark);
    if (e.label) c.label = e.label;
    if (!e.end) c.endArrow = { type: 'none', size: 12 };
    if (e.start) c.startArrow = { type: 'open', size: 12 };
    const color = strokeFor(e.props.color, e.line);
    if (color) c.style.stroke = color;
    if (e.props.style === 'dashed') c.style.dash = '6 4';
    if (e.props.style === 'dotted') c.style.dash = '2 4';
    if (e.props.route === 'straight') c.route = 'straight';
    return c;
  });
  return { doc: { version: 1, grid: { size: 8, snap: true }, shapes: orderShapes(shapes), connectors, source } };
}
