import { syntaxTree } from '@codemirror/language'
import { StateEffect, StateField, type EditorState, type Extension, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { fencedLines, toggleTaskAt } from '@shared/tasks'
import { useStore } from '../store'
import { fillEmbeds, followElement } from './embeds'
import { resolveLink } from './files'
import { linkLabel, renderMarkdown, renderMath, splitFrontmatter } from './markdown'

// Shows a note as it will read while it is being written: marks such as ** and # are hidden, and links, tasks, images, tables, callouts and maths are drawn in place.
// Nothing here changes the text. Whatever the cursor touches turns back into plain Markdown.

type BlockKind = 'properties' | 'math' | 'callout' | 'table' | 'embed' | 'rule'

interface Block {
  kind: BlockKind
  from: number
  to: number
  line: number
  source: string
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const EMBED_LINE = /^\s*(?:!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\([^)\n]+\))\s*$/
const known = new WeakMap<Text, Block[]>()

const blocksOf = (doc: Text): Block[] => {
  const cached = known.get(doc)
  if (cached !== undefined) return cached
  const lines = doc.toString().split('\n')
  const fenced = fencedLines(lines)
  const blocks: Block[] = []
  const add = (kind: BlockKind, first: number, last: number): number => {
    const from = doc.line(first + 1).from
    const to = doc.line(last + 1).to
    blocks.push({ kind, from, to, line: first, source: lines.slice(first, last + 1).join('\n') })
    return last + 1
  }
  let i = 0
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && l.trimEnd() === '---')
    if (end > 0) i = add('properties', 0, end)
  }
  while (i < lines.length) {
    const line = lines[i] as string
    const next = lines[i + 1]
    if (fenced[i] === true || line.trim() === '') i++
    else if (line.trimStart().startsWith('$$')) {
      const rest = line.trim().slice(2)
      let end = rest.length > 2 && rest.endsWith('$$') ? i : -1
      if (end < 0 && !rest.includes('$$')) end = lines.findIndex((l, n) => n > i && l.trimEnd().endsWith('$$'))
      i = end < 0 ? i + 1 : add('math', i, end)
    } else if (/^\s{0,3}>\s*\[![\w-]+\]/.test(line)) {
      let end = i
      while (lines[end + 1]?.trimStart().startsWith('>') === true) end++
      i = add('callout', i, end)
    } else if (line.includes('|') && next !== undefined && next.includes('|') && TABLE_RULE.test(next)) {
      let end = i + 1
      while (lines[end + 1]?.includes('|') === true) end++
      i = add('table', i, end)
    } else if (EMBED_LINE.test(line)) i = add('embed', i, i)
    else if (RULE.test(line) && (i === 0 || (lines[i - 1] as string).trim() === '')) i = add('rule', i, i)
    else i++
  }
  known.set(doc, blocks)
  return blocks
}

const setFocus = StateEffect.define<boolean>()

const focused = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((v, e) => (e.is(setFocus) ? e.value : v), value)
})

const touches = (state: EditorState, from: number, to: number): boolean => state.field(focused, false) === true && state.selection.ranges.some((r) => r.from <= to && r.to >= from)

const escape = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

const propertiesHtml = (source: string): string => {
  const { data, error } = splitFrontmatter(`${source}\n`)
  if (error !== null) return `<div class="properties lp-broken">These properties could not be read. Click to fix them.<br><span>${escape(error.split('\n')[0] ?? '')}</span></div>`
  const show = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—'))
  const rows = Object.entries(data ?? {}).map(([key, value]) => {
    const isTag = key === 'tags' || key === 'tag'
    const items = Array.isArray(value) ? value.map(show) : isTag ? show(value).split(/[,\s]+/).filter((t) => t !== '') : null
    const cell = items === null ? escape(show(value)) : items.map((item) => (isTag ? `<a class="tag" data-tag="${escape(item.replace(/^#/, ''))}">#${escape(item.replace(/^#/, ''))}</a>` : `<span class="pill">${escape(item)}</span>`)).join(' ')
    return `<div class="property"><span class="property-key">${escape(key)}</span><span class="property-value">${cell}</span></div>`
  })
  return rows.length === 0 ? '<div class="properties lp-broken">No properties yet</div>' : `<div class="properties">${rows.join('')}</div>`
}

class BlockWidget extends WidgetType {
  constructor(private readonly block: Block, private readonly path: string) {
    super()
  }

  eq(other: BlockWidget): boolean {
    return other.path === this.path && other.block.kind === this.block.kind && other.block.source === this.block.source && (this.block.kind !== 'callout' || other.block.line === this.block.line)
  }

