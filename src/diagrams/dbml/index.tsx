import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { COLORS, freshName, moveItem } from '../common'
import { mark } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { renderGraphviz } from '../../lib/graphviz'
import { allRefs, dbmlToDot, hasSetting, isPk, parseDbml, resolve, serializeDbml, tables, type Column, type DbmlModel, type RefOp, type Table } from './model'

const clone = (m: DbmlModel): DbmlModel => structuredClone(m)
const tableAt = (m: DbmlModel, id: string) => m.items[Number(id)] as Table | undefined
const colId = (ti: number, ci: number) => `${ti}:${ci}`
const colAt = (m: DbmlModel, id: string) => {
  const [ti, ci] = id.split(':').map(Number)
  return (m.items[ti] as Table | undefined)?.columns[ci]
}
const OPS: RefOp[] = ['>', '<', '-', '<>']

function index(svg: SVGSVGElement, m: DbmlModel) {
  // Los enlaces de las celdas (necesarios para que Graphviz emita los ids) no deben navegar
  svg.querySelectorAll('a').forEach((a) => {
    a.removeAttribute('href')
    a.removeAttributeNS('http://www.w3.org/1999/xlink', 'href')
    a.removeAttributeNS('http://www.w3.org/1999/xlink', 'title')
  })
  svg.querySelectorAll('g.node').forEach((g) => {
    const r = g.querySelector('title')?.textContent?.match(/^t(\d+)$/)
    if (r) mark(g, 'table', r[1])
  })
  svg.querySelectorAll('g[id^="a_c"]').forEach((g) => {
    const r = g.id.match(/^a_c(\d+)_(\d+)t?$/)
    if (r) mark(g, 'column', colId(Number(r[1]), Number(r[2])))
  })
  const refs = allRefs(m).filter((r) => resolve(m, r.from) && resolve(m, r.to))
  const edges = Array.from(svg.querySelectorAll('g.edge'))
  if (edges.length === refs.length) edges.forEach((g, k) => mark(g, 'ref', refs[k].id))
}

/** Nombre de identificador válido para DBML. */
const ident = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\w]/g, '')

function newTable(m: DbmlModel, t: TFunc): { model: DbmlModel; ti: number } {
  const r = clone(m)
  const name = freshName(
    tables(r).map((x) => x.name),
    t('dbml.newTable'),
  )
  r.items.push({ t: 'table', name, settings: [], columns: [{ name: 'id', type: 'integer', settings: ['pk', 'increment'] }], extra: [] })
  return { model: r, ti: r.items.length - 1 }
}

/** Renombra una tabla y actualiza las referencias. */
function renameTable(m: DbmlModel, ti: number, name: string): DbmlModel {
  const n = ident(name)
  const r = clone(m)
  const tb = r.items[ti] as Table
  if (!n || n === tb.name || tables(r).some((x) => x.name === n)) return m
  const old = tb.name
  const fix = (p: string) => (p.startsWith(old + '.') ? n + p.slice(old.length) : p)
  tb.name = n
  for (const it of r.items) {
    if (it.t === 'ref') {
      it.from = fix(it.from)
      it.to = fix(it.to)
    }
    if (it.t === 'table') for (const c of it.columns) c.settings = c.settings.map((s) => s.replace(/^(ref\s*:\s*(?:<>|>|<|-)\s*)(.+)$/i, (_, a, b) => a + fix(b.trim())))
  }
  return r
}

function renameColumn(m: DbmlModel, id: string, name: string): DbmlModel {
  const n = ident(name)
  const [ti, ci] = id.split(':').map(Number)
  const r = clone(m)
  const tb = r.items[ti] as Table
  const c = tb.columns[ci]
  if (!n || n === c.name) return m
  const oldPath = `${tb.name}.${c.name}`
  const newPath = `${tb.name}.${n}`
  c.name = n
  for (const it of r.items) {
    if (it.t === 'ref') {
      if (it.from === oldPath) it.from = newPath
      if (it.to === oldPath) it.to = newPath
    }
    if (it.t === 'table') for (const col of it.columns) col.settings = col.settings.map((s) => s.replace(new RegExp(`^(ref\\s*:\\s*(?:<>|>|<|-)\\s*)${oldPath.replace('.', '\\.')}$`, 'i'), `$1${newPath}`))
  }
  return r
}

