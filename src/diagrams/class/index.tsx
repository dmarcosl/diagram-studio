import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine } from '../types'
import { colorItems, freshName, toIdent, withFill } from '../common'
import { addHit, mark, nameFromId, sortByTrailing } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { DirectionControl } from '../../components/DirectionControl'
import { parseClass, relTypeOf, REL_TYPES, serializeClass, type ClassModel, type Dir, type Relation } from './model'

const clone = (m: ClassModel): ClassModel => structuredClone(m)
const ANNOTATIONS = ['interface', 'abstract', 'enumeration', 'service']
const CARDS = ['', '1', '0..1', '1..*', '*', 'many']

function index(svg: SVGSVGElement, m: ClassModel) {
  const ids = new Set(m.classes.map((c) => c.id))
  svg.querySelectorAll('g.node').forEach((el) => {
    const name = nameFromId(el.id, 'classId')
    if (name && ids.has(name)) mark(el, 'class', name)
  })
  const paths = sortByTrailing(Array.from(svg.querySelectorAll('path.relation')))
  if (paths.length !== m.relations.length) return
  const labels = Array.from(svg.querySelectorAll('g.edgeLabel .label[data-id]'))
  paths.forEach((p, k) => {
    mark(p, 'rel', String(k))
    addHit(p, 'rel', String(k))
    const lbl = labels.find((l) => l.getAttribute('data-id') === p.getAttribute('data-id'))
    if (lbl) mark(lbl.closest('g.edgeLabel'), 'rel', String(k))
  })
}

function newClass(m: ClassModel, t: TFunc): { model: ClassModel; id: string } {
  const r = clone(m)
  const id = freshName(
    r.classes.map((c) => c.id),
    t('class.newName'),
  )
  r.classes.push({ id, members: [] })
  return { model: r, id }
}

function addRel(m: ClassModel, a: string, b: string): ClassModel {
  const r = clone(m)
  r.relations.push({ a, b, headA: '', line: '--', headB: '>', label: '' })
  return r
}

function removeClasses(m: ClassModel, ids: string[]): ClassModel {
  const set = new Set(ids)
  const r = clone(m)
  r.classes = r.classes.filter((c) => !set.has(c.id))
  r.relations = r.relations.filter((x) => !set.has(x.a) && !set.has(x.b))
  for (const id of ids) delete r.styles[id]
  return r
}

/** Renombra una clase (cambia su id en todas las relaciones). */
function renameClass(m: ClassModel, id: string, name: string): ClassModel {
  const r = clone(m)
  const c = r.classes.find((x) => x.id === id)
  if (!c) return m
  const ident = toIdent(name, id)
  if (ident === name && !r.classes.some((x) => x.id === ident && x !== c)) {
    c.id = ident
    c.label = undefined
    for (const x of r.relations) {
      if (x.a === id) x.a = ident
      if (x.b === id) x.b = ident
    }
    if (r.styles[id]) {
      r.styles[ident] = r.styles[id]
      delete r.styles[id]
    }
  } else c.label = name // nombre con espacios o símbolos: se usa como etiqueta
  return r
}

