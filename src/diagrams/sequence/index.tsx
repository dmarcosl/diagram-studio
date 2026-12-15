import type { CanvasAdapter, Change, DiagramDef, Target, ToolItem } from '../types'
import { headerLine } from '../types'
import { freshName } from '../common'
import { addHit, mark, sortByTrailing } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { ARROWS, BLOCKS, blockEnd, blocksByEnd, parseSequence, serializeSequence, type Arrow, type BlockKind, type NotePos, type SeqModel, type Stmt } from './model'

const clone = (m: SeqModel): SeqModel => structuredClone(m)

// ---------- Anotación del SVG ----------
function index(svg: SVGSVGElement, m: SeqModel) {
  const ids = new Set(m.participants.map((p) => p.id))
  // Participantes: caja superior (el <g> que la envuelve si lo hay) y línea de vida
  svg.querySelectorAll('.actor-top').forEach((el) => {
    const name = el.getAttribute('name') ?? el.getAttribute('data-id')
    if (!name || !ids.has(name)) return
    const parent = el.parentElement
    const target = el.tagName === 'g' ? el : parent?.getAttribute('data-id') === name ? parent : el
    mark(target, 'participant', name)
  })
  svg.querySelectorAll('line.actor-line').forEach((el) => {
    const name = el.getAttribute('name') ?? el.getAttribute('data-id')
    if (name && ids.has(name)) addHit(el, 'participant', name)
  })

  // Mensajes: en orden de aparición
  const msgIdx: number[] = []
  const noteIdx: number[] = []
  m.stmts.forEach((s, i) => (s.t === 'msg' ? msgIdx.push(i) : s.t === 'note' ? noteIdx.push(i) : null))
  const lines = Array.from(svg.querySelectorAll('.messageLine0, .messageLine1'))
  const texts = Array.from(svg.querySelectorAll('text.messageText'))
  if (lines.length === msgIdx.length) {
    lines.forEach((el, k) => {
      const id = String(msgIdx[k])
      mark(el, 'msg', id)
      addHit(el, 'msg', id)
    })
    if (texts.length === msgIdx.length) texts.forEach((el, k) => mark(el, 'msg', String(msgIdx[k])))
  }

  // Notas y bloques: grupos con data-id, en orden
  const groups = sortByTrailing(Array.from(svg.querySelectorAll('g[data-id]')).filter((g) => /^i\d+$/.test(g.getAttribute('data-id') ?? '')))
  const notes = groups.filter((g) => g.querySelector(':scope > rect.note'))
  if (notes.length === noteIdx.length) notes.forEach((g, k) => mark(g, 'note', String(noteIdx[k])))
  const blocks = groups.filter((g) => g.querySelector(':scope > .loopLine'))
  const order = blocksByEnd(m.stmts)
  if (blocks.length === order.length) blocks.forEach((g, k) => mark(g, 'block', String(order[k])))
}

// ---------- Operaciones ----------
const msgAt = (m: SeqModel, i: number) => m.stmts[i] as Extract<Stmt, { t: 'msg' }>

function addParticipant(m: SeqModel, t: TFunc): { model: SeqModel; id: string } {
  const r = clone(m)
  const id = freshName(
    r.participants.map((p) => p.id),
    'P',
  )
  r.participants.push({ id, alias: t('seq.newParticipant'), type: 'participant' })
  return { model: r, id }
}

function removeParticipant(m: SeqModel, id: string): SeqModel {
  const r = clone(m)
  r.participants = r.participants.filter((p) => p.id !== id)
  r.stmts = r.stmts.filter((s) => {
    if (s.t === 'msg') return s.from !== id && s.to !== id
    if (s.t === 'note') return !s.actors.includes(id)
    if (s.t === 'activate' || s.t === 'deactivate') return s.actor !== id
    return true
  })
  return r
}

function moveParticipant(m: SeqModel, id: string, d: number): SeqModel {
  const r = clone(m)
  const i = r.participants.findIndex((p) => p.id === id)
  const j = i + d
  if (i < 0 || j < 0 || j >= r.participants.length) return m
  ;[r.participants[i], r.participants[j]] = [r.participants[j], r.participants[i]]
  return r
}

/** Rango [ini, fin] de una sentencia: para un bloque incluye hasta su 'end'. */
const span = (m: SeqModel, i: number): [number, number] => (m.stmts[i]?.t === 'open' ? [i, blockEnd(m.stmts, i)] : [i, i])