/** Elimina tablas o columnas y las relaciones que las usan. */
function removeThings(m: DbmlModel, tableIdx: number[], cols: string[]): DbmlModel {
  const r = clone(m)
  const deadPaths = new Set<string>()
  const deadTables = new Set<string>()
  for (const ti of tableIdx) deadTables.add((r.items[ti] as Table).name)
  for (const id of cols) {
    const [ti, ci] = id.split(':').map(Number)
    const tb = r.items[ti] as Table
    deadPaths.add(`${tb.name}.${tb.columns[ci].name}`)
  }
  const dead = (p: string) => deadPaths.has(p) || deadTables.has(p.slice(0, p.lastIndexOf('.')))
  for (const id of cols) {
    const [ti, ci] = id.split(':').map(Number)
    ;(r.items[ti] as Table).columns[ci] = null as unknown as Column
  }
  r.items = r.items.filter((it, i) => {
    if (tableIdx.includes(i)) return false
    if (it.t === 'ref') return !dead(it.from) && !dead(it.to)
    if (it.t === 'table') {
      it.columns = it.columns.filter(Boolean)
      for (const c of it.columns) c.settings = c.settings.filter((s) => !(/^ref\s*:/i.test(s) && dead(s.replace(/^ref\s*:\s*(?:<>|>|<|-)\s*/i, '').trim())))
    }
    return true
  })
  return r
}

/** Relación entre columnas: from (muchos) > to (uno). */
function addRef(m: DbmlModel, from: string, to: string, op: RefOp = '>'): DbmlModel {
  const r = clone(m)
  r.items.push({ t: 'ref', from, op, to, settings: [] })
  return r
}

/** Arrastrar una tabla sobre otra: crea la clave foránea <otra>_id y la relación. */
function linkTables(m: DbmlModel, fromTi: number, toTi: number): DbmlModel {
  const r = clone(m)
  const a = r.items[fromTi] as Table
  const b = r.items[toTi] as Table
  const pk = b.columns.find(isPk) ?? b.columns[0]
  if (!pk) return m
  const fk = `${b.name.toLowerCase()}_${pk.name}`
  if (!a.columns.some((c) => c.name === fk)) a.columns.push({ name: fk, type: pk.type, settings: [] })
  return addRef(r, `${a.name}.${fk}`, `${b.name}.${pk.name}`)
}

function toggleSetting(m: DbmlModel, id: string, setting: string): DbmlModel {
  const r = clone(m)
  const c = colAt(r, id)!
  if (hasSetting(c, setting)) c.settings = c.settings.filter((s) => s.toLowerCase() !== setting)
  else c.settings.unshift(setting)
  return r
}

