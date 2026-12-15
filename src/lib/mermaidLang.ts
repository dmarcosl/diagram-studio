// Resaltado sencillo de sintaxis Mermaid para CodeMirror.
import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

const KEYWORDS = /^(flowchart|graph|subgraph|end|direction|classDef|class|style|linkStyle|click|TD|TB|LR|RL|BT)\b/

const lang = StreamLanguage.define<{ inFront: boolean }>({
  startState: () => ({ inFront: false }),
  token(stream, state) {
    if (stream.sol() && stream.match(/^---\s*$/)) {
      state.inFront = !state.inFront
      return 'meta'
    }
    if (state.inFront) {
      stream.skipToEnd()
      return 'meta'
    }
    if (stream.match('%%')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^"[^"]*"/)) return 'string'
    if (stream.match(/^\|[^|]*\|/)) return 'string'
    if (stream.match(/^[<ox]?(-{2,}[->ox]|={2,}[=>ox]|-?\.+-[>ox]?|~{3,}|--|==|-\.)/)) return 'operator'
    if (stream.match(/^:::[\w-]+/)) return 'typeName'
    if (stream.match(KEYWORDS)) return 'keyword'
    if (stream.match(/^[[\](){}>/\\]+/)) return 'bracket'
    if (stream.match(/^[\wÀ-￿]+/)) return 'variableName'
    stream.next()
    return null
  },
})

const darkStyle = HighlightStyle.define([
  { tag: t.keyword, color: '#c678dd' },
  { tag: t.operator, color: '#56b6c2', fontWeight: 'bold' },
  { tag: t.string, color: '#98c379' },
  { tag: t.comment, color: '#7f848e', fontStyle: 'italic' },
  { tag: t.meta, color: '#7f848e' },
  { tag: t.typeName, color: '#e5c07b' },
  { tag: t.bracket, color: '#d19a66' },
  { tag: t.variableName, color: '#e06c75' },
])

const lightStyle = HighlightStyle.define([
  { tag: t.keyword, color: '#8a2bb8' },
  { tag: t.operator, color: '#0b7a8a', fontWeight: 'bold' },
  { tag: t.string, color: '#2f7d1c' },
  { tag: t.comment, color: '#8a909c', fontStyle: 'italic' },
  { tag: t.meta, color: '#8a909c' },
  { tag: t.typeName, color: '#a35f00' },
  { tag: t.bracket, color: '#b0571a' },
  { tag: t.variableName, color: '#c0343f' },
])

export const mermaidLanguage = lang
export const mermaidHighlight = (dark: boolean) => syntaxHighlighting(dark ? darkStyle : lightStyle)

// Resaltado sencillo de Graphviz DOT
const DOT_KEYWORDS = /^(strict|digraph|graph|subgraph|node|edge)\b/i

export const dotLanguage = StreamLanguage.define<{ inComment: boolean }>({
  startState: () => ({ inComment: false }),
  token(stream, state) {
    if (state.inComment) {
      if (stream.match(/^.*?\*\//)) state.inComment = false
      else stream.skipToEnd()
      return 'comment'
    }
    if (stream.match('/*')) {
      state.inComment = true
      return 'comment'
    }
    if (stream.match('//') || (stream.sol() && stream.match('#'))) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string'
    if (stream.match(/^<[^>]*>/)) return 'string'
    if (stream.match(/^(->|--)/)) return 'operator'
    if (stream.match(DOT_KEYWORDS)) return 'keyword'
    if (stream.match(/^[\w.]+(?=\s*=)/)) return 'typeName'
    if (stream.match(/^[[\]{}=;,]/)) return 'bracket'
    if (stream.match(/^[\w\u00C0-\uFFFF.]+/)) return 'variableName'
    stream.next()
    return null
  },
})
