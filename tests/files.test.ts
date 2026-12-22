import { describe, expect, it } from 'vitest'
import { kindOf, linkNameFor, parseTarget, relativePath, resolveLink, safeDecode, setAliases, transcriptFor, withNoteExt } from '@shared/files'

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
  it('finds notes whose names look like they have an extension', () => {
    const list = ['Node.js.md', 'Diary/2024.01.15.md', 'Release v1.2.md']
    expect(resolveLink('Node.js', list)).toBe('Node.js.md')
    expect(resolveLink('2024.01.15', list)).toBe('Diary/2024.01.15.md')
    expect(resolveLink('Release v1.2', list)).toBe('Release v1.2.md')
  })
  it('matches an accent however the disk spells it', () => {
    expect(resolveLink('Café'.normalize('NFC'), ['Café.md'.normalize('NFD')])).toBe('Café.md'.normalize('NFD'))
  })
  it('uses frontmatter aliases as a last resort', () => {
    const list = [...files]
    setAliases(list, { 'the big plan': 'Projects/Plan.md' })
    expect(resolveLink('The Big Plan', list)).toBe('Projects/Plan.md')
    expect(resolveLink('Ideas', list)).toBe('Ideas.md')
  })
})

describe('helpers', () => {
  it('does not take a bare note name for a file type', () => {
    expect(kindOf('Go')).toBe('other')
    expect(kindOf('main.go')).toBe('code')
    expect(withNoteExt('Meeting 12.5')).toBe('Meeting 12.5.md')
    expect(withNoteExt('data.json')).toBe('data.json')
  })
  it('links by name only while the name is unique', () => {
    expect(linkNameFor('Ideas.md', files)).toBe('Ideas')
    expect(linkNameFor('Projects/Archive/Plan.md', files)).toBe('Projects/Archive/Plan')
    expect(linkNameFor('Papers/attention.pdf', files)).toBe('attention.pdf')
  })
  it('pairs a recording with its own subtitles only', () => {
    const list = ['a/Lecture 1.mp4', 'a/Lecture 10.srt', 'a/Lecture 2.mp4', 'a/Lecture 2.en.vtt']
    expect(transcriptFor('a/Lecture 1.mp4', list)).toBeNull()
    expect(transcriptFor('a/Lecture 2.mp4', list)).toBe('a/Lecture 2.en.vtt')
  })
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
