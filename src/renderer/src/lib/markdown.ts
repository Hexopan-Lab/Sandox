import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'
import yaml from 'js-yaml'
import katex from 'katex'
import { Marked, type Tokens } from 'marked'
import { fencedLines, TASK_LINE } from '@shared/tasks'
import { baseName, formatTime, kindOf, parseTarget, resolveLink, resolveRelative, safeDecode, slug, stem, vaultUrl } from './files'

export interface Frontmatter {
  data: Record<string, unknown> | null
  body: string
  error: string | null
}

const FRONTMATTER = /^\u{feff}?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u

export const splitFrontmatter = (src: string): Frontmatter => {
  const m = FRONTMATTER.exec(src)
  if (m === null) return { data: null, body: src, error: null }
  try {
    const parsed = yaml.load(m[1] ?? '')
    return {
      data: parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {},
      body: src.slice(m[0].length),
      error: null
    }
  } catch (err) {
    return { data: null, body: src.slice(m[0].length), error: (err as Error).message }
  }
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

const CALLOUT_ICONS: Record<string, string> = {
  note: '✎', info: 'ℹ', tip: '✦', hint: '✦', important: '✦', success: '✓', check: '✓', done: '✓',
  question: '?', help: '?', faq: '?', warning: '!', caution: '!', attention: '!', danger: '⚡', error: '⚡',
  bug: '✱', example: '❖', quote: '❝', cite: '❝', abstract: '≡', summary: '≡', tldr: '≡', todo: '☐', failure: '✕', fail: '✕'
}

export interface RenderContext {
  path: string
  files: string[]
  // How often each file changed on disk since the vault was opened, so a changed picture is loaded again and an unchanged one is not.
  revs: Record<string, number>
  embeds?: boolean
  // The line of the file this text starts on, so each checkbox knows which line it stands for.
  line?: number
}

const PURIFY = {
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|vault|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
  ADD_ATTR: ['data-target', 'data-tag', 'data-path', 'data-href', 'data-embed', 'data-line', 'controls', 'preload'],
  // NOTE: a style sheet or a form inside a note would act on the whole window, not only on the note
  FORBID_TAGS: ['style', 'form']
}

export const renderMath = (tex: string, display: boolean, macros: Record<string, string> = {}): string =>
  katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html', strict: 'ignore', macros: { ...macros } })

const mediaTag = (path: string, rev: number): string | null => {
  const kind = kindOf(path)
  if (kind === 'video') return `<video class="embed" controls preload="metadata" src="${vaultUrl(path, rev)}"></video>`
  if (kind === 'audio') return `<audio class="embed" controls preload="metadata" src="${vaultUrl(path, rev)}"></audio>`
  return null
}

export const linkLabel = (target: string): string => {
  const link = parseTarget(target)
  const name = kindOf(link.file) === 'markdown' ? stem(link.file) : baseName(link.file)
  if (link.time !== null) return `▸ ${formatTime(link.time)} · ${name}`
  if (link.page !== null) return `${name} · p. ${link.page}`
  return link.heading === null ? link.file : `${link.file} › ${link.heading}`
}

const buildMarked = (ctx: RenderContext): Marked => {
  const md: Marked = new Marked({ gfm: true, breaks: false })
  const revOf = (path: string): number => ctx.revs[path] ?? 0
  const urlOf = (path: string): string => vaultUrl(path, revOf(path))
  const assetPath = (href: string): string => resolveLink(safeDecode(href), ctx.files, ctx.path) ?? resolveRelative(ctx.path, safeDecode(href))
  const resolveAsset = (href: string): string =>
    /^(https?:|data:|vault:)/i.test(href) ? href : urlOf(assetPath(href))

  md.use({
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start: (src: string) => {
          const i = src.indexOf('[[')
          if (i < 0) return undefined
          return i > 0 && src[i - 1] === '!' ? i - 1 : i
        },
        tokenizer: (src: string) => {
          const m = /^(!?)\[\[([^\]\n]+?)\]\]/.exec(src)
          if (m === null) return undefined
          const [target = '', alias] = (m[2] ?? '').split('|')
          return { type: 'wikilink', raw: m[0], embed: m[1] === '!', target: target.trim(), alias: alias?.trim() ?? null }
        },
        renderer: (token) => {
          const target = String(token.target)
          const alias = token.alias === null ? null : String(token.alias)
          const resolved = resolveLink(target, ctx.files, ctx.path)
          if (token.embed === true && resolved !== null && kindOf(resolved) === 'image') {
            const width = alias !== null && /^\d+(x\d+)?$/.test(alias) ? ` width="${alias.split('x')[0]}"` : ''
            return `<img src="${urlOf(resolved)}" alt="${escapeHtml(target)}"${width}>`
          }
          const media = token.embed === true && resolved !== null ? mediaTag(resolved, revOf(resolved)) : null
          if (media !== null) return media
          const label = escapeHtml(alias ?? linkLabel(target))
          // NOTE: an embedded note is filled in by the preview after rendering, because its text has to be read first
          if (token.embed === true && resolved !== null && resolved !== ctx.path && kindOf(resolved) === 'markdown' && ctx.embeds !== false)
            return `<span class="embed-note" data-embed="${escapeHtml(target)}"><a class="wikilink embed-title" data-target="${escapeHtml(target)}">${label}</a></span>`
          const cls = resolved === null ? 'wikilink unresolved' : 'wikilink'
          return `<a class="${cls}" data-target="${escapeHtml(target)}">${token.embed === true ? '↳ ' : ''}${label}</a>`
        }
      },
      {
        name: 'tag',
        level: 'inline',
        start: (src: string) => {
          const m = /(^|\s)#[\p{L}_/-]/u.exec(src)
          return m === null ? undefined : m.index + (m[1]?.length ?? 0)
        },
        tokenizer: (src: string) => {
          const m = /^#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/u.exec(src)
          return m === null ? undefined : { type: 'tag', raw: m[0], tag: m[1] }
        },
        renderer: (token) => `<a class="tag" data-tag="${escapeHtml(String(token.tag))}">#${escapeHtml(String(token.tag))}</a>`
      },
      {
        name: 'mathBlock',
        level: 'block',
        start: (src: string) => {
          const i = src.indexOf('$$')
          return i < 0 ? undefined : i
        },
        tokenizer: (src: string) => {
          const m = /^\$\$([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(src)
          return m === null ? undefined : { type: 'mathBlock', raw: m[0], tex: (m[1] ?? '').trim() }
        },
        renderer: (token) => `<div class="math-block">${renderMath(String(token.tex), true)}</div>`
      },
      {
        name: 'math',
        level: 'inline',
        start: (src: string) => {
          const i = src.indexOf('$')
          return i < 0 ? undefined : i
        },
        tokenizer: (src: string) => {
          const block = /^\$\$([^$\n]+?)\$\$/.exec(src)
          if (block !== null) return { type: 'math', raw: block[0], tex: block[1], display: true }
          const m = /^\$((?:\\.|[^$\\\n])+?)\$(?![\d$])/.exec(src)
          const tex = m?.[1] ?? ''
          return m === null || /^\s|\s$/.test(tex) ? undefined : { type: 'math', raw: m[0], tex, display: false }
        },
        renderer: (token) => renderMath(String(token.tex), token.display === true)
      },
      {
        name: 'highlight',
        level: 'inline',
        start: (src: string) => {
          const i = src.indexOf('==')
          return i < 0 ? undefined : i
        },
        tokenizer: (src: string) => {
          const m = /^==([^=\n]+)==/.exec(src)
          return m === null ? undefined : { type: 'highlight', raw: m[0], text: m[1] }
        },
        renderer: (token) => `<mark>${escapeHtml(String(token.text))}</mark>`
      }
    ],
    renderer: {
      code({ text, lang }: Tokens.Code): string {
        const language = (lang ?? '').split(/\s/)[0] ?? ''
        const body =
          language !== '' && hljs.getLanguage(language) !== undefined
            ? hljs.highlight(text, { language, ignoreIllegals: true }).value
            : escapeHtml(text)
        return `<pre class="code"><div class="code-lang">${escapeHtml(language)}</div><code class="hljs">${body}</code></pre>`
      },
      blockquote({ text, tokens }: Tokens.Blockquote): string {
        const m = /^\[!([\w-]+)\]([+-]?)[ \t]*(.*)/.exec(text)
        if (m === null) return `<blockquote>${this.parser.parse(tokens)}</blockquote>`
        const type = (m[1] ?? 'note').toLowerCase()
        const title = (m[3] ?? '').trim() === '' ? type[0]?.toUpperCase() + type.slice(1) : (m[3] ?? '')
        const body = text.split('\n').slice(1).join('\n')
        return `<div class="callout" data-callout="${escapeHtml(type)}"><div class="callout-title"><span class="callout-icon">${CALLOUT_ICONS[type] ?? '✎'}</span>${md.parseInline(title)}</div><div class="callout-body">${md.parse(body)}</div></div>`
      },
      checkbox({ checked }: Tokens.Checkbox): string {
        return `<input type="checkbox" class="task"${checked ? ' checked' : ''}> `
      },
      image({ href, title, text }: Tokens.Image): string {
        const media = /^(https?:|data:|vault:)/i.test(href) ? null : mediaTag(assetPath(href), revOf(assetPath(href)))
        if (media !== null) return media
        return `<img src="${escapeHtml(resolveAsset(href))}" alt="${escapeHtml(text)}"${title === null || title === undefined ? '' : ` title="${escapeHtml(title)}"`}>`
      },
      link({ href, title, tokens }: Tokens.Link): string {
        const inner = this.parser.parseInline(tokens)
        const t = title === null || title === undefined ? '' : ` title="${escapeHtml(title)}"`
        if (/^(https?:|mailto:)/i.test(href)) return `<a class="external" data-href="${escapeHtml(href)}"${t}>${inner}</a>`
        return `<a class="wikilink" data-target="${escapeHtml(safeDecode(href))}"${t}>${inner}</a>`
      }
    }
  })
  return md
}

