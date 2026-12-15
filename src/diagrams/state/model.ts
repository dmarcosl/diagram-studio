// Modelo del diagrama de estados (stateDiagram-v2).
import { ParseError } from '../parseError'
import { splitPreamble } from '../types'

export type Dir = 'TD' | 'LR' | 'BT' | 'RL'
export type StateType = 'normal' | 'choice' | 'fork' | 'join'
export const STATE_TYPES: StateType[] = ['normal', 'choice', 'fork', 'join']

export interface State {
  id: string
  label?: string
  descs: string[]
  type: StateType
  /** Estado compuesto que lo contiene */
  parent?: string
  /** Tiene bloque { } propio */
  composite?: boolean
  direction?: Dir
}

export interface Transition {
  from: string // '[*]' = inicio
  to: string // '[*]' = fin
  label: string
  /** Ámbito donde se escribe (estado compuesto o raíz) */
  scope?: string
}

export interface StateModel {
  keyword: string
  preamble: string[]
  direction?: Dir
  states: State[]
  transitions: Transition[]
  raw: { scope?: string; text: string }[]
}

export const START = '[*]'
const ID = '[A-Za-z0-9_\\u00C0-\\uFFFF.]+'
const NODE = `(\\[\\*\\]|${ID})`
const TRANS_RE = new RegExp(`^${NODE}\\s*-->\\s*${NODE}\\s*(?::\\s*(.*))?$`)
const RAW_RE = /^(classDef|class|style|accTitle|accDescr|hide|%%)\b|^%%/
const unq = (s: string) => s.replace(/^"(.*)"$/, '$1')
const normDir = (d: string): Dir => (d === 'TB' ? 'TD' : (d as Dir))

export function parseState(code: string): StateModel {
  const { preamble, lines, start } = splitPreamble(code)
  const hm = lines[start]?.trim().match(/^(stateDiagram(?:-v2)?)\s*$/)
  if (!hm) throw new ParseError('stateHeader', start + 1)
  const m: StateModel = { keyword: hm[1], preamble, states: [], transitions: [], raw: [] }
  const stack: string[] = []
  const scope = () => stack[stack.length - 1]
  const ensure = (id: string) => {
    if (id === START) return
    let s = m.states.find((x) => x.id === id)
    if (!s) {
      s = { id, descs: [], type: 'normal', parent: scope() }
      m.states.push(s)
    }
    return s
  }
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    const ln = i + 1
    if (!s) continue
    let r: RegExpMatchArray | null
    // Nota de varias líneas: se conserva tal cual
    if ((r = s.match(/^note\s+(left|right)\s+of\s+\S+\s*$/))) {
      const buf = [s]
      while (++i < lines.length && lines[i].trim() !== 'end note') buf.push(lines[i].trim())
      buf.push('end note')
      m.raw.push({ scope: scope(), text: buf.join('\n') })
      continue
    }
    if (RAW_RE.test(s) || /^note\s/.test(s)) {
      m.raw.push({ scope: scope(), text: s })
      continue
    }
    if (s === '}') {
      if (!stack.length) throw new ParseError('unexpected', ln, { text: s })
      stack.pop()
      continue
    }
    if (s === '--') throw new ParseError('unsupported', ln, { text: s })
    if ((r = s.match(/^direction\s+(TB|TD|LR|RL|BT)$/))) {
      const sc = scope()
      if (sc) m.states.find((x) => x.id === sc)!.direction = normDir(r[1])
      else m.direction = normDir(r[1])
      continue
    }
    if ((r = s.match(new RegExp(`^state\\s+(?:("[^"]*")\\s+as\\s+(${ID})|(${ID})(?:\\s+as\\s+("[^"]*"))?)\\s*(<<(choice|fork|join)>>)?\\s*(\\{)?$`)))) {
      const id = r[2] ?? r[3]
      const label = r[1] ? unq(r[1]) : r[4] ? unq(r[4]) : undefined
      const st = ensure(id)!
      if (label !== undefined) st.label = label
      if (r[6]) st.type = r[6] as StateType
      if (r[7]) {
        st.composite = true
        stack.push(id)
      }
      continue
    }
    if ((r = s.match(TRANS_RE))) {
      ensure(r[1])
      ensure(r[2])
      m.transitions.push({ from: r[1], to: r[2], label: (r[3] ?? '').trim(), scope: scope() })
      continue
    }
    if ((r = s.match(new RegExp(`^(${ID})\\s*:\\s*(.*)$`)))) {
      ensure(r[1])!.descs.push(r[2].trim())
      continue
    }
    if ((r = s.match(new RegExp(`^(${ID})$`)))) {
      ensure(r[1])
      continue
    }
    throw new ParseError('unexpected', ln, { text: s })
  }
  if (stack.length) throw new ParseError('missingBrace', lines.length, { name: scope()! })
  return m
}

const q = (s: string) => `"${s.replace(/"/g, "'")}"`

export function serializeState(m: StateModel): string {
  const out = [...m.preamble, m.keyword]
  if (m.direction) out.push(`    direction ${m.direction === 'TD' ? 'TB' : m.direction}`)
  const emit = (scope: string | undefined, depth: number) => {
    const pad = '    '.repeat(depth)
    const here = m.states.filter((s) => s.parent === scope)
    for (const s of here) {
      const isComposite = s.composite || m.states.some((c) => c.parent === s.id) || m.transitions.some((t) => t.scope === s.id)
      const head = s.label ? `state ${q(s.label)} as ${s.id}` : `state ${s.id}`
      const kind = s.type !== 'normal' ? ` <<${s.type}>>` : ''
      if (isComposite) {
        out.push(`${pad}${head}${kind} {`)
        if (s.direction) out.push(`${pad}    direction ${s.direction === 'TD' ? 'TB' : s.direction}`)
        emit(s.id, depth + 1)
        out.push(`${pad}}`)
      } else if (s.label || kind) out.push(`${pad}${head}${kind}`)
      else if (!m.transitions.some((t) => t.from === s.id || t.to === s.id) && !s.descs.length) out.push(`${pad}${s.id}`)
      for (const d of s.descs) out.push(`${pad}${s.id} : ${d}`)
    }
    for (const t of m.transitions) if (t.scope === scope) out.push(`${pad}${t.from} --> ${t.to}${t.label ? ` : ${t.label}` : ''}`)
    for (const r of m.raw) if (r.scope === scope) out.push(...r.text.split('\n').map((l) => pad + l))
  }
  emit(undefined, 1)
  return out.join('\n') + '\n'
}
