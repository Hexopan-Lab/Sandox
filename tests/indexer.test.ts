import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { atomicWrite, parseNote, VaultIndex } from '../src/main/indexer'

describe('parseNote', () => {
  it('reads tags and aliases from frontmatter and from the text', () => {
    const note = parseNote('a.md', '---\ntags: [research, ml]\naliases: [Alpha]\n---\n# Title here\n\nBody with #inline tag.')
    expect(note.tags).toEqual(['research', 'ml', 'inline'])
    expect(note.aliases).toEqual(['Alpha'])
    expect(note.title).toBe('Title here')
  })
  it('keeps the page, time and heading a link points at', () => {
    const note = parseNote('a.md', 'See [[paper.pdf#page=5]], [[talk.mp4#t=1:20|the talk]], ![[Other#Part]] and [doc](sub/My%20Doc.md#intro).')
    expect(note.refs).toEqual([
      { target: 'paper.pdf', fragment: 'page=5', embed: false },
      { target: 'talk.mp4', fragment: 't=1:20', embed: false },
      { target: 'Other', fragment: 'Part', embed: true },
      { target: 'sub/My Doc.md', fragment: 'intro', embed: false }
    ])
  })
  it('ignores links and tags inside code', () => {
    const note = parseNote('a.md', 'Text `[[NotALink]]`\n\n```\n[[AlsoNot]] #nottag\n```\n')
    expect(note.links).toEqual([])
    expect(note.tags).toEqual([])
  })
  it('does not throw on a malformed percent escape or broken frontmatter', () => {
    expect(parseNote('a.md', '[x](50%.md)').links).toEqual(['50%.md'])
    expect(parseNote('a.md', '---\n: : [\n---\nbody [[B]]').links).toEqual(['B'])
  })
  it('lists tasks with their line numbers', () => {
    expect(parseNote('a.md', '- [ ] one\n- [x] two').tasks).toEqual([
      { line: 0, text: 'one', done: false },
      { line: 1, text: 'two', done: true }
    ])
  })
})

describe('VaultIndex', () => {
  let root = ''
  const put = async (rel: string, content: string): Promise<void> => {
    await mkdir(join(root, rel, '..'), { recursive: true })
    await writeFile(join(root, rel), content)
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sandox-test-'))
    await put('Ideas.md', '---\ntags: [seed]\naliases: [Sparks]\n---\n# Ideas\n\nRead [[attention.pdf#page=3]] and watch [[Lecture.mp4#t=2:05]]. See [[Plan]].')
    await put('Projects/Plan.md', '# Plan\n\nBack to [[Ideas]] and [the paper](../Papers/attention.pdf). Also [[Sparks]] and [[Missing]].')
    await put('Papers/attention.pdf', '%PDF-1.4')
    await put('Media/Lecture.mp4', 'video')
    await put('Media/Lecture.srt', '1\n00:00:01,000 --> 00:00:04,000\nTransformers replace recurrence.\n')
    await put('.obsidian/config.md', '[[Ideas]]')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('indexes notes, skips hidden folders and resolves aliases', async () => {
    const index = new VaultIndex(root)
    await index.refresh()
    expect(index.files).toEqual(['Media/Lecture.mp4', 'Media/Lecture.srt', 'Papers/attention.pdf', 'Projects/Plan.md', 'Ideas.md'])
    expect(index.resolve('Sparks')).toBe('Ideas.md')
    expect(index.notes().map((n) => n.path)).toEqual(['Projects/Plan.md', 'Ideas.md'])
  })

  it('builds typed edges to documents and media, with locators', async () => {
    const index = new VaultIndex(root)
    await index.refresh()
    const { edges, unresolved } = index.edges()
    expect(edges).toContainEqual({ source: 'Ideas.md', target: 'Papers/attention.pdf', type: 'link', locator: 'page=3' })
    expect(edges).toContainEqual({ source: 'Ideas.md', target: 'Media/Lecture.mp4', type: 'link', locator: 't=2:05' })
    expect(edges).toContainEqual({ source: 'Media/Lecture.mp4', target: 'Media/Lecture.srt', type: 'transcript', locator: null })
    expect(edges).toContainEqual({ source: 'Projects/Plan.md', target: 'Papers/attention.pdf', type: 'link', locator: null })
    expect(unresolved).toEqual([{ source: 'Projects/Plan.md', target: 'Missing' }])
    expect(index.graph().nodes.find((n) => n.id === 'Ideas.md')).toMatchObject({ kind: 'markdown', title: 'Ideas', tags: ['seed'] })
  })

  it('searches text and frontmatter tags', async () => {
    const index = new VaultIndex(root)
    await index.refresh()
    expect(index.search('recurrence')).toEqual([{ path: 'Media/Lecture.srt', line: 3, text: 'Transformers replace recurrence.' }])
    expect(index.search('#seed').map((h) => h.path)).toEqual(['Ideas.md'])
  })

  it('re-reads only files that changed', async () => {
    const index = new VaultIndex(root)
    await index.refresh()
    await put('Ideas.md', '# Ideas\n\nNow about [[Plan]] only.')
    await utimes(join(root, 'Ideas.md'), new Date(), new Date(Date.now() + 5000))
    await index.refresh()
    expect(index.note('Ideas.md')?.links).toEqual(['Plan'])
    await rm(join(root, 'Projects/Plan.md'))
    await index.refresh()
    expect(index.has('Projects/Plan.md')).toBe(false)
  })

  it('rewrites links when a note is renamed', async () => {
    const index = new VaultIndex(root)
    const plan = await index.planMove('Ideas.md', 'Thoughts.md')
    expect(plan).toEqual([{ path: 'Projects/Plan.md', content: '# Plan\n\nBack to [[Thoughts]] and [the paper](../Papers/attention.pdf). Also [[Sparks]] and [[Missing]].' }])
  })

  it('leaves name-only links alone and fixes relative ones when a folder moves', async () => {
    const index = new VaultIndex(root)
    const plan = await index.planMove('Papers', 'Library/Papers')
    expect(plan).toEqual([{ path: 'Projects/Plan.md', content: '# Plan\n\nBack to [[Ideas]] and [the paper](../Library/Papers/attention.pdf). Also [[Sparks]] and [[Missing]].' }])
  })

  it('fixes the relative links inside a note that is itself moved', async () => {
    const index = new VaultIndex(root)
    const plan = await index.planMove('Projects/Plan.md', 'Plan.md')
    expect(plan).toEqual([{ path: 'Plan.md', content: '# Plan\n\nBack to [[Ideas]] and [the paper](Papers/attention.pdf). Also [[Sparks]] and [[Missing]].' }])
  })

  it('writes files atomically and leaves no temporary file behind', async () => {
    await atomicWrite(join(root, 'Ideas.md'), 'new')
    expect(await readFile(join(root, 'Ideas.md'), 'utf8')).toBe('new')
    const index = new VaultIndex(root)
    await index.refresh()
    expect(index.files.filter((f) => f.includes('.tmp'))).toEqual([])
  })
})
