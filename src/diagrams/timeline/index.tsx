// Línea de tiempo: periodos con eventos, agrupados opcionalmente en secciones.
import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { moveItem } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'

type Item = { t: 'section'; name: string } | { t: 'period'; name: string; events: string[] }

export interface TimelineModel {
  preamble: string[]
  title?: string
  raw: string[]
  items: Item[]
}

export function parseTimeline(code: string): TimelineModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^timeline\b/.test(lines[start]?.trim() ?? '')) throw new ParseError('timelineHeader', start + 1)
  const m: TimelineModel = { preamble, raw: [], items: [] }
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s) continue
    let r: RegExpMatchArray | null
    if (s.startsWith('%%') || /^(accTitle|accDescr)\b/.test(s)) m.raw.push(s)
    else if ((r = s.match(/^title\s+(.+)$/))) m.title = r[1].trim()
    else if ((r = s.match(/^section\s+(.+)$/))) m.items.push({ t: 'section', name: r[1].trim() })
    else if (s.startsWith(':')) {
      const last = [...m.items].reverse().find((x) => x.t === 'period')
      if (!last || last.t !== 'period') throw new ParseError('unexpected', i + 1, { text: s })
      last.events.push(...splitEvents(s.slice(1)))
    } else {
      const [name, ...rest] = s.split(/\s:\s|\s:$|:\s/)
      m.items.push({ t: 'period', name: name.trim(), events: rest.flatMap(splitEvents) })
    }
  }
  return m
}

const splitEvents = (s: string) =>
  s
    .split(/\s*:\s*/)
    .map((x) => x.trim())
    .filter(Boolean)

export function serializeTimeline(m: TimelineModel): string {
  const out = [...m.preamble, 'timeline']
  if (m.title) out.push(`    title ${m.title}`)
  for (const r of m.raw) out.push(`    ${r}`)
  let inSection = false
  for (const it of m.items) {
    if (it.t === 'section') {
      out.push(`    section ${it.name}`)
      inSection = true
    } else {
      const pad = inSection ? '        ' : '    '
      out.push(`${pad}${it.name}${it.events.length ? ' : ' + it.events[0] : ''}`)
      for (const e of it.events.slice(1)) out.push(`${pad}${' '.repeat(it.name.length)} : ${e}`)
    }
  }
  return out.join('\n') + '\n'
}

const clone = (m: TimelineModel): TimelineModel => structuredClone(m)
const period = (m: TimelineModel, i: number) => (m.items[i]?.t === 'period' ? (m.items[i] as Extract<Item, { t: 'period' }>) : null)

/** Mermaid no dibuja los periodos anteriores a la primera sección si hay secciones. */
function rendered(m: TimelineModel): number[] {
  const first = m.items.findIndex((x) => x.t === 'section')
  return m.items.map((_, i) => i).filter((i) => first < 0 || i >= first)
}

function index(svg: SVGSVGElement, m: TimelineModel) {
  const vis = rendered(m)
  const sections = vis.filter((i) => m.items[i].t === 'section')
  const periods = vis.filter((i) => m.items[i].t === 'period')
  const events = periods.flatMap((i) => (m.items[i] as Extract<Item, { t: 'period' }>).events.map((_, e) => `${i}:${e}`))
  const nodes = Array.from(svg.querySelectorAll('g.timeline-node'))
  const sec = nodes.filter((g) => !/Wrapper/.test(g.parentElement?.getAttribute('class') ?? ''))
  const per = nodes.filter((g) => g.parentElement?.classList.contains('taskWrapper'))
  const ev = nodes.filter((g) => g.parentElement?.classList.contains('eventWrapper'))
  if (sec.length === sections.length) sec.forEach((g, k) => mark(g, 'section', String(sections[k])))
  if (per.length === periods.length) per.forEach((g, k) => mark(g, 'period', String(periods[k])))
  if (ev.length === events.length) ev.forEach((g, k) => mark(g, 'event', events[k]))
}

