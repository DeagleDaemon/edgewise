// Audit log dialog: who signed in and what they did, newest first. Only administrators get the button, and the server refuses anyone else.

interface Row { id: number; at: number; email: string | null; action: string; detail: string | null; ip: string | null }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
};
const stamp = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium' }); // 2026-12-23 14:05:09, in this browser's time zone

export function initAudit(button: HTMLButtonElement, dialog: HTMLDialogElement) {
  void fetch('/api/me').then(r => r.json()).then((me: { admin?: boolean }) => { button.hidden = !me.admin; }).catch(() => {});

  const email = el('input', { type: 'email', placeholder: 'Email, or empty for everyone' });
  email.setAttribute('aria-label', 'Email');
  const days = el('select');
  days.setAttribute('aria-label', 'Period');
  for (const [d, label] of [[1, 'Last day'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year']] as const) days.append(el('option', { value: String(d), selected: d === 30 }, label));
  const show = el('button', { type: 'button' }, 'Show');
  const msg = el('p', { class: 'error', role: 'alert' });
  const count = el('p', { class: 'hint', role: 'status' });
  const body = el('tbody');
  const head = el('thead', {}, el('tr', {}, ...['Time', 'Email', 'Action', 'Detail', 'Address'].map(h => el('th', {}, h))));
  const close = el('button', { type: 'button', class: 'ghost icon' });
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  close.onclick = () => dialog.close();

  async function load() {
    msg.textContent = '';
    const r = await fetch(`/api/audit?days=${days.value}&email=${encodeURIComponent(email.value.trim())}`);
    const data = (await r.json().catch(() => ({}))) as { rows?: Row[]; error?: string };
    if (r.status === 401) return location.replace('/login');
    if (!r.ok || !data.rows) { body.replaceChildren(); count.textContent = ''; msg.textContent = data.error ?? "Couldn't load the audit log. Try again."; return; }
    count.textContent = `${data.rows.length}${data.rows.length === 500 ? ' (the newest 500)' : ''} events, newest first. Times are in your time zone. Open, save, export and generate are reported by the browser.`;
    body.replaceChildren(...data.rows.map(x => el('tr', { class: /failed|blocked|denied/.test(x.action) ? 'bad' : '' },
      el('td', {}, stamp.format(x.at)), el('td', {}, x.email ?? ''), el('td', { class: 'action' }, x.action), el('td', { class: 'detail' }, x.detail ?? ''), el('td', {}, x.ip ?? ''))));
    if (!data.rows.length) body.append(el('tr', {}, el('td', { colSpan: 5 }, 'No events for this filter.')));
  }
  show.onclick = () => void load();
  email.onkeydown = e => { if (e.key === 'Enter') void load(); };
  days.onchange = () => void load();

  dialog.replaceChildren(el('div', { class: 'bar' }, el('h1', {}, 'Audit log'), close), el('div', { class: 'row' }, email, days, show), msg, count, el('div', { class: 'scroll' }, el('table', {}, head, body)));
  button.onclick = () => { dialog.showModal(); void load(); };
}
