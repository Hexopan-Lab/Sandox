import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { EditorSelection, type ChangeSpec } from '@codemirror/state'
import type { Command as EditorCommand, EditorView, KeyBinding } from '@codemirror/view'
import { TASK_LINE } from '@shared/tasks'
import { importedLinks, useStore } from '../store'
import { baseName, dirName, kindOf, linkNameFor, resolveLink, stem } from './files'
import { headingsOf } from './markdown'

// Wraps the selection, or the word at the cursor, in a mark such as **. Doing it again takes the mark away.
const wrap = (mark: string): EditorCommand => ({ state, dispatch }) => {
  const size = mark.length
  dispatch(
    state.update(
      state.changeByRange((range) => {
        const target = range.empty ? (state.wordAt(range.head) ?? range) : range
        const { from, to } = target
        const text = state.sliceDoc(from, to)
        // NOTE: the character next to the mark is checked too, so making a word italic does not eat one star of its bold
        const single = (at: number): boolean => mark !== '*' || state.sliceDoc(at, at + 1) !== '*'
        if (state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark && ((single(from - 2) && single(to + 1)) || state.sliceDoc(from - 3, from) === '***'))
          return { changes: [{ from: from - size, to: from }, { from: to, to: to + size }], range: EditorSelection.range(range.anchor - size, range.head - size) }
        if (text.length > size * 2 && text.startsWith(mark) && text.endsWith(mark) && !(mark === '*' && text.startsWith('**') && !text.startsWith('***')))
          return { changes: { from, to, insert: text.slice(size, -size) }, range: EditorSelection.range(from, to - size * 2) }
        return { changes: [{ from, insert: mark }, { from: to, insert: mark }], range: EditorSelection.range(range.anchor + size, range.head + size) }
      }),
      { userEvent: 'input', scrollIntoView: true }
    )
  )
  return true
}

const link: EditorCommand = ({ state, dispatch }) => {
  dispatch(
    state.update(
      state.changeByRange(({ from, to }) => {
        const text = state.sliceDoc(from, to)
        return { changes: { from, to, insert: `[${text}]()` }, range: EditorSelection.cursor(from + text.length + (text === '' ? 1 : 3)) }
      }),
      { userEvent: 'input' }
    )
  )
  return true
}

// Plain line → list item → task → done → task.
const cycleTask: EditorCommand = ({ state, dispatch }) => {
  const changes: ChangeSpec[] = []
  const seen = new Set<number>()
  for (const { from, to } of state.selection.ranges)
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos)
      pos = line.to + 1
      if (seen.has(line.number)) continue
      seen.add(line.number)
      const task = TASK_LINE.exec(line.text)
      const item = /^(\s*(?:[-*+]|\d+[.)])\s+)/.exec(line.text)
      if (task !== null) {
        const at = line.from + (task[1] ?? '').length
        changes.push({ from: at, to: at + 1, insert: task[2] === ' ' ? 'x' : ' ' })
      } else if (item !== null) changes.push({ from: line.from + (item[1] ?? '').length, insert: '[ ] ' })
      else changes.push({ from: line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0), insert: '- [ ] ' })
    }
  dispatch(state.update({ changes, userEvent: 'input' }))
  return true
}