// Characters from Unicode's private range that carry a line number through the Markdown parser. No text uses them.
const MARK = 0xe000
const markOf = (line: number): string => String.fromCodePoint(MARK, ...[...String(line)].map((d) => MARK + 16 + Number(d)), MARK + 1)
const lineOf = (mark: string): number => Number([...mark].map((c) => (c.codePointAt(0) ?? 0) - MARK - 16).join(''))
const CHECKBOX = /(<input type="checkbox" class="task")([^>]*>(?:\s|<p>)*)\u{e000}([\u{e010}-\u{e019}]+)\u{e001}/gu
const LEFTOVER = /\u{e000}[\u{e010}-\u{e019}]+\u{e001}/gu
// NOTE: each block takes its direction from its own first letter, so Persian, Arabic and Hebrew read from the right next to English
const BLOCKS = /<(p|li|ul|ol|h[1-6]|blockquote|th|td)(?=>)/g

export const renderMarkdown = (src: string, ctx: RenderContext): string => {
  const lines = src.split('\n')
  const fenced = fencedLines(lines)
  const marked = lines.map((line, i) => (fenced[i] === true ? line : line.replace(TASK_LINE, (_m, a: string, c: string, b: string, rest: string) => a + c + b + markOf((ctx.line ?? 0) + i) + rest))).join('\n')
  const html = buildMarked(ctx)
    .parse(marked, { async: false })
    .replace(CHECKBOX, (_m, open: string, rest: string, mark: string) => `${open} data-line="${lineOf(mark)}"${rest}`)
    .replace(LEFTOVER, '')
    .replace(BLOCKS, '<$1 dir="auto"')
  return DOMPurify.sanitize(html, PURIFY)
}

