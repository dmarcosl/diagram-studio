// User journey: tareas puntuadas (1-5) por secciones, con los actores que participan.
import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { moveItem } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'
import type { TFunc } from '../../i18n'

interface JTask {
  name: string
  score: number
  actors: string[]
}
interface JSection {
  name?: string
  tasks: JTask[]
}
export interface JourneyModel {
  preamble: string[]
  title?: string
  raw: string[]
  sections: JSection[]
}

export function parseJourney(code: string): JourneyModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^journey\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('journeyHeader', start + 1)
  const m: JourneyModel = { preamble, raw: [], sections: [] }
  let cur: JSection | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s) continue
    let r: RegExpMatchArray | null
    if (s.startsWith('%%') || /^(accTitle|accDescr)\b/.test(s)) m.raw.push(s)
    else if ((r = s.match(/^title\s+(.+)$/))) m.title = r[1].trim()
    else if ((r = s.match(/^section\s+(.+)$/))) m.sections.push((cur = { name: r[1].trim(), tasks: [] }))
    else if ((r = s.match(/^(.+?)\s*:\s*(\d+)\s*(?::\s*(.*))?$/))) {
      if (!cur) m.sections.push((cur = { tasks: [] }))
      cur.tasks.push({
        name: r[1].trim(),
        score: Math.min(5, Math.max(1, Number(r[2]))),
        actors: (r[3] ?? '')
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean),
      })
    } else throw new ParseError('unexpected', i + 1, { text: s })
  }
  return m
}

export function serializeJourney(m: JourneyModel): string {
  const out = [...m.preamble, 'journey']
  if (m.title) out.push(`    title ${m.title}`)
  for (const r of m.raw) out.push(`    ${r}`)
  for (const s of m.sections) {
    if (s.name !== undefined) out.push(`    section ${s.name}`)
    for (const t of s.tasks) out.push(`        ${t.name}: ${t.score}${t.actors.length ? ': ' + t.actors.join(', ') : ''}`)
  }
  return out.join('\n') + '\n'
}

const clone = (m: JourneyModel): JourneyModel => structuredClone(m)
const tid = (si: number, ti: number) => `${si}:${ti}`
const pos = (id: string) => id.split(':').map(Number) as [number, number]
const taskAt = (m: JourneyModel, id: string) => {
  const [si, ti] = pos(id)
  return m.sections[si]?.tasks[ti]
}
const flat = (m: JourneyModel) => m.sections.flatMap((s, si) => s.tasks.map((_, ti) => tid(si, ti)))

function index(svg: SVGSVGElement, m: JourneyModel) {
  const ids = flat(m)
  const rects = Array.from(svg.querySelectorAll('rect.task'))
  const texts = Array.from(svg.querySelectorAll('text.task'))
  if (rects.length === ids.length) rects.forEach((r, k) => mark(r, 'task', ids[k]))
  if (texts.length === ids.length) texts.forEach((r, k) => mark(r, 'task', ids[k]))
  const named = m.sections.map((s, i) => (s.tasks.length ? i : -1)).filter((i) => i >= 0)
  const secs = Array.from(svg.querySelectorAll('rect.journey-section'))
  const stexts = Array.from(svg.querySelectorAll('text.journey-section'))
  if (secs.length === named.length) secs.forEach((r, k) => mark(r, 'section', String(named[k])))
  if (stexts.length === named.length) stexts.forEach((r, k) => mark(r, 'section', String(named[k])))
}

function insertTask(m: JourneyModel, si: number, at: number, t: TFunc): Change<JourneyModel> {
  const r = clone(m)
  if (!r.sections.length) r.sections.push({ name: t('gantt.newSection'), tasks: [] })
  const s = Math.min(si, r.sections.length - 1)
  const actors = r.sections.flatMap((x) => x.tasks).find((x) => x.actors.length)?.actors.slice(0, 1) ?? [t('journey.me')]
  r.sections[s].tasks.splice(at, 0, { name: t('journey.newTask'), score: 3, actors })
  const id = tid(s, at)
  return { model: r, edit: { kind: 'task', id }, select: [{ kind: 'task', id }] }
}

const FACES = ['😫', '🙁', '😐', '🙂', '😄']

