// DBML (Database Markup Language): parser, serializador y traducción a Graphviz.
import { ParseError } from '../parseError'

export interface Column {
  name: string
  type: string
  /** Ajustes entre corchetes: pk, not null, unique, increment, note: '…', ref: > t.c, default: … */
  settings: string[]
}
export interface Table {
  t: 'table'
  name: string
  alias?: string
  /** Ajustes de la cabecera (headercolor: #…, note: '…') */
  settings: string[]
  columns: Column[]
  /** Líneas propias de la tabla que se conservan tal cual (Note, indexes…) */
  extra: string[]
}
export type RefOp = '>' | '<' | '-' | '<>'
export interface Ref {
  t: 'ref'
  name?: string
  from: string // tabla.columna
  op: RefOp
  to: string
  settings: string[]
}
export type Item = Table | Ref | { t: 'raw'; text: string }

export interface DbmlModel {
  items: Item[]
}

const unq = (s: string) => s.replace(/^"(.*)"$/, '$1')
const qn = (s: string) => (/^[\w.]+$/.test(s) ? s : `"${s}"`)

/** Divide por comas fuera de comillas y paréntesis. */
function splitSettings(s: string): string[] {
  const out: string[] = []
  let cur = ''
  let q: string | null = null
  let depth = 0
  for (const ch of s) {
    if (q) {
      if (ch === q) q = null
    } else if (ch === "'" || ch === '"' || ch === '`') q = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** Separa "texto [ajustes]" en sus dos partes. */
function splitBracket(s: string): [string, string[]] {
  const m = s.match(/^(.*?)\s*\[(.*)\]\s*$/)
  return m ? [m[1].trim(), splitSettings(m[2])] : [s.trim(), []]
}

const REF_RE = /^("?[\w.]+"?(?:\.\([^)]*\))?)\s*(<>|>|<|-)\s*("?[\w.]+"?(?:\.\([^)]*\))?)$/

function parseRefBody(body: string, ln: number): Pick<Ref, 'from' | 'op' | 'to' | 'settings'> {
  const [main, settings] = splitBracket(body)
  const r = main.match(REF_RE)
  if (!r) throw new ParseError('dbmlRef', ln, { text: body })
  return { from: r[1].replace(/"/g, ''), op: r[2] as RefOp, to: r[3].replace(/"/g, ''), settings }
}

/** Quita comentarios // (fuera de comillas). */
function stripComment(line: string): string {
  let q: string | null = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === q) q = null
    } else if (ch === "'" || ch === '"') q = ch
    else if (ch === '/' && line[i + 1] === '/') return line.slice(0, i)
  }
  return line
}