/** Mueve una sentencia (o bloque entero) una posición arriba/abajo, saltando bloques vecinos completos. */
function moveStmt(m: SeqModel, i: number, d: -1 | 1): { model: SeqModel; index: number } {
  const [a, b] = span(m, i)
  const r = clone(m)
  const chunk = r.stmts.slice(a, b + 1)
  if (d < 0) {
    if (a === 0) return { model: m, index: i }
    // Si arriba hay un 'end', se mete dentro de ese bloque; si hay un 'open', sale del bloque
    const prev = a - 1
    r.stmts.splice(a, chunk.length)
    r.stmts.splice(prev, 0, ...chunk)
    return { model: r, index: prev }
  }
  if (b >= r.stmts.length - 1) return { model: m, index: i }
  r.stmts.splice(a, chunk.length)
  r.stmts.splice(a + 1, 0, ...chunk)
  return { model: r, index: a + 1 }
}

function insertAfter(m: SeqModel, i: number, s: Stmt): { model: SeqModel; index: number } {
  const r = clone(m)
  const at = i < 0 ? r.stmts.length : span(m, i)[1] + 1
  r.stmts.splice(at, 0, s)
  return { model: r, index: at }
}

function removeStmts(m: SeqModel, idxs: number[]): SeqModel {
  const r = clone(m)
  const drop = new Set<number>()
  for (const i of idxs) {
    const [a, b] = span(m, i)
    for (let k = a; k <= b; k++) drop.add(k)
  }
  r.stmts = r.stmts.filter((_, k) => !drop.has(k))
  return r
}

/** Quita un bloque conservando su contenido (y sus ramas else/and). */
function unwrap(m: SeqModel, open: number): SeqModel {
  const end = blockEnd(m.stmts, open)
  const r = clone(m)
  let d = 0
  r.stmts = r.stmts.filter((s, k) => {
    if (k < open || k > end) return true
    if (k === open || k === end) return false
    if (s.t === 'open') d++
    if (s.t === 'end') d--
    return !(s.t === 'else' && d === 0)
  })
  return r
}

/** Envuelve las sentencias i..j (contiguas, mismo nivel) en un bloque. */
function wrap(m: SeqModel, idxs: number[], block: BlockKind, label: string): { model: SeqModel; open: number } {
  const ranges = idxs.map((i) => span(m, i))
  const a = Math.min(...ranges.map((x) => x[0]))
  const b = Math.max(...ranges.map((x) => x[1]))
  const r = clone(m)
  r.stmts.splice(b + 1, 0, { t: 'end' })
  r.stmts.splice(a, 0, { t: 'open', block, label })
  return { model: r, open: a }
}

const ELSE_KW: Partial<Record<BlockKind, 'else' | 'and' | 'option'>> = { alt: 'else', par: 'and', critical: 'option' }

