import type { SearchHit } from '@shared/types'
import { revealLine } from '../components/Editor'
import { jumpTo, openFile, refreshVault, reportError, starterText, toast, useStore } from '../store'
import { formatTime, kindOf, linkNameFor, parseTarget, resolveLink, slug, withNoteExt } from './files'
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

export const openTarget = async (target: string, from: string, aside = false): Promise<void> => {
  const { files, side, active } = useStore.getState()
  const link = parseTarget(target)
  const resolved = link.file === '' ? from : resolveLink(link.file, files, from)
  if (resolved === null) {
    // NOTE: an address such as obsidian://… or javascript:… is not the name of a note, so no file is made for it
    if (/^[a-z][a-z0-9+.-]+:\S/i.test(link.file)) {
      toast('Sandox does not open this kind of link', 'error')
      return
    }
    if (['pdf', 'docx', 'image', 'video', 'audio', 'csv'].includes(kindOf(link.file))) {
      toast(`${link.file} is not in this vault`, 'error')
      return
    }
    // NOTE: “Node.js” in a link that leads nowhere is taken for a note, not for a script to be created
    const path = kindOf(link.file) === 'markdown' ? link.file : withNoteExt(kindOf(link.file) === 'other' ? link.file : `${link.file}.md`)
    try {
      // NOTE: this never replaces a file, even one the index has not seen yet; if it is already there it is simply opened
      await window.sandox.vault.createText(path, starterText(path))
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
  const beside = aside || (kind === 'video' || kind === 'pdf') && from === active && resolved !== active && side !== from
  if (resolved !== from) await openFile(resolved, { side: beside })
  if (kind === 'video' && link.time !== null) requestSeek(resolved, link.time)
  if (kind === 'pdf' && link.page !== null) jumpTo({ path: resolved, page: link.page })
  if (kind === 'markdown' && link.heading !== null) jumpToHeading(resolved, link.heading)
}

// Opens a search result at the line, or the page, it was found on.
export const openHit = async (hit: SearchHit, beside = false): Promise<void> => {
  await openFile(hit.path, { side: beside })
  if (hit.page !== undefined) return jumpTo({ path: hit.path, page: hit.page })
  window.setTimeout(() => {
    if (revealLine(hit.path, hit.line - 1)) return
    const above = headingsOf(useStore.getState().docs[hit.path]?.content ?? '').filter((h) => h.line < hit.line).length
    if (above > 0) jumpTo({ path: hit.path, heading: above - 1 })
  }, 60)
}

export const timestampLink = (): string | null => {
  const media = currentMedia()
  return media === null ? null : `[[${linkNameFor(media.path, useStore.getState().files)}#t=${formatTime(media.time)}]]`
}
