// gitGraph: secuencia de órdenes git (commit, branch, checkout, merge, cherry-pick).
import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { headerLine, splitPreamble } from '../types'
import { freshName } from '../common'
import { mark } from '../svgUtil'
import { ParseError } from '../parseError'

type Attrs = Record<string, string>
export type Cmd =
  | { t: 'commit'; attrs: Attrs }
  | { t: 'branch'; name: string; attrs: Attrs }
  | { t: 'checkout'; name: string }
  | { t: 'merge'; name: string; attrs: Attrs }
  | { t: 'cherry-pick'; attrs: Attrs }
  | { t: 'raw'; text: string }

export interface GitModel {
  preamble: string[]
  header: string
  cmds: Cmd[]
}

const TYPES = ['NORMAL', 'REVERSE', 'HIGHLIGHT']

/** Lee pares clave: valor ("texto" o PALABRA). */
function parseAttrs(s: string): Attrs {
  const a: Attrs = {}
  const re = /(\w+)\s*:\s*(?:"([^"]*)"|(\S+))/g
  let r: RegExpExecArray | null
  while ((r = re.exec(s))) a[r[1]] = r[2] ?? r[3]
  return a
}
const fmtAttrs = (a: Attrs) =>
  Object.entries(a)
    .map(([k, v]) => (k === 'type' || k === 'order' ? `${k}: ${v}` : `${k}: "${v.replace(/"/g, "'")}"`))
    .join(' ')

export function parseGit(code: string): GitModel {
  const { preamble, lines, start } = splitPreamble(code)
  const header = lines[start]?.trim() ?? ''
  if (!/^gitGraph\b/.test(header)) throw new ParseError('gitHeader', start + 1)
  const m: GitModel = { preamble, header, cmds: [] }
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s) continue
    let r: RegExpMatchArray | null
    if (s.startsWith('%%') || /^(accTitle|accDescr)\b/.test(s)) m.cmds.push({ t: 'raw', text: s })
    else if ((r = s.match(/^commit\b(.*)$/))) m.cmds.push({ t: 'commit', attrs: parseAttrs(r[1]) })
    else if ((r = s.match(/^branch\s+("[^"]+"|\S+)(.*)$/))) m.cmds.push({ t: 'branch', name: r[1].replace(/"/g, ''), attrs: parseAttrs(r[2]) })
    else if ((r = s.match(/^(?:checkout|switch)\s+("[^"]+"|\S+)$/))) m.cmds.push({ t: 'checkout', name: r[1].replace(/"/g, '') })
    else if ((r = s.match(/^merge\s+("[^"]+"|\S+)(.*)$/))) m.cmds.push({ t: 'merge', name: r[1].replace(/"/g, ''), attrs: parseAttrs(r[2]) })
    else if ((r = s.match(/^cherry-pick\b(.*)$/))) m.cmds.push({ t: 'cherry-pick', attrs: parseAttrs(r[1]) })
    else throw new ParseError('unexpected', i + 1, { text: s })
  }
  return m
}

export function serializeGit(m: GitModel): string {
  const out = [...m.preamble, m.header]
  const q = (n: string) => (/\s/.test(n) ? `"${n}"` : n)
  for (const c of m.cmds) {
    const a = 'attrs' in c && Object.keys(c.attrs).length ? ' ' + fmtAttrs(c.attrs) : ''
    if (c.t === 'raw') out.push(`    ${c.text}`)
    else if (c.t === 'commit') out.push(`    commit${a}`)
    else if (c.t === 'cherry-pick') out.push(`    cherry-pick${a}`)
    else if (c.t === 'checkout') out.push(`    checkout ${q(c.name)}`)
    else out.push(`    ${c.t} ${q(c.name)}${a}`)
  }
  return out.join('\n') + '\n'
}

// ---------- Simulación ----------
/** Rama activa antes de cada orden, y lista de ramas. */
function simulate(m: GitModel) {
  let cur = 'main'
  const branches = ['main']
  const before: string[] = []
  for (const c of m.cmds) {
    before.push(cur)
    if (c.t === 'branch') {
      branches.push(c.name)
      cur = c.name
    } else if (c.t === 'checkout') cur = c.name
  }
  return { before, branches, end: cur }
}