  get estimatedHeight(): number {
    return this.block.kind === 'embed' ? 240 : this.block.kind === 'rule' ? 32 : this.block.source.split('\n').length * 30 + 16
  }

  toDOM(view: EditorView): HTMLElement {
    const { block, path } = this
    const dom = document.createElement('div')
    dom.className = `lp-block lp-${block.kind} prose`
    const { files, revisions } = useStore.getState()
    if (block.kind === 'rule') dom.append(document.createElement('hr'))
    else if (block.kind === 'properties') dom.innerHTML = propertiesHtml(block.source)
    else dom.innerHTML = renderMarkdown(block.source, { path, files, revs: revisions, line: block.line })
    const measure = (): void => view.requestMeasure()
    dom.querySelectorAll('img, video').forEach((el) => ['load', 'loadedmetadata', 'error'].forEach((name) => el.addEventListener(name, measure)))
    fillEmbeds(dom, path, measure)
    dom.addEventListener('mousedown', (e) => {
      const el = e.target as HTMLElement
      if (e.button !== 0 || el.closest('video, audio') !== null) return
      e.preventDefault()
      const at = view.posAtDOM(dom)
      if (el instanceof HTMLInputElement && el.dataset.line !== undefined) {
        const line = Number(el.dataset.line) - block.line + view.state.doc.lineAt(at).number
        toggleLine(view, line)
        return
      }
      const link = el.closest<HTMLElement>('[data-target], [data-href], [data-tag]')
      if (link !== null && followElement(link, path, e.metaKey || e.ctrlKey)) return
      const row = el.closest('tr')
      const rows = row === null ? 0 : [...dom.querySelectorAll('tr')].indexOf(row)
      const line = view.state.doc.line(Math.min(view.state.doc.lines, view.state.doc.lineAt(at).number + (rows > 0 ? rows + 1 : 0)))
      view.dispatch({ selection: { anchor: block.kind === 'embed' || block.kind === 'rule' ? line.to : line.from } })
      view.focus()
    })
    dom.addEventListener('click', (e) => (e.target as HTMLElement).closest('video, audio') === null && e.preventDefault())
    return dom
  }

  ignoreEvent(): boolean {
    return true
  }
}

const toggleLine = (view: EditorView, number: number): void => {
  const line = view.state.doc.line(number)
  const next = toggleTaskAt(line.text, 0)
  if (next !== line.text) view.dispatch({ changes: { from: line.from, to: line.to, insert: next } })
}

class CheckWidget extends WidgetType {
  constructor(private readonly done: boolean) {
    super()
  }

  eq(other: CheckWidget): boolean {
    return other.done === this.done
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'task lp-task'
    box.checked = this.done
    box.setAttribute('aria-label', this.done ? 'Done' : 'To do')
    box.addEventListener('mousedown', (e) => {
      e.preventDefault()
      toggleLine(view, view.state.doc.lineAt(view.posAtDOM(box)).number)
    })
    box.addEventListener('click', (e) => e.preventDefault())
    return box
  }

  ignoreEvent(): boolean {
    return true
  }
}

class HtmlWidget extends WidgetType {
  constructor(private readonly html: string, private readonly className: string, private readonly data: Record<string, string> = {}) {
    super()
  }

  eq(other: HtmlWidget): boolean {
    return other.html === this.html && other.className === this.className && JSON.stringify(other.data) === JSON.stringify(this.data)
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = this.className
    el.innerHTML = this.html
    Object.assign(el.dataset, this.data)
    return el
  }

  ignoreEvent(): boolean {
    return false
  }
}

const isHidden = (state: EditorState, b: Block): boolean => !touches(state, b.from, b.to)

const blockField = (path: string): Extension => {
  const build = (state: EditorState): DecorationSet =>
    Decoration.set(blocksOf(state.doc).filter((b) => isHidden(state, b)).map((b) => Decoration.replace({ widget: new BlockWidget(b, path), block: true }).range(b.from, b.to)))
  return StateField.define<DecorationSet>({
    create: build,
    update: (value, tr) => (tr.docChanged || tr.selection !== undefined || tr.effects.some((e) => e.is(setFocus)) ? build(tr.state) : value),
    provide: (f) => EditorView.decorations.from(f)
  })
}

const hide = Decoration.replace({})
const bullet = new HtmlWidget('•', 'lp-bullet')
const INLINE = /(!?)\[\[([^\]\n]+?)\]\]|==([^=\n]+)==|\$((?:\\.|[^$\\\n])+?)\$(?![\d$])|(^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)|%%.+?%%|\s\^[\w-]+$/gu

