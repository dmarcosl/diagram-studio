import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine } from '../types'
import { freshName, moveItem } from '../common'
import { mark } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { flatTasks, parseGantt, parseTaskMeta, serializeGantt, TAGS, type GanttModel, type GanttTask, type Tag } from './model'

const clone = (m: GanttModel): GanttModel => structuredClone(m)
const tid = (si: number, ti: number) => `${si}:${ti}`
const pos = (id: string) => id.split(':').map(Number) as [number, number]
const taskAt = (m: GanttModel, id: string) => {
  const [si, ti] = pos(id)
  return m.sections[si]?.tasks[ti]
}

function index(svg: SVGSVGElement, m: GanttModel) {
  const flat = flatTasks(m)
  const rects = Array.from(svg.querySelectorAll('rect.task'))
  if (rects.length === flat.length)
    rects.forEach((r, k) => {
      const id = tid(flat[k].si, flat[k].ti)
      mark(r, 'task', id)
      if (r.id) mark(svg.getElementById(`${r.id}-text`), 'task', id)
    })
  const named = m.sections.map((s, i) => (s.name !== undefined ? i : -1)).filter((i) => i >= 0)
  const titles = Array.from(svg.querySelectorAll('text.sectionTitle'))
  if (titles.length === named.length) titles.forEach((t, k) => mark(t, 'section', String(named[k])))
}

/** Asegura que una tarea tenga id (y por tanto fecha de inicio), para poder referenciarla con "after". */
function ensureId(m: GanttModel, id: string): string {
  const flat = flatTasks(m)
  const k = flat.findIndex((x) => tid(x.si, x.ti) === id)
  const task = flat[k]?.t
  if (!task) return ''
  if (task.id && task.start) return task.id
  if (!task.start) {
    // Una tarea sin inicio empieza al terminar la anterior: se hace explícito
    const prev = k > 0 ? ensureId(m, tid(flat[k - 1].si, flat[k - 1].ti)) : ''
    task.start = prev ? `after ${prev}` : new Date().toISOString().slice(0, 10)
  }
  task.id ||= freshName(
    flat.map((x) => x.t.id ?? ''),
    't',
  )
  return task.id
}

function newTask(t: TFunc): GanttTask {
  return { name: t('gantt.newTask'), tags: [], end: '3d' }
}

function insertTask(m: GanttModel, si: number, at: number, t: TFunc): Change<GanttModel> {
  const r = clone(m)
  if (!r.sections.length) r.sections.push({ name: t('gantt.newSection'), tasks: [] })
  const sec = r.sections[Math.min(si, r.sections.length - 1)]
  const idx = Math.min(at, sec.tasks.length)
  sec.tasks.splice(idx, 0, newTask(t))
  const id = tid(r.sections.indexOf(sec), idx)
  return { model: r, edit: { kind: 'task', id }, select: [{ kind: 'task', id }] }
}

function removeTasks(m: GanttModel, ids: string[]): GanttModel {
  const r = clone(m)
  const gone = ids.map((id) => taskAt(r, id)).filter(Boolean) as GanttTask[]
  // Las tareas que dependían de una eliminada heredan su inicio
  for (const g of gone)
    if (g.id)
      for (const { t } of flatTasks(r))
        if (t.start === `after ${g.id}`) {
          if (g.start) t.start = g.start
          else {
            delete t.start
            delete t.id
          }
        }
  for (const s of r.sections) s.tasks = s.tasks.filter((x) => !gone.includes(x))
  return r
}

/** Suma n unidades a una duración como "3d" o "2w". */
function bump(end: string, n: number): string | null {
  const r = end.match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d|w|M|y)$/)
  if (!r) return null
  return `${Math.max(Number(r[1]) + n, 0)}${r[2]}`
}

