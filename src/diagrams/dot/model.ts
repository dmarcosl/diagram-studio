// Modelo, parser y serializador de Graphviz DOT (subconjunto amplio de la gramática).
import { ParseError } from '../parseError'

export type Attrs = Record<string, string>
export type Rankdir = 'TB' | 'LR' | 'BT' | 'RL'

export interface DotNode {
  id: string
  attrs: Attrs
  /** Subgrafo donde se declaró por primera vez */
  parent?: string
}

export interface DotEdge {
  from: string
  to: string
  attrs: Attrs
  /** Subgrafo donde está escrita */
  scope?: string
}

export interface DotSubgraph {
  id: string
  attrs: Attrs
  parent?: string
  nodeDefaults: Attrs
  edgeDefaults: Attrs
  /** Nodos mencionados directamente dentro del subgrafo (un nodo puede estar en varios) */
  members: string[]
  /** Subgrafo anónimo usado como extremo de arista ({a b}): se expande y no se conserva */
  inline?: boolean
}

export interface DotModel {
  strict: boolean
  directed: boolean
  name?: string
  graphAttrs: Attrs
  nodeDefaults: Attrs
  edgeDefaults: Attrs
  nodes: DotNode[]
  edges: DotEdge[]
  subgraphs: DotSubgraph[]
}

// ---------- Tokenizador ----------
type Tok = { t: 'id' | 'str' | 'html' | 'op'; v: string; line: number }

function tokenize(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  let line = 1
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (c === '\n') {
      line++
      i++
      continue
    }
    if (/\s/.test(c)) {
      i++
      continue
    }
    // Comentarios
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '#' && (i === 0 || src[i - 1] === '\n')) {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line++
        i++
      }
      i += 2
      continue
    }
    if (c === '"') {
      let v = ''
      i++
      const start = line
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\' && src[i + 1] === '"') {
          v += '"'
          i += 2
          continue
        }
        if (src[i] === '\\' && src[i + 1] === '\n') {
          i += 2
          line++
          continue
        }
        if (src[i] === '\n') line++
        v += src[i++]
      }
      if (i >= n) throw new ParseError('unclosedQuotes', start)
      i++
      // Concatenación "a" + "b"
      toks.push({ t: 'str', v, line: start })
      continue
    }
    if (c === '<') {
      let depth = 0
      let v = ''
      const start = line
      while (i < n) {
        const ch = src[i]
        if (ch === '<') depth++
        if (ch === '>') depth--
        if (ch === '\n') line++
        v += ch
        i++
        if (depth === 0) break
      }
      toks.push({ t: 'html', v, line: start })
      continue
    }
    if (src.startsWith('->', i) || src.startsWith('--', i)) {
      toks.push({ t: 'op', v: src.slice(i, i + 2), line })
      i += 2
      continue
    }
    if ('{}[]=;,:+'.includes(c)) {
      toks.push({ t: 'op', v: c, line })
      i++
      continue
    }
    const m = src.slice(i).match(/^(-?(?:\.\d+|\d+(?:\.\d*)?)|[A-Za-z_\u0080-￿][\w\u0080-￿]*)/)
    if (!m) throw new ParseError('unexpected', line, { text: src.slice(i, i + 20) })
    toks.push({ t: 'id', v: m[1], line })
    i += m[1].length
  }
  return toks
}