const inline = (view: EditorView, path: string): DecorationSet => {
  const { state } = view
  const { doc } = state
  const out: Range<Decoration>[] = []
  const hiddenBlocks = blocksOf(doc).filter((b) => isHidden(state, b))
  const inBlock = (pos: number): boolean => hiddenBlocks.some((b) => pos >= b.from && pos <= b.to)
  const files = useStore.getState().files
  const lineTouched = (pos: number): boolean => {
    const line = doc.lineAt(pos)
    return touches(state, line.from, line.to)
  }
  const eachLine = (from: number, to: number, run: (from: number, index: number, last: boolean) => void): void => {
    const first = doc.lineAt(from).number
    const last = doc.lineAt(to).number
    for (let n = first; n <= last; n++) run(doc.line(n).from, n - first, n === last)
  }

  for (const { from, to } of view.visibleRanges) {
    const code: [number, number][] = []
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (inBlock(node.from) && node.to - node.from < doc.length) return hiddenBlocks.some((b) => node.from >= b.from && node.to <= b.to) ? false : undefined
        const { name } = node
        const heading = /^ATXHeading(\d)$/.exec(name)
        if (heading !== null) {
          out.push(Decoration.line({ class: `lp-h lp-h${heading[1]}` }).range(doc.lineAt(node.from).from))
          return
        }
        const parent = node.node.parent
        if (name === 'HeaderMark' && parent?.name.startsWith('ATX') === true) {
          if (!lineTouched(node.from)) {
            const end = node.from === parent.from && doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to
            out.push(hide.range(node.from, end))
          }
        } else if ((name === 'EmphasisMark' || name === 'StrikethroughMark') && parent !== null) {
          if (!touches(state, parent.from, parent.to)) out.push(hide.range(node.from, node.to))
        } else if (name === 'InlineCode') {
          code.push([node.from, node.to])
          out.push(Decoration.mark({ class: 'lp-code' }).range(node.from, node.to))
        } else if (name === 'CodeMark' && parent?.name === 'InlineCode') {
          if (!touches(state, parent.from, parent.to)) out.push(hide.range(node.from, node.to))
        } else if (name === 'FencedCode' || name === 'CodeBlock') {
          code.push([node.from, node.to])
          const open = touches(state, node.from, node.to)
          const lang = /^\s*(?:`{3,}|~{3,})\s*(\S*)/.exec(doc.lineAt(node.from).text)?.[1] ?? ''
          eachLine(node.from, node.to, (at, index, last) => {
            out.push(Decoration.line({ class: `lp-pre${index === 0 ? ' lp-pre-first' : ''}${last ? ' lp-pre-last' : ''}`, attributes: { spellcheck: 'false', dir: 'ltr' } }).range(at))
            const line = doc.lineAt(at)
            if (open || name !== 'FencedCode' || line.length === 0) return
            if (index === 0) out.push(Decoration.replace({ widget: new HtmlWidget(escape(lang), 'lp-lang') }).range(line.from, line.to))
            else if (last && /^\s*(`{3,}|~{3,})\s*$/.test(line.text)) out.push(hide.range(line.from, line.to))
          })
          return
        } else if (name === 'Blockquote') eachLine(Math.max(node.from, from), Math.min(node.to, to), (at) => out.push(Decoration.line({ class: 'lp-quote' }).range(at)))
        else if (name === 'QuoteMark') {
          if (!lineTouched(node.from)) out.push(hide.range(node.from, doc.sliceString(node.to, node.to + 1) === ' ' ? node.to + 1 : node.to))
        } else if (name === 'ListMark' && parent?.name === 'ListItem') {
          const marker = parent.getChild('Task')?.getChild('TaskMarker')
          if (marker != null) {
            const done = doc.sliceString(marker.from, marker.to) !== '[ ]'
            if (!touches(state, node.from, marker.to)) out.push(Decoration.replace({ widget: new CheckWidget(done) }).range(node.from, marker.to))
            if (done) out.push(Decoration.line({ class: 'lp-done' }).range(doc.lineAt(node.from).from))
          } else if (parent.parent?.name === 'BulletList' && !touches(state, node.from, node.to)) out.push(Decoration.replace({ widget: bullet }).range(node.from, node.to))
        } else if (name === 'Link' || name === 'Image') {
          const url = node.node.getChild('URL')
          const marks = node.node.getChildren('LinkMark')
          const [open, close] = marks
          if (url === null || open === undefined || close === undefined) return
          const href = doc.sliceString(url.from, url.to).replace(/^<|>$/g, '')
          const web = /^(https?:|mailto:)/i.test(href)
          if (touches(state, node.from, node.to)) return
          if (name === 'Image') {
            const { revisions } = useStore.getState()
            out.push(Decoration.replace({ widget: new HtmlWidget(renderMarkdown(doc.sliceString(node.from, node.to), { path, files, revs: revisions }), 'lp-inline-image') }).range(node.from, node.to))
            return false
          }
          out.push(hide.range(open.from, open.to), hide.range(close.from, node.to))
          if (close.from > open.to) out.push(Decoration.mark({ class: `lp-link${web ? ' lp-external' : ''}`, attributes: web ? { 'data-href': href } : { 'data-target': decode(href) } }).range(open.to, close.from))
        } else if (name === 'URL' && parent?.name !== 'Link' && parent?.name !== 'Image') {
          const href = doc.sliceString(node.from, node.to)
          out.push(Decoration.mark({ class: 'lp-link lp-external', attributes: { 'data-href': /^[a-z]+:/i.test(href) ? href : href.includes('@') ? `mailto:${href}` : `https://${href}` } }).range(node.from, node.to))
        }
        return
      }
    })

    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos)
      pos = line.to + 1
      if (inBlock(line.from) || line.length > 20_000) continue
      for (const m of line.text.matchAll(INLINE)) {
        const start = line.from + m.index
        const end = start + m[0].length
        if (code.some(([a, b]) => start < b && end > a)) continue
        const active = touches(state, start, end)
        if (m[2] !== undefined) {
          const [target = '', alias] = m[2].split('|')
          const resolved = resolveLink(target, files, path)
          if (active) out.push(Decoration.mark({ class: 'lp-link-raw' }).range(start, end))
          else {
            const label = alias?.trim() || (target.trim().startsWith('#') ? target.trim().slice(1) : linkLabel(target.trim()))
            const missing = resolved === null && !target.trim().startsWith('#')
            out.push(Decoration.replace({ widget: new HtmlWidget(escape((m[1] === '!' ? '↳ ' : '') + label), `lp-link lp-wiki${missing ? ' lp-missing' : ''}`, { target: target.trim() }) }).range(start, end))
          }
        } else if (m[3] !== undefined) {
          if (!active) out.push(hide.range(start, start + 2), hide.range(end - 2, end))
          out.push(Decoration.mark({ class: 'lp-mark' }).range(start + 2, end - 2))
        } else if (m[4] !== undefined) {
          if (!active && !/^\s|\s$/.test(m[4])) out.push(Decoration.replace({ widget: new HtmlWidget(renderMath(m[4], false), 'lp-math') }).range(start, end))
        } else if (m[6] !== undefined) {
          const at = start + (m[5] ?? '').length
          out.push(Decoration.mark({ class: 'lp-tag', attributes: { 'data-tag': m[6] } }).range(at, end))
        } else out.push(Decoration.mark({ class: 'lp-faint' }).range(start, end))
      }
    }
  }
  // NOTE: the editor refuses a replacement that runs past the end of a line, which a link or picture written over two lines would be; those stay as plain Markdown
  return Decoration.set(out.filter((r) => !r.value.point || r.to <= doc.lineAt(r.from).to), true)
}

