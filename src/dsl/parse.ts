// The diagram language: one statement per line, in the style of Eraser's diagram code.
//   title Cloud                     direction right | down
//   Server [icon: server]           a node
//   VPC [color: violet] { ... }     a group, nested as deep as needed
//   A > B, C: label                 edges: >  <  <>  -   (a lone "-" needs spaces around it)
// Pure text in, plain data out: no DOM, so the editor and the MCP server share it.

export interface DNode {
  name: string;
  props: Record<string, string>;
  group: boolean;
  implicit: boolean; // created by an edge before (or without) being declared
  parent?: DNode;
  children: DNode[];
  line: number;
}
export interface DEdge { from: string; to: string; start: boolean; end: boolean; label?: string; props: Record<string, string>; line: number }
export interface ParseError { line: number; message: string }
export interface Parsed {
  title?: string;
  direction: 'right' | 'down';
  nodes: Map<string, DNode>;
  roots: DNode[];
  edges: DEdge[];
  errors: ParseError[];
}

type Tok = { op: string } | { text: string };

/** Splits at `sep` outside quotes and brackets. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '', q = false, depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== '\\') q = !q;
    else if (!q && c === '[') depth++;
    else if (!q && c === ']') depth = Math.max(0, depth - 1);
    if (!q && depth === 0 && c === sep) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

const unquote = (s: string): string => {
  const t = s.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/\\"/g, '"') : t;
};

/** Removes a // comment that is not inside quotes. */
function stripComment(line: string): string {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && line[i - 1] !== '\\') q = !q;
    else if (!q && line[i] === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

/** Splits a statement into names and operators, and finds the `: label` that ends an edge statement. */
function tokenize(s: string): { toks: Tok[]; label?: string } {
  const toks: Tok[] = [];
  let cur = '', q = false, depth = 0;
  const flush = () => { if (cur.trim()) toks.push({ text: cur.trim() }); cur = ''; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== '\\') q = !q;
    else if (!q && c === '[') depth++;
    else if (!q && c === ']') depth = Math.max(0, depth - 1);
    if (!q && depth === 0) {
      if (s.startsWith('<>', i)) { flush(); toks.push({ op: '<>' }); i++; continue; }
      if (c === '>' || c === '<') { flush(); toks.push({ op: c }); continue; }
      if (c === '-' && /\s/.test(s[i - 1] ?? '') && /\s/.test(s[i + 1] ?? '')) { flush(); toks.push({ op: '-' }); continue; }
      if (c === ':' && toks.some(t => 'op' in t)) { flush(); return { toks, label: s.slice(i + 1).trim() }; }
    }
    cur += c;
  }
  flush();
  return { toks };
}

/** `key: value, key: "value"` inside brackets. */
function parseProps(body: string, line: number, errors: ParseError[]): Record<string, string> {
  const props: Record<string, string> = {};
  for (const part of splitTop(body, ',')) {
    if (!part.trim()) continue;
    const i = part.indexOf(':');
    if (i < 0) { errors.push({ line, message: `"${part.trim()}" needs a value, written as key: value.` }); continue; }
    props[part.slice(0, i).trim().toLowerCase()] = unquote(part.slice(i + 1));
  }
  return props;
}

/** `Name [props]` */
function parseDecl(text: string, line: number, errors: ParseError[]): { name: string; props: Record<string, string> } {
  const m = text.match(/^(.*?)\s*\[(.*)\]\s*$/s);
  const name = unquote(m ? m[1] : text);
  if (!name) errors.push({ line, message: 'A name is missing.' });
  return { name, props: m ? parseProps(m[2], line, errors) : {} };
}

