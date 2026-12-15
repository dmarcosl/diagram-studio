// Registro de tipos de diagrama. Cada tipo aporta su parser, serializador,
// plantillas y canvas. De momento solo está implementado el flowchart de Mermaid.

export interface DiagramTypeInfo {
  id: string
  family: string
  label: string
  available: boolean
}

export const DIAGRAM_TYPES: DiagramTypeInfo[] = [
  { id: 'mermaid-flowchart', family: 'Mermaid', label: 'Flowchart', available: true },
  { id: 'mermaid-sequence', family: 'Mermaid', label: 'Secuencia', available: false },
  { id: 'mermaid-class', family: 'Mermaid', label: 'Clases', available: false },
  { id: 'mermaid-state', family: 'Mermaid', label: 'Estados', available: false },
  { id: 'mermaid-er', family: 'Mermaid', label: 'Entidad-relación', available: false },
  { id: 'graphviz', family: 'Graphviz', label: 'DOT', available: false },
]

export const FLOWCHART_TEMPLATES: { name: string; code: string }[] = [
  {
    name: 'Ejemplo: proceso de compra',
    code: `flowchart TD
    A([Inicio]) --> B[Añadir al carrito]
    B --> C{¿Usuario registrado?}
    C -->|Sí| D[Elegir envío]
    C -->|No| E[Crear cuenta]
    E --> D
    D --> F[(Pedidos)]
    subgraph pago [Pago]
        G[/Datos de tarjeta/] --> H{{Validar}}
    end
    F --> G
    H -.->|Error| G
    H ==> I([Fin])
    style I fill:#bbf7d0,stroke:#83ad91,color:#1f2328
`,
  },
  {
    name: 'Vacío',
    code: `flowchart TD
`,
  },
  {
    name: 'Horizontal sencillo',
    code: `flowchart LR
    A[Idea] --> B[Diseño] --> C[Desarrollo] --> D[Lanzamiento]
`,
  },
]
