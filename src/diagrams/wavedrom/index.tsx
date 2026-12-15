// WaveDrom (WaveJSON): diagramas de señales digitales.
import JSON5 from 'json5'
import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'
import { renderWaveDrom } from '../../lib/engines'
import type { TFunc } from '../../i18n'

export interface Lane {
  name?: string
  wave?: string
  data?: string[] | string
  [k: string]: unknown
}
/** Un elemento de "signal": señal, separador {} o grupo [nombre, ...elementos] */
export type SigItem = Lane | (string | SigItem)[]

export interface WaveModel {
  signal: SigItem[]
  [k: string]: unknown
}

export function parseWave(code: string): WaveModel {
  let v: unknown
  try {
    v = JSON5.parse(code)
  } catch (e) {
    const err = e as { lineNumber?: number; message: string }
    throw new ParseError('json', err.lineNumber ?? 1, { text: err.message.replace(/^JSON5: /, '') })
  }
  if (!v || typeof v !== 'object' || !Array.isArray((v as WaveModel).signal)) throw new ParseError('waveSignal', 1)
  return v as WaveModel
}

const IDENT = /^[A-Za-z_$][\w$]*$/
const J = (v: unknown) => JSON5.stringify(v, { quote: "'" })
const objLine = (o: Record<string, unknown>) => {
  const e = Object.entries(o)
  return e.length ? `{ ${e.map(([k, v]) => `${IDENT.test(k) ? k : J(k)}: ${J(v)}`).join(', ')} }` : '{}'
}

/** Formato legible: una señal por línea, grupos indentados. */
export function serializeWave(m: WaveModel): string {
  const out: string[] = ['{ signal: [']
  const emit = (items: SigItem[], depth: number) => {
    const pad = '  '.repeat(depth)
    for (const it of items) {
      if (Array.isArray(it)) {
        const [label, ...rest] = it
        out.push(`${pad}[${J(label)},`)
        emit(rest as SigItem[], depth + 1)
        out.push(`${pad}],`)
      } else out.push(`${pad}${objLine(it)},`)
    }
  }
  emit(m.signal, 1)
  out.push(']' + (Object.keys(m).length > 1 ? ',' : ''))
  for (const [k, v] of Object.entries(m)) {
    if (k === 'signal') continue
    out.push(`  ${IDENT.test(k) ? k : J(k)}: ${Array.isArray(v) ? J(v) : v && typeof v === 'object' ? objLine(v as Record<string, unknown>) : J(v)},`)
  }
  out.push('}')
  return out.join('\n') + '\n'
}

// ---------- Rutas: "2" o "3.1" (índices dentro de los arrays) ----------
const clone = (m: WaveModel): WaveModel => structuredClone(m)
type Ref = { arr: (string | SigItem)[]; i: number }
function ref(m: WaveModel, path: string): Ref | null {
  const idx = path.split('.').map(Number)
  let arr: (string | SigItem)[] = m.signal
  for (let k = 0; k < idx.length - 1; k++) {
    const next = arr[idx[k]]
    if (!Array.isArray(next)) return null
    arr = next
  }
  return { arr, i: idx[idx.length - 1] }
}
const laneAt = (m: WaveModel, path: string): Lane | null => {
  const r = ref(m, path)
  const v = r?.arr[r.i]
  return v && !Array.isArray(v) && typeof v === 'object' ? (v as Lane) : null
}
/** Señales en el orden en que se dibujan (incluye separadores {}). */
function lanes(m: WaveModel): string[] {
  const out: string[] = []
  const walk = (arr: (string | SigItem)[], prefix: string, start: number) => {
    for (let i = start; i < arr.length; i++) {
      const it = arr[i]
      const p = prefix ? `${prefix}.${i}` : String(i)
      if (Array.isArray(it)) walk(it, p, 1)
      else if (it && typeof it === 'object') out.push(p)
    }
  }
  walk(m.signal, '', 0)
  return out
}

