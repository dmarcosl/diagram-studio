// Modelo del diagrama de clases.
import { ParseError } from '../parseError'
import { splitPreamble } from '../types'

export type Dir = 'TD' | 'LR' | 'BT' | 'RL'
export type HeadA = '' | '<|' | '*' | 'o' | '<'
export type HeadB = '' | '|>' | '*' | 'o' | '>'

export interface ClassNode {
  id: string
  label?: string
  generic?: string
  annotation?: string
  members: string[]
}

export interface Relation {
  a: string
  b: string
  headA: HeadA
  line: '--' | '..'
  headB: HeadB
  cardA?: string
  cardB?: string
  label: string
}

export interface ClassModel {
  preamble: string[]
  direction?: Dir
  classes: ClassNode[]
  relations: Relation[]
  styles: Record<string, string>
  raw: string[]
}

/** Tipos de relación UML más comunes, como combinación de puntas y línea. */
export const REL_TYPES: { id: string; headA: HeadA; line: '--' | '..'; headB: HeadB }[] = [
  { id: 'inheritance', headA: '<|', line: '--', headB: '' },
  { id: 'composition', headA: '*', line: '--', headB: '' },
  { id: 'aggregation', headA: 'o', line: '--', headB: '' },
  { id: 'association', headA: '', line: '--', headB: '>' },
  { id: 'link', headA: '', line: '--', headB: '' },
  { id: 'dependency', headA: '', line: '..', headB: '>' },
  { id: 'realization', headA: '', line: '..', headB: '|>' },
  { id: 'dashed', headA: '', line: '..', headB: '' },
]

export const relTypeOf = (r: Relation) => REL_TYPES.find((x) => x.headA === r.headA && x.line === r.line && x.headB === r.headB)?.id

const ID = '[A-Za-z0-9_\\u00C0-\\uFFFF]+'
const REL_RE = new RegExp(`^(${ID})\\s*(?:"([^"]*)"\\s*)?(<\\||\\*|o|<)?(--|\\.\\.)(\\|>|\\*|o|>)?\\s*(?:"([^"]*)"\\s*)?(${ID})\\s*(?::\\s*(.*))?$`)
const RAW_RE = /^(classDef|cssClass|click|link|callback|note|accTitle|accDescr|%%)\b|^%%/
const normDir = (d: string): Dir => (d === 'TB' ? 'TD' : (d as Dir))

export function parseClass(code: string): ClassModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^classDiagram(-v2)?\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('classHeader', start + 1)
  const m: ClassModel = { preamble, classes: [], relations: [], styles: {}, raw: [] }
  const ensure = (id: string) => {
    let c = m.classes.find((x) => x.id === id)
    if (!c) {
      c = { id, members: [] }
      m.classes.push(c)
    }
    return c
  }
  let open: ClassNode | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    const ln = i + 1
    if (!s) continue
    let r: RegExpMatchArray | null
    if (open) {
      if (s === '}') open = null
      else if ((r = s.match(/^<<(.+)>>$/))) open.annotation = r[1].trim()
      else open.members.push(s)
      continue
    }
    if (RAW_RE.test(s)) {
      m.raw.push(s)
      continue
    }
    if (/^namespace\b/.test(s)) throw new ParseError('unsupported', ln, { text: s })
    if ((r = s.match(/^direction\s+(TB|TD|LR|RL|BT)$/))) {
      m.direction = normDir(r[1])
      continue
    }
    if ((r = s.match(/^style\s+(\S+)\s+(.+)$/))) {
      m.styles[r[1]] = r[2].trim()
      continue
    }
    if ((r = s.match(new RegExp(`^class\\s+(${ID})(?:~([^~]+)~)?(?:\\["([^"]*)"\\])?\\s*(\\{)?\\s*(?:\\})?$`)))) {
      const c = ensure(r[1])
      if (r[2]) c.generic = r[2]
      if (r[3] !== undefined) c.label = r[3]
      if (r[4] && !s.endsWith('}')) open = c
      continue
    }
    if ((r = s.match(new RegExp(`^<<(.+)>>\\s*(${ID})$`)))) {
      ensure(r[2]).annotation = r[1].trim()
      continue
    }
    if ((r = s.match(REL_RE))) {
      ensure(r[1])
      ensure(r[7])
      m.relations.push({
        a: r[1],
        cardA: r[2],
        headA: (r[3] ?? '') as HeadA,
        line: r[4] as '--' | '..',
        headB: (r[5] ?? '') as HeadB,
        cardB: r[6],
        b: r[7],
        label: (r[8] ?? '').trim(),
      })
      continue
    }
    if ((r = s.match(new RegExp(`^(${ID})\\s*:\\s*(.+)$`)))) {
      ensure(r[1]).members.push(r[2].trim())
      continue
    }
    throw new ParseError('unexpected', ln, { text: s })
  }
  if (open) throw new ParseError('missingBrace', lines.length, { name: open.id })
  return m
}

export function serializeClass(m: ClassModel): string {
  const out = [...m.preamble, 'classDiagram']
  if (m.direction) out.push(`    direction ${m.direction === 'TD' ? 'TB' : m.direction}`)
  for (const c of m.classes) {
    const head = `class ${c.id}${c.generic ? `~${c.generic}~` : ''}${c.label ? `["${c.label.replace(/"/g, "'")}"]` : ''}`
    if (c.annotation || c.members.length) {
      out.push(`    ${head} {`)
      if (c.annotation) out.push(`        <<${c.annotation}>>`)
      for (const mb of c.members) out.push(`        ${mb}`)
      out.push('    }')
    } else out.push(`    ${head}`)
  }
  for (const r of m.relations) {
    const ca = r.cardA ? ` "${r.cardA}"` : ''
    const cb = r.cardB ? `"${r.cardB}" ` : ''
    out.push(`    ${r.a}${ca} ${r.headA}${r.line}${r.headB} ${cb}${r.b}${r.label ? ` : ${r.label}` : ''}`)
  }
  for (const [id, css] of Object.entries(m.styles)) out.push(`    style ${id} ${css}`)
  for (const x of m.raw) out.push(`    ${x}`)
  return out.join('\n') + '\n'
}
