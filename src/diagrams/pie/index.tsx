// Gráfico de tarta (pie).
import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { moveItem } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'

interface Slice {
  label: string
  value: number
}
export interface PieModel {
  preamble: string[]
  title?: string
  showData: boolean
  raw: string[]
  slices: Slice[]
}

export function parsePie(code: string): PieModel {
  const { preamble, lines, start } = splitPreamble(code)
  const h = lines[start]?.trim().match(/^pie(\s+showData)?(?:\s+title\s+(.+))?\s*$/)
  if (!h) throw new ParseError('pieHeader', start + 1)
  const m: PieModel = { preamble, showData: !!h[1], title: h[2]?.trim(), raw: [], slices: [] }
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s) continue
    let r: RegExpMatchArray | null
    if (s.startsWith('%%') || /^(accTitle|accDescr)\b/.test(s)) m.raw.push(s)
    else if ((r = s.match(/^title\s+(.+)$/))) m.title = r[1].trim()
    else if ((r = s.match(/^"([^"]*)"\s*:\s*([\d.]+)$/))) m.slices.push({ label: r[1], value: Number(r[2]) })
    else throw new ParseError('unexpected', i + 1, { text: s })
  }
  return m
}

export function serializePie(m: PieModel): string {
  const out = [...m.preamble, `pie${m.showData ? ' showData' : ''}`]
  if (m.title) out.push(`    title ${m.title}`)
  for (const r of m.raw) out.push(`    ${r}`)
  for (const s of m.slices) out.push(`    "${s.label.replace(/"/g, "'")}" : ${s.value}`)
  return out.join('\n') + '\n'
}

const clone = (m: PieModel): PieModel => structuredClone(m)

function index(svg: SVGSVGElement, m: PieModel) {
  // Mermaid omite las porciones con valor 0
  const vis = m.slices.map((s, i) => (s.value > 0 ? i : -1)).filter((i) => i >= 0)
  const paths = Array.from(svg.querySelectorAll('path.pieCircle'))
  const texts = Array.from(svg.querySelectorAll('text.slice'))
  if (paths.length === vis.length) paths.forEach((p, k) => mark(p, 'slice', String(vis[k])))
  if (texts.length === vis.length) texts.forEach((p, k) => mark(p, 'slice', String(vis[k])))
  const legend = Array.from(svg.querySelectorAll('g.legend'))
  if (legend.length === m.slices.length) legend.forEach((g, k) => mark(g, 'slice', String(k)))
}

const adapter: CanvasAdapter<PieModel> = {
  index,
  hintKey: 'pie.hint',
  isEmpty: (m) => m.slices.length === 0,
  emptyHintKey: 'pie.empty',
  anchor: (t) => (t.kind === 'value' ? { kind: 'slice', id: t.id } : t),
  selectable: (t) => t.kind === 'slice',

  getText(m, t) {
    const s = m.slices[Number(t.id)]
    if (!s) return null
    return t.kind === 'value' ? { value: String(s.value) } : { value: s.label }
  },
  setText(m, t, v) {
    const r = clone(m)
    const s = r.slices[Number(t.id)]
    if (!s) return m
    if (t.kind === 'value') {
      const n = Number(v.replace(',', '.'))
      if (Number.isFinite(n) && n >= 0) s.value = n
    } else if (v.trim()) s.label = v.trim()
    return r
  },
  create(m, _inside, t) {
    const r = clone(m)
    r.slices.push({ label: t('pie.newSlice'), value: 10 })
    return { model: r, edit: { kind: 'slice', id: String(r.slices.length - 1) } }
  },
  remove(m, ts) {
    const drop = new Set(ts.map((x) => Number(x.id)))
    return { ...clone(m), slices: m.slices.filter((_, i) => !drop.has(i)) }
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    const i = Number(target.id)
    const s = m.slices[i]
    if (!s) return []
    const step = (d: number) => {
      const r = clone(m)
      r.slices[i].value = Math.max(0, Math.round((r.slices[i].value + d) * 100) / 100)
      apply(r)
    }
    const total = m.slices.reduce((n, x) => n + x.value, 0) || 1
    return [
      { type: 'button', icon: 'edit', title: t('pie.rename'), onClick: () => edit(target) },
      { type: 'button', icon: 'calendar', title: t('pie.value'), onClick: () => edit({ kind: 'value', id: target.id }) },
      { type: 'button', icon: 'minus', title: t('pie.less'), onClick: () => step(-1) },
      { type: 'button', icon: 'plus', title: t('pie.more'), onClick: () => step(1) },
      {
        type: 'button',
        icon: 'up',
        title: t('seq.moveUp'),
        onClick: () => {
          const r = clone(m)
          moveItem(r.slices, i, -1)
          apply(r)
        },
      },
      {
        type: 'button',
        icon: 'down',
        title: t('seq.moveDown'),
        onClick: () => {
          const r = clone(m)
          moveItem(r.slices, i, 1)
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
      { type: 'tag', text: `${s.value} · ${Math.round((s.value / total) * 1000) / 10}%` },
    ]
  },
}

export const pieDef: DiagramDef<PieModel> = {
  id: 'mermaid-pie',
  family: 'Mermaid',
  labelKey: 'type.pie',
  engine: 'mermaid',
  detect: (code) => /^pie\b/.test(headerLine(code)),
  parse: parsePie,
  serialize: serializePie,
  adapter,
  stats: (m, t) => t('pie.stats', { n: m.slices.length, total: m.slices.reduce((n, x) => n + x.value, 0) }),
  addLabelKey: 'pie.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => (
    <button className={`btn ${m?.showData ? 'on-toggle' : ''}`} disabled={!m} onClick={() => m && apply({ ...clone(m), showData: !m.showData })}>
      {t('pie.showData')}: {m?.showData ? t('pie.yes') : t('pie.no')}
    </button>
  ),
  templates: [
    {
      nameKey: 'template.pie.budget',
      code: {
        es: `pie showData
    title Presupuesto mensual
    "Vivienda" : 900
    "Comida" : 400
    "Transporte" : 150
    "Ocio" : 200
    "Ahorro" : 350
`,
        en: `pie showData
    title Monthly budget
    "Housing" : 900
    "Food" : 400
    "Transport" : 150
    "Leisure" : 200
    "Savings" : 350
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'pie\n    "A" : 1\n', en: 'pie\n    "A" : 1\n' } },
  ],
}