// ---------- Parser ----------
export function parseDot(code: string): DotModel {
  const toks = tokenize(code)
  let p = 0
  const peek = (k = 0) => toks[p + k]
  const isOp = (v: string, k = 0) => peek(k)?.t === 'op' && peek(k).v === v
  const lineAt = () => peek()?.line ?? toks[toks.length - 1]?.line ?? 1
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new ParseError('expected', lineAt(), { what: v, text: peek()?.v ?? 'EOF' })
    p++
  }
  const isKw = (kw: string, k = 0) => peek(k)?.t === 'id' && peek(k).v.toLowerCase() === kw
  const readId = (): string => {
    const tk = peek()
    if (!tk || tk.t === 'op') throw new ParseError('expected', lineAt(), { what: 'ID', text: tk?.v ?? 'EOF' })
    p++
    let v = tk.t === 'html' ? tk.v : tk.v
    // "a" + "b"
    while (tk.t === 'str' && isOp('+') && peek(1)?.t === 'str') {
      p++
      v += peek().v
      p++
    }
    return v
  }

  const m: DotModel = { strict: false, directed: true, graphAttrs: {}, nodeDefaults: {}, edgeDefaults: {}, nodes: [], edges: [], subgraphs: [] }
  if (isKw('strict')) {
    m.strict = true
    p++
  }
  if (isKw('digraph')) m.directed = true
  else if (isKw('graph')) m.directed = false
  else throw new ParseError('dotHeader', lineAt())
  p++
  if (!isOp('{')) m.name = readId()
  expectOp('{')

  const nodeMap = new Map<string, DotNode>()
  let anon = 0
  const touchNode = (id: string, scope: string | undefined, attrs?: Attrs) => {
    let nd = nodeMap.get(id)
    if (!nd) {
      nd = { id, attrs: {}, parent: scope }
      nodeMap.set(id, nd)
      m.nodes.push(nd)
    }
    if (attrs) Object.assign(nd.attrs, attrs)
    const sg = scope ? m.subgraphs.find((s) => s.id === scope) : undefined
    if (sg && !sg.members.includes(id)) sg.members.push(id)
    return nd
  }

  const readAttrList = (): Attrs => {
    const a: Attrs = {}
    while (isOp('[')) {
      p++
      while (!isOp(']')) {
        if (!peek()) throw new ParseError('expected', lineAt(), { what: ']', text: 'EOF' })
        const k = readId()
        let v = 'true'
        if (isOp('=')) {
          p++
          v = readId()
        }
        a[k] = v
        if (isOp(',') || isOp(';')) p++
      }
      p++
    }
    return a
  }

  /** Lee un extremo de arista: nodo (con puerto opcional) o subgrafo; devuelve los ids de nodo. */
  const readEndpoint = (scope: string | undefined, inEdge: boolean): string[] => {
    if (isOp('{') || isKw('subgraph')) return parseSubgraph(scope, inEdge)
    let id = readId()
    if (isOp(':')) {
      p++
      id += ':' + readId()
      if (isOp(':')) {
        p++
        id += ':' + readId()
      }
    }
    touchNode(id.split(':')[0], scope)
    return [id]
  }

  const parseStmts = (scope: string | undefined) => {
    const sg = scope ? m.subgraphs.find((s) => s.id === scope)! : null
    while (peek() && !isOp('}')) {
      if (isOp(';')) {
        p++
        continue
      }
      if (isKw('graph') || isKw('node') || isKw('edge')) {
        if (isOp('[', 1)) {
          const kw = peek().v.toLowerCase()
          p++
          const a = readAttrList()
          if (kw === 'graph') Object.assign(sg ? sg.attrs : m.graphAttrs, a)
          else if (kw === 'node') Object.assign(sg ? sg.nodeDefaults : m.nodeDefaults, a)
          else Object.assign(sg ? sg.edgeDefaults : m.edgeDefaults, a)
          continue
        }
      }
      // ID = ID
      if (peek()?.t !== 'op' && isOp('=', 1)) {
        const k = readId()
        p++
        const v = readId()
        ;(sg ? sg.attrs : m.graphAttrs)[k] = v
        continue
      }
      const save = p
      const first = readEndpoint(scope, false)
      if ((isOp('->') || isOp('--')) && (toks[save].v === '{' || toks[save].v.toLowerCase() === 'subgraph')) {
        // El primer elemento era un subgrafo usado como extremo de arista
        const last = m.subgraphs[m.subgraphs.length - 1]
        if (last && last.id.startsWith('__anon')) last.inline = true
      }
      if (isOp('->') || isOp('--')) {
        let left = first
        const chain: string[][] = [left]
        while (isOp('->') || isOp('--')) {
          p++
          const right = readEndpoint(scope, true)
          chain.push(right)
          left = right
        }
        const a = readAttrList()
        for (let k = 0; k < chain.length - 1; k++)
          for (const f of chain[k]) for (const t of chain[k + 1]) m.edges.push({ from: f, to: t, attrs: { ...a }, scope })
        continue
      }
      // Sentencia de nodo
      const a = readAttrList()
      if (first.length === 1 && Object.keys(a).length) touchNode(first[0].split(':')[0], scope, a)
    }
  }

  function parseSubgraph(parent: string | undefined, inEdge = false): string[] {
    let id: string
    if (isKw('subgraph')) {
      p++
      id = isOp('{') ? `__anon${++anon}` : readId()
    } else id = `__anon${++anon}`
    let sg = m.subgraphs.find((s) => s.id === id)
    if (!sg) {
      sg = { id, attrs: {}, parent, nodeDefaults: {}, edgeDefaults: {}, members: [], inline: inEdge && id.startsWith('__anon') }
      m.subgraphs.push(sg)
    }
    expectOp('{')
    const before = new Set(m.nodes.map((n) => n.id))
    const mentioned: string[] = []
    const startEdges = m.edges.length
    parseStmts(id)
    expectOp('}')
    for (const n of m.nodes) if (!before.has(n.id)) mentioned.push(n.id)
    for (const e of m.edges.slice(startEdges)) mentioned.push(e.from.split(':')[0], e.to.split(':')[0])
    return [...new Set(mentioned)]
  }

  parseStmts(undefined)
  expectOp('}')
  if (peek()) throw new ParseError('unexpected', lineAt(), { text: peek().v })
  // Los subgrafos {a b} de las aristas ya se han expandido: se eliminan
  for (const sg of m.subgraphs.filter((s) => s.inline && !Object.keys(s.attrs).length)) {
    for (const n of m.nodes) if (n.parent === sg.id) n.parent = sg.parent
    const up = sg.parent ? m.subgraphs.find((s) => s.id === sg.parent) : undefined
    if (up) for (const id of sg.members) if (!up.members.includes(id)) up.members.push(id)
    m.subgraphs = m.subgraphs.filter((s) => s !== sg)
  }
  for (const sg of m.subgraphs) delete sg.inline
  return m
}