const decode = (href: string): string => {
  try {
    return decodeURIComponent(href)
  } catch {
    return href
  }
}

const inlinePlugin = (path: string): Extension =>
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = inline(view, path)
      }
      update(u: ViewUpdate): void {
        const parsed = syntaxTree(u.startState) !== syntaxTree(u.state)
        const focus = u.startState.field(focused, false) !== u.state.field(focused, false)
        if (u.docChanged || u.viewportChanged || u.selectionSet || parsed || focus) this.decorations = inline(u.view, path)
      }
    },
    { decorations: (v) => v.decorations }
  )

// A plain click on a drawn link opens it; a drag still selects text.
const clicks = (path: string): Extension =>
  EditorView.domEventHandlers({
    mousedown: (e) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('.lp-link, .lp-tag')
      if (link === null || e.button !== 0 || e.shiftKey || e.altKey) return false
      if (link.dataset.target === undefined && link.dataset.href === undefined && link.dataset.tag === undefined) return false
      e.preventDefault()
      const { clientX, clientY } = e
      window.addEventListener('mouseup', (up) => Math.hypot(up.clientX - clientX, up.clientY - clientY) < 5 && followElement(link, path, up.metaKey || up.ctrlKey), { once: true })
      return true
    }
  })

export const livePreview = (path: string): Extension => [
  focused,
  EditorView.focusChangeEffect.of((_state, focusing) => setFocus.of(focusing)),
  blockField(path),
  inlinePlugin(path),
  clicks(path),
  EditorView.editorAttributes.of({ class: 'cm-live' })
]

// Where the cursor starts in a note that was just opened: below the properties, so they show as a table and not as code.
export const startOfText = (src: string): number => {
  const m = /^---\n[\s\S]*?\n---[ \t]*\n+/.exec(src)
  return m === null ? 0 : m[0].length
}
