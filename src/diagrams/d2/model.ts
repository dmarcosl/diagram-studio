// D2: parser y serializador del subconjunto habitual del lenguaje.
// Formas (con contenedores anidados), conexiones, etiquetas y atributos (shape, style.*…).
// Lo que no se interpreta (vars, classes, layers, imports, globs…) se conserva tal cual.
import { ParseError } from '../parseError'

export interface Attr {
  k: string
  v: string
}
export interface D2Shape {
  id: string
  label?: string
  attrs: Attr[]
  children: D2Shape[]
  raw: string[]
}
export type ConnOp = '->' | '<-' | '<->' | '--'
export interface D2Conn {
  /** Contenedor donde está escrita ('' = raíz) */
  scope: string
  from: string
  to: string
  op: ConnOp
  label?: string
  attrs: Attr[]
}
export interface D2Model {
  root: D2Shape
  conns: D2Conn[]
}

// Palabras reservadas: a partir de ellas, una ruta es un atributo y no una forma
const RESERVED = new Set([
  'shape', 'label', 'style', 'icon', 'near', 'tooltip', 'link', 'width', 'height', 'top', 'left', 'constraint', 'direction',
  'class', 'grid-rows', 'grid-columns', 'grid-gap', 'vertical-gap', 'horizontal-gap', 'source-arrowhead', 'target-arrowhead',
  'filled', 'vars', 'classes', 'layers', 'scenarios', 'steps', 'title', 'tooltip', 'sql_table', 'code',
])
const ROOT_RAW = new Set(['vars', 'classes', 'layers', 'scenarios', 'steps', 'title'])

// ---------- Escáner: texto → árbol de sentencias ----------
interface Stmt {
  text: string
  block?: Stmt[]
  line: number
}

function scan(src: string): Stmt[] {
  const root: Stmt[] = []
  const stack: Stmt[][] = [root]
  let buf = ''
  let line = 1
  let stmtLine = 1
  let q: string | null = null
  const flush = () => {
    if (buf.trim()) stack[stack.length - 1].push({ text: buf.trim(), line: stmtLine })
    buf = ''
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (!buf.trim()) stmtLine = line
    if (q) {
      buf += ch
      if (ch === '\\' && i + 1 < src.length) buf += src[++i]
      else if (ch === q) q = null
      if (ch === '\n') line++
      continue
    }
    // Cadena de bloque |md … | (o con varias barras): se copia tal cual hasta el cierre
    if (ch === '|' && /:\s*$/.test(buf)) {
      let pipes = 0
      while (src[i + pipes] === '|') pipes++
      const close = '|'.repeat(pipes)
      const end = src.indexOf(close, src.indexOf('\n', i) + 1)
      const stop = end < 0 ? src.length : end + pipes
      const chunk = src.slice(i, stop)
      line += (chunk.match(/\n/g) ?? []).length
      buf += chunk
      i = stop - 1
      continue
    }
    if (ch === '"' || ch === "'") {
      q = ch
      buf += ch
      continue
    }
    if (ch === '#') {
      while (i < src.length && src[i] !== '\n') i++
      i--
      continue
    }
    if (ch === '\n' || ch === ';') {
      flush()
      if (ch === '\n') line++
      continue
    }
    if (ch === '{') {
      const st: Stmt = { text: buf.trim(), block: [], line: stmtLine }
      stack[stack.length - 1].push(st)
      stack.push(st.block!)
      buf = ''
      continue
    }
    if (ch === '}') {
      flush()
      if (stack.length === 1) throw new ParseError('unexpected', line, { text: '}' })
      stack.pop()
      continue
    }
    buf += ch
  }
  flush()
  if (stack.length > 1) throw new ParseError('missingBrace', line, { name: '{' })
  return root
}

// ---------- Utilidades de texto ----------
/** Primer ":" fuera de comillas y paréntesis. */
function splitColon(s: string): [string, string | undefined] {
  let q: string | null = null
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      if (ch === q) q = null
    } else if (ch === '"' || ch === "'") q = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ':' && depth === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()]
  }
  return [s.trim(), undefined]
}

