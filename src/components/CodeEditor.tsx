import { useEffect, useRef } from 'react'
import { Annotation, EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { oneDark } from '@codemirror/theme-one-dark'
import { mermaidLanguage } from '../lib/mermaidLang'

interface Props {
  value: string
  onChange: (value: string) => void
  errorLine?: number
}

const External = Annotation.define<boolean>()
const setErrorLine = StateEffect.define<number | null>()
const errorDeco = Decoration.line({ class: 'cm-error-line' })

const errorField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setErrorLine)) {
        const n = e.value
        deco = n && n <= tr.state.doc.lines ? Decoration.set([errorDeco.range(tr.state.doc.line(n).from)]) : Decoration.none
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

/**
 * Los cambios del usuario se notifican con onChange; cuando el valor cambia
 * desde fuera (canvas) se reemplaza el documento sin volver a notificar.
 */
export function CodeEditor({ value, onChange, errorLine }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          oneDark,
          mermaidLanguage,
          errorField,
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(External))) {
              onChangeRef.current(u.state.doc.toString())
            }
          }),
        ],
      }),
    })
    view.current = v
    return () => v.destroy()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const cur = v.state.doc.toString()
    if (cur !== value) {
      v.dispatch({ changes: { from: 0, to: cur.length, insert: value }, annotations: External.of(true) })
    }
  }, [value])

  useEffect(() => {
    view.current?.dispatch({ effects: setErrorLine.of(errorLine ?? null) })
  }, [errorLine, value])

  return <div className="code-editor" ref={host} />
}
