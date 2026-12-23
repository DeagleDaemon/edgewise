import { intersects, resolveEnd, resizeBox, snapToGuides, type Box, type GuideLine, type Handle } from './geometry';
import { buildClip, instantiate, parseClip, type Clip } from './clipboard';
import { pngBlob, svgString } from './export';
import { parseDoc, serialize } from './file';
import { History } from './history';
import { connectorD, point, render } from './render';
import { PORTS, SHAPE_LABELS } from './shapes';
import { ARROW_TYPES, DEFAULT_TEXT_COLOUR, type ArrowType, type Connector, Doc, End, Port, Shape, ShapeType, View } from './types';

const HANDLES: Record<Handle, [number, number, string]> = {
  nw: [0, 0, 'nwse-resize'], n: [.5, 0, 'ns-resize'], ne: [1, 0, 'nesw-resize'], e: [1, .5, 'ew-resize'],
  se: [1, 1, 'nwse-resize'], s: [.5, 1, 'ns-resize'], sw: [0, 1, 'nesw-resize'], w: [0, .5, 'ew-resize'],
};
const BLUE = 'var(--accent-strong)'; // selection, focus: follows the theme (editor chrome only, never exported)
const DASHES: [string, string][] = [['', 'Solid'], ['8 6', 'Dashed'], ['2 5', 'Dotted']];

type Pt = { x: number; y: number };
type Drag =
  | { kind: 'move'; start: Pt; origins: Map<string, Pt>; anchor: Pt; clicked: string; shift: boolean; moved: boolean }
  | { kind: 'resize'; id: string; handle: Handle; orig: Box }
  | { kind: 'marquee'; start: Pt; base: Set<string> }
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'connect'; id: string }
  | { kind: 'reend'; id: string; end: 'from' | 'to' };

