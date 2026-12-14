import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { yaml, yamlFrontmatter } from '@codemirror/lang-yaml'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { linter, lintGutter } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { useEffect, useRef } from 'react'
import { baseName, safeDecode, stem, type FileKind } from '../lib/files'
import { openTarget } from '../lib/links'
import { useStore } from '../store'

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.6em', fontWeight: '700', color: 'var(--text-strong)' },
  { tag: t.heading2, fontSize: '1.35em', fontWeight: '700', color: 'var(--text-strong)' },
  { tag: t.heading3, fontSize: '1.15em', fontWeight: '650', color: 'var(--text-strong)' },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '650', color: 'var(--text-strong)' },
  { tag: t.strong, fontWeight: '700', color: 'var(--text-strong)' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--muted)' },
  { tag: [t.link, t.url], color: 'var(--accent)' },
  { tag: t.monospace, fontFamily: 'var(--mono)', color: 'var(--syn-string)' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], color: 'var(--faint)' },
  { tag: t.quote, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--syn-property)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--syn-type)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--faint)', fontStyle: 'italic' },
  { tag: [t.punctuation, t.separator, t.bracket], color: 'var(--muted)' },
  { tag: t.invalid, color: 'var(--danger)' }
])

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.7', overflow: 'auto' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '28px 0 40vh' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection) !important' },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--faint)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--muted)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 16px', fontSize: '0.85em' },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--faint)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: 'none' },
  '.cm-searchMatch': { backgroundColor: 'var(--amber-soft)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft)' },
  '.cm-tooltip': { backgroundColor: 'var(--panel-raised)', border: '1px solid var(--border)', borderRadius: '10px', boxShadow: 'var(--shadow)' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'white' },
  '.cm-panels': { backgroundColor: 'var(--panel-raised)', color: 'var(--text)', borderColor: 'var(--border)' },
  '.cm-panel.cm-search': { padding: '8px 12px' },
  '.cm-panel.cm-search input, .cm-panel.cm-search button': { fontFamily: 'inherit' },
  '.cm-placeholder': { color: 'var(--faint)' }
})

const wikilinkCompletion = (context: CompletionContext): CompletionResult | null => {
  const before = context.matchBefore(/\[\[[^\]\n]*/)
  if (before === null) return null
  const files = useStore.getState().files
  return {
    from: before.from + 2,
    options: files.map((f) => {
      const isNote = /\.md$/i.test(f)
      const label = isNote ? stem(f) : baseName(f)
      return { label, detail: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '', apply: `${label}]]`, type: isNote ? 'text' : 'variable' }
    }),
    validFor: /^[^\]\n]*$/
  }
}

const languageFor = (kind: FileKind): Extension => {
  if (kind === 'markdown') return [yamlFrontmatter({ content: markdown({ base: markdownLanguage, codeLanguages: languages }) }), autocompletion({ override: [wikilinkCompletion] })]
  if (kind === 'json') return [json(), linter(jsonParseLinter(), { delay: 400 }), lintGutter()]
  if (kind === 'yaml') return yaml()
  return []
}

const followLink = (path: string): Extension =>
  EditorView.domEventHandlers({
    mousedown: (e, view) => {
      if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
      if (pos === null) return false
      const line = view.state.doc.lineAt(pos)
      const at = pos - line.from
      for (const m of line.text.matchAll(/!?\[\[([^\]\n]+?)\]\]|\[[^\]\n]*\]\(([^)\s]+)\)|https?:\/\/[^\s)>\]]+/g)) {
        if (at < m.index || at > m.index + m[0].length) continue
        e.preventDefault()
        const href = m[1] ?? m[2] ?? m[0]
        if (m[1] === undefined && /^(https?:|mailto:)/i.test(href)) void window.sandox.openUrl(href)
        else void openTarget(m[1] ?? safeDecode(href), path)
        return true
      }
      return false
    }
  })

const states = new Map<string, EditorState>()
const live = new Map<string, EditorView>()

export const insertAtCursor = (path: string, text: string): boolean => {
  const view = live.get(path)
  if (view === undefined) return false
  const { from, to } = view.state.selection.main
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
  view.focus()
  return true
}

export const revealLine = (path: string, line: number): boolean => {
  const view = live.get(path)
  if (view === undefined) return false
  const at = view.state.doc.line(Math.min(view.state.doc.lines, line + 1)).from
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 64 }) })
  view.focus()
  return true
}

export const forgetEditorState = (path: string): void => {
  states.delete(path)
}

interface Props {
  path: string
  kind: FileKind
  value: string
  onChange: (value: string) => void
  fontSize: number
}

export const Editor = ({ path, kind, value, onChange, fontSize }: Props): React.JSX.Element => {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (host.current === null) return
    const prose = kind === 'markdown' || kind === 'text'
    const wrap = prose || kind === 'tex'
    const lang = new Compartment()
    const cached = states.get(path)
    const state =
      cached !== undefined && cached.doc.toString() === value
        ? cached
        : EditorState.create({
            doc: value,
            extensions: [
              prose ? [] : [lineNumbers(), foldGutter(), highlightActiveLineGutter()],
              history(),
              drawSelection(),
              dropCursor(),
              rectangularSelection(),
              indentOnInput(),
              bracketMatching(),
              closeBrackets(),
              highlightActiveLine(),
              highlightSelectionMatches(),
              wrap ? EditorView.lineWrapping : [],
              followLink(path),
              EditorState.tabSize.of(2),
              keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
              syntaxHighlighting(highlight),
              theme,
              placeholder(prose ? 'Start writing…' : ''),
              lang.of(languageFor(kind)),
              EditorView.contentAttributes.of({ spellcheck: wrap ? 'true' : 'false' }),
              EditorView.updateListener.of((u) => {
                if (u.docChanged) onChangeRef.current(u.state.doc.toString())
              })
            ]
          })
    const v = new EditorView({ state, parent: host.current })
    view.current = v
    live.set(path, v)
    if (kind === 'code' || kind === 'tex') {
      void LanguageDescription.matchFilename(languages, baseName(path))
        ?.load()
        .then((support) => {
          if (view.current === v) v.dispatch({ effects: lang.reconfigure(support) })
        })
    }
    if (cached === undefined) v.focus()
    return () => {
      states.set(path, v.state)
      if (live.get(path) === v) live.delete(path)
      v.destroy()
      view.current = null
    }
  }, [path, kind])

  useEffect(() => {
    const v = view.current
    if (v === null) return
    const current = v.state.doc.toString()
    if (current !== value) v.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [value])

  return (
    <div
      ref={host}
      className={`editor ${kind === 'markdown' || kind === 'text' ? 'editor-prose' : 'editor-code'}`}
      style={{ fontSize }}
    />
  )
}