function index(svg: SVGSVGElement, m: WaveModel) {
  const paths = lanes(m)
  svg.querySelectorAll('g[id^="wavelane_"]:not([id^="wavelane_draw"])').forEach((g) => {
    const r = g.id.match(/^wavelane_(\d+)_/)
    const p = r && paths[Number(r[1])]
    if (!p || laneAt(m, p)?.wave === undefined) return
    mark(g, 'lane', p)
    // Zona de clic transparente sobre toda la onda (los trazos son muy finos)
    const draw = g.querySelector('g[id^="wavelane_draw"]') as SVGGraphicsElement | null
    if (!draw) return
    const b = draw.getBBox()
    const hscale = Number((m.config as { hscale?: number } | undefined)?.hscale ?? 1)
    const w = Math.max(b.width, (laneAt(m, p)?.wave?.length ?? 0) * 40 * hscale)
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    rect.setAttribute('x', '0')
    rect.setAttribute('y', String(b.y - 4))
    rect.setAttribute('width', String(w + 40 * hscale))
    rect.setAttribute('height', String(Math.max(b.height, 20) + 8))
    rect.setAttribute('class', 'ds-cellhit')
    draw.insertBefore(rect, draw.firstChild)
  })
}

const DATA = /[=2-9]/
const CLOCK = /[pnPNhlHL]/
const CYCLE_DATA = ['0', '1', 'x', 'z', '=', '.']
const CYCLE_CLOCK = ['p', 'n', 'h', 'l', '.']

function setData(lane: Lane, wave: string, oldWave: string) {
  // Ajusta la lista de datos al número de caracteres de dato de la onda
  const count = (w: string) => [...w].filter((c) => DATA.test(c)).length
  let data = Array.isArray(lane.data) ? [...lane.data] : typeof lane.data === 'string' ? lane.data.split(/\s+/).filter(Boolean) : []
  const need = count(wave)
  if (count(oldWave) !== need || data.length < need) {
    while (data.length < need) data.push('D')
    data = data.slice(0, Math.max(need, 0))
  }
  if (data.length) lane.data = data
  else delete lane.data
}

const maxLen = (m: WaveModel) => Math.max(4, ...lanes(m).map((p) => laneAt(m, p)?.wave?.length ?? 0))

function newLane(m: WaveModel, t: TFunc): Lane {
  const n = lanes(m).length + 1
  return { name: `${t('wave.signal')}${n}`, wave: '0' + '.'.repeat(maxLen(m) - 1) }
}

function insertAfter(m: WaveModel, path: string | null, item: SigItem): { model: WaveModel; path: string } {
  const r = clone(m)
  if (!path) {
    r.signal.push(item)
    return { model: r, path: String(r.signal.length - 1) }
  }
  const x = ref(r, path)!
  x.arr.splice(x.i + 1, 0, item)
  const parts = path.split('.')
  parts[parts.length - 1] = String(x.i + 1)
  return { model: r, path: parts.join('.') }
}

const WAVE_PRESETS: { id: string; make: (n: number) => string }[] = [
  { id: 'clock', make: (n) => 'p' + '.'.repeat(n - 1) },
  { id: 'low', make: (n) => '0' + '.'.repeat(n - 1) },
  { id: 'high', make: (n) => '1' + '.'.repeat(n - 1) },
  { id: 'data', make: (n) => 'x' + '=.'.repeat(Math.max(1, Math.floor((n - 2) / 2))).padEnd(n - 1, '.').slice(0, n - 2) + 'x' },
  { id: 'unknown', make: (n) => 'x' + '.'.repeat(n - 1) },
]

