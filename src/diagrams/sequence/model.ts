// Modelo del diagrama de secuencia: participantes + lista ordenada de sentencias.
import { ParseError } from '../parseError'
import { splitPreamble } from '../types'

export type Arrow = '->>' | '-->>' | '->' | '-->' | '-x' | '--x' | '-)' | '--)' | '<<->>' | '<<-->>'
export const ARROWS: Arrow[] = ['->>', '-->>', '->', '-->', '-x', '--x', '-)', '--)', '<<->>', '<<-->>']
export type BlockKind = 'loop' | 'alt' | 'opt' | 'par' | 'critical' | 'break' | 'rect'
export const BLOCKS: Exclude<BlockKind, 'rect'>[] = ['loop', 'alt', 'opt', 'par', 'critical', 'break']
export type NotePos = 'left of' | 'right of' | 'over'

export interface Participant {
  id: string
  alias?: string
  type: 'participant' | 'actor'
}

export type Stmt =
  | { t: 'msg'; from: string; to: string; arrow: Arrow; text: string; act?: '+' | '-' }
  | { t: 'note'; pos: NotePos; actors: string[]; text: string }
  | { t: 'open'; block: BlockKind; label: string }
  | { t: 'else'; kw: 'else' | 'and' | 'option'; label: string }
  | { t: 'end' }
  | { t: 'activate' | 'deactivate'; actor: string }
  | { t: 'raw'; text: string }

export interface SeqModel {
  preamble: string[]
  participants: Participant[]
  stmts: Stmt[]
}

const ARROW_RE = '(<<-->>|<<->>|-->>|->>|--x|-x|--\\)|-\\)|-->|->)'
const MSG_RE = new RegExp(`^(.+?)\\s*${ARROW_RE}\\s*([+-]?)\\s*([^:]+?)\\s*(?::(.*))?$`)
const RAW_RE = /^(autonumber|title|accTitle|accDescr|links?|properties|details)\b/

export function parseSequence(code: string): SeqModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^sequenceDiagram\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('seqHeader', start + 1)
  const m: SeqModel = { preamble, participants: [], stmts: [] }
  const ensure = (id: string) => {
    if (!m.participants.some((p) => p.id === id)) m.participants.push({ id, type: 'participant' })
  }
  let depth = 0
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    const ln = i + 1
    if (!s) continue
    if (s.startsWith('%%') || RAW_RE.test(s)) {
      m.stmts.push({ t: 'raw', text: s })
      continue
    }
    let r: RegExpMatchArray | null
    if ((r = s.match(/^(participant|actor)\s+(\S+?)(?:\s+as\s+(.+))?$/))) {
      if (r[2].includes('@{')) throw new ParseError('unsupported', ln, { text: s })
      const existing = m.participants.find((p) => p.id === r![2])
      const p: Participant = { id: r[2], alias: r[3]?.trim(), type: r[1] as Participant['type'] }
      if (existing) Object.assign(existing, p)
      else m.participants.push(p)
      continue
    }
    if (/^(box|create|destroy)\b/.test(s)) throw new ParseError('unsupported', ln, { text: s })
    if ((r = s.match(/^(loop|alt|opt|par|critical|break)\b\s*(.*)$/))) {
      m.stmts.push({ t: 'open', block: r[1] as BlockKind, label: r[2].trim() })
      depth++
      continue
    }
    if ((r = s.match(/^rect\s+(.+)$/))) {
      m.stmts.push({ t: 'open', block: 'rect', label: r[1].trim() })
      depth++
      continue
    }
    if ((r = s.match(/^(else|and|option)\b\s*(.*)$/))) {
      m.stmts.push({ t: 'else', kw: r[1] as 'else', label: r[2].trim() })
      continue
    }
    if (s === 'end') {
      if (!depth) throw new ParseError('endWithoutBlock', ln)
      depth--
      m.stmts.push({ t: 'end' })
      continue
    }
    if ((r = s.match(/^(activate|deactivate)\s+(\S+)$/))) {
      ensure(r[2])
      m.stmts.push({ t: r[1] as 'activate', actor: r[2] })
      continue
    }
    if ((r = s.match(/^note\s+(left of|right of|over)\s+([^:]+?)\s*:(.*)$/i))) {
      const actors = r[2].split(',').map((x) => x.trim())
      actors.forEach(ensure)
      m.stmts.push({ t: 'note', pos: r[1].toLowerCase() as NotePos, actors, text: r[3].trim() })
      continue
    }
    if ((r = s.match(MSG_RE))) {
      const from = r[1].trim()
      const to = r[4].trim()
      ensure(from)
      ensure(to)
      m.stmts.push({ t: 'msg', from, to, arrow: r[2] as Arrow, act: (r[3] || undefined) as '+' | '-' | undefined, text: (r[5] ?? '').trim() })
      continue
    }
    throw new ParseError('unexpected', ln, { text: s })
  }
  if (depth) throw new ParseError('missingBlockEnd', lines.length)
  return m
}

export function serializeSequence(m: SeqModel): string {
  const out = [...m.preamble, 'sequenceDiagram']
  for (const p of m.participants) out.push(`    ${p.type} ${p.id}${p.alias && p.alias !== p.id ? ` as ${p.alias}` : ''}`)
  let depth = 1
  for (const s of m.stmts) {
    const pad = (d: number) => '    '.repeat(Math.max(1, d))
    switch (s.t) {
      case 'msg':
        out.push(`${pad(depth)}${s.from}${s.arrow}${s.act ?? ''}${s.to}: ${s.text}`)
        break
      case 'note':
        out.push(`${pad(depth)}Note ${s.pos} ${s.actors.join(',')}: ${s.text}`)
        break
      case 'open':
        out.push(`${pad(depth)}${s.block}${s.label ? ' ' + s.label : ''}`)
        depth++
        break
      case 'else':
        out.push(`${pad(depth - 1)}${s.kw}${s.label ? ' ' + s.label : ''}`)
        break
      case 'end':
        depth--
        out.push(`${pad(depth)}end`)
        break
      case 'activate':
      case 'deactivate':
        out.push(`${pad(depth)}${s.t} ${s.actor}`)
        break
      default:
        out.push(`${pad(depth)}${s.text}`)
    }
  }
  return out.join('\n') + '\n'
}

/** Índice del 'end' que cierra el bloque abierto en openIdx. */
export function blockEnd(stmts: Stmt[], openIdx: number): number {
  let d = 0
  for (let i = openIdx; i < stmts.length; i++) {
    const s = stmts[i]
    if (s.t === 'open') d++
    else if (s.t === 'end' && --d === 0) return i
  }
  return stmts.length - 1
}

/** Bloques (sin 'rect') ordenados por la posición de su 'end', igual que los dibuja Mermaid. */
export function blocksByEnd(stmts: Stmt[]): number[] {
  const opens: number[] = []
  stmts.forEach((s, i) => s.t === 'open' && s.block !== 'rect' && opens.push(i))
  return opens.sort((a, b) => blockEnd(stmts, a) - blockEnd(stmts, b))
}
