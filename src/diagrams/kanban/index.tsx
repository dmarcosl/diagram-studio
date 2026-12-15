// Tablero kanban: columnas con tarjetas (definido por indentación).
import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { freshName, indentOf, moveItem } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'
import type { TFunc } from '../../i18n'

interface Card {
  id: string
  label: string
  /** Metadatos @{ ... } en bruto (assigned, ticket, priority) */
  meta: Record<string, string>
}
interface Column {
  id: string
  label: string
  cards: Card[]
}
export interface KanbanModel {
  preamble: string[]
  columns: Column[]
}

const PRIORITIES = ['Very High', 'High', 'Low', 'Very Low']

function parseItem(s: string): { id: string; label: string; meta: Record<string, string> } {
  let rest = s
  const meta: Record<string, string> = {}
  const mm = rest.match(/@\{(.*)\}\s*$/)
  if (mm) {
    rest = rest.slice(0, mm.index).trim()
    const re = /(\w+)\s*:\s*(?:'([^']*)'|"([^"]*)"|([^,}]+))/g
    let r: RegExpExecArray | null
    while ((r = re.exec(mm[1]))) meta[r[1]] = (r[2] ?? r[3] ?? r[4]).trim()
  }
  const r = rest.match(/^([\w-]+)\[(.*)\]$/)
  if (r) return { id: r[1], label: r[2], meta }
  return { id: rest.replace(/\W+/g, '_'), label: rest, meta }
}

export function parseKanban(code: string): KanbanModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^kanban\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('kanbanHeader', start + 1)
  const m: KanbanModel = { preamble, columns: [] }
  let colIndent = -1
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s || s.startsWith('%%')) continue
    const ind = indentOf(lines[i])
    if (colIndent < 0 || ind <= colIndent) {
      colIndent = ind
      const it = parseItem(s)
      m.columns.push({ id: it.id, label: it.label, cards: [] })
    } else m.columns[m.columns.length - 1].cards.push(parseItem(s))
  }
  return m
}

const fmtMeta = (meta: Record<string, string>) => {
  const e = Object.entries(meta)
  return e.length ? `@{ ${e.map(([k, v]) => `${k}: '${v.replace(/'/g, '’')}'`).join(', ')} }` : ''
}

export function serializeKanban(m: KanbanModel): string {
  const out = [...m.preamble, 'kanban']
  for (const c of m.columns) {
    out.push(`    ${c.id}[${c.label}]`)
    for (const k of c.cards) out.push(`        ${k.id}[${k.label}]${fmtMeta(k.meta)}`)
  }
  return out.join('\n') + '\n'
}

const clone = (m: KanbanModel): KanbanModel => structuredClone(m)
const cid = (ci: number, ki: number) => `${ci}:${ki}`
const pos = (id: string) => id.split(':').map(Number) as [number, number]
const allIds = (m: KanbanModel) => m.columns.flatMap((c) => [c.id, ...c.cards.map((k) => k.id)])

function index(svg: SVGSVGElement, m: KanbanModel) {
  const cols = Array.from(svg.querySelectorAll('g.cluster'))
  if (cols.length === m.columns.length) cols.forEach((g, i) => mark(g, 'column', String(i)))
  const ids = m.columns.flatMap((c, ci) => c.cards.map((_, ki) => cid(ci, ki)))
  const cards = Array.from(svg.querySelectorAll('g.items > g.node, g.node'))
  const uniq = Array.from(new Set(cards))
  if (uniq.length === ids.length) uniq.forEach((g, k) => mark(g, 'card', ids[k]))
}

function addCard(m: KanbanModel, ci: number, at: number, t: TFunc): Change<KanbanModel> {
  const r = clone(m)
  const col = r.columns[ci]
  if (!col) return { model: m }
  col.cards.splice(at, 0, { id: freshName(allIds(r), 't'), label: t('kanban.newCard'), meta: {} })
  const id = cid(ci, at)
  return { model: r, edit: { kind: 'card', id }, select: [{ kind: 'card', id }] }
}