// ---------- Serializador ----------
const SIMPLE = /^([A-Za-z_\u0080-￿][\w\u0080-￿]*|-?(\.\d+|\d+(\.\d*)?))$/
const KEYWORDS = new Set(['node', 'edge', 'graph', 'digraph', 'subgraph', 'strict'])

export function q(v: string): string {
  if (v.startsWith('<') && v.endsWith('>')) return v
  if (SIMPLE.test(v) && !KEYWORDS.has(v.toLowerCase())) return v
  return `"${v.replace(/"/g, '\\"')}"`
}

const qid = (id: string) =>
  id
    .split(':')
    .map((x) => q(x))
    .join(':')

export function attrList(a: Attrs): string {
  const e = Object.entries(a)
  return e.length ? ` [${e.map(([k, v]) => `${q(k)}=${q(v)}`).join(', ')}]` : ''
}

export function serializeDot(m: DotModel): string {
  const op = m.directed ? '->' : '--'
  const out: string[] = [`${m.strict ? 'strict ' : ''}${m.directed ? 'digraph' : 'graph'}${m.name ? ' ' + q(m.name) : ''} {`]
  const emit = (scope: string | undefined, depth: number) => {
    const pad = '    '.repeat(depth)
    const sg = scope ? m.subgraphs.find((s) => s.id === scope) : undefined
    const gattrs = sg ? sg.attrs : m.graphAttrs
    const nd = sg ? sg.nodeDefaults : m.nodeDefaults
    const ed = sg ? sg.edgeDefaults : m.edgeDefaults
    for (const [k, v] of Object.entries(gattrs)) out.push(`${pad}${q(k)}=${q(v)}`)
    if (Object.keys(nd).length) out.push(`${pad}node${attrList(nd)}`)
    if (Object.keys(ed).length) out.push(`${pad}edge${attrList(ed)}`)
    for (const n of m.nodes) if (n.parent === scope) out.push(`${pad}${q(n.id)}${attrList(n.attrs)}`)
    // Nodos declarados en otro sitio pero que también pertenecen a este subgrafo
    if (sg) for (const id of sg.members) if (m.nodes.find((n) => n.id === id)?.parent !== scope) out.push(`${pad}${q(id)}`)
    for (const s of m.subgraphs) {
      if (s.parent !== scope) continue
      out.push(`${pad}${s.id.startsWith('__anon') ? '' : `subgraph ${q(s.id)} `}{`)
      emit(s.id, depth + 1)
      out.push(`${pad}}`)
    }
    for (const e of m.edges) if (e.scope === scope) out.push(`${pad}${qid(e.from)} ${op} ${qid(e.to)}${attrList(e.attrs)}`)
  }
  emit(undefined, 1)
  out.push('}')
  return out.join('\n') + '\n'
}

/** Etiqueta visible de un nodo (label o id). */
export const nodeLabel = (n: DotNode) => (n.attrs.label !== undefined && n.attrs.label !== '\\N' ? n.attrs.label : n.id)
