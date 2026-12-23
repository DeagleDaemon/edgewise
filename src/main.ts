import './tokens.css';
import { initDashboard } from './dashboard';
import { getDiagram } from './diagrams';
import { createEditor } from './editor';
import { parseDoc } from './file';
import { initTheme } from './theme';
import { newDoc } from './types';

const palette = document.querySelector<HTMLElement>('#palette')!;
const theme = document.createElement('button');
theme.id = 'theme';
let editor: ReturnType<typeof createEditor> | undefined;
initTheme(theme, dark => editor?.recolor(dark));

editor = createEditor(
  document.querySelector<SVGSVGElement>('#canvas')!,
  palette,
  document.querySelector<HTMLElement>('#props')!,
  document.querySelector<HTMLInputElement>('#snap')!,
  newDoc(),
);
palette.append(theme); // after the shapes, pinned to the bottom of the sidebar

const dash = initDashboard(document.querySelector<HTMLElement>('#dashboard')!, {
  canResume: () => editor!.hasDiagram(),
  resume: () => dash.hide(),
  // Opening or starting another diagram replaces the canvas, so unsaved work is asked about first.
  create() {
    if (!discardOk()) return;
    editor!.load(newDoc(), null, '');
    dash.hide();
  },
  async open(id) {
    if (!discardOk()) return;
    const r = await getDiagram(id);
    if (!r.ok) { editor!.setStatus(`Couldn't open the diagram. ${r.error}`, true); return; }
    const p = parseDoc(JSON.stringify(r.data.doc));
    if ('error' in p) { editor!.setStatus(`Couldn't open the diagram. ${p.error}`, true); return; }
    editor!.load(p.doc, r.data.id, r.data.name);
    dash.hide();
  },
});
const discardOk = () => !editor!.isDirty() || confirm('The diagram you were editing has changes that are not saved. Open another one and lose them?');
document.querySelector<HTMLButtonElement>('#home')!.onclick = () => void dash.show();
window.addEventListener('beforeunload', e => { if (editor!.isDirty()) e.preventDefault(); }); // closing the tab would lose them
void dash.show();
