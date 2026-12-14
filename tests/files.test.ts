import { describe, expect, it } from 'vitest'
import { parseTarget, relativePath, resolveLink, safeDecode, setAliases } from '@shared/files'

const files = ['Ideas.md', 'Projects/Plan.md', 'Projects/Archive/Plan.md', 'Papers/attention.pdf', 'Media/Lecture 1.mp4', 'Notes/v1.2 release.md']

describe('resolveLink', () => {
  it('finds a note by bare name, ignoring case', () => {
    expect(resolveLink('ideas', files)).toBe('Ideas.md')
  })
  it('prefers the shallowest file when a name is ambiguous', () => {
    expect(resolveLink('Plan', files)).toBe('Projects/Plan.md')
  })
  it('follows a partial path', () => {
    expect(resolveLink('Archive/Plan', files)).toBe('Projects/Archive/Plan.md')
  })
  it('resolves relative to the linking note', () => {
    expect(resolveLink('../Papers/attention.pdf', files, 'Projects/Plan.md')).toBe('Papers/attention.pdf')
  })
  it('ignores the fragment and alias', () => {
    expect(resolveLink('attention.pdf#page=5|the paper', files)).toBe('Papers/attention.pdf')
  })
  it('handles names that contain dots', () => {
    expect(resolveLink('v1.2 release', files)).toBe('Notes/v1.2 release.md')
  })
  it('returns null for a note that does not exist', () => {
    expect(resolveLink('Nowhere', files)).toBeNull()
  })
  it('uses frontmatter aliases as a last resort', () => {
    const list = [...files]
    setAliases(list, { 'the big plan': 'Projects/Plan.md' })
    expect(resolveLink('The Big Plan', list)).toBe('Projects/Plan.md')
    expect(resolveLink('Ideas', list)).toBe('Ideas.md')
  })
})

describe('helpers', () => {
  it('safeDecode never throws on a stray percent sign', () => {
    expect(safeDecode('100%.md')).toBe('100%.md')
    expect(safeDecode('My%20Note.md')).toBe('My Note.md')
  })
  it('relativePath walks up and down', () => {
    expect(relativePath('a/b/note.md', 'a/c/file.pdf')).toBe('../c/file.pdf')
    expect(relativePath('note.md', 'a/file.pdf')).toBe('a/file.pdf')
    expect(relativePath('a/note.md', 'a/file.pdf')).toBe('file.pdf')
  })
  it('parseTarget reads time, page and heading locators', () => {
    expect(parseTarget('lecture.mp4#t=12:34')).toMatchObject({ file: 'lecture.mp4', time: 754 })
    expect(parseTarget('paper.pdf#page=5')).toMatchObject({ file: 'paper.pdf', page: 5 })
    expect(parseTarget('Ideas#Next steps')).toMatchObject({ file: 'Ideas', heading: 'Next steps' })
  })
})
