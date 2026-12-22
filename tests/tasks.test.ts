import { describe, expect, it } from 'vitest'
import { fencedLines, toggleTaskAt } from '@shared/tasks'

describe('tasks', () => {
  it('follows fences of any length and ignores shorter ones inside', () => {
    expect(fencedLines(['a', '````', '```', '- [ ] x', '```', '````', 'b'])).toEqual([false, true, true, true, true, true, false])
    expect(fencedLines(['```inline``` text', 'b'])).toEqual([false, false])
  })
  it('toggles the task on the given line, also inside a callout', () => {
    expect(toggleTaskAt('> - [ ] one\n- [ ] two', 0)).toBe('> - [x] one\n- [ ] two')
    expect(toggleTaskAt('- [x] one', 0)).toBe('- [ ] one')
  })
  it('finds a task that has moved by its text and leaves everything alone when it is gone', () => {
    expect(toggleTaskAt('new line\n- [ ] one\n- [ ] two', 0, 'one')).toBe('new line\n- [x] one\n- [ ] two')
    expect(toggleTaskAt('- [ ] other', 0, 'one')).toBe('- [ ] other')
    expect(toggleTaskAt('plain [ ] text', 0)).toBe('plain [ ] text')
  })
  it('keeps Windows line endings', () => {
    expect(toggleTaskAt('- [ ] one\r\n- [ ] two\r\n', 1)).toBe('- [ ] one\r\n- [x] two\r\n')
  })
})