export function parseDbml(code: string): DbmlModel {
  const src = code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
  const lines = src.split(/\r?\n/)
  const m: DbmlModel = { items: [] }
  // Recoge un bloque { … } desde la línea i (que termina en "{"); devuelve las líneas internas
  const block = (i: number): { body: string[]; end: number } => {
    let depth = 0
    const body: string[] = []
    for (let j = i; j < lines.length; j++) {
      const l = stripComment(lines[j])
      for (const ch of l.replace(/'[^']*'|"[^"]*"/g, '')) {
        if (ch === '{') depth++
        if (ch === '}') depth--
      }
      if (j > i) {
        if (depth === 0) {
          const last = l.slice(0, l.lastIndexOf('}')).trim()
          if (last) body.push(last)
          return { body, end: j }
        }
        body.push(lines[j])
      } else if (depth === 0) return { body: [], end: j }
    }
    throw new ParseError('missingBrace', i + 1, { name: lines[i].trim() })
  }

  for (let i = 0; i < lines.length; i++) {
    const s = stripComment(lines[i]).trim()
    if (!s) continue
    let r: RegExpMatchArray | null
    if ((r = s.match(/^Table\s+("[^"]+"|[\w.]+)(?:\s+as\s+(\w+))?\s*(?:\[(.*)\])?\s*\{\s*$/i))) {
      const { body, end } = block(i)
      const t: Table = { t: 'table', name: unq(r[1]), alias: r[2], settings: r[3] ? splitSettings(r[3]) : [], columns: [], extra: [] }
      for (let k = 0; k < body.length; k++) {
        const line = stripComment(body[k]).trim()
        if (!line) continue
        // Sub-bloques (indexes { … }, Note { … }) se conservan tal cual
        if (/\{\s*$/.test(line)) {
          const buf = [line]
          let depth = 1
          while (++k < body.length && depth > 0) {
            const l = stripComment(body[k]).trim()
            depth += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length
            buf.push(l)
          }
          k--
          t.extra.push(buf.join('\n'))
          continue
        }
        if (/^note\s*:/i.test(line)) {
          t.extra.push(line)
          continue
        }
        const [main, settings] = splitBracket(line)
        const cm = main.match(/^("[^"]+"|[\w]+)\s+(.+)$/)
        if (!cm) throw new ParseError('dbmlColumn', i + k + 2, { text: line })
        t.columns.push({ name: unq(cm[1]), type: cm[2].trim(), settings })
      }
      m.items.push(t)
      i = end
      continue
    }
    if ((r = s.match(/^Ref(?:\s+("[^"]+"|\w+))?\s*:\s*(.+)$/i))) {
      m.items.push({ t: 'ref', name: r[1] ? unq(r[1]) : undefined, ...parseRefBody(r[2], i + 1) })
      continue
    }
    if ((r = s.match(/^Ref(?:\s+("[^"]+"|\w+))?\s*\{\s*$/i))) {
      const { body, end } = block(i)
      const inner = body.map((x) => stripComment(x).trim()).filter(Boolean)
      if (inner.length === 1) m.items.push({ t: 'ref', name: r[1] ? unq(r[1]) : undefined, ...parseRefBody(inner[0], i + 2) })
      else m.items.push({ t: 'raw', text: lines.slice(i, end + 1).join('\n') })
      i = end
      continue
    }
    // Otros bloques (Project, Enum, TableGroup, Note…) se conservan tal cual
    if (/\{\s*$/.test(s)) {
      const { end } = block(i)
      m.items.push({ t: 'raw', text: lines.slice(i, end + 1).join('\n') })
      i = end
      continue
    }
    throw new ParseError('unexpected', i + 1, { text: s })
  }
  return m
}

export function serializeDbml(m: DbmlModel): string {
  const out: string[] = []
  for (const it of m.items) {
    if (it.t === 'raw') out.push(it.text, '')
    else if (it.t === 'ref') out.push(`Ref${it.name ? ' ' + qn(it.name) : ''}: ${it.from} ${it.op} ${it.to}${it.settings.length ? ` [${it.settings.join(', ')}]` : ''}`)
    else {
      out.push(`Table ${qn(it.name)}${it.alias ? ` as ${it.alias}` : ''}${it.settings.length ? ` [${it.settings.join(', ')}]` : ''} {`)
      for (const c of it.columns) out.push(`  ${qn(c.name)} ${c.type}${c.settings.length ? ` [${c.settings.join(', ')}]` : ''}`)
      for (const x of it.extra) out.push(...x.split('\n').map((l, k, a) => `  ${k > 0 && k < a.length - 1 ? '  ' : ''}${l}`))
      out.push('}', '')
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n') + '\n'
}

// ---------- Utilidades ----------
export const tables = (m: DbmlModel) => m.items.filter((x): x is Table => x.t === 'table')
export const hasSetting = (c: Column, s: string) => c.settings.some((x) => x.toLowerCase() === s)
export const isPk = (c: Column) => hasSetting(c, 'pk') || hasSetting(c, 'primary key')

/** Todas las relaciones: las explícitas (Ref) y las de columna (ref: > t.c). */
export interface AnyRef {
  id: string // "r:<item>" o "i:<item>:<col>:<setting>"
  from: string
  op: RefOp
  to: string
}
export function allRefs(m: DbmlModel): AnyRef[] {
  const out: AnyRef[] = []
  m.items.forEach((it, ii) => {
    if (it.t === 'ref') out.push({ id: `r:${ii}`, from: it.from, op: it.op, to: it.to })
    if (it.t === 'table')
      it.columns.forEach((c, ci) =>
        c.settings.forEach((s, si) => {
          const r = s.match(/^ref\s*:\s*(<>|>|<|-)\s*(.+)$/i)
          if (r) out.push({ id: `i:${ii}:${ci}:${si}`, from: `${it.name}.${c.name}`, op: r[1] as RefOp, to: r[2].trim().replace(/"/g, '') })
        }),
      )
  })
  return out
}

/** Resuelve "tabla.columna" (o alias.columna) a índices. */
export function resolve(m: DbmlModel, path: string): { ti: number; ci: number } | null {
  const dot = path.lastIndexOf('.')
  const tn = path.slice(0, dot)
  const cn = path.slice(dot + 1)
  const ti = m.items.findIndex((x) => x.t === 'table' && (x.name === tn || x.alias === tn || x.name.split('.').pop() === tn))
  if (ti < 0) return null
  const ci = (m.items[ti] as Table).columns.findIndex((c) => c.name === cn)
  return ci < 0 ? null : { ti, ci }
}

// ---------- Traducción a Graphviz ----------
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function dbmlToDot(m: DbmlModel, dark: boolean): string {
  const fg = dark ? '#d8dbe6' : '#1f2430'
  const muted = dark ? '#8b93a7' : '#6b7385'
  const border = dark ? '#4b5263' : '#c5cad4'
  const bodyBg = dark ? '#1f222c' : '#ffffff'
  const out = [
    'digraph dbml {',
    '  rankdir=LR; bgcolor=transparent; nodesep=0.6; ranksep=1.1',
    `  node [shape=plaintext, fontname="Helvetica,Arial,sans-serif", fontsize=12, fontcolor="${fg}"]`,
    `  edge [color="${muted}", arrowsize=0.9, penwidth=1.3]`,
  ]
  m.items.forEach((it, ti) => {
    if (it.t !== 'table') return
    const hc = it.settings.find((s) => /^headercolor\s*:/i.test(s))?.split(':')[1]?.trim() || (dark ? '#3b4a7a' : '#3b7bff')
    const rows = it.columns
      .map((c, ci) => {
        const key = isPk(c) ? '🔑 ' : ''
        const nn = hasSetting(c, 'not null') ? ' <FONT COLOR="' + muted + '">*</FONT>' : ''
        return `<TR><TD ID="c${ti}_${ci}" HREF="#" PORT="p${ci}" ALIGN="LEFT" BGCOLOR="${bodyBg}">${key}${esc(c.name)}${nn}</TD><TD ID="c${ti}_${ci}t" HREF="#" ALIGN="LEFT" BGCOLOR="${bodyBg}"><FONT COLOR="${muted}">${esc(c.type)}</FONT></TD></TR>`
      })
      .join('')
    const label = `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="6" COLOR="${border}"><TR><TD COLSPAN="2" BGCOLOR="${hc}"><FONT COLOR="#ffffff"><B>${esc(it.name)}</B></FONT></TD></TR>${rows || `<TR><TD COLSPAN="2" BGCOLOR="${bodyBg}"> </TD></TR>`}</TABLE>`
    out.push(`  "t${ti}" [label=<${label}>]`)
  })
  // Extremos: > muchos-a-uno, < uno-a-muchos, - uno-a-uno, <> muchos-a-muchos
  const ends: Record<RefOp, [string, string]> = { '>': ['crow', 'tee'], '<': ['tee', 'crow'], '-': ['tee', 'tee'], '<>': ['crow', 'crow'] }
  for (const r of allRefs(m)) {
    const a = resolve(m, r.from)
    const b = resolve(m, r.to)
    if (!a || !b) {
      out.push('  // ref sin resolver') // mantiene el orden de las aristas
      continue
    }
    const [tail, head] = ends[r.op]
    out.push(`  "t${a.ti}":"p${a.ci}" -> "t${b.ti}":"p${b.ci}" [dir=both, arrowtail=${tail}, arrowhead=${head}]`)
  }
  out.push('}')
  return out.join('\n')
}