export function parse(source: string): Parsed {
  const out: Parsed = { direction: 'right', nodes: new Map(), roots: [], edges: [], errors: [] };
  const { errors } = out;
  const stack: DNode[] = [];
  const cur = () => stack[stack.length - 1];

  function ref(text: string, line: number): string {
    const { name, props } = parseDecl(text, line, errors);
    return touch(name, props, line, false, false);
  }
  function touch(name: string, props: Record<string, string>, line: number, group: boolean, declared: boolean): string {
    if (!name) return '';
    let n = out.nodes.get(name);
    if (!n) {
      n = { name, props: {}, group, implicit: !declared, parent: cur(), children: [], line };
      out.nodes.set(name, n);
      (n.parent ? n.parent.children : out.roots).push(n);
    } else if (declared && n.implicit) { // first real declaration: it belongs where it is declared
      n.implicit = false; n.line = line;
      if (n.parent !== cur()) {
        (n.parent ? n.parent.children : out.roots).splice((n.parent ? n.parent.children : out.roots).indexOf(n), 1);
        n.parent = cur();
        (n.parent ? n.parent.children : out.roots).push(n);
      }
    }
    if (group) n.group = true;
    Object.assign(n.props, props);
    return name;
  }

  source.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    let s = stripComment(raw).trim();
    if (!s) return;
    if (s === '}') {
      if (stack.length === 0) errors.push({ line, message: 'This } has no matching {.' });
      else stack.pop();
      return;
    }
    const dir = s.match(/^direction\s+(\S+)$/);
    if (dir) {
      if (dir[1] === 'right' || dir[1] === 'down') out.direction = dir[1];
      else errors.push({ line, message: `Direction must be right or down, not "${dir[1]}".` });
      return;
    }
    const title = s.match(/^title\s+(.+)$/);
    if (title) { out.title = unquote(title[1]); return; }

    const opens = s.endsWith('{');
    if (opens) s = s.slice(0, -1).trim();
    const { toks, label } = tokenize(s);
    const hasOp = toks.some(t => 'op' in t);

    if (!hasOp) {
      if (label !== undefined) { errors.push({ line, message: 'A label belongs after an edge, as A > B: label.' }); return; }
      const decls = splitTop(s, ',').map(x => x.trim()).filter(Boolean);
      if (opens && decls.length !== 1) { errors.push({ line, message: 'A group is declared on its own, with one name before the {.' }); return; }
      if (!opens && decls.length === 0) return;
      for (const d of decls) {
        const { name, props } = parseDecl(d, line, errors);
        const nm = touch(name, props, line, opens, true);
        if (opens && nm) stack.push(out.nodes.get(nm)!);
      }
      return;
    }
    if (opens) { errors.push({ line, message: 'Only a node can open a group with {, not an edge.' }); return; }

    let props: Record<string, string> = {}, text = label;
    if (text !== undefined) {
      const m = text.match(/^(.*?)\s*\[([^\]]*)\]\s*$/s);
      if (m) { text = m[1]; props = parseProps(m[2], line, errors); }
      text = unquote(text);
    }
    // names, operators, names, ...: each pair of neighbours is a set of edges
    let prev: string[] | undefined, op = '';
    for (const t of toks) {
      if ('op' in t) {
        if (!prev || op) { errors.push({ line, message: `The ${t.op} needs a name before it.` }); return; }
        op = t.op; continue;
      }
      const names = splitTop(t.text, ',').map(x => x.trim()).filter(Boolean).map(x => ref(x, line)).filter(Boolean);
      if (prev && op) {
        for (const a of prev) for (const b of names) {
          const rev = op === '<';
          out.edges.push({ from: rev ? b : a, to: rev ? a : b, start: op === '<>', end: op !== '-', ...(text ? { label: text } : {}), props, line });
        }
        op = '';
      } else if (prev) { errors.push({ line, message: 'Two names in a row need an operator (>, <, <> or -) between them.' }); return; }
      prev = names;
    }
    if (op) errors.push({ line, message: `The ${op} needs a name after it.` });
  });
  if (stack.length) errors.push({ line: cur().line, message: `The group "${cur().name}" is never closed with }.` });
  return out;
}
