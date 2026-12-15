import type { Direction, EdgeHead, EdgeStroke, FlowEdge, FlowModel, FlowNode, NodeShape } from './model'
import { emptyModel } from './model'

export type ParseErrorCode = 'header' | 'endWithoutSubgraph' | 'missingEnd' | 'unexpected' | 'expectedNodeId' | 'unclosedQuotes' | 'unclosedShape'

/** Error con código y parámetros: el texto se traduce en la interfaz. */
export class ParseError extends Error {
  line: number
  code: ParseErrorCode
  params: Record<string, string>
  constructor(code: ParseErrorCode, line: number, params: Record<string, string> = {}) {
    super(`Line ${line}: ${code} ${JSON.stringify(params)}`)
    this.code = code
    this.line = line
    this.params = params
  }
}

const PASSTHROUGH_RE = /^(classDef|class|click|linkStyle|accTitle|accDescr)\b/
const ID_RE = /^[A-Za-z0-9_À-￿][A-Za-z0-9_À-￿]*/

// Aperturas de forma ordenadas de más larga a más corta.
const OPENERS: { open: string; closes: { close: string; shape: NodeShape }[] }[] = [
  { open: '(((', closes: [{ close: ')))', shape: 'doublecircle' }] },
  { open: '([', closes: [{ close: '])', shape: 'stadium' }] },
  { open: '[[', closes: [{ close: ']]', shape: 'subroutine' }] },
  { open: '[(', closes: [{ close: ')]', shape: 'cylinder' }] },
  { open: '((', closes: [{ close: '))', shape: 'circle' }] },
  { open: '{{', closes: [{ close: '}}', shape: 'hexagon' }] },
  {
    open: '[/',
    closes: [
      { close: '/]', shape: 'parallelogram' },
      { close: '\\]', shape: 'trapezoid' },
    ],
  },
  {
    open: '[\\',
    closes: [
      { close: '\\]', shape: 'parallelogram-alt' },
      { close: '/]', shape: 'trapezoid-alt' },
    ],
  },
  { open: '>', closes: [{ close: ']', shape: 'asymmetric' }] },
  { open: '[', closes: [{ close: ']', shape: 'rect' }] },
  { open: '(', closes: [{ close: ')', shape: 'round' }] },
  { open: '{', closes: [{ close: '}', shape: 'diamond' }] },
]

// Enlace sin texto en medio: -->, ---, ==>, -.->, --o, ~~~ ... seguido opcionalmente de |texto|
const LINK_RE = /^\s*([<ox])?(-{2,}[->ox]|={2,}[=>ox]|-?\.+-[>ox]?|~{3,})\s*(?:\|([^|]*)\|)?/
// Comienzo de enlace con texto en medio: -- texto -->, == texto ==>, -. texto .->
const LINK_START_RE = /^\s*([<ox])?(--|==|-\.)\s+/
const LINK_END_RE: Record<string, RegExp> = {
  '--': /^(.*?)\s*(-{2,}[->ox])/,
  '==': /^(.*?)\s*(={2,}[=>ox])/,
  '-.': /^(.*?)\s*(\.+-[>ox]?)/,
}

export function unescapeLabel(s: string): string {
  return s.replace(/#quot;/g, '"')
}

interface ParsedLink {
  stroke: EdgeStroke
  head: EdgeHead
  bidir: boolean
  label: string
}

function linkFromTokens(start: string | undefined, body: string, label: string): ParsedLink {
  let stroke: EdgeStroke = 'normal'
  if (body.startsWith('~')) stroke = 'invisible'
  else if (body.includes('.')) stroke = 'dotted'
  else if (body.startsWith('=')) stroke = 'thick'
  const last = body[body.length - 1]
  let head: EdgeHead = 'none'
  if (last === '>') head = 'arrow'
  else if (last === 'o') head = 'circle'
  else if (last === 'x') head = 'cross'
  const bidir = !!start && head !== 'none'
  return { stroke, head, bidir, label: unescapeLabel(label.trim().replace(/^"(.*)"$/, '$1')) }
}

class Cursor {
  s: string
  pos = 0
  constructor(s: string) {
    this.s = s
  }
  rest() {
    return this.s.slice(this.pos)
  }
  skipWs() {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos])) this.pos++
  }
  done() {
    this.skipWs()
    return this.pos >= this.s.length
  }
}