export const wordCount = (src: string): number => {
  const words = splitFrontmatter(src).body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)
  return words === null ? 0 : words.length
}

export interface Heading {
  level: number
  text: string
  line: number
}

export const headingsOf = (src: string): Heading[] => {
  const out: Heading[] = []
  const lines = src.split('\n')
  const fenced = fencedLines(lines)
  const skip = FRONTMATTER.exec(src)?.[0].split('\n').length ?? 0
  lines.forEach((line, i) => {
    if (i < skip - 1) return
    const m = fenced[i] === true ? null : /^(#{1,6})\s+(.+?)\s*#*$/.exec(line)
    if (m !== null) out.push({ level: (m[1] ?? '').length, text: (m[2] ?? '').replace(/[*_`=]|\[\[|\]\]/g, ''), line: i })
  })
  return out
}

// The part of a note under one heading, or the single line carrying a ^block id; the whole note when nothing is asked for.
export const sectionOf = (src: string, heading: string | null): string => {
  if (heading === null) return src
  const lines = src.split('\n')
  const headings = headingsOf(src)
  const at = headings.findIndex((h) => slug(h.text) === slug(heading))
  const start = headings[at]
  if (start === undefined) {
    const id = heading.replace(/[^\w-]/g, '')
    const block = id === '' ? undefined : lines.find((l) => new RegExp('\\^' + id + '\\s*$').test(l))
    return block === undefined ? src : block.replace(/\s*\^[\w-]+\s*$/, '')
  }
  const next = headings.slice(at + 1).find((h) => h.level <= start.level)
  return lines.slice(start.line, next?.line ?? lines.length).join('\n')
}