const adapter: CanvasAdapter<WaveModel> = {
  index,
  hintKey: 'wave.hint',
  isEmpty: (m) => lanes(m).length === 0,
  emptyHintKey: 'wave.empty',
  anchor: (t) => (t.kind === 'wave' || t.kind === 'data' ? { kind: 'lane', id: t.id } : t),
  selectable: (t) => t.kind === 'lane',

  getText(m, t) {
    const l = laneAt(m, t.id)
    if (!l) return null
    if (t.kind === 'wave') return { value: l.wave ?? '', placeholder: 'p... · 01.x · x=.=.x' }
    if (t.kind === 'data') return { value: Array.isArray(l.data) ? l.data.join(', ') : (l.data ?? ''), placeholder: 'A, B, C' }
    return { value: l.name ?? '' }
  },
  setText(m, t, v) {
    const r = clone(m)
    const l = laneAt(r, t.id)
    if (!l) return m
    if (t.kind === 'wave') {
      const old = l.wave ?? ''
      l.wave = v.replace(/\s/g, '')
      setData(l, l.wave, old)
    } else if (t.kind === 'data') {
      const d = v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
      if (d.length) l.data = d
      else delete l.data
    } else l.name = v
    return r
  },

  // Clic en la zona de la onda: cambia el valor de ese instante
  click(m, t, { el, clientX }) {
    if (t.kind !== 'lane') return null
    const laneG = el.closest('g[id^="wavelane_"]:not([id^="wavelane_draw"])')
    const draw = laneG?.querySelector('g[id^="wavelane_draw"]') as SVGGraphicsElement | null
    if (!draw || !draw.contains(el)) return null
    const ctm = draw.getScreenCTM()
    if (!ctm) return null
    const x = (clientX - ctm.e) / ctm.a
    if (x < 0) return null
    const hscale = Number((m.config as { hscale?: number } | undefined)?.hscale ?? 1)
    const idx = Math.floor(x / (40 * hscale))
    const r = clone(m)
    const l = laneAt(r, t.id)
    if (!l || l.wave === undefined) return null
    const old = l.wave
    let w = old.padEnd(idx + 1, '.')
    const cur = w[idx]
    const cycle = CLOCK.test(old) ? CYCLE_CLOCK : CYCLE_DATA
    const pos = cycle.indexOf(DATA.test(cur) && cur !== '=' ? '=' : cur)
    const next = cycle[(pos + 1) % cycle.length]
    w = w.slice(0, idx) + next + w.slice(idx + 1)
    l.wave = w
    setData(l, w, old)
    return { model: r, select: [t] }
  },

  create(m, _inside, t) {
    const { model, path } = insertAfter(m, null, newLane(m, t))
    return { model, edit: { kind: 'lane', id: path } }
  },
  addNext(m, from, t) {
    const { model, path } = insertAfter(m, from.id, newLane(m, t))
    return { model, edit: { kind: 'lane', id: path }, select: [{ kind: 'lane', id: path }] }
  },
  remove(m, ts) {
    const r = clone(m)
    // Se borran de la última a la primera para no desplazar índices
    for (const p of ts.map((x) => x.id).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
      const x = ref(r, p)
      if (x) x.arr.splice(x.i, 1)
    }
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    const l = laneAt(m, target.id)
    if (!l) return []
    const change = (f: (x: Lane) => void) => {
      const r = clone(m)
      const x = laneAt(r, target.id)!
      const old = x.wave ?? ''
      f(x)
      if (x.wave !== undefined) setData(x, x.wave, old)
      apply(r)
    }
    const move = (d: number): ToolItem => ({
      type: 'button',
      icon: d < 0 ? 'up' : 'down',
      title: t(d < 0 ? 'seq.moveUp' : 'seq.moveDown'),
      onClick: () => {
        const r = clone(m)
        const x = ref(r, target.id)!
        const j = x.i + d
        const min = x.arr === r.signal ? 0 : 1 // en un grupo, la posición 0 es su nombre
        if (j < min || j >= x.arr.length) return
        ;[x.arr[x.i], x.arr[j]] = [x.arr[j], x.arr[x.i]]
        const parts = target.id.split('.')
        parts[parts.length - 1] = String(j)
        apply({ model: r, select: [{ kind: 'lane', id: parts.join('.') }] })
      },
    })
    return [
      { type: 'button', icon: 'edit', title: t('wave.rename'), onClick: () => edit(target) },
      { type: 'button', icon: 'stroke', title: t('wave.editWave'), onClick: () => edit({ kind: 'wave', id: target.id }) },
      { type: 'button', icon: 'list', title: t('wave.editData'), onClick: () => edit({ kind: 'data', id: target.id }) },
      {
        type: 'menu',
        id: 'preset',
        icon: 'shape',
        title: t('wave.preset'),
        items: WAVE_PRESETS.map((p) => ({
          label: t(`wave.preset.${p.id}`),
          hint: p.make(6),
          onClick: () => change((x) => (x.wave = p.make(Math.max(x.wave?.length ?? 0, maxLen(m))))),
        })),
      },
      { type: 'button', icon: 'minus', title: t('wave.shorter'), onClick: () => change((x) => (x.wave = (x.wave ?? '').slice(0, -1))) },
      { type: 'button', icon: 'plus', title: t('wave.longer'), onClick: () => change((x) => (x.wave = (x.wave ?? '') + '.')) },
      move(-1),
      move(1),
      {
        type: 'button',
        icon: 'add-below',
        title: t('wave.addSignal'),
        onClick: () => {
          const c = adapter.addNext!(m, target, t)
          if (c) apply(c)
        },
      },
      {
        type: 'button',
        icon: 'trash',
        title: t('sel.delete'),
        danger: true,
        onClick: () => apply(adapter.remove!(m, [target])),
      },
      { type: 'tag', text: l.wave ?? '' },
    ]
  },

  selectionActions(sel, { model: m, t, apply }) {
    return [
      {
        type: 'button',
        icon: 'group',
        title: t('wave.group'),
        onClick: () => {
          // Agrupa las señales seleccionadas del nivel superior en un grupo con nombre
          const top = sel.map((s) => s.id).filter((p) => !p.includes('.'))
          if (!top.length) return
          const r = clone(m)
          const idx = top.map(Number).sort((a, b) => a - b)
          const items = idx.map((i) => r.signal[i])
          r.signal = r.signal.filter((_, i) => !idx.includes(i))
          r.signal.splice(idx[0], 0, [t('wave.groupName'), ...items])
          apply({ model: r, select: [] } as Change<WaveModel>)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: adapter.remove!(m, sel), select: [] }) },
    ]
  },
}

