import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { json, jsonParseLinter } from '@codemirror/lang-json'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { yaml, yamlFrontmatter } from '@codemirror/lang-yaml'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { linter, lintGutter } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorState, Prec, type Extension } from '@codemirror/state'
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
import { handleDrop, handlePaste, markdownCompletions, markdownKeys } from '../lib/editorCommands'
import { baseName, safeDecode, type FileKind } from '../lib/files'
import { openTarget } from '../lib/links'
import { livePreview, startOfText } from '../lib/livePreview'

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

const languageFor = (kind: FileKind, path: string): Extension => {
  if (kind === 'markdown') return [yamlFrontmatter({ content: markdown({ base: markdownLanguage, codeLanguages: languages }) }), autocompletion({ override: markdownCompletions(path), icons: false }), Prec.high(keymap.of(markdownKeys))]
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

// NOTE: these keys belong to the app (link graph, outline, side pane), so the editor must not act on them as well
const APP_KEYS = new Set(['Mod-g', 'Mod-i', 'Shift-Mod-\\'])
const ownKeys = [...defaultKeymap, ...searchKeymap].filter((k) => !APP_KEYS.has(k.key ?? '') && !APP_KEYS.has(k.mac ?? ''))

// Marks a change that came from the store and not from the keyboard, so it is not reported back as an edit.
const fromStore = Annotation.define<boolean>()
const reports = new Compartment()
const preview = new Compartment()
const access = new Compartment()

// The editor works with plain line feeds; a file from Windows gets its own line endings back when it is handed over.
const plain = (text: string): string => text.replace(/\r\n?/g, '\n')
const endingOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n')

const states = new Map<string, EditorState>()
const live = new Map<string, EditorView>()

export const forgetEditors = (): void => states.clear()

export const insertAtCursor = (path: string, text: string): boolean => {
  const view = live.get(path)
  if (view === undefined) return false
  const { from, to } = view.state.selection.main
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
  view.focus()
  return true
}

// Whether the cursor is still where it was put when the note was opened, so nobody has chosen a place to write yet.
export const isUntouched = (path: string): boolean => {
  const view = live.get(path)
  if (view === undefined) return true
  const { empty, head } = view.state.selection.main
  return empty && head === Math.min(startOfText(view.state.doc.toString()), view.state.doc.length)
}

export const revealLine = (path: string, line: number): boolean => {
  const view = live.get(path)
  if (view === undefined) return false
  const at = view.state.doc.line(Math.min(view.state.doc.lines, line + 1)).from
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 64 }) })
  view.focus()
  return true
}

interface Props {
  path: string
  kind: FileKind
  value: string
  onChange: (value: string) => void
  fontSize: number
  livePreview?: boolean
  readOnly?: boolean
}

export const Editor = ({ path, kind, value, onChange, fontSize, livePreview: drawn = false, readOnly = false }: Props): React.JSX.Element => {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const ending = useRef('\n')
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const text = plain(value)
  if (value.includes('\n')) ending.current = endingOf(value)

  useEffect(() => {
    if (host.current === null) return
    const prose = kind === 'markdown' || kind === 'text'
    const wrap = prose || kind === 'tex'
    const lang = new Compartment()
    const cached = states.get(path)
    const listener = EditorView.updateListener.of((u) => {
      if (u.docChanged && !u.transactions.some((tr) => tr.annotation(fromStore) === true)) onChangeRef.current(u.state.doc.toString().replaceAll('\n', ending.current))
    })
    const state =
      cached !== undefined && cached.doc.toString() === text
        ? cached
        : EditorState.create({
            doc: text,
            selection: { anchor: kind === 'markdown' ? Math.min(startOfText(text), text.length) : 0 },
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
              keymap.of([...closeBracketsKeymap, ...ownKeys, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
              syntaxHighlighting(highlight),
              theme,
              placeholder(prose ? 'Start writing…' : ''),
              lang.of(languageFor(kind, path)),
              preview.of([]),
              access.of([]),
              reports.of([]),
              EditorView.perLineTextDirection.of(prose),
              prose ? EditorView.domEventHandlers({ paste: handlePaste, drop: (e, view) => handleDrop(e, view, path) }) : [],
              EditorView.contentAttributes.of({ spellcheck: wrap ? 'true' : 'false' })
            ]
          })
    const v = new EditorView({ state, parent: host.current })
    v.dispatch({ effects: [reports.reconfigure(listener), preview.reconfigure(drawn && kind === 'markdown' ? livePreview(path) : []), access.reconfigure(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : [])] })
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
    view.current?.dispatch({ effects: preview.reconfigure(drawn && kind === 'markdown' ? livePreview(path) : []) })
  }, [drawn, kind, path])

  // Text that changed elsewhere (another pane, another app, an older version) is put in as the smallest possible change, so the cursor and the undo history survive.
  useEffect(() => {
    const v = view.current
    if (v === null) return
    const current = v.state.doc.toString()
    if (current === text) return
    let from = 0
    while (from < current.length && from < text.length && current[from] === text[from]) from++
    let end = 0
    while (end < current.length - from && end < text.length - from && current[current.length - 1 - end] === text[text.length - 1 - end]) end++
    v.dispatch({ changes: { from, to: current.length - end, insert: text.slice(from, text.length - end) }, annotations: fromStore.of(true) })
  }, [text])

  return (
    <div
      ref={host}
      className={`editor ${kind === 'markdown' || kind === 'text' ? 'editor-prose' : 'editor-code'}`}
      style={{ fontSize }}
    />
  )
}
