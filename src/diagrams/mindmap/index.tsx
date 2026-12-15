// Mapa mental (mindmap): árbol definido por indentación.
import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { indentOf, moveItem } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'

export type MShape = 'default' | 'square' | 'rounded' | 'circle' | 'bang' | 'cloud' | 'hexagon'

export interface MNode {
  id?: string
  text: string
  shape: MShape
  /** Líneas ::icon() / ::: clase asociadas */
  extras: string[]
  children: MNode[]
}

export interface MindModel {
  preamble: string[]
  root: MNode | null
}

const DELIMS: { shape: MShape; open: string; close: string }[] = [
  { shape: 'circle', open: '((', close: '))' },
  { shape: 'bang', open: '))', close: '((' },
  { shape: 'hexagon', open: '{{', close: '}}' },
  { shape: 'cloud', open: ')', close: '(' },
  { shape: 'rounded', open: '(', close: ')' },
  { shape: 'square', open: '[', close: ']' },
]
const SHAPES: MShape[] = ['default', 'square', 'rounded', 'circle', 'bang', 'cloud', 'hexagon']

function parseNodeText(s: string): Pick<MNode, 'id' | 'text' | 'shape'> {
  for (const d of DELIMS) {
    const i = s.indexOf(d.open)
    if (i < 0 || !s.endsWith(d.close)) continue
    const id = s.slice(0, i).trim()
    if (id && !/^[\w-]+$/.test(id)) continue
    let text = s.slice(i + d.open.length, s.length - d.close.length)
    text = text.replace(/^"(.*)"$/s, '$1')
    return { id: id || undefined, text, shape: d.shape }
  }
  return { text: s.replace(/^"(.*)"$/s, '$1'), shape: 'default' }
}

function nodeText(n: MNode): string {
  const d = DELIMS.find((x) => x.shape === n.shape)
  const needsQuote = /[()[\]{}]/.test(n.text)
  const txt = needsQuote ? `"${n.text.replace(/"/g, "'")}"` : n.text
  if (!d) return needsQuote ? txt : n.text
  return `${n.id ?? ''}${d.open}${txt}${d.close}`
}

export function parseMindmap(code: string): MindModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^mindmap\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('mindHeader', start + 1)
  const m: MindModel = { preamble, root: null }
  const stack: { indent: number; node: MNode }[] = []
  let last: MNode | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s || s.startsWith('%%')) continue
    if (s.startsWith('::icon(') || s.startsWith(':::')) {
      last?.extras.push(s)
      continue
    }
    const indent = indentOf(lines[i])
    const node: MNode = { ...parseNodeText(s), extras: [], children: [] }
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    if (!stack.length) {
      if (m.root) throw new ParseError('mindTwoRoots', i + 1, { text: s })
      m.root = node
    } else stack[stack.length - 1].node.children.push(node)
    stack.push({ indent, node })
    last = node
  }
  return m
}

export function serializeMindmap(m: MindModel): string {
  const out = [...m.preamble, 'mindmap']
  const emit = (n: MNode, depth: number) => {
    const pad = '  '.repeat(depth)
    out.push(pad + nodeText(n))
    for (const x of n.extras) out.push(pad + '  ' + x)
    for (const c of n.children) emit(c, depth + 1)
  }
  if (m.root) emit(m.root, 1)
  return out.join('\n') + '\n'
}

// ---------- Recorrido ----------
/** Nodos en preorden (el mismo orden que usa Mermaid para node_N) con su padre. */
function flat(m: MindModel): { n: MNode; parent: MNode | null }[] {
  const out: { n: MNode; parent: MNode | null }[] = []
  const walk = (n: MNode, parent: MNode | null) => {
    out.push({ n, parent })
    n.children.forEach((c) => walk(c, n))
  }
  if (m.root) walk(m.root, null)
  return out
}

const clone = (m: MindModel): MindModel => structuredClone(m)
const at = (m: MindModel, id: string) => flat(m)[Number(id)]
const idOf = (m: MindModel, n: MNode) => String(flat(m).findIndex((x) => x.n === n))
const isDescendant = (a: MNode, b: MNode): boolean => a === b || a.children.some((c) => isDescendant(c, b))

function index(svg: SVGSVGElement, m: MindModel) {
  const count = flat(m).length
  svg.querySelectorAll('g.mindmap-node').forEach((g) => {
    const r = g.id.match(/node_(\d+)$/)
    if (r && Number(r[1]) < count) mark(g, 'node', r[1])
  })
}

function addChild(m: MindModel, id: string, text: string) {
  const r = clone(m)
  const p = at(r, id)?.n
  if (!p) return { model: m, id }
  const c: MNode = { text, shape: 'default', extras: [], children: [] }
  p.children.push(c)
  return { model: r, id: idOf(r, c) }
}

