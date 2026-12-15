import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine } from '../types'
import { colorItems, freshName, withFill } from '../common'
import { addHit, mark, nameFromId, sortByTrailing } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { DirectionControl } from '../../components/DirectionControl'
import { attrLine, CARDS, cardSymbol, parseAttr, parseER, serializeER, type Dir, type ERModel, type ERRel } from './model'

const clone = (m: ERModel): ERModel => structuredClone(m)

function index(svg: SVGSVGElement, m: ERModel) {
  const ids = new Set(m.entities.map((e) => e.id))
  svg.querySelectorAll('g.node').forEach((el) => {
    const name = nameFromId(el.id, 'entity')
    if (name && ids.has(name)) mark(el, 'entity', name)
  })
  const paths = sortByTrailing(Array.from(svg.querySelectorAll('path.relationshipLine')))
  if (paths.length !== m.relations.length) return
  const labels = Array.from(svg.querySelectorAll('g.edgeLabel .label[data-id]'))
  paths.forEach((p, k) => {
    mark(p, 'rel', String(k))
    addHit(p, 'rel', String(k))
    const lbl = labels.find((l) => l.getAttribute('data-id') === p.getAttribute('data-id'))
    if (lbl) mark(lbl.closest('g.edgeLabel'), 'rel', String(k))
  })
}

/** Nombre de entidad válido a partir de un texto (mayúsculas, sin espacios). */
const entityName = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .toUpperCase()

function newEntity(m: ERModel, t: TFunc): { model: ERModel; id: string } {
  const r = clone(m)
  const id = freshName(
    r.entities.map((e) => e.id),
    t('er.newName'),
  )
  r.entities.push({ id, attrs: [{ type: 'int', name: 'id', keys: ['PK'] }] })
  return { model: r, id }
}

function addRel(m: ERModel, a: string, b: string, t: TFunc): ERModel {
  const r = clone(m)
  r.relations.push({ a, b, cardA: 'one', cardB: 'zeroMany', identifying: true, label: t('er.newRel') })
  return r
}

function removeEntities(m: ERModel, ids: string[]): ERModel {
  const set = new Set(ids)
  const r = clone(m)
  r.entities = r.entities.filter((e) => !set.has(e.id))
  r.relations = r.relations.filter((x) => !set.has(x.a) && !set.has(x.b))
  for (const id of ids) delete r.styles[id]
  return r
}

function renameEntity(m: ERModel, id: string, name: string): ERModel {
  const ident = entityName(name)
  const r = clone(m)
  const e = r.entities.find((x) => x.id === id)
  if (!e || !ident) return m
  if (ident === id) return m
  if (r.entities.some((x) => x.id === ident)) return m
  e.id = ident
  for (const x of r.relations) {
    if (x.a === id) x.a = ident
    if (x.b === id) x.b = ident
  }
  if (r.styles[id]) {
    r.styles[ident] = r.styles[id]
    delete r.styles[id]
  }
  return r
}

