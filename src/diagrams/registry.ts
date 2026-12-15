// Registro de tipos de diagrama disponibles.
import type { DiagramDef, DiagramId } from './types'
import { flowchartDef } from './flowchart'
import { sequenceDef } from './sequence'
import { classDef } from './class'
import { stateDef } from './state'
import { erDef } from './er'
import { dotDef } from './dot'
import { ganttDef } from './gantt'
import { mindmapDef } from './mindmap'
import { timelineDef } from './timeline'
import { journeyDef } from './journey'
import { gitDef } from './gitgraph'
import { kanbanDef } from './kanban'
import { pieDef } from './pie'
import { wavedromDef } from './wavedrom'
import { dbmlDef } from './dbml'
import { nomnomlDef } from './nomnoml'
import { d2Def } from './d2'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDiagram = DiagramDef<any>

export const DIAGRAMS: AnyDiagram[] = [flowchartDef, sequenceDef, classDef, stateDef, erDef, ganttDef, mindmapDef, timelineDef, journeyDef, gitDef, kanbanDef, pieDef, dotDef, dbmlDef, nomnomlDef, wavedromDef, d2Def]

export function getDiagram(id: DiagramId): AnyDiagram {
  return DIAGRAMS.find((d) => d.id === id) ?? DIAGRAMS[0]
}

// D2 acepta casi cualquier texto: solo se elige si ningún otro tipo lo reconoce
const FALLBACK: DiagramId = 'd2'

/** Tipo de diagrama según el código. Los tipos con cabecera propia tienen prioridad;
 *  si ninguno encaja, se mantiene el actual si sigue siendo válido, y si no, D2. */
export function detectDiagram(code: string, current?: AnyDiagram): AnyDiagram | null {
  const specific = DIAGRAMS.find((d) => d.id !== FALLBACK && d.detect(code))
  if (specific) return specific
  if (current?.detect(code)) return current
  return DIAGRAMS.find((d) => d.id === FALLBACK && d.detect(code)) ?? null
}
