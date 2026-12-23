// Account dialog: who is signed in, access tokens for the MCP server, change password, sign out.
// The server decides who gets in (see mcp/app.ts); this only talks to it.

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const r = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: r.ok, status: r.status, data: (await r.json().catch(() => ({}))) as T & { error?: string } };
}
/** Tells the server what was done here, by label only (never content), for the audit log. Fire and forget: a failure changes nothing for the person. */
export function reportActivity(action: 'open_file' | 'save_file' | 'export_svg' | 'export_png' | 'generate_code') {
  void fetch('/api/activity', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }), keepalive: true }).catch(() => {});
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
};
const when = (t: number | null) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');

export function initAccount(button: HTMLButtonElement, dialog: HTMLDialogElement, status: (msg: string, error?: boolean) => void) {
  const signedOut = () => location.replace('/login');

  async function render() {
    const me = await api<{ email: string }>('/api/me');
    if (me.status === 401) return signedOut();
    if (!me.ok) { dialog.replaceChildren(el('p', {}, "Couldn't load your account. Try again."), close()); return; }

    const tokenList = el('ul', { class: 'tokens' });
    const out = el('div', { class: 'secret', hidden: true });
    const nameInput = el('input', { type: 'text', maxLength: 80, placeholder: 'Name, for example laptop' });
    nameInput.setAttribute('aria-label', 'Token name');
    const create = el('button', { type: 'button' }, 'Create token');

    async function loadTokens() {
      const r = await api<{ tokens: { id: number; name: string; createdAt: number; lastUsedAt: number | null }[] }>('/api/tokens');
      tokenList.replaceChildren(...(r.data.tokens ?? []).map(t => {
        const revoke = el('button', { type: 'button', class: 'ghost' }, 'Revoke');
        revoke.setAttribute('aria-label', `Revoke ${t.name}`);
        revoke.onclick = async () => { await api(`/api/tokens/${t.id}`, 'DELETE'); await loadTokens(); };
        return el('li', {}, el('span', {}, el('strong', {}, t.name), ` created ${when(t.createdAt)}, last used ${when(t.lastUsedAt)}`), revoke);
      }));
      if (!tokenList.childElementCount) tokenList.append(el('li', { class: 'none' }, 'No tokens yet.'));
    }
    create.onclick = async () => {
      const r = await api<{ token: string }>('/api/tokens', 'POST', { name: nameInput.value });
      if (!r.ok) { out.hidden = false; out.replaceChildren(el('p', { class: 'error' }, r.data.error ?? "Couldn't create the token.")); return; }
      nameInput.value = '';
      const cmd = `claude mcp add --transport http edgewise ${location.origin}/mcp --header "Authorization: Bearer ${r.data.token}"`;
      const copy = el('button', { type: 'button' }, 'Copy command');
      copy.onclick = () => { void navigator.clipboard?.writeText(cmd); status('Copied the command.'); };
      out.hidden = false;
      out.replaceChildren(el('p', {}, 'Copy this now. The token is not shown again.'), el('pre', {}, cmd), copy);
      await loadTokens();
    };

    const cur = el('input', { type: 'password', autocomplete: 'current-password' });
    const next = el('input', { type: 'password', autocomplete: 'new-password', minLength: 12 });
    cur.setAttribute('aria-label', 'Current password'); next.setAttribute('aria-label', 'New password');
    cur.placeholder = 'Current password'; next.placeholder = 'New password, 12 or more characters';
    const pwMsg = el('p', { class: 'error', role: 'alert' });
    const change = el('button', { type: 'button' }, 'Change password');
    change.onclick = async () => {
      pwMsg.textContent = '';
      const r = await api('/api/password', 'POST', { current: cur.value, next: next.value });
      if (r.ok) return signedOut(); // the server signs every browser out; sign in again with the new password
      pwMsg.textContent = r.data.error ?? "Couldn't change the password.";
    };

    const signOut = el('button', { type: 'button' }, 'Sign out');
    signOut.onclick = async () => { await api('/api/logout', 'POST', {}); signedOut(); };

    dialog.replaceChildren(
      el('div', { class: 'bar' }, el('h1', {}, 'Account'), close()),
      el('p', { class: 'who' }, 'Signed in as ', el('strong', {}, me.data.email), ' ', signOut),
      el('h2', {}, 'Access tokens'),
      el('p', { class: 'hint' }, 'A token lets Claude Code or another MCP client use the Edgewise server at /mcp as you. Revoke one and it stops working at once.'),
      tokenList,
      el('div', { class: 'row' }, nameInput, create),
      out,
      el('h2', {}, 'Change password'),
      el('div', { class: 'row' }, cur, next, change),
      pwMsg,
    );
    await loadTokens();
  }
  function close() {
    const b = el('button', { type: 'button', class: 'ghost icon' });
    b.setAttribute('aria-label', 'Close');
    b.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    b.onclick = () => dialog.close();
    return b;
  }
  button.onclick = () => { void render(); if (!dialog.open) dialog.showModal(); };
}