const adapter: CanvasAdapter<ERModel> = {
  index,
  hintKey: 'er.hint',
  isEmpty: (m) => m.entities.length === 0,
  placement: (t) => (t.kind === 'rel' ? 'mid' : 'above'),
  anchor: (t) => (t.kind === 'attrs' ? { kind: 'entity', id: t.id } : t),
  selectable: (t) => t.kind === 'entity',
  connectable: (t) => t.kind === 'entity',

  getText(m, t) {
    const e = m.entities.find((x) => x.id === t.id)
    if (t.kind === 'entity') return e ? { value: e.id } : null
    if (t.kind === 'attrs') return e ? { value: e.attrs.map(attrLine).join('\n'), multiline: true, placeholder: 'int id PK\nstring name\nint customer_id FK' } : null
    if (t.kind === 'rel') return { value: m.relations[Number(t.id)]?.label ?? '' }
    return null
  },
  setText(m, t, v) {
    if (t.kind === 'entity') return renameEntity(m, t.id, v)
    const r = clone(m)
    if (t.kind === 'attrs') {
      const e = r.entities.find((x) => x.id === t.id)
      if (e)
        e.attrs = v
          .split('\n')
          .map((l) => parseAttr(l) ?? (l.trim() ? parseAttr(`string ${l.trim().replace(/\s+/g, '_')}`) : null))
          .filter((a): a is NonNullable<typeof a> => !!a)
      return r
    }
    const rel = r.relations[Number(t.id)]
    if (rel) rel.label = v.trim()
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'entity') return { model: addRel(m, from.id, to.id, t), edit: { kind: 'rel', id: String(m.relations.length) } }
    if (to) return null
    const n = newEntity(m, t)
    return { model: addRel(n.model, from.id, n.id, t), edit: { kind: 'entity', id: n.id } }
  },
  create(m, _inside, t) {
    const n = newEntity(m, t)
    return { model: n.model, edit: { kind: 'entity', id: n.id } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'entity') return null
    const n = newEntity(m, t)
    return { model: addRel(n.model, from.id, n.id, t), edit: { kind: 'entity', id: n.id }, select: [{ kind: 'entity', id: n.id }] }
  },
  remove: (m, ts) => removeEntities(
    m,
    ts.filter((x) => x.kind === 'entity').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit, selected }): ToolItem[] {
    if (target.kind === 'entity') {
      const e = m.entities.find((x) => x.id === target.id)
      if (!e) return []
      const ids = selected.length > 1 && selected.some((s) => s.id === e.id) ? selected.map((s) => s.id) : [e.id]
      return [
        { type: 'button', icon: 'edit', title: t('er.rename'), onClick: () => edit(target) },
        { type: 'button', icon: 'list', title: t('er.attributes'), onClick: () => edit({ kind: 'attrs', id: e.id }) },
        {
          type: 'menu',
          id: 'color',
          icon: 'palette',
          title: t('node.color'),
          layout: 'colors',
          items: colorItems(t, (col) => {
            const r = clone(m)
            for (const id of ids) {
              const css = withFill(r.styles[id], col)
              if (css) r.styles[id] = css
              else delete r.styles[id]
            }
            apply(r)
          }),
        },
        { type: 'connect', icon: 'link', title: t('er.connect') },
        {
          type: 'button',
          icon: 'plus',
          title: t('er.addRelated'),
          onClick: () => {
            const ch = adapter.addNext!(m, target, t)
            if (ch) apply(ch)
          },
        },
        { type: 'button', icon: 'trash', title: t('er.delete'), danger: true, onClick: () => apply(removeEntities(m, [e.id])) },
      ]
    }
    if (target.kind === 'rel') {
      const i = Number(target.id)
      const rel = m.relations[i]
      if (!rel) return []
      const set = (f: (x: ERRel) => void) => {
        const r = clone(m)
        f(r.relations[i])
        apply(r)
      }
      return [
        { type: 'button', icon: 'edit', title: t('edge.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'cardA',
          icon: 'left',
          title: t('er.cardOf', { name: rel.a }),
          items: CARDS.map((c) => ({ label: t(`er.card.${c}`), hint: cardSymbol(c, 'a'), active: rel.cardA === c, onClick: () => set((x) => (x.cardA = c)) })),
        },
        {
          type: 'menu',
          id: 'cardB',
          icon: 'right',
          title: t('er.cardOf', { name: rel.b }),
          items: CARDS.map((c) => ({ label: t(`er.card.${c}`), hint: cardSymbol(c, 'b'), active: rel.cardB === c, onClick: () => set((x) => (x.cardB = c)) })),
        },
        {
          type: 'button',
          icon: 'stroke',
          title: t(rel.identifying ? 'er.makeNonIdentifying' : 'er.makeIdentifying'),
          active: !rel.identifying,
          onClick: () => set((x) => (x.identifying = !x.identifying)),
        },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () =>
            set((x) => {
              ;[x.a, x.b] = [x.b, x.a]
              ;[x.cardA, x.cardB] = [x.cardB, x.cardA]
            }),
        },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: () => apply({ ...clone(m), relations: m.relations.filter((_, k) => k !== i) }) },
        { type: 'tag', text: `${rel.a} ${cardSymbol(rel.cardA, 'a')}${rel.identifying ? '--' : '..'}${cardSymbol(rel.cardB, 'b')} ${rel.b}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const ids = sel.map((s) => s.id)
    return [{ type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeEntities(m, ids), select: [] }) }]
  },
}

export const erDef: DiagramDef<ERModel> = {
  id: 'mermaid-er',
  family: 'Mermaid',
  labelKey: 'type.er',
  engine: 'mermaid',
  detect: (code) => /^erDiagram\b/.test(headerLine(code)),
  parse: parseER,
  serialize: serializeER,
  adapter,
  stats: (m, t) => t('er.stats', { e: m.entities.length, r: m.relations.length }),
  addLabelKey: 'er.add',
  add: (m, t): Change<ERModel> => {
    const n = newEntity(m, t)
    return { model: n.model, edit: { kind: 'entity', id: n.id } }
  },
  controls: (m, apply, t) => (
    <DirectionControl<Dir> value={m ? (m.direction ?? 'TD') : undefined} disabled={!m} title={t('app.direction')} onChange={(d) => m && apply({ ...clone(m), direction: d })} />
  ),
  templates: [
    {
      nameKey: 'template.er.shop',
      code: {
        es: `erDiagram
    CLIENTE {
        int id PK
        string nombre
        string email UK
    }
    PEDIDO {
        int id PK
        int cliente_id FK
        date fecha
    }
    PRODUCTO {
        int id PK
        string nombre
        decimal precio
    }
    LINEA_PEDIDO {
        int pedido_id PK,FK
        int producto_id PK,FK
        int cantidad
    }
    CLIENTE ||--o{ PEDIDO : realiza
    PEDIDO ||--|{ LINEA_PEDIDO : contiene
    PRODUCTO ||--o{ LINEA_PEDIDO : "aparece en"
`,
        en: `erDiagram
    CUSTOMER {
        int id PK
        string name
        string email UK
    }
    ORDER {
        int id PK
        int customer_id FK
        date created
    }
    PRODUCT {
        int id PK
        string name
        decimal price
    }
    ORDER_LINE {
        int order_id PK,FK
        int product_id PK,FK
        int quantity
    }
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ ORDER_LINE : contains
    PRODUCT ||--o{ ORDER_LINE : "appears in"
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'erDiagram\n', en: 'erDiagram\n' } },
  ],
}
