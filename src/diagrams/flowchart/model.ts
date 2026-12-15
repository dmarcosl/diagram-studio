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

export const SHAPES: { shape: NodeShape; open: string; close: string }[] = [
  { shape: 'rect', open: '[', close: ']' },
  { shape: 'round', open: '(', close: ')' },
  { shape: 'stadium', open: '([', close: '])' },
  { shape: 'subroutine', open: '[[', close: ']]' },
  { shape: 'cylinder', open: '[(', close: ')]' },
  { shape: 'circle', open: '((', close: '))' },
  { shape: 'doublecircle', open: '(((', close: ')))' },
  { shape: 'diamond', open: '{', close: '}' },
  { shape: 'hexagon', open: '{{', close: '}}' },
  { shape: 'asymmetric', open: '>', close: ']' },
  { shape: 'parallelogram', open: '[/', close: '/]' },
  { shape: 'parallelogram-alt', open: '[\\', close: '\\]' },
  { shape: 'trapezoid', open: '[/', close: '\\]' },
  { shape: 'trapezoid-alt', open: '[\\', close: '/]' },
]

export const STROKES: { stroke: EdgeStroke }[] = [
  { stroke: 'normal' },
  { stroke: 'thick' },
  { stroke: 'dotted' },
  { stroke: 'invisible' },
]

export const HEADS: { head: EdgeHead }[] = [
  { head: 'arrow' },
  { head: 'none' },
  { head: 'circle' },
  { head: 'cross' },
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
