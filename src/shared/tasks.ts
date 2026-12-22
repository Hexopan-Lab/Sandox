// Line-level reading of Markdown, shared by the index, the editor and the reading view so they always agree on what is a task and what is code.

const FENCE_OPEN = /^\s*(?:>\s?)*\s*(`{3,}|~{3,})(.*)$/

// True for every line that belongs to a fenced code block, including the fence itself.
export const fencedLines = (lines: readonly string[]): boolean[] => {
  let open: { char: string; size: number } | null = null
  return lines.map((line) => {
    const m = FENCE_OPEN.exec(line.replace(/\r$/, ''))
    if (open === null) {
      if (m === null || ((m[1] ?? '').startsWith('`') && (m[2] ?? '').includes('`'))) return false
      open = { char: (m[1] ?? '')[0] ?? '`', size: (m[1] ?? '').length }
      return true
    }
    if (m !== null && (m[1] ?? '').startsWith(open.char) && (m[1] ?? '').length >= open.size && (m[2] ?? '').trim() === '') open = null
    return true
  })
}

export const TASK_LINE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\](?:\s+|$))(.*)$/

export const taskText = (line: string): string | null => {
  const m = TASK_LINE.exec(line.replace(/\r$/, ''))
  return m === null ? null : (m[4] ?? '').trim()
}

// Flips the checkbox on one line. When the note changed since the line number was taken, the task is looked up by its text instead, and nothing is touched if it is gone.
export const toggleTaskAt = (src: string, line: number, text?: string): string => {
  const lines = src.split('\n')
  const matches = (i: number): boolean => {
    const found = lines[i] === undefined ? null : taskText(lines[i] as string)
    return found !== null && (text === undefined || found === text)
  }
  let at = line
  if (!matches(at)) {
    const candidates = lines.map((_l, i) => i).filter(matches)
    if (text === undefined || candidates.length === 0) return src
    at = candidates.reduce((best, i) => (Math.abs(i - line) < Math.abs(best - line) ? i : best))
  }
  const target = lines[at] as string
  const cr = target.endsWith('\r') ? '\r' : ''
  lines[at] = target.replace(/\r$/, '').replace(TASK_LINE, (_m, a: string, c: string, b: string, rest: string) => a + (c === ' ' ? 'x' : ' ') + b + rest) + cr
  return lines.join('\n')
}