// ---------- Adaptador ----------
const adapter: CanvasAdapter<SeqModel> = {
  index,
  hintKey: 'seq.hint',
  emptyHintKey: 'seq.empty',
  isEmpty: (m) => m.participants.length === 0,
  placement: (t) => (t.kind === 'msg' ? 'mid' : t.kind === 'block' ? 'top-left' : 'above'),
  selectable: (t) => t.kind === 'msg' || t.kind === 'note' || t.kind === 'participant',
  connectable: (t) => t.kind === 'participant',

  getText(m, t) {
    if (t.kind === 'participant') {
      const p = m.participants.find((x) => x.id === t.id)
      return p ? { value: p.alias ?? p.id } : null
    }
    const s = m.stmts[Number(t.id)]
    if (!s) return null
    if (s.t === 'msg' || s.t === 'note') return { value: s.text }
    if (s.t === 'open') return { value: s.label }
    return null
  },
  setText(m, t, v) {
    const r = clone(m)
    if (t.kind === 'participant') {
      const p = r.participants.find((x) => x.id === t.id)
      if (p) p.alias = v.trim() && v.trim() !== p.id ? v.trim() : undefined
      return r
    }
    const s = r.stmts[Number(t.id)]
    if (s && (s.t === 'msg' || s.t === 'note')) s.text = v
    else if (s && s.t === 'open') s.label = v
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'participant') {
      const { model, index } = insertAfter(m, -1, { t: 'msg', from: from.id, to: to.id, arrow: '->>', text: t('seq.newMessage') })
      return { model, edit: { kind: 'msg', id: String(index) } }
    }
    if (to) return null
    const added = addParticipant(m, t)
    const { model, index } = insertAfter(added.model, -1, { t: 'msg', from: from.id, to: added.id, arrow: '->>', text: t('seq.newMessage') })
    return { model, edit: { kind: 'msg', id: String(index) } }
  },
  create(m, inside, t) {
    if (inside) return null
    const { model, id } = addParticipant(m, t)
    return { model, edit: { kind: 'participant', id } }
  },
  remove(m, ts) {
    let r = removeStmts(
      m,
      ts.filter((x) => x.kind !== 'participant').map((x) => Number(x.id)),
    )
    for (const p of ts.filter((x) => x.kind === 'participant')) r = removeParticipant(r, p.id)
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    if (target.kind === 'participant') {
      const p = m.participants.find((x) => x.id === target.id)
      if (!p) return []
      const pi = m.participants.indexOf(p)
      return [
        { type: 'button', icon: 'edit', title: t('seq.rename'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'ptype',
          icon: 'shape',
          title: t('seq.participantType'),
          items: (['participant', 'actor'] as const).map((ty) => ({
            label: t(`seq.type.${ty}`),
            active: p.type === ty,
            onClick: () => {
              const r = clone(m)
              r.participants[pi].type = ty
              apply(r)
            },
          })),
        },
        { type: 'connect', icon: 'link', title: t('seq.connect') },
        {
          type: 'button',
          icon: 'note',
          title: t('seq.addNote'),
          onClick: () => {
            const { model, index } = insertAfter(m, -1, { t: 'note', pos: 'right of', actors: [p.id], text: t('seq.newNote') })
            apply({ model, edit: { kind: 'note', id: String(index) } })
          },
        },
        { type: 'button', icon: 'left', title: t('seq.moveLeft'), onClick: () => apply(moveParticipant(m, p.id, -1)) },
        { type: 'button', icon: 'right', title: t('seq.moveRight'), onClick: () => apply(moveParticipant(m, p.id, 1)) },
        { type: 'button', icon: 'trash', title: t('seq.deleteParticipant'), danger: true, onClick: () => apply(removeParticipant(m, p.id)) },
        { type: 'tag', text: p.id },
      ]
    }
    const i = Number(target.id)
    const s = m.stmts[i]
    if (!s) return []
    const move = (d: -1 | 1): ToolItem => ({
      type: 'button',
      icon: d < 0 ? 'up' : 'down',
      title: t(d < 0 ? 'seq.moveUp' : 'seq.moveDown'),
      onClick: () => {
        const r = moveStmt(m, i, d)
        apply({ model: r.model, select: [{ kind: target.kind, id: String(r.index) }] })
      },
    })
    const wrapMenu: ToolItem = {
      type: 'menu',
      id: 'wrap',
      icon: 'group',
      title: t('seq.wrap'),
      items: BLOCKS.map((b) => ({
        label: t(`seq.block.${b}`),
        hint: b,
        onClick: () => {
          const r = wrap(m, [i], b, '')
          apply({ model: r.model, edit: { kind: 'block', id: String(r.open) } })
        },
      })),
    }
    if (s.t === 'msg') {
      return [
        { type: 'button', icon: 'edit', title: t('seq.editMessage'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'arrow',
          icon: 'arrow',
          title: t('seq.arrow'),
          layout: 'grid',
          items: ARROWS.map((a) => ({
            label: t(`seq.arrow.${a}`),
            hint: a,
            active: s.arrow === a,
            onClick: () => {
              const r = clone(m)
              msgAt(r, i).arrow = a as Arrow
              apply(r)
            },
          })),
        },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () => {
            const r = clone(m)
            const x = msgAt(r, i)
            ;[x.from, x.to] = [x.to, x.from]
            apply(r)
          },
        },
        move(-1),
        move(1),
        {
          type: 'button',
          icon: 'plus',
          title: t('seq.addReply'),
          onClick: () => {
            const { model, index } = insertAfter(m, i, { t: 'msg', from: s.to, to: s.from, arrow: '-->>', text: t('seq.newReply') })
            apply({ model, edit: { kind: 'msg', id: String(index) } })
          },
        },
        wrapMenu,
        { type: 'button', icon: 'trash', title: t('seq.deleteMessage'), danger: true, onClick: () => apply(removeStmts(m, [i])) },
      ]
    }
    if (s.t === 'note') {
      return [
        { type: 'button', icon: 'edit', title: t('seq.editNote'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'pos',
          icon: 'shape',
          title: t('seq.notePosition'),
          items: (['left of', 'right of', 'over'] as NotePos[]).map((pos) => ({
            label: t(`seq.pos.${pos.replace(' of', '')}`),
            hint: pos,
            active: s.pos === pos,
            onClick: () => {
              const r = clone(m)
              const n = r.stmts[i] as Extract<Stmt, { t: 'note' }>
              n.pos = pos
              if (pos !== 'over') n.actors = n.actors.slice(0, 1)
              apply(r)
            },
          })),
        },
        move(-1),
        move(1),
        { type: 'button', icon: 'trash', title: t('seq.deleteNote'), danger: true, onClick: () => apply(removeStmts(m, [i])) },
      ]
    }
    if (s.t === 'open') {
      const kw = ELSE_KW[s.block]
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('seq.editBlock'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'btype',
          icon: 'shape',
          title: t('seq.blockType'),
          items: BLOCKS.map((b) => ({
            label: t(`seq.block.${b}`),
            hint: b,
            active: s.block === b,
            onClick: () => {
              const r = clone(m)
              ;(r.stmts[i] as Extract<Stmt, { t: 'open' }>).block = b
              // Las ramas cambian de palabra clave según el bloque
              const end = blockEnd(r.stmts, i)
              let d = 0
              for (let k = i + 1; k < end; k++) {
                const x = r.stmts[k]
                if (x.t === 'open') d++
                else if (x.t === 'end') d--
                else if (x.t === 'else' && d === 0 && ELSE_KW[b]) x.kw = ELSE_KW[b]!
              }
              apply(r)
            },
          })),
        },
      ]
      if (kw)
        items.push({
          type: 'button',
          icon: 'plus',
          title: t('seq.addBranch'),
          onClick: () => {
            const r = clone(m)
            const end = blockEnd(r.stmts, i)
            r.stmts.splice(end, 0, { t: 'else', kw, label: '' }, { t: 'msg', ...firstPair(m), arrow: '->>', text: t('seq.newMessage') })
            apply({ model: r, edit: { kind: 'msg', id: String(end + 1) } })
          },
        })
      items.push(move(-1), move(1))
      items.push({ type: 'button', icon: 'ungroup', title: t('seq.unwrap'), onClick: () => apply(unwrap(m, i)) })
      items.push({ type: 'button', icon: 'trash', title: t('seq.deleteBlock'), danger: true, onClick: () => apply(removeStmts(m, [i])) })
      items.push({ type: 'tag', text: s.block })
      return items
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const stmts = sel.filter((s) => s.kind !== 'participant').map((s) => Number(s.id))
    const items: ToolItem[] = []
    if (stmts.length)
      for (const b of ['loop', 'alt', 'opt'] as const)
        items.push({
          type: 'button',
          icon: 'group',
          title: t(`seq.wrapIn.${b}`),
          onClick: () => {
            const r = wrap(m, stmts, b, '')
            apply({ model: r.model, edit: { kind: 'block', id: String(r.open) }, select: [] })
          },
        })
    items.push({ type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: adapter.remove!(m, sel), select: [] }) })
    return items
  },
}

