import { reportActivity } from './account';
import { compile } from './dsl/build';
import type { Doc } from './types';

const EXAMPLE = `title Web app
direction right

Browser [icon: user]
Edge [color: violet] {
  API [icon: server]
  Worker [icon: box]
}
Database [icon: db]

Browser > API: request
API > Worker
Worker > Database
API > Database [style: dashed]
`;

/** The code pane: type diagram code, see errors as you go, and generate the canvas from it. */
export function initCodePane(h: { doc: Doc; dark: () => boolean; apply: (d: Doc) => void; status: (msg: string, error?: boolean) => void }) {
  const pane = document.querySelector<HTMLElement>('#code')!;
  const text = pane.querySelector<HTMLTextAreaElement>('textarea')!;
  const errorsEl = pane.querySelector<HTMLElement>('#code-errors')!;
  const gen = pane.querySelector<HTMLButtonElement>('#code-generate')!;
  const toggle = document.querySelector<HTMLButtonElement>('#code-toggle')!;
  const key = () => JSON.stringify([h.doc.shapes, h.doc.connectors]);
  let generated: string | null = null; // what the canvas looked like right after the last generate or open
  let lastSource = '';
  text.placeholder = EXAMPLE;

  function show(errors: { line: number; message: string }[]) {
    errorsEl.replaceChildren(...errors.slice(0, 6).map(e => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'ghost'; b.textContent = `Line ${e.line}`;
      b.onclick = () => { // put the cursor at the start of that line
        const at = text.value.split('\n').slice(0, e.line - 1).join('\n').length + (e.line > 1 ? 1 : 0);
        text.focus(); text.setSelectionRange(at, at);
      };
      li.append(b, ` ${e.message}`);
      return li;
    }));
    errorsEl.hidden = errors.length === 0;
    text.setAttribute('aria-invalid', String(errors.length > 0));
  }
  let timer = 0;
  text.oninput = () => { clearTimeout(timer); timer = window.setTimeout(() => { const r = compile(text.value, { dark: h.dark() }); show('errors' in r ? r.errors : []); }, 300); };

  function generate() {
    const r = compile(text.value, { dark: h.dark() });
    if ('errors' in r) { show(r.errors); h.status(`Couldn't generate. ${r.errors.length === 1 ? 'There is 1 problem' : `There are ${r.errors.length} problems`} in the code.`, true); return; }
    show([]);
    if (!r.doc.shapes.length) { h.status("Couldn't generate. The code has no nodes yet.", true); return; }
    const edited = h.doc.shapes.length > 0 && key() !== generated;
    if (edited && !confirm('Generating replaces the canvas, including anything you changed by hand. Continue?')) return;
    h.apply(r.doc);
    generated = key(); lastSource = text.value;
    h.status('Generated from code.'); reportActivity('generate_code');
  }
  gen.onclick = generate;
  text.onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); generate(); } };

  const open = (on: boolean) => {
    pane.hidden = !on; toggle.setAttribute('aria-pressed', String(on)); document.body.classList.toggle('code-open', on);
    if (on) text.focus();
  };
  toggle.onclick = () => open(!!pane.hidden);

  return {
    /** The document was replaced (open, undo, redo): show its code. `clean` means the canvas is exactly what the code produced. */
    sync(clean: boolean) {
      const src = h.doc.source ?? '';
      if (text.value === lastSource || clean) text.value = src; // keep what the person is typing unless it was untouched
      lastSource = src;
      if (clean) generated = h.doc.source !== undefined ? key() : null;
      show([]);
    },
  };
}