export const wavedromDef: DiagramDef<WaveModel> = {
  id: 'wavedrom',
  family: 'WaveDrom',
  labelKey: 'type.wavedrom',
  engine: 'wavedrom',
  codeName: 'WaveJSON',
  detect: (code) => /^\s*\{[\s\S]*\bsignal\s*["']?\s*:/.test(code),
  parse: parseWave,
  serialize: serializeWave,
  render: (code, { dark }) => renderWaveDrom(parseWave(code) as unknown as Record<string, unknown>, dark),
  adapter,
  stats: (m, t) => t('wave.stats', { n: lanes(m).filter((p) => laneAt(m, p)?.wave !== undefined).length }),
  addLabelKey: 'wave.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => {
    const hs = Number((m?.config as { hscale?: number } | undefined)?.hscale ?? 1)
    const setScale = (v: number) => {
      if (!m) return
      const r = clone(m)
      const cfg = { ...((r.config as object) ?? {}), hscale: v }
      if (v === 1) delete (cfg as { hscale?: number }).hscale
      if (Object.keys(cfg).length) r.config = cfg
      else delete r.config
      apply(r)
    }
    return (
      <div className="seg" title={t('wave.scale')}>
        <button disabled={!m || hs <= 1} onClick={() => setScale(hs - 1)}>
          −
        </button>
        <button disabled>
          {t('wave.scale')} ×{hs}
        </button>
        <button disabled={!m || hs >= 4} onClick={() => setScale(hs + 1)}>
          +
        </button>
      </div>
    )
  },
  templates: [
    {
      nameKey: 'template.wave.bus',
      code: {
        es: `{ signal: [
  { name: 'reloj', wave: 'p.......' },
  { name: 'petición', wave: '01..0...' },
  { name: 'dirección', wave: 'x3.x4..x', data: ['A1', 'A2'] },
  {},
  ['Respuesta',
    { name: 'listo', wave: '0..10.10' },
    { name: 'datos', wave: 'x..5x.6x', data: ['D1', 'D2'] },
  ],
],
  head: { text: 'Lectura de bus' },
}
`,
        en: `{ signal: [
  { name: 'clk', wave: 'p.......' },
  { name: 'req', wave: '01..0...' },
  { name: 'addr', wave: 'x3.x4..x', data: ['A1', 'A2'] },
  {},
  ['Response',
    { name: 'ready', wave: '0..10.10' },
    { name: 'data', wave: 'x..5x.6x', data: ['D1', 'D2'] },
  ],
],
  head: { text: 'Bus read' },
}
`,
      },
    },
    { nameKey: 'template.empty', code: { es: "{ signal: [\n  { name: 'clk', wave: 'p...' },\n] }\n", en: "{ signal: [\n  { name: 'clk', wave: 'p...' },\n] }\n" } },
  ],
}