const adapter: CanvasAdapter<GanttModel> = {
  index,
  hintKey: 'gantt.hint',
  emptyHintKey: 'gantt.empty',
  isEmpty: (m) => flatTasks(m).length === 0,
  placement: () => 'above',
  anchor: (t) => (t.kind === 'timing' ? { kind: 'task', id: t.id } : t),
  selectable: (t) => t.kind === 'task',
  connectable: (t) => t.kind === 'task',

  getText(m, t) {
    if (t.kind === 'task') return { value: taskAt(m, t.id)?.name ?? '' }
    if (t.kind === 'timing') {
      const x = taskAt(m, t.id)
      return x ? { value: x.start ? `${x.start}, ${x.end}` : x.end, placeholder: '2026-01-10, 5d · after t1, 1w · 3d' } : null
    }
    if (t.kind === 'section') return { value: m.sections[Number(t.id)]?.name ?? '' }
    return null
  },
  setText(m, t, v) {
    const r = clone(m)
    if (t.kind === 'section') {
      const s = r.sections[Number(t.id)]
      if (s && v.trim()) s.name = v.trim()
      return r
    }
    const x = taskAt(r, t.id)
    if (!x) return m
    if (t.kind === 'task') x.name = v.trim().replace(/:/g, ' ') || x.name
    else {
      const p = parseTaskMeta(v)
      x.end = p.end
      if (p.start) x.start = p.start
      else {
        delete x.start
        delete x.id
      }
    }
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'task' && to.id !== from.id) {
      const r = clone(m)
      const id = ensureId(r, from.id)
      const target = taskAt(r, to.id)!
      target.start = `after ${id}`
      target.id ||= freshName(
        flatTasks(r).map((x) => x.t.id ?? ''),
        't',
      )
      return { model: r }
    }
    if (to) return null
    // Soltar en vacío: nueva tarea que empieza al terminar esta
    const r = clone(m)
    const id = ensureId(r, from.id)
    const [si, ti] = pos(from.id)
    const nt = { ...newTask(t), start: `after ${id}`, id: freshName(flatTasks(r).map((x) => x.t.id ?? ''), 't') }
    r.sections[si].tasks.splice(ti + 1, 0, nt)
    return { model: r, edit: { kind: 'task', id: tid(si, ti + 1) } }
  },
  create(m, inside, t) {
    if (inside?.kind === 'section') {
      const si = Number(inside.id)
      return insertTask(m, si, m.sections[si].tasks.length, t)
    }
    const si = Math.max(m.sections.length - 1, 0)
    return insertTask(m, si, m.sections[si]?.tasks.length ?? 0, t)
  },
  addNext(m, from, t) {
    if (from.kind !== 'task') return null
    const [si, ti] = pos(from.id)
    return insertTask(m, si, ti + 1, t)
  },
  remove: (m, ts) => removeTasks(
    m,
    ts.filter((x) => x.kind === 'task').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'task') {
      const x = taskAt(m, target.id)
      if (!x) return []
      const [si, ti] = pos(target.id)
      const toggle = (tag: Tag) => {
        const r = clone(m)
        const y = taskAt(r, target.id)!
        const has = y.tags.includes(tag)
        y.tags = y.tags.filter((g) => g !== tag && !(tag === 'done' && g === 'active') && !(tag === 'active' && g === 'done'))
        if (!has) y.tags.push(tag)
        y.tags.sort((a, b) => TAGS.indexOf(a) - TAGS.indexOf(b))
        if (tag === 'milestone' && !has) y.end = '0d'
        apply(r)
      }
      const longer = bump(x.end, 1)
      const shorter = bump(x.end, -1)
      const move = (d: -1 | 1): ToolItem => ({
        type: 'button',
        icon: d < 0 ? 'up' : 'down',
        title: t(d < 0 ? 'seq.moveUp' : 'seq.moveDown'),
        onClick: () => {
          const r = clone(m)
          const j = moveItem(r.sections[si].tasks, ti, d)
          apply({ model: r, select: [{ kind: 'task', id: tid(si, j) }] })
        },
      })
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('gantt.rename'), onClick: () => edit(target) },
        { type: 'button', icon: 'calendar', title: t('gantt.timing'), onClick: () => edit({ kind: 'timing', id: target.id }) },
        {
          type: 'menu',
          id: 'status',
          icon: 'tag',
          title: t('gantt.status'),
          items: TAGS.map((g) => ({ label: t(`gantt.tag.${g}`), hint: x.tags.includes(g) ? '✓' : '', active: x.tags.includes(g), onClick: () => toggle(g) })),
        },
      ]
      if (shorter) items.push({ type: 'button', icon: 'minus', title: t('gantt.shorter'), onClick: () => apply(setEnd(m, target.id, shorter)) })
      if (longer) items.push({ type: 'button', icon: 'plus', title: t('gantt.longer'), onClick: () => apply(setEnd(m, target.id, longer)) })
      items.push(
        { type: 'connect', icon: 'link', title: t('gantt.connect') },
        move(-1),
        move(1),
        {
          type: 'button',
          icon: 'add-below',
          title: t('gantt.addTask'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'trash', title: t('gantt.delete'), danger: true, onClick: () => apply(removeTasks(m, [target.id])) },
      )
      items.push({ type: 'tag', text: x.id ? `${x.id} · ${x.end}` : x.end })
      return items
    }
    if (target.kind === 'section') {
      const si = Number(target.id)
      return [
        { type: 'button', icon: 'edit', title: t('gantt.renameSection'), onClick: () => edit(target) },
        {
          type: 'button',
          icon: 'plus',
          title: t('gantt.addTask'),
          onClick: () => apply(insertTask(m, si, m.sections[si].tasks.length, t)),
        },
        {
          type: 'button',
          icon: 'up',
          title: t('seq.moveUp'),
          onClick: () => {
            const r = clone(m)
            moveItem(r.sections, si, -1)
            apply(r)
          },
        },
        {
          type: 'button',
          icon: 'down',
          title: t('seq.moveDown'),
          onClick: () => {
            const r = clone(m)
            moveItem(r.sections, si, 1)
            apply(r)
          },
        },
        {
          type: 'button',
          icon: 'trash',
          title: t('gantt.deleteSection'),
          danger: true,
          onClick: () => {
            const ids = m.sections[si].tasks.map((_, ti) => tid(si, ti))
            const r = removeTasks(m, ids)
            r.sections.splice(si, 1)
            apply(r)
          },
        },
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
          for (let i = 0; i < ids.length - 1; i++) r = adapter.connect!(r, { kind: 'task', id: ids[i] }, { kind: 'task', id: ids[i + 1] }, t)!.model
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeTasks(m, ids), select: [] }) },
    ]
  },
}

