import type { Doc, Shape } from '../types';

const quote = (n: string) => (/^[^\s"[\]{},:<>/-][^"[\]{},:<>]*$/.test(n) && !/\s-\s|^(title|direction)\s/.test(n) ? n : `"${n.replace(/"/g, '\\"')}"`);

/**
 * Diagram code for a diagram that has none (drawn by hand): containers become groups by position, edges between nodes become edges.
 * It reproduces structure, icons, colors by category and labels, not positions, so generating it again lays the diagram out afresh.
 */
export function describe(doc: Doc): string {
  const names = new Map<string, string>(), used = new Set<string>();
  const things = doc.shapes.filter(s => s.type !== 'text');
  for (const s of things) {
    const base = s.text.trim().replace(/\s+/g, ' ') || s.type;
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base} ${i}`;
    used.add(n); names.set(s.id, n);
  }
  const area = (s: Shape) => s.w * s.h;
  const parentOf = (s: Shape): Shape | undefined =>
    doc.shapes.filter(c => c.type === 'container' && c !== s && c.x <= s.x && c.y <= s.y && c.x + c.w >= s.x + s.w && c.y + c.h >= s.y + s.h && area(c) > area(s))
      .sort((a, b) => area(a) - area(b))[0];
  const kids = new Map<string | undefined, Shape[]>();
  for (const s of things) { const p = parentOf(s)?.id; (kids.get(p) ?? kids.set(p, []).get(p)!).push(s); }
  const props = (s: Shape) => {
    const p: string[] = [];
    if (s.icon) p.push(`icon: ${s.icon}`);
    if (s.type !== 'rect' && s.type !== 'container') p.push(`shape: ${s.type}`);
    return p.length ? ` [${p.join(', ')}]` : '';
  };
  const lines: string[] = [];
  const title = doc.shapes.find(s => s.type === 'text');
  if (title && title.text) lines.push(`title ${title.text}`, '');
  const emit = (parent: string | undefined, indent: string) => {
    for (const s of (kids.get(parent) ?? []).sort((a, b) => a.y - b.y || a.x - b.x)) {
      if (s.type === 'container') { lines.push(`${indent}${quote(names.get(s.id)!)} {`); emit(s.id, indent + '  '); lines.push(`${indent}}`); } else lines.push(indent + quote(names.get(s.id)!) + props(s));
    }
  };
  emit(undefined, '');
  lines.push('');
  for (const c of doc.connectors) {
    if (!('shapeId' in c.from) || !('shapeId' in c.to)) continue; // an end that is not attached to a node cannot be written as a name
    const a = names.get(c.from.shapeId), b = names.get(c.to.shapeId);
    if (!a || !b) continue;
    const op = c.startArrow.type !== 'none' && c.endArrow.type !== 'none' ? '<>' : c.endArrow.type !== 'none' ? '>' : c.startArrow.type !== 'none' ? '<' : '-';
    const p = [c.style.dash ? 'style: dashed' : '', c.route === 'straight' ? 'route: straight' : ''].filter(Boolean);
    lines.push(`${quote(a)} ${op} ${quote(b)}${c.label || p.length ? ': ' + (c.label ?? '') : ''}${p.length ? ` [${p.join(', ')}]` : ''}`.replace(': [', ' ['));
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