const adapter: CanvasAdapter<ClassModel> = {
  index,
  hintKey: 'class.hint',
  isEmpty: (m) => m.classes.length === 0,
  placement: (t) => (t.kind === 'rel' ? 'mid' : 'above'),
  anchor: (t) => (t.kind === 'members' ? { kind: 'class', id: t.id } : t),
  selectable: (t) => t.kind === 'class',
  connectable: (t) => t.kind === 'class',

  getText(m, t) {
    if (t.kind === 'class') {
      const c = m.classes.find((x) => x.id === t.id)
      return c ? { value: c.label ?? c.id } : null
    }
    if (t.kind === 'members') {
      const c = m.classes.find((x) => x.id === t.id)
      return c ? { value: c.members.join('\n'), multiline: true, placeholder: '+String name\n+getName() String' } : null
    }
    if (t.kind === 'rel') return { value: m.relations[Number(t.id)]?.label ?? '' }
    return null
  },
  setText(m, t, v) {
    if (t.kind === 'class') return v.trim() ? renameClass(m, t.id, v.trim()) : m
    const r = clone(m)
    if (t.kind === 'members') {
      const c = r.classes.find((x) => x.id === t.id)
      if (c)
        c.members = v
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean)
      return r
    }
    const rel = r.relations[Number(t.id)]
    if (rel) rel.label = v.trim()
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'class') return { model: addRel(m, from.id, to.id) }
    if (to) return null
    const n = newClass(m, t)
    return { model: addRel(n.model, from.id, n.id), edit: { kind: 'class', id: n.id } }
  },
  create(m, _inside, t) {
    const n = newClass(m, t)
    return { model: n.model, edit: { kind: 'class', id: n.id } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'class') return null
    const n = newClass(m, t)
    return { model: addRel(n.model, from.id, n.id), edit: { kind: 'class', id: n.id }, select: [{ kind: 'class', id: n.id }] }
  },
  remove: (m, ts) => removeClasses(
    m,
    ts.filter((x) => x.kind === 'class').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit, selected }): ToolItem[] {
    if (target.kind === 'class') {
      const c = m.classes.find((x) => x.id === target.id)
      if (!c) return []
      const ids = selected.length > 1 && selected.some((s) => s.id === c.id) ? selected.map((s) => s.id) : [c.id]
      return [
        { type: 'button', icon: 'edit', title: t('class.rename'), onClick: () => edit(target) },
        // La edición de miembros se ancla al nodo de la clase
        { type: 'button', icon: 'list', title: t('class.members'), onClick: () => edit({ kind: 'members', id: c.id }) },
        {
          type: 'menu',
          id: 'annot',
          icon: 'tag',
          title: t('class.annotation'),
          items: [
            { label: t('class.annotation.none'), active: !c.annotation, onClick: () => apply(setAnnotation(m, c.id, undefined)) },
            ...ANNOTATIONS.map((a) => ({ label: `«${a}»`, active: c.annotation === a, onClick: () => apply(setAnnotation(m, c.id, a)) })),
          ],
        },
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
        { type: 'connect', icon: 'link', title: t('class.connect') },
        {
          type: 'button',
          icon: 'plus',
          title: t('class.addRelated'),
          onClick: () => {
            const ch = adapter.addNext!(m, target, t)
            if (ch) apply(ch)
          },
        },
        { type: 'button', icon: 'trash', title: t('class.delete'), danger: true, onClick: () => apply(removeClasses(m, [c.id])) },
      ]
    }
    if (target.kind === 'rel') {
      const i = Number(target.id)
      const rel = m.relations[i]
      if (!rel) return []
      const set = (f: (x: Relation) => void) => {
        const r = clone(m)
        f(r.relations[i])
        apply(r)
      }
      const current = relTypeOf(rel)
      return [
        { type: 'button', icon: 'edit', title: t('edge.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'rtype',
          icon: 'arrow',
          title: t('class.relType'),
          layout: 'grid',
          items: REL_TYPES.map((rt) => ({
            label: t(`class.rel.${rt.id}`),
            hint: `${rt.headA}${rt.line}${rt.headB}`,
            active: current === rt.id,
            onClick: () => set((x) => Object.assign(x, { headA: rt.headA, line: rt.line, headB: rt.headB })),
          })),
        },
        {
          type: 'menu',
          id: 'cardA',
          icon: 'left',
          title: t('class.cardA', { name: rel.a }),
          items: CARDS.map((cd) => ({ label: cd || t('class.card.none'), active: (rel.cardA ?? '') === cd, onClick: () => set((x) => (x.cardA = cd || undefined)) })),
        },
        {
          type: 'menu',
          id: 'cardB',
          icon: 'right',
          title: t('class.cardB', { name: rel.b }),
          items: CARDS.map((cd) => ({ label: cd || t('class.card.none'), active: (rel.cardB ?? '') === cd, onClick: () => set((x) => (x.cardB = cd || undefined)) })),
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
        { type: 'tag', text: `${rel.a} → ${rel.b}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const ids = sel.map((s) => s.id)
    return [
      {
        type: 'button',
        icon: 'link',
        title: t('sel.chain'),
        onClick: () => {
          let r = m
          for (let i = 0; i < ids.length - 1; i++) r = addRel(r, ids[i], ids[i + 1])
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeClasses(m, ids), select: [] }) },
    ]
  },
}

function setAnnotation(m: ClassModel, id: string, a: string | undefined): ClassModel {
  const r = clone(m)
  const c = r.classes.find((x) => x.id === id)
  if (c) c.annotation = a
  return r
}

export const classDef: DiagramDef<ClassModel> = {
  id: 'mermaid-class',
  family: 'Mermaid',
  labelKey: 'type.class',
  engine: 'mermaid',
  detect: (code) => /^classDiagram(-v2)?\b/.test(headerLine(code)),
  parse: parseClass,
  serialize: serializeClass,
  adapter,
  stats: (m, t) => t('class.stats', { c: m.classes.length, r: m.relations.length }),
  addLabelKey: 'class.add',
  add: (m, t): Change<ClassModel> => {
    const n = newClass(m, t)
    return { model: n.model, edit: { kind: 'class', id: n.id } }
  },
  controls: (m, apply, t) => (
    <DirectionControl<Dir> value={m ? (m.direction ?? 'TD') : undefined} disabled={!m} title={t('app.direction')} onChange={(d) => m && apply({ ...clone(m), direction: d })} />
  ),
  templates: [
    {
      nameKey: 'template.class.animals',
      code: {
        es: `classDiagram
    class Animal {
        <<abstract>>
        +String nombre
        +int edad
        +comer() void
    }
    class Perro {
        +ladrar() void
    }
    class Gato {
        +maullar() void
    }
    class Propietario {
        +String nombre
    }
    class Collar
    Animal <|-- Perro
    Animal <|-- Gato
    Propietario "1" --> "*" Animal : tiene
    Perro *-- Collar
`,
        en: `classDiagram
    class Animal {
        <<abstract>>
        +String name
        +int age
        +eat() void
    }
    class Dog {
        +bark() void
    }
    class Cat {
        +meow() void
    }
    class Owner {
        +String name
    }
    class Collar
    Animal <|-- Dog
    Animal <|-- Cat
    Owner "1" --> "*" Animal : owns
    Dog *-- Collar
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'classDiagram\n', en: 'classDiagram\n' } },
  ],
}