function firstPair(m: SeqModel): { from: string; to: string } {
  const a = m.participants[0]?.id ?? 'A'
  const b = m.participants[1]?.id ?? a
  return { from: a, to: b }
}

export const sequenceDef: DiagramDef<SeqModel> = {
  id: 'mermaid-sequence',
  family: 'Mermaid',
  labelKey: 'type.sequence',
  engine: 'mermaid',
  detect: (code) => /^sequenceDiagram\b/.test(headerLine(code)),
  parse: parseSequence,
  serialize: serializeSequence,
  adapter,
  stats: (m, t) => t('seq.stats', { p: m.participants.length, m: m.stmts.filter((s) => s.t === 'msg').length }),
  addLabelKey: 'seq.addParticipant',
  add: (m, t): Change<SeqModel> => {
    const { model, id } = addParticipant(m, t)
    return { model, edit: { kind: 'participant', id } as Target }
  },
  templates: [
    {
      nameKey: 'template.seq.login',
      code: {
        es: `sequenceDiagram
    actor U as Usuario
    participant W as Web
    participant A as API
    participant D as Base de datos
    U->>W: Introduce credenciales
    W->>+A: POST /login
    A->>D: Buscar usuario
    D-->>A: Usuario
    alt Contraseña correcta
        A-->>W: Token
        W-->>U: Bienvenido
    else Contraseña incorrecta
        A-->>-W: 401
        W-->>U: Error de acceso
    end
    Note right of W: El token se guarda en una cookie
`,
        en: `sequenceDiagram
    actor U as User
    participant W as Web
    participant A as API
    participant D as Database
    U->>W: Enter credentials
    W->>+A: POST /login
    A->>D: Find user
    D-->>A: User
    alt Correct password
        A-->>W: Token
        W-->>U: Welcome
    else Wrong password
        A-->>-W: 401
        W-->>U: Access error
    end
    Note right of W: The token is stored in a cookie
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'sequenceDiagram\n', en: 'sequenceDiagram\n' } },
  ],
}
