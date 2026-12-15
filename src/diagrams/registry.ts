// Registro de tipos de diagrama. Cada tipo aporta su parser, serializador,
// plantillas y canvas. De momento solo está implementado el flowchart de Mermaid.
import type { Lang, MessageKey } from '../i18n'

export interface DiagramTypeInfo {
  id: string
  family: string
  labelKey: MessageKey
  available: boolean
}

export const DIAGRAM_TYPES: DiagramTypeInfo[] = [
  { id: 'mermaid-flowchart', family: 'Mermaid', labelKey: 'type.flowchart', available: true },
  { id: 'mermaid-sequence', family: 'Mermaid', labelKey: 'type.sequence', available: false },
  { id: 'mermaid-class', family: 'Mermaid', labelKey: 'type.class', available: false },
  { id: 'mermaid-state', family: 'Mermaid', labelKey: 'type.state', available: false },
  { id: 'mermaid-er', family: 'Mermaid', labelKey: 'type.er', available: false },
  { id: 'graphviz', family: 'Graphviz', labelKey: 'type.dot', available: false },
]

export interface Template {
  nameKey: MessageKey
  code: Record<Lang, string>
}

export const FLOWCHART_TEMPLATES: Template[] = [
  {
    nameKey: 'template.example',
    code: {
      es: `flowchart TD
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
      en: `flowchart TD
    A([Start]) --> B[Add to cart]
    B --> C{Registered user?}
    C -->|Yes| D[Choose shipping]
    C -->|No| E[Create account]
    E --> D
    D --> F[(Orders)]
    subgraph payment [Payment]
        G[/Card details/] --> H{{Validate}}
    end
    F --> G
    H -.->|Error| G
    H ==> I([End])
    style I fill:#bbf7d0,stroke:#83ad91,color:#1f2328
`,
    },
  },
  {
    nameKey: 'template.empty',
    code: { es: 'flowchart TD\n', en: 'flowchart TD\n' },
  },
  {
    nameKey: 'template.simple',
    code: {
      es: `flowchart LR
    A[Idea] --> B[Diseño] --> C[Desarrollo] --> D[Lanzamiento]
`,
      en: `flowchart LR
    A[Idea] --> B[Design] --> C[Development] --> D[Launch]
`,
    },
  },
]