const heading = (level: number): EditorCommand => ({ state, dispatch }) => {
  const line = state.doc.lineAt(state.selection.main.head)
  const now = /^(#{1,6})\s+/.exec(line.text)
  const same = now?.[1]?.length === level
  dispatch(state.update({ changes: { from: line.from, to: line.from + (now?.[0].length ?? 0), insert: level === 0 || same ? '' : `${'#'.repeat(level)} ` }, userEvent: 'input' }))
  return true
}

export const markdownKeys: KeyBinding[] = [
  { key: 'Mod-b', run: wrap('**') },
  { key: 'Mod-i', run: wrap('*') },
  { key: 'Mod-Shift-x', run: wrap('~~') },
  { key: 'Mod-Shift-h', run: wrap('==') },
  { key: 'Mod-Shift-c', run: wrap('`') },
  { key: 'Mod-Alt-k', run: link },
  { key: 'Mod-l', run: cycleTask },
  ...[0, 1, 2, 3, 4].map((n): KeyBinding => ({ key: `Mod-Alt-${n}`, run: heading(n) }))
]

export const MARKDOWN_SHORTCUTS: [string, string][] = [
  ['B', 'Bold'],
  ['I', 'Italic'],
  ['⇧X', 'Strike through'],
  ['⇧H', 'Highlight'],
  ['⇧C', 'Code'],
  ['⌥K', 'Link'],
  ['L', 'Task, then done'],
  ['⌥1 – 4', 'Heading']
]

const pad = (n: number): string => String(n).padStart(2, '0')
export const dateText = (d = new Date()): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const timeText = (d = new Date()): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`

// “|” marks where the cursor goes.
const SNIPPETS: [name: string, detail: string, text: string | (() => string)][] = [
  ['Heading 1', '#', '# |'],
  ['Heading 2', '##', '## |'],
  ['Heading 3', '###', '### |'],
  ['Task', '- [ ]', '- [ ] |'],
  ['Bullet list', '-', '- |'],
  ['Numbered list', '1.', '1. |'],
  ['Link to a file', '[[', '[[|]]'],
  ['Table', '| |', '| | |\n|---|---|\n| | |'],
  ['Code block', '```', '```|\n\n```'],
  ['Maths block', '$$', '$$\n|\n$$'],
  ['Quote', '>', '> |'],
  ['Tip', 'callout', '> [!tip] |\n> '],
  ['Note box', 'callout', '> [!note] |\n> '],
  ['Warning', 'callout', '> [!warning] |\n> '],
  ['Question', 'callout', '> [!question] |\n> '],
  ['Divider', '---', '\n---\n\n|'],
  ['Date', 'today', () => `${dateText()}|`],
  ['Time', 'now', () => `${timeText()}|`]
]

const slashCommands = (context: CompletionContext): CompletionResult | null => {
  const m = context.matchBefore(/(?:^|\s)\/[\p{L}\d ]{0,18}$/u)
  if (m === null) return null
  const from = m.from + m.text.indexOf('/')
  const lineStart = context.state.doc.lineAt(from).from
  // NOTE: headings and boxes only mean something at the start of a line, so in running text only what fits there is offered
  const atStart = context.state.sliceDoc(lineStart, from).trim() === ''
  return {
    from,
    filter: true,
    options: SNIPPETS.filter(([name]) => atStart || ['Link to a file', 'Date', 'Time'].includes(name)).map(
      ([name, detail, text], i): Completion => ({
        label: `/${name}`,
        displayLabel: name,
        detail,
        boost: -i,
        apply: (view, _c, start, end) => {
          const raw = typeof text === 'function' ? text() : text
          const cursor = name === 'Table' ? 2 : raw.indexOf('|')
          const insert = name === 'Table' ? raw : raw.replace('|', '')
          view.dispatch({ changes: { from: start, to: end, insert }, selection: { anchor: start + cursor }, userEvent: 'input.complete' })
        }
      })
    ),
    validFor: /^\/[\p{L}\d ]*$/u
  }
}

// Replaces what was typed and swallows the closing brackets the editor had already added.
const finish = (text: string): Completion['apply'] => (view: EditorView, _c: Completion, from: number, to: number): void => {
  const end = view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to
  view.dispatch({ changes: { from, to: end, insert: `${text}]]` }, selection: { anchor: from + text.length + 2 }, userEvent: 'input.complete' })
}

