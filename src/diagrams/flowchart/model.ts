// Modelo interno de un flowchart de Mermaid.
// Es la representación estructurada sobre la que actúa el canvas; el código
// se genera a partir de él (serialize) y se reconstruye desde el código (parse).

export type Direction = 'TD' | 'LR' | 'BT' | 'RL'

export type NodeShape =
  | 'rect'
  | 'round'
  | 'stadium'
  | 'subroutine'
  | 'cylinder'
  | 'circle'
  | 'doublecircle'
  | 'diamond'
  | 'hexagon'
  | 'asymmetric'
  | 'parallelogram'
  | 'parallelogram-alt'
  | 'trapezoid'
  | 'trapezoid-alt'

export type EdgeStroke = 'normal' | 'thick' | 'dotted' | 'invisible'
export type EdgeHead = 'arrow' | 'none' | 'circle' | 'cross'

export interface FlowNode {
  id: string
  label: string
  shape: NodeShape
  /** Id del subgrafo que lo contiene */
  parent?: string
  /** Clase aplicada con :::clase */
  cls?: string
}

export interface FlowEdge {
  from: string
  to: string
  label: string
  stroke: EdgeStroke
  head: EdgeHead
  /** Punta también en el origen (<-->, o--o, x--x) */
  bidir: boolean
}

export interface FlowSubgraph {
  id: string
  label: string
  parent?: string
  direction?: Direction
}

export interface FlowModel {
  keyword: 'flowchart' | 'graph'
  direction: Direction
  /** Líneas antes de la cabecera (frontmatter, %%{init}%%) */
  preamble: string[]
  nodes: FlowNode[]
  edges: FlowEdge[]
  subgraphs: FlowSubgraph[]
  /** style <id> <css> */
  styles: Record<string, string>
  /** Sentencias que no se interpretan pero se conservan tal cual (classDef, class, click, linkStyle, comentarios...) */
  passthrough: string[]
}

export const SHAPES: { shape: NodeShape; label: string; open: string; close: string }[] = [
  { shape: 'rect', label: 'Rectángulo', open: '[', close: ']' },
  { shape: 'round', label: 'Redondeado', open: '(', close: ')' },
  { shape: 'stadium', label: 'Estadio', open: '([', close: '])' },
  { shape: 'subroutine', label: 'Subrutina', open: '[[', close: ']]' },
  { shape: 'cylinder', label: 'Base de datos', open: '[(', close: ')]' },
  { shape: 'circle', label: 'Círculo', open: '((', close: '))' },
  { shape: 'doublecircle', label: 'Doble círculo', open: '(((', close: ')))' },
  { shape: 'diamond', label: 'Decisión', open: '{', close: '}' },
  { shape: 'hexagon', label: 'Hexágono', open: '{{', close: '}}' },
  { shape: 'asymmetric', label: 'Bandera', open: '>', close: ']' },
  { shape: 'parallelogram', label: 'Paralelogramo', open: '[/', close: '/]' },
  { shape: 'parallelogram-alt', label: 'Paralelogramo inv.', open: '[\\', close: '\\]' },
  { shape: 'trapezoid', label: 'Trapecio', open: '[/', close: '\\]' },
  { shape: 'trapezoid-alt', label: 'Trapecio inv.', open: '[\\', close: '/]' },
]

export const STROKES: { stroke: EdgeStroke; label: string }[] = [
  { stroke: 'normal', label: 'Normal' },
  { stroke: 'thick', label: 'Gruesa' },
  { stroke: 'dotted', label: 'Punteada' },
  { stroke: 'invisible', label: 'Invisible' },
]

export const HEADS: { head: EdgeHead; label: string }[] = [
  { head: 'arrow', label: 'Flecha' },
  { head: 'none', label: 'Sin punta' },
  { head: 'circle', label: 'Círculo' },
  { head: 'cross', label: 'Cruz' },
]

export function emptyModel(): FlowModel {
  return {
    keyword: 'flowchart',
    direction: 'TD',
    preamble: [],
    nodes: [],
    edges: [],
    subgraphs: [],
    styles: {},
    passthrough: [],
  }
}
