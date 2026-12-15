import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine } from '../types'
import { freshName } from '../common'
import { addHit, mark, nameFromId, sortByTrailing } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { DirectionControl } from '../../components/DirectionControl'
import { parseState, serializeState, START, STATE_TYPES, type Dir, type StateModel, type Transition } from './model'

const clone = (m: StateModel): StateModel => structuredClone(m)

// Los pseudoestados de inicio/fin se identifican como "<ámbito>|start" o "<ámbito>|end"
const pseudoId = (scope: string | undefined, which: 'start' | 'end') => `${scope ?? ''}|${which}`
const parsePseudo = (id: string) => {
  const [scope, which] = id.split('|')
  return { scope: scope || undefined, which: which as 'start' | 'end' }
}

function index(svg: SVGSVGElement, m: StateModel) {
  const ids = new Set(m.states.map((s) => s.id))
  svg.querySelectorAll('g.node').forEach((el) => {
    const name = nameFromId(el.id, 'state')
    if (!name) return
    const pm = name.match(/^(.*)_(start|end)$/)
    if (pm && !ids.has(name)) {
      const scope = pm[1] === 'root' ? undefined : pm[1]
      mark(el, 'pseudo', pseudoId(scope, pm[2] as 'start' | 'end'))
    } else if (ids.has(name)) mark(el, 'state', name)
  })
  svg.querySelectorAll('g.statediagram-cluster').forEach((el) => {
    const id = el.getAttribute('data-id') ?? nameFromId(el.id, 'state')
    if (id && ids.has(id)) mark(el, 'composite', id)
  })
  const paths = sortByTrailing(Array.from(svg.querySelectorAll('path.transition')))
  if (paths.length === m.transitions.length) {
    const labels = Array.from(svg.querySelectorAll('g.edgeLabel .label[data-id]'))
    paths.forEach((p, k) => {
      mark(p, 'transition', String(k))
      addHit(p, 'transition', String(k))
      const raw = p.getAttribute('data-id')
      const lbl = labels.find((l) => l.getAttribute('data-id') === raw)
      if (lbl) mark(lbl.closest('g.edgeLabel'), 'transition', String(k))
    })
  }
}

function newState(m: StateModel, t: TFunc, parent?: string): { model: StateModel; id: string } {
  const r = clone(m)
  const id = freshName(
    r.states.map((s) => s.id),
    'S',
  )
  r.states.push({ id, label: t('state.newState'), descs: [], type: 'normal', parent })
  return { model: r, id }
}

const scopeOf = (m: StateModel, id: string) => m.states.find((s) => s.id === id)?.parent

function addTransition(m: StateModel, from: string, to: string, scope?: string): StateModel {
  const r = clone(m)
  r.transitions.push({ from, to, label: '', scope })
  return r
}

function removeStates(m: StateModel, ids: string[]): StateModel {
  const r = clone(m)
  // Incluye los estados anidados en los compuestos eliminados
  const drop = new Set(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const s of r.states) if (s.parent && drop.has(s.parent) && !drop.has(s.id)) drop.add(s.id), (grew = true)
  }
  r.states = r.states.filter((s) => !drop.has(s.id))
  r.transitions = r.transitions.filter((t) => !drop.has(t.from) && !drop.has(t.to) && !(t.scope && drop.has(t.scope)))
  r.raw = r.raw.filter((x) => !(x.scope && drop.has(x.scope)))
  return r
}

/** Ámbito donde escribir una transición entre dos estados: el del origen si coincide, si no la raíz. */
function scopeFor(m: StateModel, from: string, to: string): string | undefined {
  const a = from === START ? undefined : scopeOf(m, from)
  const b = to === START ? undefined : scopeOf(m, to)
  if (from === START) return b
  if (to === START) return a
  return a === b ? a : undefined
}

