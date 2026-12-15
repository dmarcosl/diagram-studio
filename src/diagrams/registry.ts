// Registro de tipos de diagrama disponibles.
import type { DiagramDef, DiagramId } from './types'
import { flowchartDef } from './flowchart'
import { sequenceDef } from './sequence'
import { classDef } from './class'
import { stateDef } from './state'
import { erDef } from './er'
import { dotDef } from './dot'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDiagram = DiagramDef<any>

export const DIAGRAMS: AnyDiagram[] = [flowchartDef, sequenceDef, classDef, stateDef, erDef, dotDef]

export function getDiagram(id: DiagramId): AnyDiagram {
  return DIAGRAMS.find((d) => d.id === id) ?? DIAGRAMS[0]
}

/** Tipo de diagrama según la cabecera del código (null si no se reconoce). */
export function detectDiagram(code: string): AnyDiagram | null {
  return DIAGRAMS.find((d) => d.detect(code)) ?? null
}
