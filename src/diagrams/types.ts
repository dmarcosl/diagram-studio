// Contrato común de todos los tipos de diagrama.
// Cada tipo aporta: detección, parser, serializador, plantillas y un adaptador
// que le dice al canvas genérico qué se puede hacer con cada elemento.
import type { ReactNode } from 'react'
import type { Lang, MessageKey, TFunc } from '../i18n'

export type DiagramId =
  | 'mermaid-flowchart'
  | 'mermaid-sequence'
  | 'mermaid-class'
  | 'mermaid-state'
  | 'mermaid-er'
  | 'mermaid-gantt'
  | 'mermaid-mindmap'
  | 'mermaid-timeline'
  | 'mermaid-journey'
  | 'mermaid-git'
  | 'mermaid-kanban'
  | 'mermaid-pie'
  | 'graphviz-dot'
  | 'd2'
  | 'nomnoml'
  | 'dbml'
  | 'wavedrom'

/** Un elemento interactivo del diagrama: tipo + identificador dentro del modelo. */
export interface Target {
  kind: string
  id: string
}

export const sameTarget = (a: Target | null | undefined, b: Target | null | undefined) => !!a && !!b && a.kind === b.kind && a.id === b.id

export interface MenuItem {
  label: string
  hint?: string
  active?: boolean
  swatch?: string
  onClick: () => void
}

export type ToolItem =
  | { type: 'button'; icon: string; title: string; onClick: () => void; danger?: boolean; active?: boolean }
  | { type: 'connect'; icon: string; title: string }
  | { type: 'menu'; id: string; icon: string; title: string; items: MenuItem[]; layout?: 'list' | 'grid' | 'colors' }
  | { type: 'tag'; text: string }

/** Resultado de una operación: modelo nuevo y, opcionalmente, un elemento a editar tras el render. */
export interface Change<M> {
  model: M
  edit?: Target
  select?: Target[]
}

export interface AdapterCtx<M> {
  model: M
  t: TFunc
  apply: (c: Change<M> | M) => void
  edit: (t: Target) => void
  selected: Target[]
}

export interface EditSpec {
  value: string
  multiline?: boolean
  placeholder?: string
}

export interface CanvasAdapter<M> {
  /** Anota el SVG con data-ds-kind / data-ds-id y añade zonas de impacto. */
  index(svg: SVGSVGElement, model: M): void
  /** Elemento visual al que se ancla un objetivo "virtual" (p. ej. los miembros de una clase). */
  anchor?(t: Target): Target
  /** Dónde colocar la barra flotante de cada tipo de elemento. */
  placement?(t: Target): 'above' | 'top-left' | 'mid'
  getText?(model: M, t: Target): EditSpec | null
  setText?(model: M, t: Target, value: string): M
  toolbar(t: Target, ctx: AdapterCtx<M>): ToolItem[]
  /** Elementos desde los que se puede arrastrar para conectar. */
  connectable?(t: Target): boolean
  /** Conectar from → to (to = null: soltado en vacío). */
  connect?(model: M, from: Target, to: Target | null, t: TFunc): Change<M> | null
  /** Doble clic en vacío (o dentro de un contenedor). */
  create?(model: M, inside: Target | null, t: TFunc): Change<M> | null
  /** Clic sobre un elemento, con la posición (para elementos con zonas, como las celdas de una señal). */
  click?(model: M, t: Target, info: { el: Element; clientX: number; clientY: number }): Change<M> | null
  /** Tab sobre un elemento seleccionado. */
  addNext?(model: M, from: Target, t: TFunc): Change<M> | null
  selectable?(t: Target): boolean
  remove?(model: M, targets: Target[]): M
  selectionActions?(sel: Target[], ctx: AdapterCtx<M>): ToolItem[]
  emptyHintKey?: MessageKey
  hintKey: MessageKey
  isEmpty?(model: M): boolean
}

export interface Template {
  nameKey: MessageKey
  code: Record<Lang, string>
}

export interface DiagramDef<M> {
  id: DiagramId
  family: 'Mermaid' | 'Graphviz' | 'D2' | 'nomnoml' | 'DBML' | 'WaveDrom'
  labelKey: MessageKey
  engine: 'mermaid' | 'graphviz' | 'd2' | 'nomnoml' | 'wavedrom' | 'dbml'
  /** Nombre del lenguaje del código (para la cabecera del panel); por defecto Mermaid */
  codeName?: string
  /** Renderizador propio; si no hay, se usa el del motor (Mermaid o Graphviz) */
  render?(code: string, opts: { dark: boolean }): Promise<string>
  /** ¿Este código es de este tipo? (se mira la cabecera) */
  detect(code: string): boolean
  parse(code: string): M
  serialize(model: M): string
  templates: Template[]
  adapter: CanvasAdapter<M>
  stats(model: M, t: TFunc): string
  /** Botón "+" de la barra superior */
  addLabelKey?: MessageKey
  add?(model: M, t: TFunc): Change<M>
  /** Controles específicos de la barra superior (dirección, etc.) */
  controls?(model: M | null, apply: (m: M) => void, t: TFunc): ReactNode
}

/** Primera línea significativa (sin frontmatter, directivas ni comentarios). */
export function headerLine(code: string): string {
  const lines = code.split(/\r?\n/)
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (lines[i]?.trim() === '---') {
    i++
    while (i < lines.length && lines[i].trim() !== '---') i++
    i++
  }
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t || t.startsWith('%%') || t.startsWith('//') || t.startsWith('#') || t.startsWith('/*')) continue
    return t
  }
  return ''
}

/** Divide el código en preámbulo (frontmatter, directivas) y resto, con el número de línea de inicio. */
export function splitPreamble(code: string): { preamble: string[]; lines: string[]; start: number } {
  const lines = code.split(/\r?\n/)
  const preamble: string[] = []
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (lines[i]?.trim() === '---') {
    const s = i
    i++
    while (i < lines.length && lines[i].trim() !== '---') i++
    preamble.push(...lines.slice(s, i + 1))
    i++
  }
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t) continue
    if (t.startsWith('%%')) {
      preamble.push(lines[i])
      continue
    }
    break
  }
  return { preamble, lines, start: i }
}
