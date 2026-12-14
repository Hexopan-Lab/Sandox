import { revealLine } from '../components/Editor'
import { jumpTo, openFile, refreshVault, reportError, toast, useStore } from '../store'
import { baseName, formatTime, kindOf, parseTarget, resolveLink, slug, stem } from './files'
import { headingsOf } from './markdown'
import { currentMedia, playAudio, requestSeek } from './player'

export const openByUser = async (path: string, opts: { side?: boolean } = {}): Promise<void> => {
  await openFile(path, opts)
  if (kindOf(path) === 'audio') void playAudio(path)
}

// Scrolls an open note to a heading, or to the line carrying a ^block id.
const jumpToHeading = (path: string, heading: string): void => {
  const src = useStore.getState().docs[path]?.content
  if (src === undefined) return
  const headings = headingsOf(src)
  const at = headings.findIndex((h) => slug(h.text) === slug(heading))
  const block = at >= 0 ? -1 : src.split('\n').findIndex((l) => new RegExp(`\\^${heading.replace(/[^\w-]/g, '')}\\s*$`).test(l))
  const line = at >= 0 ? headings[at]?.line : block >= 0 ? block : undefined
  if (line === undefined) return
  window.setTimeout(() => {
    revealLine(path, line)
    if (at >= 0) jumpTo({ path, heading: at })
  }, 80)
}

export const openTarget = async (target: string, from: string): Promise<void> => {
  const { files, side, active } = useStore.getState()
  const link = parseTarget(target)
  const resolved = link.file === '' ? from : resolveLink(link.file, files, from)
  if (resolved === null) {
    if (/\.[a-z0-9]+$/i.test(link.file) && kindOf(link.file) !== 'markdown') {
      toast(`${link.file} is not in this vault`, 'error')
      return
    }
    const path = /\.[a-z0-9]+$/i.test(link.file) ? link.file : `${link.file}.md`
    try {
      await window.sandox.vault.writeText(path, `# ${stem(path)}\n\n`)
      await refreshVault()
      await openFile(path)
    } catch (err) {
      reportError(err)
    }
    return
  }
  const kind = kindOf(resolved)
  if (kind === 'audio') {
    await playAudio(resolved, link.time ?? undefined)
    return
  }
  const beside = (kind === 'video' || kind === 'pdf') && from === active && resolved !== active && side !== from
  if (resolved !== from) await openFile(resolved, { side: beside })
  if (kind === 'video' && link.time !== null) requestSeek(resolved, link.time)
  if (kind === 'pdf' && link.page !== null) jumpTo({ path: resolved, page: link.page })
  if (kind === 'markdown' && link.heading !== null) jumpToHeading(resolved, link.heading)
}

export const timestampLink = (): string | null => {
  const media = currentMedia()
  return media === null ? null : `[[${baseName(media.path)}#t=${formatTime(media.time)}]]`
}
