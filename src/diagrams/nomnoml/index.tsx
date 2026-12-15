// nomnoml: diagramas UML con sintaxis compacta ([Clase|atributos|métodos] -> [Otra]).
import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { freshName } from '../common'
import { addHit, mark } from '../svgUtil'
import { ParseError } from '../parseError'
import { renderNomnoml } from '../../lib/engines'
import type { TFunc } from '../../i18n'

export interface NNode {
  name: string
  type?: string
  /** Compartimentos tras el nombre, en bruto (líneas separadas por ;) */
  compartments: string[]
}
export interface NRel {
  a: string
  b: string
  arrow: string
  la?: string
  lb?: string
}
export interface NomModel {
  directives: string[]
  nodes: NNode[]
  rels: NRel[]
}

const TYPES = ['class', 'abstract', 'instance', 'note', 'reference', 'package', 'frame', 'database', 'actor', 'usecase', 'state', 'choice', 'start', 'end', 'input', 'label', 'table']
const ARROWS: { arrow: string; key: string }[] = [
  { arrow: '-', key: 'association' },
  { arrow: '->', key: 'directed' },
  { arrow: '<->', key: 'both' },
  { arrow: '-->', key: 'dependency' },
  { arrow: '-:>', key: 'generalization' },
  { arrow: '--:>', key: 'implementation' },
  { arrow: '+-', key: 'composition' },
  { arrow: '+->', key: 'compositionDirected' },
  { arrow: 'o-', key: 'aggregation' },
  { arrow: 'o->', key: 'aggregationDirected' },
  { arrow: '--', key: 'note' },
  { arrow: '-o)', key: 'ball' },
]

