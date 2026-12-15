// Modelo del diagrama entidad-relación.
import { ParseError } from '../parseError'
import { splitPreamble } from '../types'

export type Dir = 'TD' | 'LR' | 'BT' | 'RL'
/** Cardinalidad de un extremo */
export type Card = 'one' | 'zeroOne' | 'many' | 'zeroMany'
export const CARDS: Card[] = ['one', 'zeroOne', 'many', 'zeroMany']

// Símbolos de cada cardinalidad según el lado (izquierdo / derecho)
const LEFT: Record<Card, string> = { one: '||', zeroOne: '|o', many: '}|', zeroMany: '}o' }
const RIGHT: Record<Card, string> = { one: '||', zeroOne: 'o|', many: '|{', zeroMany: 'o{' }
export const cardSymbol = (c: Card, side: 'a' | 'b') => (side === 'a' ? LEFT[c] : RIGHT[c])

export interface Attr {
  type: string
  name: string
  keys: string[]
  comment?: string
}

export interface Entity {
  id: string
  alias?: string
  attrs: Attr[]
}

export interface ERRel {
  a: string
  b: string
  cardA: Card
  cardB: Card
  identifying: boolean
  label: string
}

export interface ERModel {
  preamble: string[]
  direction?: Dir
  entities: Entity[]
  relations: ERRel[]
  styles: Record<string, string>
  raw: string[]
}

const ID = '[A-Za-z0-9_\\u00C0-\\uFFFF-]+'
const leftCard = (s: string) => (Object.keys(LEFT) as Card[]).find((k) => LEFT[k] === s)
const rightCard = (s: string) => (Object.keys(RIGHT) as Card[]).find((k) => RIGHT[k] === s)
const REL_RE = new RegExp(`^(${ID})\\s+(\\|\\||\\|o|o\\||\\}\\||\\}o)(--|\\.\\.)(\\|\\||o\\||\\|o|\\|\\{|o\\{)\\s+(${ID})\\s*:\\s*(.*)$`)
const RAW_RE = /^(classDef|class|accTitle|accDescr|%%)\b|^%%/
const normDir = (d: string): Dir => (d === 'TB' ? 'TD' : (d as Dir))

export function parseAttr(line: string): Attr | null {
  const r = line.trim().match(/^(\S+)\s+(\S+)((?:[\s,]+(?:PK|FK|UK))*)\s*(?:"([^"]*)")?$/)
  if (!r) return null
  const keys = r[3]
    .split(/[\s,]+/)
    .map((k) => k.trim())
    .filter(Boolean)
  return { type: r[1], name: r[2], keys, comment: r[4] }
}

export const attrLine = (a: Attr) => `${a.type} ${a.name}${a.keys.length ? ' ' + a.keys.join(',') : ''}${a.comment ? ` "${a.comment}"` : ''}`

export function parseER(code: string): ERModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^erDiagram\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('erHeader', start + 1)
  const m: ERModel = { preamble, entities: [], relations: [], styles: {}, raw: [] }
  const ensure = (id: string) => {
    let e = m.entities.find((x) => x.id === id)
    if (!e) {
      e = { id, attrs: [] }
      m.entities.push(e)
    }
    return e
  }
  let open: Entity | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    const ln = i + 1
    if (!s) continue
    let r: RegExpMatchArray | null
    if (open) {
      if (s === '}') {
        open = null
        continue
      }
      const a = parseAttr(s)
      if (!a) throw new ParseError('badAttribute', ln, { text: s })
      open.attrs.push(a)
      continue
    }
    if (RAW_RE.test(s)) {
      m.raw.push(s)
      continue
    }
    if ((r = s.match(/^direction\s+(TB|TD|LR|RL|BT)$/))) {
      m.direction = normDir(r[1])
      continue
    }
    if ((r = s.match(/^style\s+(\S+)\s+(.+)$/))) {
      m.styles[r[1]] = r[2].trim()
      continue
    }
    if ((r = s.match(new RegExp(`^(${ID})(?:\\["([^"]*)"\\])?\\s*\\{\\s*(\\})?$`)))) {
      const e = ensure(r[1])
      if (r[2] !== undefined) e.alias = r[2]
      if (!r[3]) open = e
      continue
    }
    if ((r = s.match(REL_RE))) {
      const cardA = leftCard(r[2])
      const cardB = rightCard(r[4])
      if (!cardA || !cardB) throw new ParseError('unexpected', ln, { text: s })
      ensure(r[1])
      ensure(r[5])
      m.relations.push({ a: r[1], b: r[5], cardA, cardB, identifying: r[3] === '--', label: r[6].trim().replace(/^"(.*)"$/, '$1') })
      continue
    }
    if ((r = s.match(new RegExp(`^(${ID})(?:\\["([^"]*)"\\])?$`)))) {
      const e = ensure(r[1])
      if (r[2] !== undefined) e.alias = r[2]
      continue
    }
    throw new ParseError('unexpected', ln, { text: s })
  }
  if (open) throw new ParseError('missingBrace', lines.length, { name: open.id })
  return m
}

export function serializeER(m: ERModel): string {
  const out = [...m.preamble, 'erDiagram']
  if (m.direction) out.push(`    direction ${m.direction === 'TD' ? 'TB' : m.direction}`)
  const related = new Set(m.relations.flatMap((r) => [r.a, r.b]))
  for (const e of m.entities) {
    const head = `${e.id}${e.alias ? `["${e.alias.replace(/"/g, "'")}"]` : ''}`
    if (e.attrs.length) {
      out.push(`    ${head} {`)
      for (const a of e.attrs) out.push(`        ${attrLine(a)}`)
      out.push('    }')
    } else if (e.alias || !related.has(e.id)) out.push(`    ${head}`)
  }
  for (const r of m.relations) {
    const label = /^[\w-]+$/.test(r.label) ? r.label : `"${r.label.replace(/"/g, "'")}"`
    out.push(`    ${r.a} ${cardSymbol(r.cardA, 'a')}${r.identifying ? '--' : '..'}${cardSymbol(r.cardB, 'b')} ${r.b} : ${label}`)
  }
  for (const [id, css] of Object.entries(m.styles)) out.push(`    style ${id} ${css}`)
  for (const x of m.raw) out.push(`    ${x}`)
  return out.join('\n') + '\n'
}
