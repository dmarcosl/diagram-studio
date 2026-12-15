// Modelo del diagrama de Gantt.
import { ParseError } from '../parseError'
import { splitPreamble } from '../types'

export const TAGS = ['done', 'active', 'crit', 'milestone'] as const
export type Tag = (typeof TAGS)[number]

export interface GanttTask {
  name: string
  tags: Tag[]
  id?: string
  /** Fecha de inicio o "after <id>" */
  start?: string
  /** Fecha de fin o duración (3d, 1w…) */
  end: string
}

export interface GanttSection {
  /** undefined: tareas anteriores a cualquier sección */
  name?: string
  tasks: GanttTask[]
}

export interface GanttModel {
  preamble: string[]
  /** Líneas de configuración (title, dateFormat, excludes, click…) en su orden */
  settings: string[]
  sections: GanttSection[]
}

const SETTING_RE = /^(title|dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|weekday|weekend|inclusiveEndDates|topAxis|displayMode|accTitle|accDescr|click)\b/

export function parseTaskMeta(meta: string): Omit<GanttTask, 'name'> {
  const parts = meta
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const tags: Tag[] = []
  while (parts.length && (TAGS as readonly string[]).includes(parts[0])) tags.push(parts.shift() as Tag)
  if (parts.length >= 3) return { tags, id: parts[0], start: parts[1], end: parts.slice(2).join(', ') }
  if (parts.length === 2) return { tags, start: parts[0], end: parts[1] }
  return { tags, end: parts[0] ?? '1d' }
}

export function taskMeta(t: GanttTask): string {
  const parts: string[] = [...t.tags]
  if (t.id && t.start) parts.push(t.id, t.start, t.end)
  else if (t.start) parts.push(t.start, t.end)
  else parts.push(t.end)
  return parts.join(', ')
}

export function parseGantt(code: string): GanttModel {
  const { preamble, lines, start } = splitPreamble(code)
  if (!/^gantt\s*$/.test(lines[start]?.trim() ?? '')) throw new ParseError('ganttHeader', start + 1)
  const m: GanttModel = { preamble, settings: [], sections: [] }
  let cur: GanttSection | null = null
  for (let i = start + 1; i < lines.length; i++) {
    const s = lines[i].trim()
    if (!s) continue
    if (s.startsWith('%%') || SETTING_RE.test(s)) {
      m.settings.push(s)
      continue
    }
    let r: RegExpMatchArray | null
    if ((r = s.match(/^section\s+(.+)$/))) {
      cur = { name: r[1].trim(), tasks: [] }
      m.sections.push(cur)
      continue
    }
    if ((r = s.match(/^(.+?)\s*:\s*(.*)$/))) {
      if (!cur) {
        cur = { tasks: [] }
        m.sections.push(cur)
      }
      cur.tasks.push({ name: r[1].trim(), ...parseTaskMeta(r[2]) })
      continue
    }
    throw new ParseError('unexpected', i + 1, { text: s })
  }
  return m
}

export function serializeGantt(m: GanttModel): string {
  const out = [...m.preamble, 'gantt']
  for (const s of m.settings) out.push(`    ${s}`)
  for (const sec of m.sections) {
    if (sec.name !== undefined) out.push(`    section ${sec.name}`)
    for (const t of sec.tasks) out.push(`        ${t.name} : ${taskMeta(t)}`)
  }
  return out.join('\n') + '\n'
}

/** Lista plana de tareas con su posición [sección, tarea]. */
export const flatTasks = (m: GanttModel) => m.sections.flatMap((s, si) => s.tasks.map((t, ti) => ({ t, si, ti })))