/** Índices de las órdenes que producen un commit (en el orden que los dibuja Mermaid). */
const commitCmds = (m: GitModel) => m.cmds.map((c, i) => (c.t === 'commit' || c.t === 'merge' || c.t === 'cherry-pick' ? i : -1)).filter((i) => i >= 0)

const clone = (m: GitModel): GitModel => structuredClone(m)

function index(svg: SVGSVGElement, m: GitModel) {
  const idx = commitCmds(m)
  // Un commit puede dibujarse con varias formas (merge: dos círculos; destacado: dos rectángulos).
  // Se agrupan por el id de commit que Mermaid pone como clase.
  const groups = new Map<string, Element[]>()
  svg.querySelectorAll('.commit-bullets > .commit').forEach((el) => {
    const key = Array.from(el.classList).find((c) => c !== 'commit' && c !== 'commit-merge' && !/^commit(\d+|-highlight.*|-reverse.*)$/.test(c))
    if (key) groups.set(key, [...(groups.get(key) ?? []), el])
  })
  const list = [...groups.values()]
  if (list.length === idx.length) list.forEach((els, k) => els.forEach((el) => mark(el, 'commit', String(idx[k]))))
  const { branches } = simulate(m)
  svg.querySelectorAll('g.branchLabel').forEach((g) => {
    const name = g.textContent?.trim()
    if (name && branches.includes(name)) mark(g, 'branch', name)
  })
}

function appendOn(m: GitModel, branch: string, ...cmds: Cmd[]): GitModel {
  const r = clone(m)
  if (simulate(r).end !== branch) r.cmds.push({ t: 'checkout', name: branch })
  r.cmds.push(...cmds)
  return r
}

function renameBranch(m: GitModel, from: string, to: string): GitModel {
  const r = clone(m)
  for (const c of r.cmds) if ((c.t === 'branch' || c.t === 'checkout' || c.t === 'merge') && c.name === from) c.name = to
  return r
}

/** Elimina una rama: su creación, sus commits, los checkouts y los merges que la usan. */
function deleteBranch(m: GitModel, name: string): GitModel {
  const { before } = simulate(m)
  const r = clone(m)
  r.cmds = r.cmds.filter((c, i) => {
    if ((c.t === 'branch' || c.t === 'merge') && c.name === name) return false
    if (c.t === 'checkout') return c.name !== name
    if (c.t === 'commit' || c.t === 'cherry-pick') return before[i] !== name
    return true
  })
  // Quita checkouts consecutivos redundantes
  r.cmds = r.cmds.filter((c, i, a) => !(c.t === 'checkout' && a[i + 1]?.t === 'checkout'))
  return r
}

