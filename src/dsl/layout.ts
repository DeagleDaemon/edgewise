// A small layered layout: rank by edge direction, order each rank to cut crossings, stack with even gaps.
// shortcut: long edges get no dummy nodes (they can pass behind a node), and a rank is never wrapped; upgrade to ELK if diagrams outgrow this.

export interface Item { id: string; w: number; h: number }
export const GAP_MAIN = 64, GAP_CROSS = 24;

export function layered(items: Item[], edges: [string, string][], dir: 'right' | 'down', gap = GAP_MAIN): { pos: Map<string, { x: number; y: number }>; w: number; h: number } {
  const index = new Map(items.map((it, i) => [it.id, i]));
  const out: number[][] = items.map(() => []), inn: number[][] = items.map(() => []);
  const seen = new Set<string>();
  for (const [a, b] of edges) {
    const i = index.get(a), j = index.get(b);
    if (i === undefined || j === undefined || i === j || seen.has(i + ',' + j)) continue;
    seen.add(i + ',' + j); out[i].push(j);
  }
  // break cycles: an edge that runs back into the path being walked is dropped from ranking
  const state = items.map(() => 0), dag: number[][] = items.map(() => []);
  const walk = (i: number) => {
    state[i] = 1;
    for (const j of out[i]) {
      if (state[j] === 1) continue;
      dag[i].push(j); inn[j].push(i);
      if (state[j] === 0) walk(j);
    }
    state[i] = 2;
  };
  items.forEach((_, i) => { if (state[i] === 0) walk(i); });

  const rank = items.map(() => 0);
  const indeg = inn.map(l => l.length), queue = indeg.flatMap((d, i) => (d === 0 ? [i] : []));
  for (let q = 0; q < queue.length; q++) {
    for (const j of dag[queue[q]]) { rank[j] = Math.max(rank[j], rank[queue[q]] + 1); if (--indeg[j] === 0) queue.push(j); }
  }
  const layers: number[][] = [];
  items.forEach((_, i) => (layers[rank[i]] ??= []).push(i));

  // reduce crossings: order by the average position of neighbours in the neighbouring rank
  const at = new Map<number, number>();
  const place = () => layers.forEach(l => l.forEach((i, k) => at.set(i, k)));
  place();
  for (let pass = 0; pass < 8; pass++) {
    const down = pass % 2 === 0, order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const l of order) {
      const key = new Map(l.map(i => {
        const nb = down ? inn[i] : dag[i];
        return [i, nb.length ? nb.reduce((s, n) => s + at.get(n)!, 0) / nb.length : at.get(i)!] as const;
      }));
      l.sort((a, b) => key.get(a)! - key.get(b)!);
      l.forEach((i, k) => at.set(i, k));
    }
  }

  const main = (it: Item) => (dir === 'right' ? it.w : it.h), cross = (it: Item) => (dir === 'right' ? it.h : it.w);
  const stackLen = layers.map(l => l.reduce((s, i) => s + cross(items[i]), 0) + GAP_CROSS * (l.length - 1));
  const span = Math.max(0, ...stackLen);
  const pos = new Map<string, { x: number; y: number }>();
  let m = 0;
  layers.forEach((l, r) => {
    let c = Math.round((span - stackLen[r]) / 2 / 8) * 8;
    const depth = Math.max(...l.map(i => main(items[i])));
    for (const i of l) {
      const it = items[i];
      pos.set(it.id, dir === 'right' ? { x: m, y: c } : { x: c, y: m });
      c += cross(it) + GAP_CROSS;
    }
    m += depth + gap;
  });
  m = Math.max(0, m - gap);
  return { pos, w: dir === 'right' ? m : span, h: dir === 'right' ? span : m };
}