/** Separa una cadena de conexiones "a -> b <- c" en extremos y operadores. */
function splitConn(s: string): { ends: string[]; ops: ConnOp[] } | null {
  const ends: string[] = []
  const ops: ConnOp[] = []
  let q: string | null = null
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      cur += ch
      if (ch === q) q = null
      continue
    }
    if (ch === '"' || ch === "'") {
      q = ch
      cur += ch
      continue
    }
    const op = (['<->', '->', '<-', '--'] as ConnOp[]).find((o) => s.startsWith(o, i))
    if (op) {
      ends.push(cur.trim())
      ops.push(op)
      cur = ''
      i += op.length - 1
      continue
    }
    cur += ch
  }
  ends.push(cur.trim())
  return ops.length && ends.every(Boolean) ? { ends, ops } : null
}

/** Separa una ruta por puntos fuera de comillas. */
function splitDots(s: string): string[] {
  const out: string[] = []
  let q: string | null = null
  let cur = ''
  for (const ch of s) {
    if (q) {
      cur += ch
      if (ch === q) q = null
    } else if (ch === '"' || ch === "'") {
      q = ch
      cur += ch
    } else if (ch === '.') {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out.map(unq)
}

export const unq = (s: string) => (/^(["']).*\1$/.test(s) ? s.slice(1, -1) : s)
export const qKey = (s: string) => (/^[\wÀ-￿-]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`)
const qLabel = (s: string) => (/^[^#{};|"'][^#{};]*$/.test(s) && !/^\s|\s$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`)

/** Reconstruye una sentencia (con su bloque) como texto. */
function stmtText(st: Stmt, depth: number): string[] {
  const pad = '  '.repeat(depth)
  if (!st.block) return [pad + st.text]
  return [`${pad}${st.text}${st.text ? ' ' : ''}{`, ...st.block.flatMap((b) => stmtText(b, depth + 1)), `${pad}}`]
}

// ---------- Interpretación ----------
export function parseD2(code: string): D2Model {
  const m: D2Model = { root: { id: '', attrs: [], children: [], raw: [] }, conns: [] }

  const ensure = (parent: D2Shape, segs: string[]): D2Shape => {
    let cur = parent
    for (const seg of segs) {
      let next = cur.children.find((c) => c.id.toLowerCase() === seg.toLowerCase())
      if (!next) {
        next = { id: seg, attrs: [], children: [], raw: [] }
        cur.children.push(next)
      }
      cur = next
    }
    return cur
  }

  const flatten = (block: Stmt[], prefix: string, out: Attr[]) => {
    for (const st of block) {
      const [k, v] = splitColon(st.text)
      const key = prefix ? `${prefix}.${k}` : k
      if (st.block) flatten(st.block, key, out)
      else out.push({ k: key, v: v ?? '' })
    }
  }

  const interpret = (stmts: Stmt[], shape: D2Shape, path: string[]) => {
    for (const st of stmts) {
      const [keyPart, value] = splitColon(st.text)
      const raw = () => shape.raw.push(stmtText(st, 0).join('\n'))
      if (!keyPart || keyPart.startsWith('...') || keyPart.includes('*') || keyPart.startsWith('(') || keyPart.startsWith('&')) {
        raw()
        continue
      }
      const chain = splitConn(keyPart)
      if (chain) {
        const scope = path.join('.')
        const attrs: Attr[] = []
        if (st.block) flatten(st.block, '', attrs)
        for (let i = 0; i < chain.ops.length; i++) {
          const from = splitDots(chain.ends[i])
          const to = splitDots(chain.ends[i + 1])
          ensure(shape, from)
          ensure(shape, to)
          m.conns.push({
            scope,
            from: from.join('.'),
            to: to.join('.'),
            op: chain.ops[i],
            label: value && !value.startsWith('|') ? unq(value) : undefined,
            attrs: [...attrs],
          })
        }
        continue
      }
      const segs = splitDots(keyPart)
      const r = segs.findIndex((s) => RESERVED.has(s.toLowerCase()))
      if (path.length === 0 && r === 0 && ROOT_RAW.has(segs[0].toLowerCase())) {
        raw()
        continue
      }
      if (r === 0) {
        // Atributo del contenedor actual (dentro de un bloque) o de la raíz (direction…)
        if (path.length === 0 && segs[0] !== 'direction') {
          raw()
          continue
        }
        if (st.block) flatten(st.block, segs.join('.'), shape.attrs)
        else shape.attrs.push({ k: segs.join('.'), v: value ?? '' })
        continue
      }
      const target = ensure(shape, r < 0 ? segs : segs.slice(0, r))
      if (r > 0) {
        if (st.block) flatten(st.block, segs.slice(r).join('.'), target.attrs)
        else target.attrs.push({ k: segs.slice(r).join('.'), v: value ?? '' })
        continue
      }
      if (value !== undefined && value !== '') {
        if (value.startsWith('|')) target.attrs.push({ k: 'label', v: value })
        else target.label = unq(value)
      }
      if (st.block) interpret(st.block, target, [...path, ...segs])
    }
  }

  interpret(scan(code), m.root, [])
  return m
}

/** Ruta completa de un extremo de conexión. */
export const fullPath = (c: D2Conn, end: 'from' | 'to') => (c.scope ? `${c.scope}.${c[end]}` : c[end])

export function serializeD2(m: D2Model): string {
  const out: string[] = []
  const referenced = new Set<string>()
  for (const c of m.conns) {
    for (const end of ['from', 'to'] as const) {
      const segs = fullPath(c, end).toLowerCase().split('.')
      for (let i = 1; i <= segs.length; i++) referenced.add(segs.slice(0, i).join('.'))
    }
  }
  const attrLine = (a: Attr) => `${a.k.split('.').map(qKey).join('.')}: ${a.v}`
  const connLine = (c: D2Conn) => {
    const key = (p: string) => p.split('.').map(qKey).join('.')
    const head = `${key(c.from)} ${c.op} ${key(c.to)}${c.label !== undefined && c.label !== '' ? `: ${qLabel(c.label)}` : ''}`
    return c.attrs.length ? [`${head} {`, ...c.attrs.map((a) => '  ' + attrLine(a)), '}'] : [head]
  }
  // ¿Hay que escribir esta forma? (si no, ya la crean las conexiones)
  const needed = (s: D2Shape, path: string): boolean =>
    s.label !== undefined || s.attrs.length > 0 || s.raw.length > 0 || m.conns.some((c) => c.scope.toLowerCase() === path) || !referenced.has(path) || s.children.some((ch) => needed(ch, `${path}.${ch.id.toLowerCase()}`))

  const emit = (s: D2Shape, path: string, depth: number) => {
    const pad = '  '.repeat(depth)
    const inner: string[] = []
    for (const a of s.attrs) inner.push(attrLine(a))
    for (const ch of s.children) {
      const p = path ? `${path}.${ch.id.toLowerCase()}` : ch.id.toLowerCase()
      if (needed(ch, p)) inner.push(...emitLines(ch, p))
    }
    for (const c of m.conns) if (c.scope.toLowerCase() === path) inner.push(...connLine(c))
    for (const r of s.raw) inner.push(...r.split('\n'))
    return inner.map((l) => pad + l)
  }
  const emitLines = (s: D2Shape, path: string): string[] => {
    const head = `${qKey(s.id)}${s.label !== undefined ? `: ${qLabel(s.label)}` : ''}`
    const inner = emit(s, path, 1)
    return inner.length ? [`${head}${s.label !== undefined ? ' ' : ': '}{`, ...inner, '}'] : [head]
  }
  // Raíz: primero lo conservado (direction, vars…), luego formas y conexiones
  const root = m.root
  for (const r of root.raw) out.push(...r.split('\n'))
  for (const a of root.attrs) out.push(attrLine(a))
  if (out.length) out.push('')
  for (const ch of root.children) {
    const p = ch.id.toLowerCase()
    if (needed(ch, p)) out.push(...emitLines(ch, p))
  }
  for (const c of m.conns) if (c.scope === '') out.push(...connLine(c))
  return out.join('\n') + '\n'
}

// ---------- Navegación ----------
export function findShape(m: D2Model, path: string): { shape: D2Shape; parent: D2Shape } | null {
  const segs = path.split('.')
  let parent = m.root
  let cur: D2Shape | undefined
  for (const s of segs) {
    cur = parent.children.find((c) => c.id.toLowerCase() === s.toLowerCase())
    if (!cur) return null
    if (s !== segs[segs.length - 1]) parent = cur
  }
  return cur ? { shape: cur, parent } : null
}

export function allShapes(m: D2Model): string[] {
  const out: string[] = []
  const walk = (s: D2Shape, path: string) => {
    for (const c of s.children) {
      const p = path ? `${path}.${c.id}` : c.id
      out.push(p)
      walk(c, p)
    }
  }
  walk(m.root, '')
  return out
}
