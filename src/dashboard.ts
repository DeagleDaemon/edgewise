// The dashboard: the signed-in person's stored diagrams, with when each was created and last updated. Shown after sign-in and from the logo.
import { deleteDiagram, listDiagrams, type DiagramInfo } from './diagrams';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
};
const stamp = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' }); // 2026-12-23 14:05, in the browser's time zone

export interface DashboardHooks {
  open(id: number): void;
  create(): void;
  resume(): void;
  canResume(): boolean; // there is a diagram in the editor to go back to
}

export function initDashboard(root: HTMLElement, hooks: DashboardHooks) {
  const list = el('div', { class: 'rows' });
  const msg = el('p', { class: 'error', role: 'alert' });
  const newBtn = el('button', { type: 'button', class: 'primary' }, 'New diagram');
  const back = el('button', { type: 'button' }, 'Back to diagram');
  newBtn.onclick = () => hooks.create();
  back.onclick = () => hooks.resume();
  root.replaceChildren(
    el('div', { class: 'bar' }, el('h1', {}, 'Your diagrams'), el('div', { class: 'actions' }, back, newBtn)),
    msg, list,
  );

  function row(d: DiagramInfo) {
    const open = el('button', { type: 'button', class: 'ghost name' }, d.name);
    open.onclick = () => hooks.open(d.id);
    const del = el('button', { type: 'button', class: 'ghost' }, 'Delete');
    del.setAttribute('aria-label', `Delete ${d.name}`);
    const r = el('div', { class: 'row', role: 'listitem' }, open, el('span', {}, stamp.format(d.createdAt)), el('span', {}, stamp.format(d.updatedAt)), del);
    del.onclick = () => { // ask first: a deleted diagram cannot be brought back
      const yes = el('button', { type: 'button', class: 'danger' }, 'Delete diagram'), no = el('button', { type: 'button' }, 'Keep it');
      const ask = el('div', { class: 'row confirm', role: 'alertdialog' }, el('span', {}, `Delete “${d.name}”? This can't be undone.`), yes, no);
      ask.setAttribute('aria-label', `Delete ${d.name}`);
      no.onclick = () => { ask.replaceWith(r); del.focus(); };
      yes.onclick = async () => {
        yes.disabled = true;
        const x = await deleteDiagram(d.id);
        if (!x.ok) { msg.textContent = x.error; yes.disabled = false; return; }
        await show();
      };
      r.replaceWith(ask); no.focus();
    };
    return r;
  }

  async function show() {
    document.body.classList.add('dash');
    root.hidden = false;
    back.hidden = !hooks.canResume();
    msg.textContent = '';
    const r = await listDiagrams();
    if (!r.ok) { list.replaceChildren(); msg.textContent = r.error; return; }
    const head = el('div', { class: 'row head', role: 'presentation' }, el('span', {}, 'Name'), el('span', {}, 'Created'), el('span', {}, 'Last updated'), el('span', {}));
    list.setAttribute('role', 'list');
    list.replaceChildren(...(r.data.diagrams.length
      ? [head, ...r.data.diagrams.map(row)]
      : [el('p', { class: 'none' }, 'No diagrams yet. Select New diagram to start one, then save it to keep it here.')]));
  }
  function hide() { root.hidden = true; document.body.classList.remove('dash'); }
  return { show, hide, get visible() { return !root.hidden; } };
}