/** Divide por un separador fuera de corchetes anidados. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (ch === sep && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

function parseNodeText(text: string): NNode {
  const [head, ...comps] = splitTop(text, '|')
  const r = head.trim().match(/^<(\w+)[^>]*>\s*(.*)$/)
  // Los elementos de un compartimento se separan por ; o saltos de línea
  const norm = (c: string) =>
    splitTop(c.replace(/\n/g, ';'), ';')
      .map((x) => x.trim())
      .filter(Boolean)
      .join('; ')
  return { name: (r ? r[2] : head).trim(), type: r ? r[1].toLowerCase() : undefined, compartments: comps.map(norm) }
}

function parseRel(text: string): Pick<NRel, 'arrow' | 'la' | 'lb'> | null {
  const t = text.trim()
  // El token de flecha es el que contiene guiones (con puntas opcionales: < > : + o ( ))
  const r = t.match(/^(.*?)\s*((?:o<|[<o+(])?[-=]+(?:o\)|:?>|[>o+)])?)\s*(.*)$/)
  if (!r || !r[2]) return null
  return { arrow: r[2], la: r[1].trim() || undefined, lb: r[3].trim() || undefined }
}

export function parseNomnoml(code: string): NomModel {
  const m: NomModel = { directives: [], nodes: [], rels: [] }
  const lines = code.split(/\r?\n/)
  const upsert = (n: NNode) => {
    const ex = m.nodes.find((x) => x.name === n.name)
    if (!ex) {
      m.nodes.push(n)
      return
    }
    if (n.type) ex.type = n.type
    if (n.compartments.length > ex.compartments.length) ex.compartments = n.compartments
  }
  for (let i = 0; i < lines.length; i++) {
    let s = lines[i].trim()
    const ln = i + 1
    if (!s) continue
    if (s.startsWith('#') || s.startsWith('//')) {
      m.directives.push(s)
      continue
    }
    // Una sentencia puede continuar en varias líneas mientras haya corchetes abiertos
    const depth = (x: string) => (x.match(/\[/g) ?? []).length - (x.match(/\]/g) ?? []).length
    while (depth(s) > 0 && i + 1 < lines.length) s += '\n' + lines[++i].trim()
    if (!s.startsWith('[')) throw new ParseError('nomStatement', ln, { text: s })
    const parts: (NNode | string)[] = []
    let k = 0
    while (k < s.length) {
      if (s[k] === '[') {
        let d = 0
        let j = k
        for (; j < s.length; j++) {
          if (s[j] === '[') d++
          if (s[j] === ']' && --d === 0) break
        }
        if (d !== 0 || j >= s.length) throw new ParseError('nomBracket', ln, { text: s })
        parts.push(parseNodeText(s.slice(k + 1, j)))
        k = j + 1
      } else {
        const j = s.indexOf('[', k)
        const rel = s.slice(k, j < 0 ? s.length : j)
        if (rel.trim()) parts.push(rel)
        k = j < 0 ? s.length : j
      }
    }
    for (let p = 0; p < parts.length; p++) {
      const x = parts[p]
      if (typeof x !== 'string') {
        upsert(x)
        continue
      }
      const a = parts[p - 1]
      const b = parts[p + 1]
      const rel = parseRel(x)
      if (!rel || typeof a === 'string' || typeof b === 'string' || !a || !b) throw new ParseError('nomRelation', ln, { text: x.trim() })
      m.rels.push({ a: a.name, b: b.name, ...rel })
    }
  }
  return m
}

const nodeText = (n: NNode) => `[${n.type ? `<${n.type}> ` : ''}${n.name}${n.compartments.map((c) => '|' + c).join('')}]`

export function serializeNomnoml(m: NomModel): string {
  const out = [...m.directives]
  if (out.length) out.push('')
  const related = new Set(m.rels.flatMap((r) => [r.a, r.b]))
  for (const n of m.nodes) if (n.type || n.compartments.length || !related.has(n.name)) out.push(nodeText(n))
  for (const r of m.rels) out.push(`[${r.a}] ${[r.la, r.arrow, r.lb].filter(Boolean).join(' ')} [${r.b}]`)
  return out.join('\n') + '\n'
}

// ---------- Canvas ----------
const clone = (m: NomModel): NomModel => structuredClone(m)

function pathEnds(p: SVGPathElement) {
  const len = p.getTotalLength()
  if (!len) return null
  return { len, a: p.getPointAtLength(0), b: p.getPointAtLength(len) }
}

function index(svg: SVGSVGElement, m: NomModel) {
  const boxes = new Map<string, DOMRect>()
  for (const n of m.nodes) {
    const g = svg.querySelector(`g[data-name="${CSS.escape(n.name)}"]`) as SVGGraphicsElement | null
    if (!g) continue
    mark(g, 'node', n.name)
    boxes.set(n.name, g.getBBox())
  }
  // Relaciones: el trazado más largo cuyos extremos tocan las cajas de ambos nodos
  const near = (pt: DOMPoint, r: DOMRect) => pt.x >= r.x - 30 && pt.x <= r.x + r.width + 30 && pt.y >= r.y - 30 && pt.y <= r.y + r.height + 30
  const paths = Array.from(svg.querySelectorAll('path')).filter((p) => !p.closest('[data-name]')) as SVGPathElement[]
  const ends = paths.map((p) => ({ p, e: pathEnds(p) }))
  const used = new Set<SVGPathElement>()
  m.rels.forEach((r, i) => {
    const A = boxes.get(r.a)
    const B = boxes.get(r.b)
    if (!A || !B) return
    let best: SVGPathElement | null = null
    let bestLen = 0
    for (const { p, e } of ends) {
      if (!e || used.has(p) || e.len <= bestLen) continue
      if ((near(e.a, A) && near(e.b, B)) || (near(e.a, B) && near(e.b, A))) {
        best = p
        bestLen = e.len
      }
    }
    if (best) {
      used.add(best)
      mark(best, 'rel', String(i))
      addHit(best, 'rel', String(i))
    }
  })
}

function newNode(m: NomModel, t: TFunc): { model: NomModel; name: string } {
  const r = clone(m)
  const name = freshName(
    r.nodes.map((n) => n.name),
    t('nom.newName'),
  )
  r.nodes.push({ name, compartments: [] })
  return { model: r, name }
}

function renameNode(m: NomModel, from: string, to: string): NomModel {
  const name = to.replace(/[[\]|;]/g, '').trim()
  if (!name || name === from || m.nodes.some((n) => n.name === name)) return m
  const r = clone(m)
  for (const n of r.nodes) if (n.name === from) n.name = name
  for (const x of r.rels) {
    if (x.a === from) x.a = name
    if (x.b === from) x.b = name
  }
  return r
}

function removeNodes(m: NomModel, names: string[]): NomModel {
  const r = clone(m)
  r.nodes = r.nodes.filter((n) => !names.includes(n.name))
  r.rels = r.rels.filter((x) => !names.includes(x.a) && !names.includes(x.b))
  return r
}

const addRel = (m: NomModel, a: string, b: string): NomModel => ({ ...clone(m), rels: [...m.rels, { a, b, arrow: '->' }] })

const adapter: CanvasAdapter<NomModel> = {
  index,
  hintKey: 'nom.hint',
  emptyHintKey: 'nom.empty',
  isEmpty: (m) => m.nodes.length === 0,
  placement: (t) => (t.kind === 'rel' ? 'mid' : 'above'),
  anchor: (t) => (t.kind === 'comps' ? { kind: 'node', id: t.id } : t.kind === 'la' || t.kind === 'lb' ? { kind: 'rel', id: t.id } : t),
  selectable: (t) => t.kind === 'node',
  connectable: (t) => t.kind === 'node',

  getText(m, t) {
    const n = m.nodes.find((x) => x.name === t.id)
    if (t.kind === 'node') return n ? { value: n.name } : null
    if (t.kind === 'comps')
      return n
        ? {
            value: n.compartments.map((c) => c.split(';').map((l) => l.trim()).join('\n')).join('\n---\n'),
            multiline: true,
            placeholder: '+name: string\n---\n+save(): void',
          }
        : null
    const r = m.rels[Number(t.id)]
    if (!r) return null
    return { value: (t.kind === 'lb' ? r.lb : r.la) ?? '', placeholder: '1..*' }
  },
  setText(m, t, v) {
    if (t.kind === 'node') return renameNode(m, t.id, v)
    const r = clone(m)
    if (t.kind === 'comps') {
      const n = r.nodes.find((x) => x.name === t.id)
      if (n)
        n.compartments = v.trim()
          ? v.split(/\n-{3,}\n?/).map((c) =>
              c
                .split('\n')
                .map((l) => l.trim().replace(/[[\]|]/g, ''))
                .filter(Boolean)
                .join('; '),
            )
          : []
      return r
    }
    const rel = r.rels[Number(t.id)]
    const val = v.replace(/[[\]]/g, '').trim() || undefined
    if (rel && t.kind === 'la') rel.la = val
    if (rel && t.kind === 'lb') rel.lb = val
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'node') return to.id === from.id ? null : { model: addRel(m, from.id, to.id) }
    if (to) return null
    const n = newNode(m, t)
    return { model: addRel(n.model, from.id, n.name), edit: { kind: 'node', id: n.name } }
  },
  create(m, _inside, t) {
    const n = newNode(m, t)
    return { model: n.model, edit: { kind: 'node', id: n.name } }
  },
  addNext(m, from, t) {
    const c = adapter.connect!(m, from, null, t)
    return c && { ...c, select: c.edit ? [c.edit] : [] }
  },
  remove: (m, ts) => removeNodes(
    m,
    ts.filter((x) => x.kind === 'node').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'node') {
      const n = m.nodes.find((x) => x.name === target.id)
      if (!n) return []
      return [
        { type: 'button', icon: 'edit', title: t('nom.rename'), onClick: () => edit(target) },
        { type: 'button', icon: 'list', title: t('nom.compartments'), onClick: () => edit({ kind: 'comps', id: n.name }) },
        {
          type: 'menu',
          id: 'ntype',
          icon: 'shape',
          title: t('nom.type'),
          layout: 'grid',
          items: TYPES.map((ty) => ({
            label: ty,
            active: (n.type ?? 'class') === ty,
            onClick: () => {
              const r = clone(m)
              const x = r.nodes.find((y) => y.name === n.name)!
              x.type = ty === 'class' ? undefined : ty
              apply(r)
            },
          })),
        },
        { type: 'connect', icon: 'link', title: t('nom.connect') },
        {
          type: 'button',
          icon: 'plus',
          title: t('nom.addRelated'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'trash', title: t('nom.delete'), danger: true, onClick: () => apply(removeNodes(m, [n.name])) },
      ]
    }
    if (target.kind === 'rel') {
      const i = Number(target.id)
      const r = m.rels[i]
      if (!r) return []
      return [
        {
          type: 'menu',
          id: 'arrow',
          icon: 'arrow',
          title: t('nom.arrow'),
          layout: 'grid',
          items: ARROWS.map((a) => ({
            label: t(`nom.arrow.${a.key}`),
            hint: a.arrow,
            active: r.arrow === a.arrow,
            onClick: () => {
              const x = clone(m)
              x.rels[i].arrow = a.arrow
              apply(x)
            },
          })),
        },
        { type: 'button', icon: 'left', title: t('nom.labelA', { name: r.a }), onClick: () => edit({ kind: 'la', id: target.id }) },
        { type: 'button', icon: 'right', title: t('nom.labelB', { name: r.b }), onClick: () => edit({ kind: 'lb', id: target.id }) },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () => {
            const x = clone(m)
            const y = x.rels[i]
            ;[y.a, y.b, y.la, y.lb] = [y.b, y.a, y.lb, y.la]
            apply(x)
          },
        },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: () => apply({ ...clone(m), rels: m.rels.filter((_, k) => k !== i) }) },
        { type: 'tag', text: `${r.a} ${r.arrow} ${r.b}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const names = sel.map((s) => s.id)
    return [
      {
        type: 'button',
        icon: 'link',
        title: t('sel.chain'),
        onClick: () => {
          let r = m
          for (let i = 0; i < names.length - 1; i++) r = addRel(r, names[i], names[i + 1])
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeNodes(m, names), select: [] }) },
    ]
  },
}

export const nomnomlDef: DiagramDef<NomModel> = {
  id: 'nomnoml',
  family: 'nomnoml',
  labelKey: 'type.nomnoml',
  engine: 'nomnoml',
  codeName: 'nomnoml',
  detect: (code) => {
    const first = code
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('//'))
    return !!first && (first.startsWith('[') || /^#\w+\s*:/.test(first))
  },
  parse: parseNomnoml,
  serialize: serializeNomnoml,
  render: (code, { dark }) => renderNomnoml(code, dark),
  adapter,
  stats: (m, t) => t('nom.stats', { n: m.nodes.length, r: m.rels.length }),
  addLabelKey: 'nom.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => {
    const cur = m?.directives.find((d) => /^#direction\s*:/.test(d))?.split(':')[1]?.trim() ?? 'down'
    const set = (dir: 'down' | 'right') => {
      if (!m) return
      const r = clone(m)
      r.directives = r.directives.filter((d) => !/^#direction\s*:/.test(d))
      if (dir === 'right') r.directives.unshift('#direction: right')
      apply(r)
    }
    return (
      <div className="seg" title={t('app.direction')}>
        <button className={cur === 'down' ? 'on' : ''} disabled={!m} onClick={() => set('down')}>
          ↓ TD
        </button>
        <button className={cur === 'right' ? 'on' : ''} disabled={!m} onClick={() => set('right')}>
          → LR
        </button>
      </div>
    )
  },
  templates: [
    {
      nameKey: 'template.nom.shop',
      code: {
        es: `#direction: right
[<abstract> Producto|nombre: string; precio: number|precioFinal(): number]
[Libro|isbn: string]
[Camiseta|talla: string]
[Carrito|añadir(p: Producto); total(): number]
[<actor> Cliente]
[Libro] -:> [Producto]
[Camiseta] -:> [Producto]
[Carrito] o-> 0..* [Producto]
[Cliente] -> [Carrito]
`,
        en: `#direction: right
[<abstract> Product|name: string; price: number|finalPrice(): number]
[Book|isbn: string]
[TShirt|size: string]
[Cart|add(p: Product); total(): number]
[<actor> Customer]
[Book] -:> [Product]
[TShirt] -:> [Product]
[Cart] o-> 0..* [Product]
[Customer] -> [Cart]
`,
      },
    },
    { nameKey: 'template.empty', code: { es: '[Clase]\n', en: '[Class]\n' } },
  ],
}