function setEnd(m: GanttModel, id: string, end: string): GanttModel {
  const r = clone(m)
  const x = taskAt(r, id)
  if (x) x.end = end
  return r
}

export const ganttDef: DiagramDef<GanttModel> = {
  id: 'mermaid-gantt',
  family: 'Mermaid',
  labelKey: 'type.gantt',
  engine: 'mermaid',
  detect: (code) => /^gantt\b/.test(headerLine(code)),
  parse: parseGantt,
  serialize: serializeGantt,
  adapter,
  stats: (m, t) => t('gantt.stats', { t: flatTasks(m).length, s: m.sections.filter((s) => s.name !== undefined).length }),
  addLabelKey: 'gantt.add',
  add: (m, t) => {
    const si = Math.max(m.sections.length - 1, 0)
    return insertTask(m, si, m.sections[si]?.tasks.length ?? 0, t)
  },
  controls: (m, apply, t) => (
    <button
      className="btn"
      disabled={!m}
      onClick={() => {
        if (!m) return
        const r = clone(m)
        r.sections.push({ name: t('gantt.newSection'), tasks: [newTask(t)] })
        apply(r)
      }}
    >
      {t('gantt.addSection')}
    </button>
  ),
  templates: [
    {
      nameKey: 'template.gantt.project',
      code: {
        es: `gantt
    title Lanzamiento de la web
    dateFormat YYYY-MM-DD
    excludes weekends
    section Diseño
        Investigación : done, inv, 2026-01-05, 5d
        Bocetos : active, boc, after inv, 4d
    section Desarrollo
        Maquetación : maq, after boc, 6d
        Backend : crit, back, after boc, 8d
        Pruebas : test, after back, 3d
    section Lanzamiento
        Publicación : milestone, pub, after test, 0d
`,
        en: `gantt
    title Website launch
    dateFormat YYYY-MM-DD
    excludes weekends
    section Design
        Research : done, res, 2026-01-05, 5d
        Sketches : active, sk, after res, 4d
    section Development
        Front-end : fe, after sk, 6d
        Back-end : crit, be, after sk, 8d
        Testing : test, after be, 3d
    section Launch
        Go live : milestone, live, after test, 0d
`,
      },
    },
    {
      nameKey: 'template.empty',
      code: { es: 'gantt\n    dateFormat YYYY-MM-DD\n', en: 'gantt\n    dateFormat YYYY-MM-DD\n' },
    },
  ],
}