const adapter: CanvasAdapter<TimelineModel> = {
  index,
  hintKey: 'tl.hint',
  emptyHintKey: 'tl.empty',
  isEmpty: (m) => !m.items.some((x) => x.t === 'period'),
  selectable: (t) => t.kind === 'period' || t.kind === 'event',

  getText(m, t) {
    if (t.kind === 'event') {
      const [i, e] = t.id.split(':').map(Number)
      return { value: period(m, i)?.events[e] ?? '' }
    }
    const it = m.items[Number(t.id)]
    return it ? { value: it.name } : null
  },
  setText(m, t, v) {
    const r = clone(m)
    const val = v.replace(/:/g, ' ').trim()
    if (!val) return m
    if (t.kind === 'event') {
      const [i, e] = t.id.split(':').map(Number)
      const p = period(r, i)
      if (p) p.events[e] = val
    } else {
      const it = r.items[Number(t.id)]
      if (it) it.name = val
    }
    return r
  },
  create(m, _inside, t) {
    const r = clone(m)
    r.items.push({ t: 'period', name: t('tl.newPeriod'), events: [t('tl.newEvent')] })
    return { model: r, edit: { kind: 'period', id: String(r.items.length - 1) } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'period') return null
    const r = clone(m)
    const i = Number(from.id) + 1
    r.items.splice(i, 0, { t: 'period', name: t('tl.newPeriod'), events: [t('tl.newEvent')] })
    return { model: r, edit: { kind: 'period', id: String(i) }, select: [{ kind: 'period', id: String(i) }] }
  },
  remove(m, ts) {
    const r = clone(m)
    const evs = ts.filter((x) => x.kind === 'event').map((x) => x.id.split(':').map(Number))
    for (const [i, e] of evs.sort((a, b) => b[1] - a[1])) period(r, i)?.events.splice(e, 1)
    const drop = new Set(ts.filter((x) => x.kind !== 'event').map((x) => Number(x.id)))
    r.items = r.items.filter((_, i) => !drop.has(i))
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    const del: ToolItem = { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) }
    if (target.kind === 'period') {
      const i = Number(target.id)
      return [
        { type: 'button', icon: 'edit', title: t('tl.renamePeriod'), onClick: () => edit(target) },
        {
          type: 'button',
          icon: 'add-below',
          title: t('tl.addEvent'),
          onClick: () => {
            const r = clone(m)
            const p = period(r, i)!
            p.events.push(t('tl.newEvent'))
            apply({ model: r, edit: { kind: 'event', id: `${i}:${p.events.length - 1}` } })
          },
        },
        {
          type: 'button',
          icon: 'plus',
          title: t('tl.addPeriod'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        {
          type: 'button',
          icon: 'left',
          title: t('seq.moveLeft'),
          onClick: () => {
            const r = clone(m)
            const j = moveItem(r.items, i, -1)
            apply({ model: r, select: [{ kind: 'period', id: String(j) }] })
          },
        },
        {
          type: 'button',
          icon: 'right',
          title: t('seq.moveRight'),
          onClick: () => {
            const r = clone(m)
            const j = moveItem(r.items, i, 1)
            apply({ model: r, select: [{ kind: 'period', id: String(j) }] })
          },
        },
        del,
      ]
    }
    if (target.kind === 'event') {
      const [i, e] = target.id.split(':').map(Number)
      const p = period(m, i)
      if (!p) return []
      const mv = (d: number) => {
        const r = clone(m)
        const j = moveItem(period(r, i)!.events, e, d)
        apply({ model: r, select: [{ kind: 'event', id: `${i}:${j}` }] })
      }
      return [
        { type: 'button', icon: 'edit', title: t('tl.renameEvent'), onClick: () => edit(target) },
        ...(e > 0 ? [{ type: 'button', icon: 'up', title: t('seq.moveUp'), onClick: () => mv(-1) } as ToolItem] : []),
        ...(e < p.events.length - 1 ? [{ type: 'button', icon: 'down', title: t('seq.moveDown'), onClick: () => mv(1) } as ToolItem] : []),
        del,
      ]
    }
    if (target.kind === 'section') {
      const i = Number(target.id)
      return [
        { type: 'button', icon: 'edit', title: t('gantt.renameSection'), onClick: () => edit(target) },
        {
          type: 'button',
          icon: 'plus',
          title: t('tl.addPeriod'),
          onClick: () => {
            const r = clone(m)
            r.items.splice(i + 1, 0, { t: 'period', name: t('tl.newPeriod'), events: [t('tl.newEvent')] })
            apply({ model: r, edit: { kind: 'period', id: String(i + 1) } })
          },
        },
        { type: 'button', icon: 'trash', title: t('tl.deleteSection'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
      ]
    }
    return []
  },
}

export const timelineDef: DiagramDef<TimelineModel> = {
  id: 'mermaid-timeline',
  family: 'Mermaid',
  labelKey: 'type.timeline',
  engine: 'mermaid',
  detect: (code) => /^timeline\b/.test(headerLine(code)),
  parse: parseTimeline,
  serialize: serializeTimeline,
  adapter,
  stats: (m, t) =>
    t('tl.stats', {
      p: m.items.filter((x) => x.t === 'period').length,
      e: m.items.reduce((n, x) => n + (x.t === 'period' ? x.events.length : 0), 0),
    }),
  addLabelKey: 'tl.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => (
    <button
      className="btn"
      disabled={!m}
      onClick={() => {
        if (!m) return
        const r = clone(m)
        r.items.push({ t: 'section', name: t('gantt.newSection') }, { t: 'period', name: t('tl.newPeriod'), events: [t('tl.newEvent')] })
        apply(r)
      }}
    >
      {t('gantt.addSection')}
    </button>
  ),
  templates: [
    {
      nameKey: 'template.tl.web',
      code: {
        es: `timeline
    title Historia de la web
    section Primeros años
        1991 : Primera página web
        1993 : Mosaic : Primer navegador gráfico popular
    section Web 2.0
        2004 : Redes sociales
        2007 : iPhone : Web móvil
    section Actualidad
        2020 : Aplicaciones web progresivas
`,
        en: `timeline
    title History of the web
    section Early years
        1991 : First web page
        1993 : Mosaic : First popular graphical browser
    section Web 2.0
        2004 : Social networks
        2007 : iPhone : Mobile web
    section Today
        2020 : Progressive web apps
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'timeline\n', en: 'timeline\n' } },
  ],
}