// shortcut: every pointer move re-renders the whole SVG, fine for hundreds of shapes, patch the DOM if it gets slow.
export function createEditor(svg: SVGSVGElement, palette: HTMLElement, props: HTMLElement, snapBox: HTMLInputElement, doc: Doc) {
  const view: View = { x: 0, y: 0, k: 1 };
  let sel = new Set<string>();
  let selConn: string | null = null;
  let hover: string | null = null;
  let drag: Drag | null = null;
  let marquee: Box | null = null;
  let guides: GuideLine[] = [];
  let space = false;
  let lastDown = { t: 0, x: 0, y: 0 };
  let editAfter: string | null = null; // a double press on a shape opens its text editor on release
  let panelKey = '\0';

  // ---- history (view, selection and the snap toggle are not part of it) ----
  const snapshot = () => JSON.stringify({ shapes: doc.shapes, connectors: doc.connectors });
  const hist = new History(snapshot());
  const undoBtn = document.querySelector<HTMLButtonElement>('#undo')!, redoBtn = document.querySelector<HTMLButtonElement>('#redo')!;
  function syncHistory() { undoBtn.disabled = !hist.canUndo; redoBtn.disabled = !hist.canRedo; }
  function commit() { if (hist.commit(snapshot())) syncHistory(); }
  function restore(s: string | null) {
    if (s === null) return;
    Object.assign(doc, JSON.parse(s) as Pick<Doc, 'shapes' | 'connectors'>);
    sel = new Set([...sel].filter(id => doc.shapes.some(x => x.id === id)));
    if (selConn && !doc.connectors.some(c => c.id === selConn)) selConn = null;
    hover = null; panelKey = '\0'; syncHistory(); draw();
  }
  const undo = () => { if (!drag) restore(hist.undo()); };
  const redo = () => { if (!drag) restore(hist.redo()); };

  // ---- grouping, delete, copy and paste ----
  function changed() { panelKey = '\0'; draw(); commit(); }
  function group() {
    if (sel.size < 2) return;
    const gid = crypto.randomUUID();
    for (const id of sel) shape(id).groupId = gid; // a new group replaces any old ones, no nesting
    changed();
  }
  function ungroup() {
    let any = false;
    for (const id of sel) { const s = shape(id); if (s.groupId) { delete s.groupId; any = true; } }
    if (any) changed();
  }
  function deleteSelection() {
    doc.shapes = doc.shapes.filter(s => !sel.has(s.id));
    const gone = (x: End) => 'shapeId' in x && sel.has(x.shapeId);
    doc.connectors = doc.connectors.filter(c => c.id !== selConn && !gone(c.from) && !gone(c.to));
    sel.clear(); selConn = null; hover = null; draw(); commit();
  }
  // ---- save and open ----
  const statusEl = document.querySelector<HTMLElement>('#status')!;
  const fileInput = document.querySelector<HTMLInputElement>('#file')!;
  let statusTimer = 0;
  function setStatus(msg: string, error = false) {
    statusEl.textContent = msg; statusEl.className = error ? 'error' : '';
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => { statusEl.textContent = ''; statusEl.className = ''; }, 5000);
  }
  function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url));
  }
  function save() {
    download(new Blob([serialize(doc)], { type: 'application/json' }), 'edgewise-diagram.json');
    setStatus('Saved.');
  }
  const background = () => document.querySelector<HTMLSelectElement>('#bg')!.value || null; // empty value is transparent
  function exportSvg() {
    const out = svgString(doc, background());
    if (!out) { setStatus("Couldn't export. The canvas is empty.", true); return; }
    download(new Blob([out.svg], { type: 'image/svg+xml' }), 'edgewise-diagram.svg');
    setStatus('Exported SVG.');
  }
  async function exportPng() {
    const out = svgString(doc, background());
    if (!out) { setStatus("Couldn't export. The canvas is empty.", true); return; }
    try {
      download(await pngBlob(out.svg, out.w, out.h), 'edgewise-diagram.png');
      setStatus('Exported PNG.');
    } catch {
      setStatus("Couldn't export. The browser couldn't draw the image.", true);
    }
  }
  document.querySelector<HTMLButtonElement>('#export-svg')!.onclick = exportSvg;
  document.querySelector<HTMLButtonElement>('#export-png')!.onclick = () => void exportPng();
  async function openFile(f: File) {
    if (f.size > 10_000_000) { setStatus("Couldn't open that file. It is over 10 MB.", true); return; }
    const r = parseDoc(await f.text());
    if ('error' in r) { setStatus(`Couldn't open that file. ${r.error}`, true); return; }
    doc.grid = r.doc.grid; doc.shapes = r.doc.shapes; doc.connectors = r.doc.connectors; // the parsed objects are used as they are, so nothing is altered
    snapBox.checked = doc.grid.snap;
    sel.clear(); selConn = null; hover = null;
    view.k = 1;
    view.x = doc.shapes.length ? 40 - Math.min(...doc.shapes.map(s => s.x)) : 0;
    view.y = doc.shapes.length ? 40 - Math.min(...doc.shapes.map(s => s.y)) : 0;
    changed(); // one history step, so Ctrl+Z brings back what was open before
    setStatus('Opened.');
  }
  document.querySelector<HTMLButtonElement>('#save')!.onclick = save;
  document.querySelector<HTMLButtonElement>('#open')!.onclick = () => fileInput.click();
  fileInput.onchange = () => { const f = fileInput.files?.[0]; if (f) void openFile(f); fileInput.value = ''; };

  let pastes = 0; // each paste of the same copy steps further from the original
  function insert(clip: Clip) {
    const p = instantiate(clip, 16 * ++pastes);
    doc.shapes.push(...p.shapes);
    doc.connectors.push(...p.connectors);
    sel = new Set(p.shapes.map(s => s.id)); selConn = null;
    changed();
  }
  const typing = () => !!document.activeElement?.closest('input, textarea, select'); // leave the browser's own copy/paste alone there
  for (const kind of ['copy', 'cut'] as const) {
    window.addEventListener(kind, e => {
      const text = typing() ? null : buildClip(doc, sel);
      if (!text) return;
      e.clipboardData!.setData('text/plain', text);
      e.preventDefault();
      pastes = 0;
      if (kind === 'cut') deleteSelection();
    });
  }
  window.addEventListener('paste', e => {
    if (typing()) return;
    const clip = parseClip(e.clipboardData?.getData('text/plain') ?? '');
    if (!clip) return;
    e.preventDefault();
    insert(clip);
  });

  const shape = (id: string) => doc.shapes.find(s => s.id === id)!;
  const conn = (id: string) => doc.connectors.find(c => c.id === id)!;
  const snap = (v: number) => doc.grid.snap ? Math.round(v / doc.grid.size) * doc.grid.size : v;
  const worldAt = (cx: number, cy: number): Pt => {
    const r = svg.getBoundingClientRect();
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k };
  };
  const world = (e: PointerEvent) => worldAt(e.clientX, e.clientY);

  /** A grouped shape always brings its whole group. */
  function expand(ids: Iterable<string>): Set<string> {
    const out = new Set<string>();
    for (const id of ids) {
      out.add(id);
      const g = shape(id)?.groupId;
      if (g) doc.shapes.filter(s => s.groupId === g).forEach(s => out.add(s.id));
    }
    return out;
  }

  // ---- overlay (selection, handles, ports, connector hit areas) ----
  function drawUi() {
    const k = view.k, o = 14 / k, r = 5 / k;
    let h = '';
    for (const c of doc.connectors) { // wide invisible paths so thin lines are easy to click
      const d = connectorD(doc, c);
      if (d) h += `<path data-conn="${c.id}" d="${d}" fill="none" stroke="transparent" stroke-width="${12 / k}" pointer-events="stroke"/>`;
    }
    const sc = selConn ? doc.connectors.find(c => c.id === selConn) : undefined;
    const scd = sc && connectorD(doc, sc);
    if (sc && scd) {
      h += `<path d="${scd}" fill="none" stroke="${BLUE}" stroke-opacity=".3" stroke-width="${sc.style.strokeWidth + 6}" pointer-events="none"/>`;
    }
    for (const gid of new Set([...sel].map(id => shape(id).groupId).filter(Boolean))) {
      const ms = doc.shapes.filter(s => s.groupId === gid), p = 4 / k;
      const x0 = Math.min(...ms.map(s => s.x)), y0 = Math.min(...ms.map(s => s.y));
      const x1 = Math.max(...ms.map(s => s.x + s.w)), y1 = Math.max(...ms.map(s => s.y + s.h));
      h += `<rect x="${x0 - p}" y="${y0 - p}" width="${x1 - x0 + 2 * p}" height="${y1 - y0 + 2 * p}" fill="none" stroke="${BLUE}" stroke-opacity=".5" stroke-width="${1 / k}" stroke-dasharray="${2 / k} ${3 / k}" pointer-events="none"/>`;
    }
    for (const id of sel) {
      const s = shape(id);
      h += `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="none" stroke="${BLUE}" stroke-width="${1.5 / k}" stroke-dasharray="${4 / k}" pointer-events="none"/>`;
    }
    if (sel.size === 1) {
      const s = shape([...sel][0]);
      for (const [name, [fx, fy, cursor]] of Object.entries(HANDLES)) {
        h += `<rect data-handle="${name}" x="${s.x + fx * s.w - r}" y="${s.y + fy * s.h - r}" width="${2 * r}" height="${2 * r}" fill="#fff" stroke="${BLUE}" stroke-width="${1.5 / k}" style="cursor:${cursor}"/>`;
      }
    }
    // Ports sit just outside the edge so they never collide with the resize handles.
    const show = new Set<string>();
    if (hover) show.add(hover);
    if (sel.size === 1) show.add([...sel][0]);
    if (drag?.kind === 'connect' || drag?.kind === 'reend') {
      const c = conn(drag.id);
      for (const e of [c.from, c.to]) if ('shapeId' in e) show.add(e.shapeId);
    }
    for (const id of show) {
      const s = doc.shapes.find(s => s.id === id);
      if (!s) continue;
      const pos: Record<Port, Pt> = {
        top: { x: s.x + s.w / 2, y: s.y - o }, bottom: { x: s.x + s.w / 2, y: s.y + s.h + o },
        left: { x: s.x - o, y: s.y + s.h / 2 }, right: { x: s.x + s.w + o, y: s.y + s.h / 2 },
      };
      for (const port of PORTS) {
        h += `<circle data-port="${id}:${port}" cx="${pos[port].x}" cy="${pos[port].y}" r="${r}" fill="${BLUE}" fill-opacity=".85" stroke="#fff" stroke-width="${1 / k}" style="cursor:crosshair"/>`;
      }
    }
    if (sc) {
      for (const end of ['from', 'to'] as const) {
        const p = point(doc, sc[end]);
        if (p) h += `<circle data-end="${end}" cx="${p.x}" cy="${p.y}" r="${r}" fill="#fff" stroke="${BLUE}" stroke-width="${1.5 / k}" style="cursor:move"/>`;
      }
    }
    for (const l of guides) h += `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" stroke="${BLUE}" stroke-width="${1 / k}" pointer-events="none"/>`;
    if (marquee) h += `<rect x="${marquee.x}" y="${marquee.y}" width="${marquee.w}" height="${marquee.h}" fill="${BLUE}" fill-opacity=".08" stroke="${BLUE}" stroke-width="${1 / k}" pointer-events="none"/>`;
    svg.querySelector('#ui')!.innerHTML = h;
  }
  function draw() { render(svg, doc, view); drawUi(); syncPanel(); }

  // ---- properties panel ----
  function syncPanel() {
    const key = selConn ?? [...sel].join();
    if (key === panelKey) return; // same selection: keep the inputs (and their focus) as they are
    panelKey = key;
    props.replaceChildren();
    const title = (t: string) => { const h = document.createElement('h2'); h.textContent = t; props.append(h); };
    const row = (label: string, el: HTMLElement) => { const l = document.createElement('label'); l.className = 'row'; l.append(label, el); props.append(l); };
    const input = (type: string, value: string, on: (v: string) => void, extra: Partial<HTMLInputElement> = {}) => {
      const i = document.createElement('input'); i.type = type; i.value = value; Object.assign(i, extra);
      i.oninput = () => on(i.value); i.onchange = commit; return i;
    };
    const num = (value: number, on: (n: number) => void, min: number, max: number) =>
      input('number', String(value), v => { if (v !== '') on(Math.min(max, Math.max(min, Number(v)))); }, { min: String(min), max: String(max), step: '0.5' });
    const select = (opts: [string, string][], value: string, on: (v: string) => void) => {
      const s = document.createElement('select');
      for (const [v, label] of opts) s.add(new Option(label, v));
      s.value = value; s.onchange = () => { on(s.value); commit(); }; return s;
    };
    const apply = (f: () => void) => { f(); draw(); };

    if (selConn) {
      const c = conn(selConn);
      title('Connector');
      row('Colour', input('color', c.style.stroke, v => apply(() => { c.style.stroke = v; })));
      row('Width', num(c.style.strokeWidth, n => apply(() => { c.style.strokeWidth = n; }), 1, 20));
      row('Line', select(DASHES, c.style.dash, v => apply(() => { c.style.dash = v; })));
      row('Route', select([['straight', 'Straight'], ['elbow', 'Elbow']], c.route, v => apply(() => { c.route = v as Connector['route']; })));
      for (const [label, key] of [['Start', 'startArrow'], ['End', 'endArrow']] as const) {
        const a = c[key];
        row(`${label} arrow`, select(ARROW_TYPES.map(t => [t, t[0].toUpperCase() + t.slice(1)]), a.type, v => apply(() => { a.type = v as ArrowType; })));
        row(`${label} size`, num(a.size, n => apply(() => { a.size = n; }), 6, 40));
      }
    } else if (sel.size) {
      const all = [...sel].map(shape), first = all[0];
      title(sel.size === 1 ? SHAPE_LABELS[first.type] : `${sel.size} shapes`);
      row('Text colour', input('color', first.style.textColor ?? DEFAULT_TEXT_COLOUR, v => apply(() => all.forEach(s => { s.style.textColor = v; }))));
      if (!all.every(s => s.type === 'text')) { // a text label draws no box, so these would change nothing visible
        row('Fill', input('color', first.style.fill, v => apply(() => all.forEach(s => { s.style.fill = v; }))));
        row('Outline', input('color', first.style.stroke, v => apply(() => all.forEach(s => { s.style.stroke = v; }))));
        row('Width', num(first.style.strokeWidth, n => apply(() => all.forEach(s => { s.style.strokeWidth = n; })), 0, 20));
      }
      const actions = document.createElement('div');
      actions.className = 'row';
      const btn = (label: string, f: () => void) => { const b = document.createElement('button'); b.textContent = label; b.onclick = f; actions.append(b); };
      if (sel.size > 1) btn('Group', group);
      if (all.some(s => s.groupId)) btn('Ungroup', ungroup);
      if (actions.children.length) props.append(actions);
    } else {
      title('Nothing selected');
    }
  }

  // ---- text editing ----
  function editText(id: string) {
    const s = shape(id), r = svg.getBoundingClientRect(), k = view.k;
    const i = document.createElement('input');
    i.value = s.text;
    Object.assign(i.style, {
      position: 'fixed', left: r.left + view.x + s.x * k + 'px', top: r.top + view.y + s.y * k + 'px',
      width: s.w * k + 'px', height: s.h * k + 'px', font: `${14 * k}px sans-serif`, textAlign: 'center',
      border: `2px solid ${BLUE}`, boxSizing: 'border-box', zIndex: '10', background: 'var(--surface)', color: 'var(--ink)',
    });
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) { s.text = i.value; draw(); commit(); }
      i.remove();
    };
    i.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    i.onblur = () => finish(true);
    document.body.append(i);
    i.focus(); i.select();
  }

  function addShape(type: ShapeType, cx: number, cy: number) {
    const g = doc.grid.size;
    const w = g * 16, h = type === 'text' ? g * 4 : g * 8;
    const s: Shape = {
      id: crypto.randomUUID(), type, x: snap(cx - w / 2), y: snap(cy - h / 2), w, h, text: type === 'text' ? 'Text' : '',
      style: { fill: '#ffffff', stroke: '#7a8194', strokeWidth: 1.5, textColor: DEFAULT_TEXT_COLOUR }, // surface, line, stroke-edge, ink
    };
    doc.shapes.push(s);
    sel = new Set([s.id]); selConn = null;
    draw(); commit();
  }

  /** Top-most shape whose bounds, grown by the port gap, contain p: keeps the ports up while the pointer travels to one. */
  function hoverAt(p: Pt): string | null {
    const m = 24 / view.k;
    for (let i = doc.shapes.length - 1; i >= 0; i--) {
      const s = doc.shapes[i];
      if (p.x >= s.x - m && p.x <= s.x + s.w + m && p.y >= s.y - m && p.y <= s.y + s.h + m) return s.id;
    }
    return null;
  }

  // ---- pointer ----
  svg.addEventListener('pointerdown', e => {
    if (e.button === 1 || (e.button === 0 && space)) {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    // Browsers drop click and dblclick here (each press re-renders the pressed element away), so detect a double press ourselves.
    const dbl = e.timeStamp - lastDown.t < 400 && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < 5;
    lastDown = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    editAfter = null;
    const t = e.target as Element, p = world(e);

    const endName = t.getAttribute('data-end') as 'from' | 'to' | null;
    if (endName) { drag = { kind: 'reend', id: selConn!, end: endName }; return; }

    const port = t.getAttribute('data-port');
    if (port) {
      const [shapeId, name] = port.split(':');
      const c: Connector = {
        id: crypto.randomUUID(), from: { shapeId, port: name as Port }, to: { x: p.x, y: p.y }, route: 'elbow',
        style: { stroke: '#7a8194', strokeWidth: 1.5, dash: '' }, startArrow: { type: 'none', size: 12 }, endArrow: { type: 'open', size: 12 },
      };
      doc.connectors.push(c);
      sel.clear(); selConn = null;
      drag = { kind: 'connect', id: c.id };
      draw();
      return;
    }
    const handle = t.getAttribute('data-handle') as Handle | null;
    if (handle) {
      const id = [...sel][0], s = shape(id);
      drag = { kind: 'resize', id, handle, orig: { x: s.x, y: s.y, w: s.w, h: s.h } };
      return;
    }
    const cid = t.getAttribute('data-conn');
    if (cid) { sel.clear(); selConn = cid; drag = null; draw(); return; }

    selConn = null;
    const g = t.closest('#diagram g[data-id]');
    if (g) {
      const id = g.getAttribute('data-id')!;
      if (dbl && !e.shiftKey) editAfter = id;
      if (e.shiftKey) {
        const ids = expand([id]);
        if (sel.has(id)) { ids.forEach(i => sel.delete(i)); draw(); drag = null; return; }
        ids.forEach(i => sel.add(i));
      } else if (!sel.has(id)) {
        sel = expand([id]);
      }
      const origins = new Map([...sel].map(i => [i, { x: shape(i).x, y: shape(i).y }]));
      drag = { kind: 'move', start: p, origins, anchor: { x: shape(id).x, y: shape(id).y }, clicked: id, shift: e.shiftKey, moved: false };
      draw();
      return;
    }
    const base = e.shiftKey ? new Set(sel) : new Set<string>();
    sel = new Set(base);
    drag = { kind: 'marquee', start: p, base };
    draw();
  });

  svg.addEventListener('pointermove', e => {
    if (!drag) {
      const h = hoverAt(world(e));
      if (h !== hover) { hover = h; drawUi(); }
      return;
    }
    if (drag.kind === 'pan') {
      view.x = drag.vx + e.clientX - drag.sx;
      view.y = drag.vy + e.clientY - drag.sy;
      draw();
    } else if (drag.kind === 'move') {
      const p = world(e);
      let dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) * view.k < 3) return;
      drag.moved = true;
      dx = snap(drag.anchor.x + dx) - drag.anchor.x; // snap the clicked shape, the rest keep their offsets
      dy = snap(drag.anchor.y + dy) - drag.anchor.y;
      // Smart guides win over the grid when another shape's edge or centre is close.
      const origins = drag.origins;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [id, o] of origins) {
        const s = shape(id);
        x0 = Math.min(x0, o.x + dx); y0 = Math.min(y0, o.y + dy);
        x1 = Math.max(x1, o.x + dx + s.w); y1 = Math.max(y1, o.y + dy + s.h);
      }
      const g = snapToGuides({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, doc.shapes.filter(s => !origins.has(s.id)), 6 / view.k);
      dx += g.dx; dy += g.dy; guides = g.lines;
      for (const [id, o] of drag.origins) { const s = shape(id); s.x = o.x + dx; s.y = o.y + dy; }
      draw();
    } else if (drag.kind === 'resize') {
      Object.assign(shape(drag.id), resizeBox(drag.orig, drag.handle, world(e), snap, e.shiftKey));
      draw();
    } else if (drag.kind === 'connect' || drag.kind === 'reend') {
      const c = conn(drag.id);
      const which = drag.kind === 'connect' ? 'to' : drag.end;
      const other: End = which === 'to' ? c.from : c.to;
      c[which] = resolveEnd(doc.shapes, world(e), 16 / view.k, snap, 'shapeId' in other ? other.shapeId : undefined);
      draw();
    } else {
      const p = world(e), s = drag.start;
      marquee = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) };
      const hits = doc.shapes.filter(sh => intersects(marquee!, sh)).map(sh => sh.id);
      sel = new Set([...drag.base, ...expand(hits)]);
      draw();
    }
  });

  const end = () => {
    const edit = drag?.kind === 'move' && !drag.moved ? editAfter : null;
    editAfter = null;
    if (drag?.kind === 'move' && !drag.moved && !drag.shift) sel = expand([drag.clicked]); // plain click narrows to the group
    if (drag?.kind === 'connect') {
      const c = conn(drag.id), a = point(doc, c.from)!, b = point(doc, c.to)!;
      if (!('shapeId' in c.to) && Math.hypot(a.x - b.x, a.y - b.y) * view.k < 8) {
        doc.connectors = doc.connectors.filter(x => x !== c); // a click on a port, not a drag
      } else selConn = c.id;
    }
    drag = null; marquee = null; guides = [];
    draw(); commit(); // no-op gestures (click, marquee, pan) leave the state unchanged and record nothing
    if (edit) editText(edit); // after the release, so the browser's focus change doesn't close it at once
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('pointerleave', () => { if (!drag && hover) { hover = null; drawUi(); } });

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const r = svg.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top;
    const k = Math.min(4, Math.max(0.1, view.k * Math.exp(-e.deltaY * 0.0015)));
    view.x = cx - (cx - view.x) * (k / view.k);
    view.y = cy - (cy - view.y) * (k / view.k);
    view.k = k;
    draw();
  }, { passive: false });

  window.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'o')) {
      e.preventDefault();
      if (e.key.toLowerCase() === 's') save(); else fileInput.click();
      return;
    }
    if ((e.target as Element).closest('input, textarea, select')) return;
    if (e.code === 'Space') { space = true; svg.style.cursor = 'grab'; e.preventDefault(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') { e.preventDefault(); if (e.shiftKey) ungroup(); else group(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      const clip = parseClip(buildClip(doc, sel) ?? '');
      if (clip) insert(clip);
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') { sel = new Set(doc.shapes.map(s => s.id)); selConn = null; draw(); e.preventDefault(); return; }
    if (e.key === 'Escape') { sel.clear(); selConn = null; draw(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && (sel.size || selConn)) {
      deleteSelection(); e.preventDefault(); return;
    }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d && sel.size) {
      const step = e.shiftKey ? 1 : doc.grid.size;
      for (const id of sel) { const s = shape(id); s.x += d[0] * step; s.y += d[1] * step; }
      draw(); commit(); e.preventDefault();
    }
  });
  window.addEventListener('keyup', e => { if (e.code === 'Space') { space = false; svg.style.cursor = ''; } });

  undoBtn.onclick = undo; redoBtn.onclick = redo; syncHistory();
  snapBox.onchange = () => { doc.grid.snap = snapBox.checked; };
  snapBox.checked = doc.grid.snap;

  // Palette: drag onto the canvas to drop, or click to add at the centre of the view.
  for (const type of Object.keys(SHAPE_LABELS) as ShapeType[]) {
    const b = document.createElement('button');
    b.textContent = SHAPE_LABELS[type];
    b.onpointerdown = down => {
      down.preventDefault();
      let ghost: HTMLElement | null = null;
      const move = (m: PointerEvent) => {
        if (!ghost && Math.hypot(m.clientX - down.clientX, m.clientY - down.clientY) > 4) {
          ghost = document.createElement('div');
          ghost.textContent = SHAPE_LABELS[type];
          ghost.style.cssText = 'position:fixed;pointer-events:none;padding:6px 8px;background:#fff;border:1px solid ' + BLUE + ';opacity:.85;z-index:10';
          document.body.append(ghost);
        }
        if (ghost) { ghost.style.left = m.clientX + 8 + 'px'; ghost.style.top = m.clientY + 8 + 'px'; }
      };
      const up = (u: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        const r = svg.getBoundingClientRect();
        const inside = u.clientX >= r.left && u.clientX <= r.right && u.clientY >= r.top && u.clientY <= r.bottom;
        if (!ghost) { const c = worldAt(r.left + r.width / 2, r.top + r.height / 2); addShape(type, c.x, c.y); }
        else if (inside) { const p = worldAt(u.clientX, u.clientY); addShape(type, p.x, p.y); }
        ghost?.remove();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up, { once: true });
    };
    palette.append(b);
  }

  draw();
}