const adapter: CanvasAdapter<StateModel> = {
  index,
  hintKey: 'state.hint',
  isEmpty: (m) => m.states.length === 0,
  placement: (t) => (t.kind === 'composite' ? 'top-left' : t.kind === 'transition' ? 'mid' : 'above'),
  selectable: (t) => t.kind === 'state',
  connectable: (t) => t.kind === 'state' || t.kind === 'composite' || (t.kind === 'pseudo' && t.id.endsWith('|start')),

  getText(m, t) {
    if (t.kind === 'state' || t.kind === 'composite') {
      const s = m.states.find((x) => x.id === t.id)
      return s && s.type === 'normal' ? { value: s.label ?? s.id } : null
    }
    if (t.kind === 'transition') return { value: m.transitions[Number(t.id)]?.label ?? '' }
    return null
  },
  setText(m, t, v) {
    const r = clone(m)
    if (t.kind === 'transition') {
      const tr = r.transitions[Number(t.id)]
      if (tr) tr.label = v.trim()
      return r
    }
    const s = r.states.find((x) => x.id === t.id)
    if (s) s.label = v.trim() && v.trim() !== s.id ? v.trim() : undefined
    return r
  },

  connect(m, from, to, t) {
    const src = from.kind === 'pseudo' ? START : from.id
    const fromScope = from.kind === 'pseudo' ? parsePseudo(from.id).scope : scopeOf(m, from.id)
    if (to?.kind === 'state' || to?.kind === 'composite') {
      if (to.id === src) return { model: addTransition(m, src, to.id, fromScope) }
      return { model: addTransition(m, src, to.id, scopeFor(m, src, to.id)) }
    }
    if (to?.kind === 'pseudo') {
      const p = parsePseudo(to.id)
      if (p.which !== 'end' || src === START) return null
      return { model: addTransition(m, src, START, p.scope) }
    }
    if (to) return null
    const n = newState(m, t, fromScope)
    return { model: addTransition(n.model, src, n.id, fromScope), edit: { kind: 'state', id: n.id } }
  },
  create(m, inside, t) {
    const parent = inside?.kind === 'composite' ? inside.id : undefined
    const n = newState(m, t, parent)
    return { model: n.model, edit: { kind: 'state', id: n.id } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'state') return null
    const scope = scopeOf(m, from.id)
    const n = newState(m, t, scope)
    return { model: addTransition(n.model, from.id, n.id, scope), edit: { kind: 'state', id: n.id }, select: [{ kind: 'state', id: n.id }] }
  },
  remove: (m, ts) => removeStates(
    m,
    ts.filter((x) => x.kind === 'state').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'state' || target.kind === 'composite') {
      const s = m.states.find((x) => x.id === target.id)
      if (!s) return []
      const scope = s.parent
      const hasStart = m.transitions.some((x) => x.from === START && x.to === s.id)
      const hasEnd = m.transitions.some((x) => x.to === START && x.from === s.id)
      const items: ToolItem[] = []
      if (s.type === 'normal') items.push({ type: 'button', icon: 'edit', title: t('state.rename'), onClick: () => edit(target) })
      if (target.kind === 'state')
        items.push({
          type: 'menu',
          id: 'stype',
          icon: 'shape',
          title: t('state.type'),
          items: STATE_TYPES.map((ty) => ({
            label: t(`state.type.${ty}`),
            active: s.type === ty,
            onClick: () => {
              const r = clone(m)
              const x = r.states.find((y) => y.id === s.id)!
              x.type = ty
              if (ty !== 'normal') x.label = undefined
              apply(r)
            },
          })),
        })
      items.push({ type: 'connect', icon: 'link', title: t('state.connect') })
      items.push({
        type: 'button',
        icon: 'plus',
        title: t('state.addNext'),
        onClick: () => {
          const c = adapter.addNext!(m, { kind: 'state', id: s.id }, t)
          if (c) apply(c)
        },
      })
      items.push({
        type: 'button',
        icon: 'start',
        title: t('state.fromStart'),
        active: hasStart,
        onClick: () =>
          apply(hasStart ? { ...clone(m), transitions: m.transitions.filter((x) => !(x.from === START && x.to === s.id)) } : addTransition(m, START, s.id, scope)),
      })
      items.push({
        type: 'button',
        icon: 'stop',
        title: t('state.toEnd'),
        active: hasEnd,
        onClick: () =>
          apply(hasEnd ? { ...clone(m), transitions: m.transitions.filter((x) => !(x.to === START && x.from === s.id)) } : addTransition(m, s.id, START, scope)),
      })
      items.push({
        type: 'button',
        icon: 'group',
        title: t('state.addInside'),
        onClick: () => {
          const n = newState(m, t, s.id)
          const r = n.model
          r.states.find((x) => x.id === s.id)!.composite = true
          r.transitions.push({ from: START, to: n.id, label: '', scope: s.id })
          apply({ model: r, edit: { kind: 'state', id: n.id } })
        },
      })
      items.push({ type: 'button', icon: 'trash', title: t('state.delete'), danger: true, onClick: () => apply(removeStates(m, [s.id])) })
      items.push({ type: 'tag', text: s.id })
      return items
    }
    if (target.kind === 'transition') {
      const i = Number(target.id)
      const tr = m.transitions[i]
      if (!tr) return []
      const set = (f: (x: Transition) => void) => {
        const r = clone(m)
        f(r.transitions[i])
        apply(r)
      }
      return [
        { type: 'button', icon: 'edit', title: t('state.editTransition'), onClick: () => edit(target) },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () => set((x) => ([x.from, x.to] = [x.to, x.from])),
        },
        {
          type: 'button',
          icon: 'trash',
          title: t('edge.delete'),
          danger: true,
          onClick: () => apply({ ...clone(m), transitions: m.transitions.filter((_, k) => k !== i) }),
        },
        { type: 'tag', text: `${tr.from} → ${tr.to}` },
      ]
    }
    if (target.kind === 'pseudo') {
      const p = parsePseudo(target.id)
      return [
        { type: 'connect', icon: 'link', title: t('state.connect') },
        {
          type: 'button',
          icon: 'trash',
          title: t('state.deletePseudo'),
          danger: true,
          onClick: () =>
            apply({
              ...clone(m),
              transitions: m.transitions.filter((x) => !(x.scope === p.scope && (p.which === 'start' ? x.from === START : x.to === START))),
            }),
        },
        { type: 'tag', text: t(p.which === 'start' ? 'state.start' : 'state.end') },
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
          for (let i = 0; i < ids.length - 1; i++) r = addTransition(r, ids[i], ids[i + 1], scopeFor(r, ids[i], ids[i + 1]))
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeStates(m, ids), select: [] }) },
    ]
  },
}