function addColumn(m: KanbanModel, t: TFunc): Change<KanbanModel> {
  const r = clone(m)
  r.columns.push({ id: freshName(allIds(r), 'col'), label: t('kanban.newColumn'), cards: [] })
  return { model: r, edit: { kind: 'column', id: String(r.columns.length - 1) } }
}

function moveCard(m: KanbanModel, from: string, toCol: number, at?: number): Change<KanbanModel> {
  const [ci, ki] = pos(from)
  const r = clone(m)
  const [card] = r.columns[ci].cards.splice(ki, 1)
  const dest = r.columns[toCol].cards
  const idx = Math.min(at ?? dest.length, dest.length)
  dest.splice(idx, 0, card)
  return { model: r, select: [{ kind: 'card', id: cid(toCol, idx) }] }
}

const adapter: CanvasAdapter<KanbanModel> = {
  index,
  hintKey: 'kanban.hint',
  isEmpty: (m) => m.columns.length === 0,
  emptyHintKey: 'kanban.empty',
  placement: (t) => (t.kind === 'column' ? 'top-left' : 'above'),
  selectable: (t) => t.kind === 'card',
  connectable: (t) => t.kind === 'card',

  getText(m, t) {
    if (t.kind === 'column') return { value: m.columns[Number(t.id)]?.label ?? '' }
    if (t.kind === 'assigned') {
      const [ci, ki] = pos(t.id)
      return { value: m.columns[ci]?.cards[ki]?.meta.assigned ?? '', placeholder: t.id && 'Ana' }
    }
    const [ci, ki] = pos(t.id)
    const k = m.columns[ci]?.cards[ki]
    return k ? { value: k.label } : null
  },
  setText(m, t, v) {
    const r = clone(m)
    const val = v.replace(/[[\]]/g, '').trim()
    if (t.kind === 'column') {
      if (val) r.columns[Number(t.id)].label = val
      return r
    }
    const [ci, ki] = pos(t.id)
    const k = r.columns[ci]?.cards[ki]
    if (!k) return m
    if (t.kind === 'assigned') {
      if (val) k.meta.assigned = val
      else delete k.meta.assigned
    } else if (val) k.label = val
    return r
  },
  anchor: (t) => (t.kind === 'assigned' ? { kind: 'card', id: t.id } : t),
  // Arrastrar una tarjeta a otra columna (o junto a otra tarjeta) la mueve
  connect(m, from, to) {
    if (to?.kind === 'column') return moveCard(m, from.id, Number(to.id))
    if (to?.kind === 'card' && to.id !== from.id) {
      const [tc, tk] = pos(to.id)
      const [fc, fk] = pos(from.id)
      return moveCard(m, from.id, tc, fc === tc && fk < tk ? tk : tk + 1)
    }
    return null
  },
  create(m, inside, t) {
    if (inside?.kind === 'column') return addCard(m, Number(inside.id), m.columns[Number(inside.id)].cards.length, t)
    return addColumn(m, t)
  },
  addNext(m, from, t) {
    if (from.kind !== 'card') return null
    const [ci, ki] = pos(from.id)
    return addCard(m, ci, ki + 1, t)
  },
  remove(m, ts) {
    const r = clone(m)
    const cards = ts.filter((x) => x.kind === 'card').map((x) => pos(x.id))
    const gone = cards.map(([ci, ki]) => r.columns[ci]?.cards[ki])
    for (const c of r.columns) c.cards = c.cards.filter((k) => !gone.includes(k))
    const cols = new Set(ts.filter((x) => x.kind === 'column').map((x) => Number(x.id)))
    r.columns = r.columns.filter((_, i) => !cols.has(i))
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'card') {
      const [ci, ki] = pos(target.id)
      const k = m.columns[ci]?.cards[ki]
      if (!k) return []
      const mv = (d: number) => {
        const r = clone(m)
        const j = moveItem(r.columns[ci].cards, ki, d)
        apply({ model: r, select: [{ kind: 'card', id: cid(ci, j) }] })
      }
      return [
        { type: 'button', icon: 'edit', title: t('kanban.rename'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'col',
          icon: 'column',
          title: t('kanban.moveTo'),
          items: m.columns.map((c, i) => ({ label: c.label, active: i === ci, onClick: () => i !== ci && apply(moveCard(m, target.id, i)) })),
        },
        {
          type: 'menu',
          id: 'prio',
          icon: 'star',
          title: t('kanban.priority'),
          items: [undefined, ...PRIORITIES].map((p) => ({
            label: p ? t(`kanban.prio.${p.replace(' ', '')}`) : t('kanban.prio.none'),
            active: k.meta.priority === p,
            onClick: () => {
              const r = clone(m)
              const x = r.columns[ci].cards[ki]
              if (p) x.meta.priority = p
              else delete x.meta.priority
              apply(r)
            },
          })),
        },
        { type: 'button', icon: 'user', title: t('kanban.assigned'), onClick: () => edit({ kind: 'assigned', id: target.id }) },
        { type: 'connect', icon: 'link', title: t('kanban.drag') },
        { type: 'button', icon: 'up', title: t('seq.moveUp'), onClick: () => mv(-1) },
        { type: 'button', icon: 'down', title: t('seq.moveDown'), onClick: () => mv(1) },
        {
          type: 'button',
          icon: 'plus',
          title: t('kanban.addCard'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
      ]
    }
    if (target.kind === 'column') {
      const ci = Number(target.id)
      const mv = (d: number) => {
        const r = clone(m)
        moveItem(r.columns, ci, d)
        apply(r)
      }
      return [
        { type: 'button', icon: 'edit', title: t('kanban.renameColumn'), onClick: () => edit(target) },
        { type: 'button', icon: 'plus', title: t('kanban.addCard'), onClick: () => apply(addCard(m, ci, m.columns[ci].cards.length, t)) },
        { type: 'button', icon: 'left', title: t('seq.moveLeft'), onClick: () => mv(-1) },
        { type: 'button', icon: 'right', title: t('seq.moveRight'), onClick: () => mv(1) },
        { type: 'button', icon: 'trash', title: t('kanban.deleteColumn'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    return [
      ...m.columns.map(
        (c, i): ToolItem => ({
          type: 'button',
          icon: 'column',
          title: `→ ${c.label}`,
          onClick: () => {
            // Mueve todas las tarjetas seleccionadas a la columna i
            let r = m
            const cards = sel.map((s) => pos(s.id)).map(([ci, ki]) => m.columns[ci].cards[ki])
            for (const card of cards) {
              const ci = r.columns.findIndex((col) => col.cards.some((k) => k.id === card.id))
              const ki = r.columns[ci].cards.findIndex((k) => k.id === card.id)
              if (ci !== i) r = moveCard(r, cid(ci, ki), i).model
            }
            apply({ model: r, select: [] })
          },
        }),
      ),
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: adapter.remove!(m, sel), select: [] }) },
    ]
  },
}

export const kanbanDef: DiagramDef<KanbanModel> = {
  id: 'mermaid-kanban',
  family: 'Mermaid',
  labelKey: 'type.kanban',
  engine: 'mermaid',
  detect: (code) => /^kanban\b/.test(headerLine(code)),
  parse: parseKanban,
  serialize: serializeKanban,
  adapter,
  stats: (m, t) => t('kanban.stats', { c: m.columns.length, k: m.columns.reduce((n, c) => n + c.cards.length, 0) }),
  addLabelKey: 'kanban.addColumn',
  add: (m, t) => addColumn(m, t),
  templates: [
    {
      nameKey: 'template.kanban.sprint',
      code: {
        es: `kanban
    pendiente[Pendiente]
        t1[Diseñar la portada]@{ priority: 'High' }
        t2[Revisar textos]
    curso[En curso]
        t3[Formulario de contacto]@{ assigned: 'Ana' }
    revision[En revisión]
        t4[Página de precios]@{ priority: 'Low' }
    hecho[Hecho]
        t5[Configurar dominio]
`,
        en: `kanban
    todo[To do]
        t1[Design the homepage]@{ priority: 'High' }
        t2[Review copy]
    doing[In progress]
        t3[Contact form]@{ assigned: 'Ana' }
    review[In review]
        t4[Pricing page]@{ priority: 'Low' }
    done[Done]
        t5[Set up domain]
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'kanban\n    col1[Pendiente]\n', en: 'kanban\n    col1[To do]\n' } },
  ],
}