const wikilinks = (path: string) => async (context: CompletionContext): Promise<CompletionResult | null> => {
  const before = context.matchBefore(/\[\[[^\]\n]*/)
  if (before === null) return null
  const { files, index, recent, docs } = useStore.getState()
  const typed = before.text.slice(2)
  const hash = typed.indexOf('#')
  if (hash >= 0) {
    const target = typed.slice(0, hash)
    const file = target === '' ? path : resolveLink(target, files, path)
    if (file === null || kindOf(file) !== 'markdown') return null
    const src = docs[file]?.content ?? (await window.sandox.vault.readText(file).catch(() => ''))
    return {
      from: before.from + 2 + hash + 1,
      options: headingsOf(src).map((h, i): Completion => ({ label: h.text, detail: '#'.repeat(h.level), boost: -i, apply: finish(h.text) })),
      validFor: /^[^\]\n]*$/
    }
  }
  const options = files
    .filter((f) => f !== path)
    .map((f): Completion => {
      const name = linkNameFor(f, files, path)
      const at = recent.indexOf(f)
      return { label: kindOf(f) === 'markdown' ? stem(f) : baseName(f), detail: dirName(f), apply: finish(name), boost: at >= 0 ? 20 - at : 0, type: kindOf(f) === 'markdown' ? 'text' : 'variable' }
    })
  for (const e of index) for (const alias of e.aliases) options.push({ label: alias, detail: `→ ${stem(e.path)}`, apply: finish(`${linkNameFor(e.path, files, path)}|${alias}`), type: 'text' })
  return { from: before.from + 2, options, validFor: /^[^\]\n#]*$/ }
}

const tagNames = (context: CompletionContext): CompletionResult | null => {
  const m = context.matchBefore(/(?:^|\s)#[\p{L}\p{N}_/-]+$/u)
  if (m === null) return null
  const counts = new Map<string, number>()
  for (const e of useStore.getState().index) for (const tag of e.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return { from: m.from + m.text.indexOf('#') + 1, options: [...counts].map(([tag, n]): Completion => ({ label: tag, detail: String(n), boost: Math.min(20, n) })), validFor: /^[\p{L}\p{N}_/-]*$/u }
}

export const markdownCompletions = (path: string): ((context: CompletionContext) => CompletionResult | null | Promise<CompletionResult | null>)[] => [wikilinks(path), slashCommands, tagNames]

const insert = (view: EditorView, text: string, at?: number): void => {
  const { from, to } = at === undefined ? view.state.selection.main : { from: at, to: at }
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.paste', scrollIntoView: true })
  view.focus()
}

const asLink = (name: string): string => (['image', 'video', 'audio'].includes(kindOf(name)) ? `![[${name}]]` : `[[${name}]]`)

// Saves pasted or dropped files into the vault and links to them where the cursor is.
export const insertFiles = async (view: EditorView, files: File[], at?: number): Promise<void> => {
  const names = await importedLinks(files)
  if (names.length === 0) return
  const text = names.map(asLink).join('\n')
  const pos = Math.min(at ?? view.state.selection.main.from, view.state.doc.length)
  // A picture gets a line of its own, so it is drawn at full size.
  const breaks = text.startsWith('!') && view.state.doc.lineAt(pos).from !== pos ? '\n' : ''
  insert(view, breaks + text, at === undefined ? undefined : pos)
}

export const handlePaste = (e: ClipboardEvent, view: EditorView): boolean => {
  const data = e.clipboardData
  if (data === null || view.state.readOnly) return false
  const text = data.getData('text/plain')
  const files = [...data.files]
  // NOTE: Word and web pages put a picture of the text on the clipboard next to the text itself; then the text is what is wanted
  if (files.length > 0 && text === '') {
    void insertFiles(view, files)
    return true
  }
  const { from, to } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to)
  if (from !== to && !selected.includes('\n') && /^https?:\/\/\S+$/.test(text.trim()) && !/^https?:/.test(selected)) {
    insert(view, `[${selected}](${text.trim()})`)
    return true
  }
  return false
}

export const handleDrop = (e: DragEvent, view: EditorView, path: string): boolean => {
  const data = e.dataTransfer
  if (data === null || view.state.readOnly) return false
  const at = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length
  const inVault = data.getData('application/x-sandox-path')
  if (inVault !== '') {
    const { files } = useStore.getState()
    if (files.includes(inVault)) insert(view, asLink(linkNameFor(inVault, files, path)), at)
    return true
  }
  if (data.files.length === 0) return false
  void insertFiles(view, [...data.files], at)
  return true
}
