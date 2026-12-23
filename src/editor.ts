import { intersects, resolveEnd, resizeBox, snapToGuides, type Box, type GuideLine, type Handle } from './geometry';
import { buildClip, instantiate, parseClip, type Clip } from './clipboard';
import { pngBlob, svgString } from './export';
import { parseDoc, serialize } from './file';
import { initCodePane } from './codepane';
import { initAccount, reportActivity } from './account';
import { initAudit } from './audit';
import { storeDiagram } from './diagrams';
import { History } from './history';
import { connectorD, endPoint, labelPoint, render, routePoints } from './render';
import { CATEGORIES, containerCategory, containerColors, newConnector, newShape, orderShapes, type Category } from './defaults';
import { ICONS } from './icons';
import { PORTS, SHAPE_ICONS, SHAPE_LABELS } from './shapes';
import { colorPicker } from './colorpicker';
import { FILL, STROKE, recolor } from './swatches';
import { isDark } from './theme';
import { ARROW_TYPES, DEFAULT_TEXT_COLOR, ICON_NAMES, type ArrowType, type Connector, type Doc, type End, type IconName, type Port, type ShapeType, type View } from './types';

const HANDLES: Record<Handle, [number, number, string]> = {
  nw: [0, 0, 'nwse-resize'], n: [.5, 0, 'ns-resize'], ne: [1, 0, 'nesw-resize'], e: [1, .5, 'ew-resize'],
  se: [1, 1, 'nwse-resize'], s: [.5, 1, 'ns-resize'], sw: [0, 1, 'nesw-resize'], w: [0, .5, 'ew-resize'],
};
const BLUE = 'var(--accent-strong)'; // selection, focus: follows the theme (editor chrome only, never exported)
const DASHES: [string, string][] = [['', 'Solid'], ['5 4', 'Dashed'], ['1 4', 'Dotted']]; // dashed is the design system's 5 on, 4 off; dotted relies on round caps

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
  let editConn: string | null = null; // a double press on a line opens its label editor on release
  let editAfter: string | null = null; // a double press on a shape opens its text editor on release
  let panelKey = '\0';
  let codePane: ReturnType<typeof initCodePane> | undefined;

  // ---- history (view, selection and the snap toggle are not part of it) ----
  const snapshot = () => JSON.stringify({ shapes: doc.shapes, connectors: doc.connectors, source: doc.source });
  let hist = new History(snapshot());
  let currentId: number | null = null, dirty = false; // the stored diagram being edited, and whether the canvas or name changed since it was opened or saved
  const nameInput = document.querySelector<HTMLInputElement>('#diagram-name')!;
  nameInput.oninput = () => { dirty = true; };
  const undoBtn = document.querySelector<HTMLButtonElement>('#undo')!, redoBtn = document.querySelector<HTMLButtonElement>('#redo')!;
  function syncHistory() { undoBtn.disabled = !hist.canUndo; redoBtn.disabled = !hist.canRedo; }
  function commit() { if (hist.commit(snapshot())) { dirty = true; syncHistory(); } }
  function restore(s: string | null) {
    if (s === null) return;
    delete doc.source;
    Object.assign(doc, JSON.parse(s) as Pick<Doc, 'shapes' | 'connectors' | 'source'>);
    sel = new Set([...sel].filter(id => doc.shapes.some(x => x.id === id)));
    if (selConn && !doc.connectors.some(c => c.id === selConn)) selConn = null;
    hover = null; panelKey = '\0'; syncHistory(); draw(); codePane?.sync(false);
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
  async function save() {
    const name = nameInput.value.trim() || 'Untitled diagram';
    nameInput.value = name;
    const r = await storeDiagram(currentId, name, doc);
    if (!r.ok) { setStatus(`Couldn't save. ${r.error}`, true); return; }
    currentId = r.data.id; dirty = false;
    setStatus('Saved to your account.');
  }
  function exportJson() {
    download(new Blob([serialize(doc)], { type: 'application/json' }), 'edgewise-diagram.json');
    setStatus('Exported JSON.'); reportActivity('save_file');
  }
  /** Replace the canvas with a diagram from the account, as a fresh start: its own history, nothing unsaved. */
  function load(d: Doc, id: number | null, name: string) {
    doc.grid = d.grid; doc.shapes = d.shapes; doc.connectors = d.connectors;
    if (d.source !== undefined) doc.source = d.source; else delete doc.source;
    snapBox.checked = doc.grid.snap;
    resetView(); panelKey = '\0'; draw();
    hist = new History(snapshot()); syncHistory();
    codePane?.sync(true);
    currentId = id; nameInput.value = name; dirty = false;
  }
  const background = () => document.querySelector<HTMLSelectElement>('#bg')!.value || null; // empty value is transparent
  function exportSvg() {
    const out = svgString(doc, background());
    if (!out) { setStatus("Couldn't export. The canvas is empty.", true); return; }
    download(new Blob([out.svg], { type: 'image/svg+xml' }), 'edgewise-diagram.svg');
    setStatus('Exported SVG.'); reportActivity('export_svg');
  }
  async function exportPng() {
    const out = svgString(doc, background());
    if (!out) { setStatus("Couldn't export. The canvas is empty.", true); return; }
    try {
      download(await pngBlob(out.svg, out.w, out.h), 'edgewise-diagram.png');
      setStatus('Exported PNG.'); reportActivity('export_png');
    } catch {
      setStatus("Couldn't export. The browser couldn't draw the image.", true);
    }
  }
  const exportBtn = document.querySelector<HTMLButtonElement>('#export')!, exportMenu = document.querySelector<HTMLElement>('#export-menu')!;
  const setMenu = (open: boolean, refocus = false) => {
    exportMenu.hidden = !open; exportBtn.setAttribute('aria-expanded', String(open));
    if (open) exportMenu.querySelector<HTMLButtonElement>('button')!.focus(); else if (refocus) exportBtn.focus();
  };
  exportBtn.onclick = () => setMenu(!!exportMenu.hidden);
  exportMenu.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); setMenu(false, true); } };
  document.addEventListener('pointerdown', e => { if (!exportMenu.hidden && !(e.target as Node).parentElement?.closest('.menu')) setMenu(false); });
  document.querySelector<HTMLButtonElement>('#export-svg')!.onclick = () => { setMenu(false, true); exportSvg(); };
  document.querySelector<HTMLButtonElement>('#export-png')!.onclick = () => { setMenu(false, true); void exportPng(); };
  document.querySelector<HTMLButtonElement>('#export-json')!.onclick = () => { setMenu(false, true); exportJson(); };
  function resetView() {
    sel.clear(); selConn = null; hover = null;
    view.k = 1;
    view.x = doc.shapes.length ? 40 - Math.min(...doc.shapes.map(s => s.x)) : 0;
    view.y = doc.shapes.length ? 40 - Math.min(...doc.shapes.map(s => s.y)) : 0;
  }
  async function openFile(f: File) {
    if (f.size > 10_000_000) { setStatus("Couldn't open that file. It is over 10 MB.", true); return; }
    const r = parseDoc(await f.text());
    if ('error' in r) { setStatus(`Couldn't open that file. ${r.error}`, true); return; }
    doc.grid = r.doc.grid; doc.shapes = r.doc.shapes; doc.connectors = r.doc.connectors; // the parsed objects are used as they are, so nothing is altered
    if (r.doc.source !== undefined) doc.source = r.doc.source; else delete doc.source;
    snapBox.checked = doc.grid.snap;
    resetView();
    changed(); // one history step, so Ctrl+Z brings back what was open before
    codePane?.sync(true);
    currentId = null; nameInput.value = f.name.replace(/\.json$/i, '').slice(0, 120); dirty = true; // a file is a new diagram until it is saved to the account
    setStatus('Opened.'); reportActivity('open_file');
  }
  document.querySelector<HTMLButtonElement>('#save')!.onclick = () => void save();
  document.querySelector<HTMLButtonElement>('#open')!.onclick = () => fileInput.click();
  fileInput.onchange = () => { const f = fileInput.files?.[0]; if (f) void openFile(f); fileInput.value = ''; };

  /** Containers sit behind everything, so they never hide the nodes inside them or catch connector drops meant for those nodes. */
  function containersFirst() { doc.shapes = orderShapes(doc.shapes); }
  let pastes = 0; // each paste of the same copy steps further from the original
  function insert(clip: Clip) {
    const p = instantiate(clip, 16 * ++pastes);
    doc.shapes.push(...p.shapes);
    doc.connectors.push(...p.connectors);
    containersFirst();
    sel = new Set(p.shapes.map(s => s.id)); selConn = null;
    changed();
  }
  const typing = () => document.body.classList.contains('dash') || !!document.activeElement?.closest('input, textarea, select'); // leave the browser's own copy/paste alone there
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
      h += `<path d="${scd}" fill="none" stroke="${BLUE}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"${sc.label ? ` mask="url(#k-${sc.id})"` : ''}${sc.style.dash ? ` stroke-dasharray="${sc.style.dash}"` : ''} pointer-events="none"/>`; // stroke-bold in accent-strong
    }
    for (const gid of new Set([...sel].map(id => shape(id).groupId).filter(Boolean))) {
      const ms = doc.shapes.filter(s => s.groupId === gid), p = 4 / k;
      const x0 = Math.min(...ms.map(s => s.x)), y0 = Math.min(...ms.map(s => s.y));
      const x1 = Math.max(...ms.map(s => s.x + s.w)), y1 = Math.max(...ms.map(s => s.y + s.h));
      h += `<rect x="${x0 - p}" y="${y0 - p}" width="${x1 - x0 + 2 * p}" height="${y1 - y0 + 2 * p}" fill="none" stroke="${BLUE}" stroke-opacity=".5" stroke-width="${1 / k}" stroke-dasharray="${2 / k} ${3 / k}" pointer-events="none"/>`;
    }
    for (const id of sel) {
      const s = shape(id);
      h += `<rect data-outline x="${s.x - 2 / k}" y="${s.y - 2 / k}" width="${s.w + 4 / k}" height="${s.h + 4 / k}" rx="${6 / k}" fill="none" stroke="${BLUE}" stroke-width="${2.5 / k}" pointer-events="none"/>`;
    }
    if (sel.size === 1) {
      const s = shape([...sel][0]);
      for (const [name, [fx, fy, cursor]] of Object.entries(HANDLES)) {
        h += `<rect data-handle="${name}" x="${s.x + fx * s.w - r}" y="${s.y + fy * s.h - r}" width="${2 * r}" height="${2 * r}" fill="var(--surface)" stroke="${BLUE}" stroke-width="${1.5 / k}" style="cursor:${cursor}"/>`;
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
        h += `<circle data-port="${id}:${port}" cx="${pos[port].x}" cy="${pos[port].y}" r="${r}" fill="${BLUE}" fill-opacity=".85" stroke="var(--surface)" stroke-width="${1 / k}" style="cursor:crosshair"/>`;
      }
    }
    if (sc) {
      for (const end of ['from', 'to'] as const) {
        const p = endPoint(doc, sc, end);
        if (p) h += `<circle data-end="${end}" cx="${p.x}" cy="${p.y}" r="${r}" fill="var(--surface)" stroke="${BLUE}" stroke-width="${1.5 / k}" style="cursor:move"/>`;
      }
    }
    for (const l of guides) h += `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" stroke="${BLUE}" stroke-width="${1 / k}" pointer-events="none"/>`;
    if (marquee) h += `<rect x="${marquee.x}" y="${marquee.y}" width="${marquee.w}" height="${marquee.h}" fill="${BLUE}" fill-opacity=".08" stroke="${BLUE}" stroke-width="${1 / k}" pointer-events="none"/>`;
    svg.querySelector('#ui')!.innerHTML = h;
  }
  const emptyEl = document.querySelector<HTMLElement>('#empty')!;
  function draw() { render(svg, doc, view); drawUi(); syncPanel(); emptyEl.hidden = doc.shapes.length > 0; }

  // ---- properties panel ----
  function syncPanel() {
    const key = selConn ?? [...sel].join();
    if (key === panelKey) return; // same selection: keep the inputs (and their focus) as they are
    panelKey = key;
    props.replaceChildren();
    const title = (t: string) => { const h = document.createElement('h1'); h.textContent = t; props.append(h); };
    const section = (t: string) => { const h = document.createElement('h2'); h.textContent = t; props.append(h); };
    const row = (label: string, el: HTMLElement) => {
      const l = document.createElement('label'); l.className = 'row';
      const k = document.createElement('span'); k.className = 'k'; k.textContent = label;
      l.append(k, el); props.append(l);
    };
    const input = (type: string, value: string, on: (v: string) => void, extra: Partial<HTMLInputElement> = {}) => {
      const i = document.createElement('input'); i.type = type; i.value = value; Object.assign(i, extra);
      i.oninput = () => on(i.value); i.onchange = commit; return i;
    };
    const num = (value: number, on: (n: number) => void, min: number, max: number) =>
      input('number', String(value), v => { if (v !== '') on(Math.min(max, Math.max(min, Number(v)))); }, { min: String(min), max: String(max), step: '0.5' });
    const select = (opts: [string, string][], value: string, on: (v: string) => void) => {
      const s = document.createElement('select');
      for (const [v, label] of opts) s.add(new Option(label, v));
      if (!opts.some(([v]) => v === value)) s.add(new Option('Custom', value)); // a stored value outside the list (a container's 4 3 dash)
      s.value = value; s.onchange = () => { on(s.value); commit(); }; return s;
    };
    const check = (checked: boolean, on: (v: boolean) => void) => {
      const i = document.createElement('input'); i.type = 'checkbox'; i.checked = checked;
      i.onchange = () => { on(i.checked); commit(); }; return i;
    };
    const apply = (f: () => void) => { f(); draw(); };
    const pick = (label: string, value: string, swatches: typeof STROKE, on: (v: string) => void) =>
      colorPicker({ label, value, swatches, dark: isDark(), onPick: v => { on(v); commit(); } });

    if (selConn) {
      const c = conn(selConn);
      title('Edge');
      section('Line');
      row('Color', pick('Line', c.style.stroke, STROKE, v => apply(() => { c.style.stroke = v; })));
      row('Width', num(c.style.strokeWidth, n => apply(() => { c.style.strokeWidth = n; }), 1, 20));
      row('Style', select(DASHES, c.style.dash, v => apply(() => { c.style.dash = v; })));
      row('Route', select([['elbow', 'Elbow'], ['straight', 'Straight']], c.route, v => apply(() => { c.route = v as Connector['route']; })));
      section('Label');
      row('Text', input('text', c.label ?? '', v => apply(() => { if (v) c.label = v; else delete c.label; }), { maxLength: 200 }));
      row('Color', pick('Label', c.style.textColor ?? DEFAULT_TEXT_COLOR, STROKE, v => apply(() => { c.style.textColor = v; })));
      for (const [label, key] of [['Start', 'startArrow'], ['End', 'endArrow']] as const) {
        const a = c[key];
        section(`${label} arrow`);
        row('Type', select(ARROW_TYPES.map(t => [t, t[0].toUpperCase() + t.slice(1)]), a.type, v => apply(() => { a.type = v as ArrowType; })));
        row('Size', num(a.size, n => apply(() => { a.size = n; }), 6, 40));
      }
    } else if (sel.size) {
      const all = [...sel].map(shape), first = all[0];
      const onlyText = all.every(s => s.type === 'text');
      title(sel.size === 1 ? SHAPE_LABELS[first.type] : `${sel.size} nodes`);
      section('Text');
      row('Color', pick('Text', first.style.textColor ?? DEFAULT_TEXT_COLOR, STROKE, v => apply(() => all.forEach(s => { s.style.textColor = v; }))));
      if (!onlyText) { // a text label draws no box, so the rest would change nothing visible
        section('Appearance');
        if (all.every(s => s.type === 'container')) {
          row('Color', select(CATEGORIES.map(([v, l]): [string, string] => [v, l]), containerCategory(first.style.stroke), v => {
            all.forEach(s => Object.assign(s.style, containerColors(v as Category, isDark())));
            panelKey = '\0'; draw(); // the Text color row below changes too
          }));
        }
        row('Fill', pick('Fill', first.style.fill, FILL, v => apply(() => all.forEach(s => { s.style.fill = v; }))));
        row('Outline', pick('Outline', first.style.stroke, STROKE, v => apply(() => all.forEach(s => { s.style.stroke = v; }))));
        row('Width', num(first.style.strokeWidth, n => apply(() => all.forEach(s => { s.style.strokeWidth = n; })), 0, 20));
        row('Style', select(all.every(s => s.type === 'container') ? [['', 'Solid'], ['4 3', 'Dashed']] : DASHES.slice(0, 2), first.style.dash ?? '', v => apply(() => all.forEach(s => { if (v) s.style.dash = v; else delete s.style.dash; }))));
        row('Shadow', check(!!first.style.shadow, on => apply(() => all.forEach(s => { if (on) s.style.shadow = true; else delete s.style.shadow; }))));
      }
      if (all.every(s => s.type === 'rect' || s.type === 'rounded')) {
        section('Icon');
        row('Icon', select([['', 'None'], ...ICON_NAMES.map((n): [string, string] => [n, ICONS[n].label])], first.icon ?? '',
          v => apply(() => all.forEach(s => { if (v) s.icon = v as IconName; else delete s.icon; }))));
      }
      const actions = document.createElement('div');
      actions.className = 'actions';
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
    const box = s.type === 'container' ? { w: Math.min(s.w, 240), h: 28 } : { w: s.w, h: s.h }; // a container's label is at its top left
    const i = document.createElement('input');
    i.value = s.text;
    Object.assign(i.style, {
      position: 'fixed', left: r.left + view.x + s.x * k + 'px', top: r.top + view.y + s.y * k + 'px',
      width: box.w * k + 'px', height: box.h * k + 'px', font: `${14 * k}px sans-serif`, textAlign: s.type === 'container' ? 'left' : 'center',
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

  function editLabel(id: string) {
    const c = conn(id), pts = routePoints(doc, c);
    if (!pts) return;
    const m = labelPoint(pts), r = svg.getBoundingClientRect(), k = view.k, w = 160;
    const i = document.createElement('input');
    i.value = c.label ?? ''; i.maxLength = 200; i.placeholder = 'Label';
    Object.assign(i.style, {
      position: 'fixed', left: r.left + view.x + m.x * k - (w * k) / 2 + 'px', top: r.top + view.y + m.y * k - 12 * k + 'px',
      width: w * k + 'px', height: 24 * k + 'px', font: `${12 * k}px sans-serif`, textAlign: 'center',
      border: `2px solid ${BLUE}`, boxSizing: 'border-box', zIndex: '10', background: 'var(--surface)', color: 'var(--ink)',
    });
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) { if (i.value) c.label = i.value; else delete c.label; panelKey = '\0'; draw(); commit(); } // the panel's Label field must show the new text
      i.remove();
    };
    i.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    i.onblur = () => finish(true);
    document.body.append(i);
    i.focus(); i.select();
  }

  function addShape(type: ShapeType, cx: number, cy: number) {
    const s = newShape(type, crypto.randomUUID(), cx, cy, snap, isDark());
    doc.shapes.push(s);
    containersFirst();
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
    editAfter = null; editConn = null;
    const t = e.target as Element, p = world(e);

    const endName = t.getAttribute('data-end') as 'from' | 'to' | null;
    if (endName) { drag = { kind: 'reend', id: selConn!, end: endName }; return; }

    const port = t.getAttribute('data-port');
    if (port) {
      const [shapeId, name] = port.split(':');
      const c = newConnector(crypto.randomUUID(), { shapeId, port: name as Port }, { x: p.x, y: p.y }, isDark());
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
    if (cid) { sel.clear(); selConn = cid; drag = null; if (dbl) editConn = cid; draw(); return; }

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
      const moving = new Set(sel); // a container carries the nodes that sit fully inside it
      for (const id of sel) {
        const c = shape(id);
        if (c.type === 'container') doc.shapes.filter(o => o !== c && o.x >= c.x && o.y >= c.y && o.x + o.w <= c.x + c.w && o.y + o.h <= c.y + c.h).forEach(o => moving.add(o.id));
      }
      const origins = new Map([...moving].map(i => [i, { x: shape(i).x, y: shape(i).y }]));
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
    const editLine = editConn; editConn = null;
    if (drag?.kind === 'move' && !drag.moved && !drag.shift) sel = expand([drag.clicked]); // plain click narrows to the group
    if (drag?.kind === 'connect') {
      const c = conn(drag.id), a = endPoint(doc, c, 'from')!, b = endPoint(doc, c, 'to')!;
      if (!('shapeId' in c.to) && Math.hypot(a.x - b.x, a.y - b.y) * view.k < 8) {
        doc.connectors = doc.connectors.filter(x => x !== c); // a click on a port, not a drag
      } else selConn = c.id;
    }
    if (drag?.kind === 'resize') containersFirst(); // a container grown around another goes behind it
    drag = null; marquee = null; guides = [];
    draw(); commit(); // no-op gestures (click, marquee, pan) leave the state unchanged and record nothing
    if (editLine) editLabel(editLine);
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

  const onDashboard = () => document.body.classList.contains('dash'); // the canvas is hidden behind it, so it must not react
  window.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'o')) {
      e.preventDefault();
      if (onDashboard()) return;
      if (e.key.toLowerCase() === 's') void save(); else fileInput.click();
      return;
    }
    if (onDashboard() || (e.target as Element).closest('input, textarea, select')) return;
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
    b.innerHTML = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${SHAPE_ICONS[type]}</svg>`;
    b.append(SHAPE_LABELS[type]); // a text node, so the label is still the button's name
    b.onpointerdown = down => {
      down.preventDefault();
      let ghost: HTMLElement | null = null;
      const move = (m: PointerEvent) => {
        if (!ghost && Math.hypot(m.clientX - down.clientX, m.clientY - down.clientY) > 4) {
          ghost = document.createElement('div');
          ghost.textContent = SHAPE_LABELS[type];
          ghost.style.cssText = 'position:fixed;pointer-events:none;padding:6px 8px;background:var(--surface);color:var(--ink);border:1px solid ' + BLUE + ';opacity:.85;z-index:10';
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
  codePane = initCodePane({
    doc, dark: isDark, status: setStatus,
    apply(d) { doc.shapes = d.shapes; doc.connectors = d.connectors; doc.source = d.source; resetView(); changed(); },
  });
  codePane.sync(true);
  initAccount(document.querySelector<HTMLButtonElement>('#account')!, document.querySelector<HTMLDialogElement>('#account-dialog')!, setStatus);
  initAudit(document.querySelector<HTMLButtonElement>('#audit')!, document.querySelector<HTMLDialogElement>('#audit-dialog')!);

  /** The theme was switched by the user: carry the diagram's swatch colors across, as one undo step. */
  return {
    setStatus,
    isDirty: () => dirty,
    hasDiagram: () => dirty || currentId !== null, // something to go back to from the dashboard
    load,
    recolor(dark: boolean) {
      if (recolor(doc, dark)) { panelKey = '\0'; draw(); commit(); } else draw(); // the selection and handles follow the theme either way
    },
  };
}
