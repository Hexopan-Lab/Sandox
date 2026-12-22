import { CornerDownLeft, FilePlus, Hash, Search, Sparkles, TerminalSquare, TextSearch } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { SearchHit } from '@shared/types'
import { available, isMac, keysOf } from '../lib/commands'
import { askVault } from '../lib/ask'
import { baseName, dirName, fuzzyScore, kindOf, stem, withNoteExt } from '../lib/files'
import { openByUser, openHit } from '../lib/links'
import { openFile, refreshVault, reportError, setUi, starterText, useStore } from '../store'
import { FileIcon, Highlight } from './Sidebar'

interface Item {
  id: string
  section: string
  icon: React.JSX.Element
  title: string
  marked?: boolean
  detail?: string
  hint?: string
  path?: string
  run: (beside: boolean) => void
}

const labelOf = (path: string): string => (kindOf(path) === 'markdown' ? stem(path) : baseName(path))

const createNote = async (name: string): Promise<void> => {
  const path = withNoteExt(name)
  try {
    if (await window.sandox.vault.createText(path, starterText(path))) await refreshVault()
    await openFile(path)
  } catch (err) {
    reportError(err)
  }
}

export const Palette = (): React.JSX.Element | null => {
  const palette = useStore((s) => s.palette)
  const files = useStore((s) => s.files)
  const recent = useStore((s) => s.recent)
  const index = useStore((s) => s.index)
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const [hits, setHits] = useState<SearchHit[]>([])
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setQuery(palette?.query ?? '')
    setSel(0)
    setHits([])
  }, [palette])

  const q = query.trim()
  const mode = q.startsWith('>') ? 'commands' : q.startsWith('#') ? 'tags' : 'all'
  const term = mode === 'all' ? q : q.slice(1).trim()

  useEffect(() => {
    if (palette === null || mode !== 'all' || term.length < 3) {
      setHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      window.sandox.vault.search(term).then((found) => alive && setHits(found), () => undefined)
    }, 160)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [term, mode, palette])

  const items = useMemo((): Item[] => {
    if (palette === null) return []
    const fileItem = (path: string, section: string): Item => ({
      id: `${section}:${path}`,
      section,
      icon: <FileIcon path={path} size={15} />,
      title: labelOf(path),
      detail: dirName(path),
      path,
      run: (beside) => void openByUser(path, { side: beside })
    })
    const commands = available()
      .map((c) => ({ c, score: fuzzyScore(term, c.title) }))
      .filter((r) => r.score >= 0 && (mode === 'commands' || term !== '' || r.c.group !== 'Theme'))
      .sort((a, b) => (term === '' ? 0 : b.score - a.score))
      .map(({ c }): Item => ({ id: `cmd:${c.id}`, section: mode === 'commands' || term === '' ? c.group : 'Commands', icon: <TerminalSquare size={15} />, title: c.title, hint: keysOf(c) ?? undefined, run: c.run }))
    if (mode === 'commands') return commands
    if (mode === 'tags') {
      const counts = new Map<string, number>()
      for (const e of index) for (const tag of e.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      return [...counts.entries()]
        .filter(([tag]) => tag.toLowerCase().includes(term.toLowerCase()))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 60)
        .map(([tag, count]): Item => ({ id: `tag:${tag}`, section: 'Tags', icon: <Hash size={15} />, title: tag, hint: String(count), run: () => setUi({ leftPanel: 'search', searchQuery: `#${tag}`, focus: false }) }))
    }
    if (term === '') return [...recent.filter((r) => files.includes(r)).slice(0, 7).map((r) => fileItem(r, 'Recent')), ...commands]
    const matched = files
      .map((f) => {
        const name = fuzzyScore(term, baseName(f))
        const score = name >= 0 ? name + 50 : fuzzyScore(term, f)
        return { f, score: score < 0 ? -1 : score + (recent.includes(f) ? 30 : 0) }
      })
      .filter((r) => r.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 9)
      .map((r) => fileItem(r.f, 'Files'))
    const seen = new Set<string>()
    const content = hits
      .filter((h) => !seen.has(h.path) && seen.add(h.path) !== undefined)
      .slice(0, 7)
      .map((h): Item => ({
        id: `hit:${h.path}:${h.line}`,
        section: 'Inside files',
        icon: <TextSearch size={15} />,
        title: h.text,
        marked: true,
        detail: `${labelOf(h.path)} · ${h.page === undefined ? `line ${h.line}` : `page ${h.page}`}`,
        path: h.path,
        run: (beside) => void openHit(h, beside)
      }))
    const exact = files.some((f) => labelOf(f).toLowerCase() === term.toLowerCase())
    const ask: Item = {
      id: 'ask',
      section: 'Ask',
      icon: <Sparkles size={15} />,
      title: `Ask: ${term}`,
      run: () => {
        setUi({ ask: true, focus: false })
        void askVault(term, null)
      }
    }
    // Something that reads like a question goes straight to Ask; a name goes to files.
    const question = /[?؟]$/.test(term) || (/^(who|what|when|where|why|how|which|is|are|does|did|can)\b/i.test(term) && term.split(/\s+/).length > 2)
    const extra: Item[] = [
      ...(question || term.split(/\s+/).length < 2 ? [] : [ask]),
      ...(exact ? [] : [{ id: 'create', section: 'Actions', icon: <FilePlus size={15} />, title: `Create note “${term}”`, run: () => void createNote(term) }]),
      { id: 'search', section: 'Actions', icon: <Search size={15} />, title: `Search all files for “${term}”`, run: () => setUi({ leftPanel: 'search', searchQuery: term, focus: false }) }
    ]
    return [...(question ? [ask] : []), ...matched, ...content, ...commands.slice(0, 5), ...extra]
  }, [palette, mode, term, files, recent, hits, index])

  useEffect(() => {
    list.current?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  if (palette === null) return null
  const close = (): void => useStore.setState({ palette: null })
  const run = (item: Item | undefined, beside: boolean): void => {
    if (item === undefined) return
    close()
    item.run(beside)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
      e.preventDefault()
      setSel((s) => Math.min(s + 1, items.length - 1))
    } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
      e.preventDefault()
      setSel((s) => Math.max(s - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(items[sel], e.metaKey || e.ctrlKey)
    } else if (e.key === 'Escape') close()
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal palette">
        <div className="palette-input">
          <Search size={16} />
          <input
            autoFocus
            placeholder="Find a file, text or command…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSel(0)
            }}
            onKeyDown={onKey}
          />
          <kbd>esc</kbd>
        </div>
        <div className="palette-list" ref={list}>
          {items.map((item, i) => (
            <div key={item.id}>
              {item.section !== items[i - 1]?.section && <div className="palette-section">{item.section}</div>}
              <div className={`palette-item ${i === sel ? 'selected' : ''}`} onMouseMove={() => sel !== i && setSel(i)} onClick={(e) => run(item, e.metaKey || e.ctrlKey)}>
                {item.icon}
                <span className="palette-title" dir="auto">{item.marked === true ? <Highlight text={item.title} query={term} /> : item.title}</span>
                {item.detail !== undefined && item.detail !== '' && <span className="palette-detail">{item.detail}</span>}
                {item.hint !== undefined && <kbd>{item.hint}</kbd>}
                {i === sel && item.hint === undefined && <CornerDownLeft size={13} className="palette-enter" />}
              </div>
            </div>
          ))}
          {items.length === 0 && <div className="palette-empty">Nothing found</div>}
        </div>
        <div className="palette-foot">
          <span><kbd>↵</kbd> open</span>
          <span><kbd>{isMac ? '⌘' : 'Ctrl'} ↵</kbd> open beside</span>
          <span><kbd>&gt;</kbd> commands</span>
          <span><kbd>#</kbd> tags</span>
        </div>
      </div>
    </div>
  )
}
