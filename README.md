# Diagram Studio

**[English](#english) · [Español](#español)** · Live: https://dmarcosl.github.io/diagram-studio/

---

## English

Interactive visual editor for diagrams that generates **Mermaid** or **Graphviz (DOT)** code in real time — and the other way round: whatever you type in the code shows up on the canvas.

Supported diagram types: **flowchart, sequence, class, state, entity-relationship, Gantt, mindmap, timeline, user journey, git graph, kanban and pie** (Mermaid), **DOT** (Graphviz), **D2**, **nomnoml** (UML), **DBML** (database schemas) and **WaveDrom** (timing diagrams). Everything renders in the browser; the heavy engines (Graphviz and D2 WebAssembly) are only downloaded when used. The type is detected from the code, and each one has its own canvas actions (e.g. messages and loop/alt blocks in sequence diagrams, members and UML relations in class diagrams, cardinalities in ER, start/end and composite states in state diagrams).

### How it works

- The **canvas** shows exactly what Mermaid renders, with an interactive layer on top.
- An **internal model** (nodes, links, subgraphs) is kept in sync both ways:
  - Canvas → model → Mermaid code → render.
  - Code → parser → model → canvas.
- If the code uses syntax the visual editor does not understand yet, the diagram is still shown and the canvas becomes read-only.

### Interactions (common to all types)

| Action | How |
|---|---|
| Create a node | Double-click the canvas (or inside a subgraph), or the **+ Node** button |
| Edit text | Double-click a node, link or subgraph title, or **Enter** on the selected node |
| Connect | Drag one of the blue dots (or the ↗ button) onto another node or subgraph |
| New connected node | Drag a blue dot onto empty space, or press **Tab** on a selected node |
| Shape, color, delete | Toolbar shown when hovering a node |
| Link style | Hover a link: stroke, arrowhead, bidirectional, reverse |
| Multi-select | Shift + click → group into subgraph, chain, delete |
| Undo / redo | ⌘Z / ⌘⇧Z |
| Pan / zoom | Drag the background / ⌘ + wheel or pinch |

Also: direction (TD/LR/BT/RL), light/dark mode following the system (or forced), optional Mermaid palettes, templates, SVG/PNG export, share link (the diagram travels in the URL), autosave in the browser, and English/Spanish UI picked from the browser language.

---

## Español

Editor visual e interactivo de diagramas que genera código **Mermaid** o **Graphviz (DOT)** en tiempo real, y al revés: lo que escribas en el código se refleja en el canvas.

Tipos de diagrama: **flowchart, secuencia, clases, estados, entidad-relación, Gantt, mapa mental, línea de tiempo, recorrido de usuario, git, kanban y tarta** (Mermaid), **DOT** (Graphviz), **D2**, **nomnoml** (UML), **DBML** (esquemas de base de datos) y **WaveDrom** (señales digitales). Todo se dibuja en el navegador; los motores pesados (Graphviz y D2 en WebAssembly) solo se descargan al usarlos. El tipo se detecta a partir del código y cada uno tiene sus propias acciones en el canvas (p. ej. mensajes y bloques loop/alt en secuencia, miembros y relaciones UML en clases, cardinalidades en ER, inicio/fin y estados compuestos en estados).

### Cómo funciona

- El **canvas** muestra exactamente lo que renderiza Mermaid, con una capa interactiva encima.
- Un **modelo interno** (nodos, conexiones, subgrafos) se sincroniza en las dos direcciones:
  - Canvas → modelo → código Mermaid → render.
  - Código → parser → modelo → canvas.
- Si el código usa sintaxis que el editor visual aún no entiende, el diagrama se sigue mostrando y el canvas pasa a solo lectura.

### Interacciones (comunes a todos los tipos)

| Acción | Cómo |
|---|---|
| Crear nodo | Doble clic en el lienzo (o dentro de un subgrafo), o botón **+ Nodo** |
| Editar texto | Doble clic sobre un nodo, conexión o título de subgrafo, o **Enter** con el nodo seleccionado |
| Conectar | Arrastra uno de los puntos azules (o el botón ↗) hasta otro nodo o subgrafo |
| Nodo conectado nuevo | Arrastra un punto azul hasta una zona vacía, o pulsa **Tab** con un nodo seleccionado |
| Forma, color, eliminar | Barra que aparece al pasar el cursor sobre el nodo |
| Estilo de conexión | Pasa el cursor sobre la conexión: trazo, punta, bidireccional, invertir |
| Selección múltiple | Shift + clic → agrupar en subgrafo, encadenar, eliminar |
| Deshacer / rehacer | ⌘Z / ⌘⇧Z |
| Mover / zoom | Arrastra el fondo / ⌘ + rueda o pinza |

También: dirección (TD/LR/BT/RL), modo claro/oscuro según el sistema (o forzado), paletas de Mermaid opcionales, plantillas, exportación a SVG/PNG, enlace para compartir (el diagrama va en la URL), guardado automático en el navegador e interfaz en inglés/español según el idioma del navegador.

---

## Development / Desarrollo

```bash
npm install
npm run dev
```

Every push to `main` is deployed to GitHub Pages via `.github/workflows/deploy.yml`.

```
src/
  i18n/                    # en.ts (keys), es.ts, provider + browser language detection
  diagrams/
    types.ts               # DiagramDef / CanvasAdapter contract shared by every type
    registry.ts            # available diagram types + detection from code
    flowchart/ sequence/ class/ state/ er/ dot/
                           # each: model + parser + serializer, and an adapter that
                           # indexes the rendered SVG and defines the canvas actions
  components/
    DiagramCanvas.tsx      # generic interactive canvas (toolbars, inline editing, connect, zoom)
    CodeEditor.tsx         # CodeMirror editor (Mermaid / DOT highlighting)
  lib/                     # Mermaid & Graphviz rendering, themes, color scheme, export/share
```

To add a language, copy `src/i18n/es.ts`, translate it and register it in `src/i18n/index.tsx`.

## Roadmap

- [x] Mermaid flowchart, bidirectional
- [x] English / Spanish, light / dark mode
- [x] Sequence, class, state and entity-relationship diagrams
- [x] Graphviz (DOT)
- [x] Gantt, mindmap, timeline, user journey, git graph, kanban and pie (Mermaid)
- [ ] More Mermaid types: quadrant, sankey, xychart, C4, requirement, block, architecture

### Other languages / Otros lenguajes

- [x] [D2](https://d2lang.com) — official WebAssembly build, loaded on demand; own parser for the usual subset (shapes, nested containers, connections, labels, `shape`/`style.*` attributes). Anything else (vars, classes, layers, imports…) is kept as-is.
- [x] [nomnoml](https://nomnoml.com) — compact UML; relations are matched to the drawing by geometry.
- [x] [DBML](https://dbml.dbdiagram.io) — own parser (no 36 MB dependency), drawn through Graphviz as tables with one row per column; columns can be related by dragging.
- [x] [WaveDrom](https://wavedrom.com) — WaveJSON timing diagrams; click a step of a signal to cycle its value.

PlantUML is the most requested UML tool but it is Java: it would need either the public server (diagrams leave the browser) or a heavy in-browser build, so it is left out for now.
PlantUML es el más demandado, pero es Java: necesitaría su servidor público (los diagramas salen del navegador) o una versión pesada compilada para el navegador, así que de momento queda fuera.

## Author & license / Autor y licencia

Made by **[Daniel Marcos Lorrio](https://github.com/dmarcosl)**. Released under the [MIT License](LICENSE).
