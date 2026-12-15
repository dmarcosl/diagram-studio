# Diagram Studio

Editor visual e interactivo de diagramas que genera código **Mermaid** en tiempo real, y al revés: lo que escribas en el código se refleja en el canvas.

## Cómo funciona

- El **canvas** muestra exactamente lo que renderiza Mermaid, con una capa interactiva encima.
- Un **modelo interno** (nodos, conexiones, subgrafos) se sincroniza en las dos direcciones:
  - Canvas → modelo → código Mermaid → render.
  - Código → parser → modelo → canvas.
- Si el código usa sintaxis que el editor visual aún no entiende, el diagrama se sigue mostrando y el canvas pasa a solo lectura.

## Interacciones (flowchart)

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

También incluye dirección (TD/LR/BT/RL), temas de Mermaid, plantillas, exportación a SVG/PNG, enlace para compartir (el diagrama va en la URL) y guardado automático en el navegador.

## Desarrollo

```bash
npm install
npm run dev
```

Cada push a `main` se despliega en GitHub Pages mediante `.github/workflows/deploy.yml`.

## Estructura

```
src/
  diagrams/
    registry.ts            # tipos de diagrama disponibles y plantillas
    flowchart/
      model.ts             # modelo interno
      parse.ts             # código Mermaid → modelo
      serialize.ts         # modelo → código Mermaid
      ops.ts               # operaciones del canvas (puras)
      svgIndex.ts          # enlaza el SVG renderizado con el modelo
  components/
    FlowCanvas.tsx         # canvas interactivo
    CodeEditor.tsx         # editor CodeMirror
  lib/                     # render de Mermaid, resaltado, exportar/compartir
```

## Hoja de ruta

- [x] Flowchart de Mermaid, bidireccional
- [ ] Diagramas de secuencia
- [ ] Diagramas de clases, estados y entidad-relación
- [ ] Graphviz (DOT)