/** Divide una línea en sentencias por ';' fuera de comillas. */
function splitStatements(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQ = false
  for (const ch of line) {
    if (ch === '"') inQ = !inQ
    if (ch === ';' && !inQ) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

export function parseFlowchart(code: string): FlowModel {
  const model = emptyModel()
  const lines = code.split(/\r?\n/)
  const nodeMap = new Map<string, FlowNode & { explicit?: boolean }>()
  const stack: string[] = []
  let i = 0

  // Frontmatter y directivas previas a la cabecera
  while (i < lines.length && !lines[i].trim()) i++
  if (lines[i]?.trim() === '---') {
    const start = i
    i++
    while (i < lines.length && lines[i].trim() !== '---') i++
    model.preamble.push(...lines.slice(start, i + 1))
    i++
  }
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t) continue
    if (t.startsWith('%%')) {
      model.preamble.push(lines[i])
      continue
    }
    break
  }

  const header = lines[i]?.trim() ?? ''
  const hm = header.match(/^(flowchart|graph)(?:\s+(TB|TD|LR|RL|BT))?\s*;?\s*$/)
  if (!hm) throw new ParseError('header', i + 1)
  model.keyword = hm[1] as 'flowchart' | 'graph'
  model.direction = normDir(hm[2] ?? 'TD')
  i++

  const touch = (id: string, label?: string, shape?: NodeShape, cls?: string) => {
    let n = nodeMap.get(id)
    if (!n) {
      n = { id, label: id, shape: 'rect' }
      nodeMap.set(id, n)
      model.nodes.push(n)
    }
    if (n.parent === undefined && stack.length) n.parent = stack[stack.length - 1]
    if (shape) {
      n.shape = shape
      n.label = label ?? id
      n.explicit = true
    }
    if (cls) n.cls = cls
    return n
  }

  for (; i < lines.length; i++) {
    const lineNo = i + 1
    if (lines[i].trim().startsWith('%%')) {
      model.passthrough.push(lines[i].trim())
      continue
    }
    for (const stmt of splitStatements(lines[i])) {
      if (PASSTHROUGH_RE.test(stmt)) {
        model.passthrough.push(stmt)
        continue
      }
      if (stmt === 'end') {
        if (!stack.length) throw new ParseError('endWithoutSubgraph', lineNo)
        stack.pop()
        continue
      }
      const sm = stmt.match(/^subgraph\s+(.+)$/)
      if (sm) {
        const rest = sm[1].trim()
        let id: string
        let label: string
        const m1 = rest.match(/^([^\s[]+)\s*\[(.*)\]$/)
        if (m1) {
          id = m1[1]
          label = unescapeLabel(m1[2].trim().replace(/^"(.*)"$/, '$1'))
        } else {
          label = unescapeLabel(rest.replace(/^"(.*)"$/, '$1'))
          id = label
        }
        model.subgraphs.push({ id, label, parent: stack[stack.length - 1] })
        stack.push(id)
        continue
      }
      const dm = stmt.match(/^direction\s+(TB|TD|LR|RL|BT)$/)
      if (dm) {
        const top = stack[stack.length - 1]
        const sg = model.subgraphs.find((s) => s.id === top)
        if (sg) sg.direction = normDir(dm[1])
        else model.direction = normDir(dm[1])
        continue
      }
      const stm = stmt.match(/^style\s+(\S+)\s+(.+)$/)
      if (stm) {
        model.styles[stm[1]] = stm[2].trim()
        continue
      }
      parseChain(stmt, lineNo, touch, model.edges)
    }
  }
  if (stack.length) throw new ParseError('missingEnd', lines.length, { name: stack[stack.length - 1] })

  // Los ids de subgrafo usados como extremos de aristas no son nodos.
  const sgIds = new Set(model.subgraphs.map((s) => s.id))
  model.nodes = model.nodes.filter((n) => !(sgIds.has(n.id) && !nodeMap.get(n.id)?.explicit))
  for (const n of model.nodes) delete (n as { explicit?: boolean }).explicit
  return model
}

function normDir(d: string): Direction {
  return (d === 'TB' ? 'TD' : d) as Direction
}

function parseChain(
  stmt: string,
  lineNo: number,
  touch: (id: string, label?: string, shape?: NodeShape, cls?: string) => FlowNode,
  edges: FlowEdge[],
) {
  const c = new Cursor(stmt)
  let prev = parseGroup(c, lineNo, touch)
  while (!c.done()) {
    const link = parseLink(c)
    if (!link) throw new ParseError('unexpected', lineNo, { text: c.rest() })
    const next = parseGroup(c, lineNo, touch)
    for (const a of prev) for (const b of next) edges.push({ from: a, to: b, ...link })
    prev = next
  }
}

function parseGroup(
  c: Cursor,
  lineNo: number,
  touch: (id: string, label?: string, shape?: NodeShape, cls?: string) => FlowNode,
): string[] {
  const ids: string[] = []
  for (;;) {
    c.skipWs()
    ids.push(parseNode(c, lineNo, touch))
    c.skipWs()
    if (c.s[c.pos] === '&') {
      c.pos++
      continue
    }
    return ids
  }
}

function parseNode(
  c: Cursor,
  lineNo: number,
  touch: (id: string, label?: string, shape?: NodeShape, cls?: string) => FlowNode,
): string {
  const m = c.rest().match(ID_RE)
  if (!m) throw new ParseError('expectedNodeId', lineNo, { text: c.rest() })
  const id = m[0]
  c.pos += id.length
  let label: string | undefined
  let shape: NodeShape | undefined
  const rest = c.rest()
  // Un '-' justo después indicaría un enlace, no una forma.
  for (const op of OPENERS) {
    if (!rest.startsWith(op.open)) continue
    let p = op.open.length
    let text: string
    if (rest[p] === '"') {
      const endQ = rest.indexOf('"', p + 1)
      if (endQ < 0) throw new ParseError('unclosedQuotes', lineNo)
      text = rest.slice(p + 1, endQ)
      p = endQ + 1
      while (rest[p] === ' ') p++
      const cl = op.closes.find((x) => rest.startsWith(x.close, p))
      if (!cl) throw new ParseError('unclosedShape', lineNo, { id })
      shape = cl.shape
      p += cl.close.length
    } else {
      let best: { idx: number; close: string; shape: NodeShape } | undefined
      for (const cl of op.closes) {
        const idx = rest.indexOf(cl.close, p)
        if (idx >= 0 && (!best || idx < best.idx)) best = { idx, ...cl }
      }
      if (!best) throw new ParseError('unclosedShape', lineNo, { id })
      text = rest.slice(p, best.idx)
      shape = best.shape
      p = best.idx + best.close.length
    }
    label = unescapeLabel(text.trim())
    c.pos += p
    break
  }
  let cls: string | undefined
  const cm = c.rest().match(/^:::([\w-]+)/)
  if (cm) {
    cls = cm[1]
    c.pos += cm[0].length
  }
  touch(id, label, shape, cls)
  return id
}

function parseLink(c: Cursor): ParsedLink | null {
  const rest = c.rest()
  const m = rest.match(LINK_RE)
  if (m) {
    c.pos += m[0].length
    return linkFromTokens(m[1], m[2], m[3] ?? '')
  }
  const s = rest.match(LINK_START_RE)
  if (s) {
    const after = rest.slice(s[0].length)
    const e = after.match(LINK_END_RE[s[2]])
    if (!e) return null
    c.pos += s[0].length + e[0].length
    const body = s[2] === '-.' ? '-' + e[2] : e[2]
    return linkFromTokens(s[1], body, e[1])
  }
  return null
}