const adapter: CanvasAdapter<JourneyModel> = {
  index,
  hintKey: 'journey.hint',
  isEmpty: (m) => flat(m).length === 0,
  emptyHintKey: 'journey.empty',
  anchor: (t) => (t.kind === 'actors' ? { kind: 'task', id: t.id } : t),
  selectable: (t) => t.kind === 'task',

  getText(m, t) {
    if (t.kind === 'section') return { value: m.sections[Number(t.id)]?.name ?? '' }
    const x = taskAt(m, t.id)
    if (!x) return null
    return t.kind === 'actors' ? { value: x.actors.join(', '), placeholder: 'Ana, Luis' } : { value: x.name }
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
    if (t.kind === 'actors')
      x.actors = v
        .split(',')
        .map((a) => a.trim().replace(/:/g, ''))
        .filter(Boolean)
    else if (v.trim()) x.name = v.trim().replace(/:/g, ' ')
    return r
  },
  create(m, inside, t) {
    const si = inside?.kind === 'section' ? Number(inside.id) : Math.max(m.sections.length - 1, 0)
    return insertTask(m, si, m.sections[si]?.tasks.length ?? 0, t)
  },
  addNext(m, from, t) {
    if (from.kind !== 'task') return null
    const [si, ti] = pos(from.id)
    return insertTask(m, si, ti + 1, t)
  },
  remove(m, ts) {
    const r = clone(m)
    const gone = ts.filter((x) => x.kind === 'task').map((x) => taskAt(r, x.id))
    for (const s of r.sections) s.tasks = s.tasks.filter((x) => !gone.includes(x))
    const secs = new Set(ts.filter((x) => x.kind === 'section').map((x) => Number(x.id)))
    r.sections = r.sections.filter((_, i) => !secs.has(i))
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'task') {
      const x = taskAt(m, target.id)
      if (!x) return []
      const [si, ti] = pos(target.id)
      const mv = (d: number) => {
        const r = clone(m)
        const j = moveItem(r.sections[si].tasks, ti, d)
        apply({ model: r, select: [{ kind: 'task', id: tid(si, j) }] })
      }
      return [
        { type: 'button', icon: 'edit', title: t('journey.rename'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'score',
          icon: 'star',
          title: t('journey.score'),
          items: [5, 4, 3, 2, 1].map((n) => ({
            label: `${FACES[n - 1]} ${t(`journey.score.${n}`)}`,
            hint: String(n),
            active: x.score === n,
            onClick: () => {
              const r = clone(m)
              taskAt(r, target.id)!.score = n
              apply(r)
            },
          })),
        },
        { type: 'button', icon: 'user', title: t('journey.actors'), onClick: () => edit({ kind: 'actors', id: target.id }) },
        { type: 'button', icon: 'up', title: t('seq.moveUp'), onClick: () => mv(-1) },
        { type: 'button', icon: 'down', title: t('seq.moveDown'), onClick: () => mv(1) },
        {
          type: 'button',
          icon: 'plus',
          title: t('journey.addTask'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
        { type: 'tag', text: `${FACES[x.score - 1]} ${x.score}` },
      ]
    }
    if (target.kind === 'section') {
      const si = Number(target.id)
      return [
        { type: 'button', icon: 'edit', title: t('gantt.renameSection'), onClick: () => edit(target) },
        { type: 'button', icon: 'plus', title: t('journey.addTask'), onClick: () => apply(insertTask(m, si, m.sections[si].tasks.length, t)) },
        { type: 'button', icon: 'trash', title: t('gantt.deleteSection'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
      ]
    }
    return []
  },
}

export const journeyDef: DiagramDef<JourneyModel> = {
  id: 'mermaid-journey',
  family: 'Mermaid',
  labelKey: 'type.journey',
  engine: 'mermaid',
  detect: (code) => /^journey\b/.test(headerLine(code)),
  parse: parseJourney,
  serialize: serializeJourney,
  adapter,
  stats: (m, t) => t('journey.stats', { t: flat(m).length, s: m.sections.length }),
  addLabelKey: 'journey.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => (
    <button
      className="btn"
      disabled={!m}
      onClick={() => {
        if (!m) return
        const r = clone(m)
        r.sections.push({ name: t('gantt.newSection'), tasks: [{ name: t('journey.newTask'), score: 3, actors: [t('journey.me')] }] })
        apply(r)
      }}
    >
      {t('gantt.addSection')}
    </button>
  ),
  templates: [
    {
      nameKey: 'template.journey.shop',
      code: {
        es: `journey
    title Comprar unas zapatillas
    section Descubrir
        Ver un anuncio: 4: Cliente
        Buscar en la web: 3: Cliente
    section Comprar
        Elegir talla: 2: Cliente
        Pagar: 3: Cliente, Banco
    section Recibir
        Esperar el envío: 2: Cliente
        Abrir el paquete: 5: Cliente
`,
        en: `journey
    title Buying sneakers
    section Discover
        See an ad: 4: Customer
        Search the website: 3: Customer
    section Buy
        Pick a size: 2: Customer
        Pay: 3: Customer, Bank
    section Receive
        Wait for delivery: 2: Customer
        Open the box: 5: Customer
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'journey\n', en: 'journey\n' } },
  ],
}
