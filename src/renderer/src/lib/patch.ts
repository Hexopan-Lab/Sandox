// Puts new HTML into an element but leaves every top-level block that did not change where it is. A video in a note keeps playing, and pictures do not flash, while the text around them is being typed.
const shown = new WeakMap<HTMLElement, string[]>()

export const patchHtml = (root: HTMLElement, html: string): void => {
  const template = document.createElement('template')
  template.innerHTML = html
  const next = [...template.content.childNodes].filter((n) => !(n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() === ''))
  const keys = next.map((n) => (n instanceof Element ? n.outerHTML : (n.textContent ?? '')))
  const old = shown.get(root) ?? []
  let head = 0
  while (head < old.length && head < keys.length && old[head] === keys[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < keys.length - head && old[old.length - 1 - tail] === keys[keys.length - 1 - tail]) tail++
  const current = [...root.childNodes]
  if (current.length !== old.length) root.replaceChildren(...next)
  else {
    current.slice(head, current.length - tail).forEach((n) => n.remove())
    const before = tail === 0 ? null : (current[current.length - tail] ?? null)
    for (const n of next.slice(head, next.length - tail)) root.insertBefore(n, before)
  }
  shown.set(root, keys)
}