const adapter: CanvasAdapter<DbmlModel> = {
  index,
  hintKey: 'dbml.hint',
  emptyHintKey: 'dbml.empty',
  isEmpty: (m) => tables(m).length === 0,
  placement: (t) => (t.kind === 'ref' ? 'mid' : 'above'),
  anchor: (t) => (t.kind === 'columns' ? { kind: 'table', id: t.id } : t.kind === 'type' ? { kind: 'column', id: t.id } : t),
  selectable: (t) => t.kind === 'table' || t.kind === 'column',
  connectable: (t) => t.kind === 'table' || t.kind === 'column',

  getText(m, t) {
    if (t.kind === 'table') return { value: tableAt(m, t.id)?.name ?? '' }
    if (t.kind === 'columns') {
      const tb = tableAt(m, t.id)
      return tb ? { value: tb.columns.map((c) => `${c.name} ${c.type}${c.settings.length ? ` [${c.settings.join(', ')}]` : ''}`).join('\n'), multiline: true, placeholder: 'id integer [pk]\nname varchar [not null]' } : null
    }
    if (t.kind === 'column') return { value: colAt(m, t.id)?.name ?? '' }
    if (t.kind === 'type') return { value: colAt(m, t.id)?.type ?? '' }
    return null
  },
  setText(m, t, v) {
    if (t.kind === 'table') return renameTable(m, Number(t.id), v)
    if (t.kind === 'column') return renameColumn(m, t.id, v)
    const r = clone(m)
    if (t.kind === 'type') {
      const c = colAt(r, t.id)
      if (c && v.trim()) c.type = v.trim().replace(/\s+/g, '_')
      return r
    }
    // Columnas en texto: se reutiliza el parser con una tabla de mentira
    const tb = r.items[Number(t.id)] as Table
    try {
      const parsed = parseDbml(`Table x {\n${v}\n}`).items[0] as Table
      tb.columns = parsed.columns
    } catch {
      return m
    }
    return r
  },

  connect(m, from, to, t) {
    const path = (x: { kind: string; id: string }) => {
      const [ti, ci] = x.id.split(':').map(Number)
      const tb = m.items[ti] as Table
      return `${tb.name}.${tb.columns[ci].name}`
    }
    if (from.kind === 'column' && to?.kind === 'column' && to.id !== from.id) return { model: addRef(m, path(from), path(to)) }
    const fromTi = Number(from.id.split(':')[0])
    if (to && (to.kind === 'table' || to.kind === 'column')) {
      const toTi = Number(to.id.split(':')[0])
      if (toTi === fromTi) return null
      if (from.kind === 'column') {
        const b = m.items[toTi] as Table
        const pk = b.columns.find(isPk) ?? b.columns[0]
        return pk ? { model: addRef(m, path(from), `${b.name}.${pk.name}`) } : null
      }
      return { model: linkTables(m, fromTi, toTi) }
    }
    if (to) return null
    const n = newTable(m, t)
    return { model: linkTables(n.model, fromTi, n.ti), edit: { kind: 'table', id: String(n.ti) } }
  },
  create(m, _inside, t) {
    const n = newTable(m, t)
    return { model: n.model, edit: { kind: 'table', id: String(n.ti) } }
  },
  addNext(m, from) {
    if (from.kind !== 'column' && from.kind !== 'table') return null
    const ti = Number(from.id.split(':')[0])
    const r = clone(m)
    const tb = r.items[ti] as Table
    const at = from.kind === 'column' ? Number(from.id.split(':')[1]) + 1 : tb.columns.length
    const name = freshName(
      tb.columns.map((c) => c.name),
      'column',
    )
    tb.columns.splice(at, 0, { name, type: 'varchar', settings: [] })
    return { model: r, edit: { kind: 'column', id: colId(ti, at) }, select: [{ kind: 'column', id: colId(ti, at) }] }
  },
  remove(m, ts) {
    return removeThings(
      m,
      ts.filter((x) => x.kind === 'table').map((x) => Number(x.id)),
      ts.filter((x) => x.kind === 'column').map((x) => x.id),
    )
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'table') {
      const tb = tableAt(m, target.id)
      if (!tb) return []
      const ti = Number(target.id)
      return [
        { type: 'button', icon: 'edit', title: t('dbml.renameTable'), onClick: () => edit(target) },
        { type: 'button', icon: 'list', title: t('dbml.editColumns'), onClick: () => edit({ kind: 'columns', id: target.id }) },
        {
          type: 'menu',
          id: 'color',
          icon: 'palette',
          title: t('dbml.headerColor'),
          layout: 'colors',
          items: [
            ...COLORS.filter((c) => c !== '#ffffff').map((c) => ({
              label: c,
              swatch: c,
              onClick: () => {
                const r = clone(m)
                const x = r.items[ti] as Table
                x.settings = [...x.settings.filter((s) => !/^headercolor/i.test(s)), `headercolor: ${c}`]
                apply(r)
              },
            })),
            {
              label: t('node.noColor'),
              onClick: () => {
                const r = clone(m)
                const x = r.items[ti] as Table
                x.settings = x.settings.filter((s) => !/^headercolor/i.test(s))
                apply(r)
              },
            },
          ],
        },
        { type: 'connect', icon: 'link', title: t('dbml.connectTable') },
        {
          type: 'button',
          icon: 'add-below',
          title: t('dbml.addColumn'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'trash', title: t('dbml.deleteTable'), danger: true, onClick: () => apply(removeThings(m, [ti], [])) },
      ]
    }
    if (target.kind === 'column') {
      const c = colAt(m, target.id)
      if (!c) return []
      const [ti, ci] = target.id.split(':').map(Number)
      const mv = (d: number) => {
        const r = clone(m)
        const j = moveItem((r.items[ti] as Table).columns, ci, d)
        apply({ model: r, select: [{ kind: 'column', id: colId(ti, j) }] })
      }
      return [
        { type: 'button', icon: 'edit', title: t('dbml.renameColumn'), onClick: () => edit(target) },
        { type: 'button', icon: 'tag', title: t('dbml.type'), onClick: () => edit({ kind: 'type', id: target.id }) },
        { type: 'button', icon: 'key', title: t('dbml.pk'), active: isPk(c), onClick: () => apply(toggleSetting(m, target.id, 'pk')) },
        { type: 'button', icon: 'star', title: t('dbml.notNull'), active: hasSetting(c, 'not null'), onClick: () => apply(toggleSetting(m, target.id, 'not null')) },
        { type: 'button', icon: 'check', title: t('dbml.unique'), active: hasSetting(c, 'unique'), onClick: () => apply(toggleSetting(m, target.id, 'unique')) },
        { type: 'connect', icon: 'link', title: t('dbml.connectColumn') },
        { type: 'button', icon: 'up', title: t('seq.moveUp'), onClick: () => mv(-1) },
        { type: 'button', icon: 'down', title: t('seq.moveDown'), onClick: () => mv(1) },
        {
          type: 'button',
          icon: 'add-below',
          title: t('dbml.addColumn'),
          onClick: () => {
            const ch = adapter.addNext!(m, target, t)
            if (ch) apply(ch)
          },
        },
        { type: 'button', icon: 'trash', title: t('dbml.deleteColumn'), danger: true, onClick: () => apply(removeThings(m, [], [target.id])) },
        { type: 'tag', text: c.type },
      ]
    }
    if (target.kind === 'ref') {
      const ref = allRefs(m).find((r) => r.id === target.id)
      if (!ref) return []
      const setOp = (op: RefOp) => {
        const r = clone(m)
        const p = target.id.split(':').map((x, i) => (i ? Number(x) : x))
        if (p[0] === 'r') (r.items[p[1] as number] as { op: RefOp }).op = op
        else {
          const col = (r.items[p[1] as number] as Table).columns[p[2] as number]
          col.settings[p[3] as number] = col.settings[p[3] as number].replace(/^(ref\s*:\s*)(<>|>|<|-)/i, `$1${op}`)
        }
        apply(r)
      }
      const del = () => {
        const r = clone(m)
        const p = target.id.split(':')
        if (p[0] === 'r') r.items.splice(Number(p[1]), 1)
        else (r.items[Number(p[1])] as Table).columns[Number(p[2])].settings.splice(Number(p[3]), 1)
        apply(r)
      }
      return [
        {
          type: 'menu',
          id: 'op',
          icon: 'arrow',
          title: t('dbml.relType'),
          items: OPS.map((op) => ({ label: t(`dbml.op.${op}`), hint: op, active: ref.op === op, onClick: () => setOp(op) })),
        },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: del },
        { type: 'tag', text: `${ref.from} ${ref.op} ${ref.to}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    return [{ type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: adapter.remove!(m, sel), select: [] } as Change<DbmlModel>) }]
  },
}

export const dbmlDef: DiagramDef<DbmlModel> = {
  id: 'dbml',
  family: 'DBML',
  labelKey: 'type.dbml',
  engine: 'dbml',
  codeName: 'DBML',
  detect: (code) => {
    const first = code
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('//'))
    return !!first && /^(Table|Ref|Enum|Project|TableGroup)\b/i.test(first)
  },
  parse: parseDbml,
  serialize: serializeDbml,
  render: (code, { dark }) => renderGraphviz(dbmlToDot(parseDbml(code), dark), dark),
  adapter,
  stats: (m, t) => t('dbml.stats', { t: tables(m).length, r: allRefs(m).length }),
  addLabelKey: 'dbml.add',
  add: (m, t) => adapter.create!(m, null, t)!,
  templates: [
    {
      nameKey: 'template.dbml.blog',
      code: {
        es: `Table usuarios [headercolor: #3b82f6] {
  id integer [pk, increment]
  nombre varchar [not null]
  email varchar [unique, not null]
  creado timestamp
}

Table articulos {
  id integer [pk, increment]
  autor_id integer [not null]
  titulo varchar
  cuerpo text
  publicado boolean
}

Table comentarios {
  id integer [pk, increment]
  articulo_id integer [ref: > articulos.id]
  usuario_id integer
  texto text
}

Ref: articulos.autor_id > usuarios.id
Ref: comentarios.usuario_id > usuarios.id
`,
        en: `Table users [headercolor: #3b82f6] {
  id integer [pk, increment]
  name varchar [not null]
  email varchar [unique, not null]
  created_at timestamp
}

Table posts {
  id integer [pk, increment]
  author_id integer [not null]
  title varchar
  body text
  published boolean
}

Table comments {
  id integer [pk, increment]
  post_id integer [ref: > posts.id]
  user_id integer
  body text
}

Ref: posts.author_id > users.id
Ref: comments.user_id > users.id
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'Table tabla {\n  id integer [pk]\n}\n', en: 'Table table1 {\n  id integer [pk]\n}\n' } },
  ],
}
