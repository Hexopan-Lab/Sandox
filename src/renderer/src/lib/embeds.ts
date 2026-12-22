import { readForContext, setUi, useStore } from '../store'
import { parseTarget, resolveLink } from './files'
import { openTarget } from './links'
import { renderMarkdown, sectionOf, splitFrontmatter } from './markdown'

// Fills in the notes embedded with ![[…]], whose text has to be read first. Returns a function that calls it off.
export const fillEmbeds = (root: HTMLElement, path: string, onFilled?: () => void): (() => void) => {
  let alive = true
  const { files, revisions } = useStore.getState()
  root.querySelectorAll<HTMLElement>('.embed-note[data-embed]').forEach((el) => {
    if (el.querySelector('.embed-body') !== null) return
    const link = parseTarget(el.dataset.embed ?? '')
    const resolved = resolveLink(link.file, files, path)
    if (resolved === null || resolved === path) return
    readForContext(resolved).then(
      (src) => {
        if (!alive || el.querySelector('.embed-body') !== null) return
        const body = document.createElement('span')
        body.className = 'embed-body'
        body.innerHTML = renderMarkdown(sectionOf(splitFrontmatter(src).body, link.heading), { path: resolved, files, revs: revisions, embeds: false })
        body.querySelectorAll('input.task').forEach((box) => box.setAttribute('disabled', ''))
        el.append(body)
        onFilled?.()
      },
      () => undefined
    )
  })
  return () => {
    alive = false
  }
}

// Opens whatever a rendered link points at: a web page, a file in the vault or a tag.
export const followElement = (el: HTMLElement, from: string, beside = false): boolean => {
  const { href, target, tag } = el.dataset
  if (href !== undefined) void window.sandox.openUrl(href)
  else if (target !== undefined) void openTarget(target, from, beside)
  else if (tag !== undefined) setUi({ leftPanel: 'search', searchQuery: `#${tag}`, focus: false })
  else return false
  return true
}