export const stateDef: DiagramDef<StateModel> = {
  id: 'mermaid-state',
  family: 'Mermaid',
  labelKey: 'type.state',
  engine: 'mermaid',
  detect: (code) => /^stateDiagram(-v2)?\b/.test(headerLine(code)),
  parse: parseState,
  serialize: serializeState,
  adapter,
  stats: (m, t) => t('state.stats', { s: m.states.length, t: m.transitions.length }),
  addLabelKey: 'state.add',
  add: (m, t): Change<StateModel> => {
    const n = newState(m, t)
    return { model: n.model, edit: { kind: 'state', id: n.id } }
  },
  controls: (m, apply, t) => (
    <DirectionControl<Dir> value={m ? (m.direction ?? 'TD') : undefined} disabled={!m} title={t('app.direction')} onChange={(d) => m && apply({ ...clone(m), direction: d })} />
  ),
  templates: [
    {
      nameKey: 'template.state.order',
      code: {
        es: `stateDiagram-v2
    state "Pendiente" as Pendiente
    state "Pagado" as Pagado
    state "Enviado" as Enviado
    state "Cancelado" as Cancelado
    state revision <<choice>>
    state Preparacion {
        [*] --> Empaquetar
        Empaquetar --> Etiquetar
        Etiquetar --> [*]
    }
    [*] --> Pendiente
    Pendiente --> revision : pagar
    revision --> Pagado : pago aceptado
    revision --> Cancelado : pago rechazado
    Pagado --> Preparacion
    Preparacion --> Enviado
    Enviado --> [*]
    Cancelado --> [*]
`,
        en: `stateDiagram-v2
    state "Pending" as Pending
    state "Paid" as Paid
    state "Shipped" as Shipped
    state "Cancelled" as Cancelled
    state review <<choice>>
    state Preparation {
        [*] --> Pack
        Pack --> Label
        Label --> [*]
    }
    [*] --> Pending
    Pending --> review : pay
    review --> Paid : payment accepted
    review --> Cancelled : payment rejected
    Paid --> Preparation
    Preparation --> Shipped
    Shipped --> [*]
    Cancelled --> [*]
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'stateDiagram-v2\n', en: 'stateDiagram-v2\n' } },
  ],
}