const adapter: CanvasAdapter<GitModel> = {
  index,
  hintKey: 'git.hint',
  isEmpty: (m) => commitCmds(m).length === 0,
  emptyHintKey: 'git.empty',
  anchor: (t) => (t.kind === 'tag' ? { kind: 'commit', id: t.id } : t),
  selectable: (t) => t.kind === 'commit',

  getText(m, t) {
    if (t.kind === 'branch') return { value: t.id }
    const c = m.cmds[Number(t.id)]
    if (!c || !('attrs' in c)) return null
    return t.kind === 'tag' ? { value: c.attrs.tag ?? '', placeholder: 'v1.0' } : { value: c.attrs.id ?? '', placeholder: 'id' }
  },
  setText(m, t, v) {
    const val = v.trim().replace(/"/g, "'")
    if (t.kind === 'branch') return val && !/\s/.test(val) ? renameBranch(m, t.id, val) : m
    const r = clone(m)
    const c = r.cmds[Number(t.id)]
    if (!c || !('attrs' in c)) return m
    const key = t.kind === 'tag' ? 'tag' : 'id'
    if (val) c.attrs[key] = val
    else delete c.attrs[key]
    return r
  },
  create: (m) => ({ model: appendOn(m, simulate(m).end, { t: 'commit', attrs: {} }) }),
  addNext(m, from) {
    if (from.kind !== 'commit') return null
    const r = clone(m)
    const i = Number(from.id) + 1
    r.cmds.splice(i, 0, { t: 'commit', attrs: {} })
    return { model: r, select: [{ kind: 'commit', id: String(i) }] }
  },
  remove(m, ts) {
    const drop = new Set(ts.filter((x) => x.kind === 'commit').map((x) => Number(x.id)))
    let r: GitModel = { ...clone(m), cmds: m.cmds.filter((_, i) => !drop.has(i)) }
    for (const b of ts.filter((x) => x.kind === 'branch')) r = deleteBranch(r, b.id)
    return r
  },

  toolbar(target, { model: m, t, apply, edit }): ToolItem[] {
    const { before, branches } = simulate(m)
    if (target.kind === 'commit') {
      const i = Number(target.id)
      const c = m.cmds[i]
      if (!c || !('attrs' in c)) return []
      const branch = before[i]
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('git.editId'), onClick: () => edit(target) },
        { type: 'button', icon: 'tag', title: t('git.tag'), onClick: () => edit({ kind: 'tag', id: target.id }) },
        {
          type: 'menu',
          id: 'ctype',
          icon: 'shape',
          title: t('git.type'),
          items: TYPES.map((ty) => ({
            label: t(`git.type.${ty}`),
            active: (c.attrs.type ?? 'NORMAL') === ty,
            onClick: () => {
              const r = clone(m)
              const x = r.cmds[i] as Extract<Cmd, { t: 'commit' }>
              if (ty === 'NORMAL') delete x.attrs.type
              else x.attrs.type = ty
              apply(r)
            },
          })),
        },
        {
          type: 'button',
          icon: 'plus',
          title: t('git.commitAfter'),
          onClick: () => {
            const ch = adapter.addNext!(m, target, t)
            if (ch) apply(ch)
          },
        },
        {
          type: 'button',
          icon: 'branch',
          title: t('git.branchHere'),
          onClick: () => {
            const r = clone(m)
            const name = freshName(branches, t('git.newBranch'))
            r.cmds.splice(i + 1, 0, { t: 'branch', name, attrs: {} }, { t: 'commit', attrs: {} }, { t: 'checkout', name: branch })
            apply({ model: r, edit: { kind: 'branch', id: name } })
          },
        },
        { type: 'button', icon: 'trash', title: t('git.deleteCommit'), danger: true, onClick: () => apply(adapter.remove!(m, [target])) },
        { type: 'tag', text: branch },
      ]
      return items
    }
    if (target.kind === 'branch') {
      const name = target.id
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('git.renameBranch'), onClick: () => edit(target) },
        { type: 'button', icon: 'plus', title: t('git.commitOn'), onClick: () => apply(appendOn(m, name, { t: 'commit', attrs: {} })) },
      ]
      const others = branches.filter((b) => b !== name)
      if (others.length)
        items.push({
          type: 'menu',
          id: 'merge',
          icon: 'merge',
          title: t('git.mergeInto'),
          items: others.map((b) => ({ label: b, onClick: () => apply(appendOn(m, b, { t: 'merge', name, attrs: {} })) })),
        })
      if (name !== 'main') items.push({ type: 'button', icon: 'trash', title: t('git.deleteBranch'), danger: true, onClick: () => apply(deleteBranch(m, name)) })
      return items
    }
    return []
  },
}

export const gitDef: DiagramDef<GitModel> = {
  id: 'mermaid-git',
  family: 'Mermaid',
  labelKey: 'type.git',
  engine: 'mermaid',
  detect: (code) => /^gitGraph\b/.test(headerLine(code)),
  parse: parseGit,
  serialize: serializeGit,
  adapter,
  stats: (m, t) => t('git.stats', { c: commitCmds(m).length, b: simulate(m).branches.length }),
  addLabelKey: 'git.add',
  add: (m) => adapter.create!(m, null, (k) => k)!,
  templates: [
    {
      nameKey: 'template.git.feature',
      code: {
        es: `gitGraph
    commit id: "inicio"
    commit id: "estructura"
    branch desarrollo
    commit id: "api"
    branch funcionalidad
    commit id: "login"
    commit id: "tests"
    checkout desarrollo
    merge funcionalidad
    checkout main
    merge desarrollo tag: "v1.0"
    commit id: "hotfix" type: HIGHLIGHT
`,
        en: `gitGraph
    commit id: "init"
    commit id: "scaffold"
    branch develop
    commit id: "api"
    branch feature
    commit id: "login"
    commit id: "tests"
    checkout develop
    merge feature
    checkout main
    merge develop tag: "v1.0"
    commit id: "hotfix" type: HIGHLIGHT
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'gitGraph\n    commit\n', en: 'gitGraph\n    commit\n' } },
  ],
}
