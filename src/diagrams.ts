// The stored diagrams of the signed-in account. The server owns them (mcp/app.ts); this only talks to it.
import type { Doc } from './types';

export interface DiagramInfo { id: number; name: string; createdAt: number; updatedAt: number }
type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<Reply<T>> {
  let r: Response;
  try { r = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { return { ok: false, error: "Couldn't reach the server. Check your connection and try again." }; }
  if (r.status === 401) { location.replace('/login'); return { ok: false, error: 'You were signed out.' }; }
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  return r.ok ? { ok: true, data } : { ok: false, error: data.error ?? 'Something went wrong. Try again.' };
}

export const listDiagrams = () => call<{ diagrams: DiagramInfo[] }>('/api/diagrams');
export const getDiagram = (id: number) => call<{ id: number; name: string; doc: unknown }>(`/api/diagrams/${id}`); // the doc is checked by parseDoc before it is used
export const deleteDiagram = (id: number) => call<{ ok: true }>(`/api/diagrams/${id}`, 'DELETE');
/** Creates the diagram when `id` is null, otherwise replaces the stored one. */
export const storeDiagram = (id: number | null, name: string, doc: Doc) =>
  id === null ? call<{ id: number }>('/api/diagrams', 'POST', { name, doc }) : call<{ id: number }>(`/api/diagrams/${id}`, 'PUT', { name, doc }).then(r => (r.ok ? { ok: true as const, data: { id } } : r));