const adapter: CanvasAdapter<MindModel> = {
  index,
  hintKey: 'mind.hint',
  isEmpty: (m) => !m.root,
  emptyHintKey: 'mind.empty',
  selectable: (t) => t.kind === 'node',
  connectable: (t) => t.kind === 'node' && t.id !== '0',

  getText: (m, t) => (at(m, t.id) ? { value: at(m, t.id).n.text } : null),
  setText(m, t, v) {
    const r = clone(m)
    const n = at(r, t.id)?.n
    if (n && v.trim()) n.text = v.trim()
    return r
  },
  // Arrastrar un nodo sobre otro lo cuelga de él
  connect(m, from, to, t) {
    const r = clone(m)
    const src = at(r, from.id)
    if (!src?.parent) return null
    if (to?.kind === 'node') {
      const dst = at(r, to.id)?.n
      if (!dst || isDescendant(src.n, dst)) return null
      src.parent.children = src.parent.children.filter((c) => c !== src.n)
      dst.children.push(src.n)
      return { model: r }
    }
    if (to) return null
    const c = addChild(m, from.id, t('mind.newIdea'))
    return { model: c.model, edit: { kind: 'node', id: c.id } }
  },
  create(m, _inside, t) {
    if (!m.root) {
      const r = clone(m)
      r.root = { text: t('mind.central'), shape: 'circle', extras: [], children: [] }
      return { model: r, edit: { kind: 'node', id: '0' } }
    }
    const c = addChild(m, '0', t('mind.newIdea'))
    return { model: c.model, edit: { kind: 'node', id: c.id } }
  },
  addNext(m, from, t) {
    const c = addChild(m, from.id, t('mind.newIdea'))
    return { model: c.model, edit: { kind: 'node', id: c.id }, select: [{ kind: 'node', id: c.id }] }
  },
  remove(m, ts) {
    const r = clone(m)
    const nodes = ts.map((x) => at(r, x.id)).filter((x) => x?.parent)
    for (const x of nodes) x.parent!.children = x.parent!.children.filter((c) => c !== x.n)
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    const entry = at(m, target.id)
    if (!entry) return []
    const { n, parent } = entry
    const sibIdx = parent ? parent.children.indexOf(n) : -1
    const items: ToolItem[] = [
      { type: 'button', icon: 'edit', title: t('node.edit'), onClick: () => edit(target) },
      {
        type: 'menu',
        id: 'shape',
        icon: 'shape',
        title: t('node.shape'),
        items: SHAPES.map((s) => ({
          label: t(`mind.shape.${s}`),
          hint: s === 'default' ? '' : `${DELIMS.find((d) => d.shape === s)!.open}…${DELIMS.find((d) => d.shape === s)!.close}`,
          active: n.shape === s,
          onClick: () => {
            const r = clone(m)
            at(r, target.id).n.shape = s
            apply(r)
          },
        })),
      },
      {
        type: 'button',
        icon: 'plus',
        title: t('mind.addChild'),
        onClick: () => {
          const c = adapter.addNext!(m, target, t)
          if (c) apply(c)
        },
      },
    ]
    if (parent) {
      items.push({
        type: 'button',
        icon: 'add-below',
        title: t('mind.addSibling'),
        onClick: () => {
          const r = clone(m)
          const e = at(r, target.id)
          const c: MNode = { text: t('mind.newIdea'), shape: 'default', extras: [], children: [] }
          e.parent!.children.splice(e.parent!.children.indexOf(e.n) + 1, 0, c)
          apply({ model: r, edit: { kind: 'node', id: idOf(r, c) } })
        },
      })
      items.push({ type: 'connect', icon: 'link', title: t('mind.reparent') })
      if (sibIdx > 0)
        items.push({
          type: 'button',
          icon: 'up',
          title: t('seq.moveUp'),
          onClick: () => {
            const r = clone(m)
            const e = at(r, target.id)
            moveItem(e.parent!.children, sibIdx, -1)
            apply(r)
          },
        })
      if (sibIdx < parent.children.length - 1)
        items.push({
          type: 'button',
          icon: 'down',
          title: t('seq.moveDown'),
          onClick: () => {
            const r = clone(m)
            const e = at(r, target.id)
            moveItem(e.parent!.children, sibIdx, 1)
            apply(r)
          },
        })
      items.push({ type: 'button', icon: 'trash', title: t('mind.delete'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) })
    }
    return items
  },
}

export const mindmapDef: DiagramDef<MindModel> = {
  id: 'mermaid-mindmap',
  family: 'Mermaid',
  labelKey: 'type.mindmap',
  engine: 'mermaid',
  detect: (code) => /^mindmap\b/.test(headerLine(code)),
  parse: parseMindmap,
  serialize: serializeMindmap,
  adapter,
  stats: (m, t) => t('mind.stats', { n: flat(m).length }),
  addLabelKey: 'mind.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  templates: [
    {
      nameKey: 'template.mind.project',
      code: {
        es: `mindmap
  root((Nuevo producto))
    Usuarios
      Entrevistas
      Encuestas
    [Diseño]
      Prototipo
      Identidad visual
    (Tecnología)
      Web
      App móvil
    {{Negocio}}
      Precios
      Marketing
`,
        en: `mindmap
  root((New product))
    Users
      Interviews
      Surveys
    [Design]
      Prototype
      Visual identity
    (Technology)
      Web
      Mobile app
    {{Business}}
      Pricing
      Marketing
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'mindmap\n', en: 'mindmap\n' } },
  ],
}
