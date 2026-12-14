import DOMPurify from 'dompurify'
import { resolveRelative, vaultUrl } from './files'
import { renderMath, type Heading } from './markdown'

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)

const closing = (src: string, open: number): number => {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '\\') i++
    else if (src[i] === '{') depth++
    else if (src[i] === '}' && --depth === 0) return i
  }
  return -1
}

const command = (src: string, names: string, args: number, render: (...args: string[]) => string): string => {
  const re = new RegExp(`\\\\(?:${names})\\*?(?![a-zA-Z])\\s*(?:\\[[^\\]]*\\])?\\s*(?=\\{)`, 'g')
  let out = ''
  let last = 0
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    const parts: string[] = []
    let at = m.index + m[0].length
    while (parts.length < args && src[at] === '{') {
      const end = closing(src, at)
      if (end < 0) break
      parts.push(src.slice(at + 1, end))
      at = end + 1
    }
    if (parts.length < args) continue
    out += src.slice(last, m.index) + render(...parts)
    last = at
    re.lastIndex = at
  }
  return out + src.slice(last)
}

const nested = (src: string, names: string, args: number, render: (...args: string[]) => string): string => {
  let out = src
  for (let i = 0; i < 4; i++) {
    const next = command(out, names, args, render)
    if (next === out) break
    out = next
  }
  return out
}

const argument = (src: string, name: string): string | null => {
  let found: string | null = null
  command(src, name, 1, (value) => {
    found ??= value
    return ''
  })
  return found
}

const macrosOf = (src: string): Record<string, string> => {
  const macros: Record<string, string> = {}
  const re = /\\(?:re)?newcommand\*?\s*\{?(\\[a-zA-Z]+)\}?\s*(?:\[\d\])?\s*(?=\{)/g
  for (let m = re.exec(src); m !== null; m = re.exec(src)) {
    const open = m.index + m[0].length
    const end = closing(src, open)
    if (end > 0 && m[1] !== undefined) macros[m[1]] = src.slice(open + 1, end)
  }
  for (const m of src.matchAll(/\\DeclareMathOperator\*?\s*\{(\\[a-zA-Z]+)\}\s*\{([^}]*)\}/g)) if (m[1] !== undefined) macros[m[1]] = `\\operatorname{${m[2] ?? ''}}`
  return macros
}

const THEOREMS: Record<string, string> = {
  theorem: 'Theorem', lemma: 'Lemma', proposition: 'Proposition', corollary: 'Corollary', definition: 'Definition',
  remark: 'Remark', example: 'Example', proof: 'Proof', claim: 'Claim', conjecture: 'Conjecture', exercise: 'Exercise'
}
const SECTIONS: [string, string][] = [['part', 'h1'], ['chapter', 'h1'], ['section', 'h2'], ['subsection', 'h3'], ['subsubsection', 'h4']]
const ALIGNED = new Set(['eqnarray', 'multline', 'flalign', 'split'])

const table = (inner: string): string => {
  let body = inner.trim()
  while (body.startsWith('[') || body.startsWith('{')) {
    const end = body.startsWith('{') ? closing(body, 0) : body.indexOf(']')
    if (end < 0) break
    body = body.slice(end + 1).trim()
  }
  const rows = body
    .replace(/\\(hline|toprule|midrule|bottomrule)\b|\\c(?:mid)?(?:line|rule)(?:\([^)]*\))?\{[^}]*\}/g, '')
    .split(/\\\\(?:\[[^\]]*\])?/)
    .map((row) => row.trim())
    .filter((row) => row !== '')
  return `<table>${rows.map((row) => `<tr>${row.split(/(?<!\\)&amp;/).map((cell) => `<td>${command(cell, 'multicolumn', 3, (_n, _spec, text) => text).trim()}</td>`).join('')}</tr>`).join('')}</table>`
}

export const texToHtml = (source: string, path: string, files: string[]): string => {
  const stash: string[] = []
  const keep = (html: string): string => `\x00${stash.push(html) - 1}\x00`
  const src = source.replace(/\\%/g, '\x01').replace(/%.*$/gm, '').replace(/\x01/g, '\\%')
  const macros = macrosOf(src)
  const math = (tex: string, display: boolean): string => keep(renderMath(tex.replace(/\\label\{[^}]*\}/g, ''), display, macros))
  const title = argument(src, 'title')
  const author = argument(src, 'author')
  const date = argument(src, 'date')
  let body = /\\begin\{document\}([\s\S]*?)(?:\\end\{document\}|$)/.exec(src)?.[1] ?? src

  body = body
    .replace(/\\begin\{(verbatim|lstlisting|minted)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?\n?([\s\S]*?)\\end\{\1\}/g, (_m, _env, code: string) => keep(`<pre class="code"><code>${esc(code)}</code></pre>`))
    .replace(/\\verb(.)(.*?)\1/g, (_m, _d, code: string) => keep(`<code>${esc(code)}</code>`))
    .replace(/\\\$/g, '\x02')
    .replace(/\\begin\{(equation|align|gather|multline|alignat|eqnarray|displaymath|flalign|split)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g, (_m, env: string, _star: string, inner: string) =>
      math(
        env === 'displaymath' ? inner
        : ALIGNED.has(env) ? `\\begin{aligned}${inner.replace(/&\s*(=|<|>|\\[a-z]+)\s*&/g, '&$1')}\\end{aligned}`
        : `\\begin{${env}*}${inner}\\end{${env}*}`,
        true
      )
    )
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, tex: string) => math(tex, true))
    .replace(/\$\$([\s\S]*?)\$\$/g, (_m, tex: string) => math(tex, true))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, tex: string) => math(tex, false))
    .replace(/\$([^$]+?)\$/g, (_m, tex: string) => math(tex, false))
    .replace(/\x02/g, '$')

  body = esc(body)
  body = body.replace(/\\&amp;/g, () => keep('&amp;')).replace(/\\([%_#{}])/g, (_m, ch: string) => keep(ch))
  body = body.replace(/\\begin\{(tabular|tabularx|longtable|array)\*?\}([\s\S]*?)\\end\{\1\*?\}/g, (_m, _env, inner: string) => table(inner))

  const image = (ref: string): string => {
    const base = resolveRelative(path, ref.trim())
    const found = [base, `${base}.png`, `${base}.jpg`, `${base}.jpeg`, `${base}.svg`].find((candidate) => files.includes(candidate))
    return found === undefined || /\.pdf$/i.test(found) ? `<span class="tex-ref">[${ref}]</span>` : `<img src="${vaultUrl(found)}" alt="">`
  }
  for (const [name, tag] of SECTIONS) body = command(body, name, 1, (text) => `\n\n<${tag}>${text}</${tag}>\n\n`)
  body = command(body, 'paragraph|subparagraph', 1, (text) => `\n\n<strong>${text}</strong> `)
  body = command(body, 'includegraphics', 1, image)
  body = command(body, 'caption', 1, (text) => `<figcaption>${text}</figcaption>`)
  body = command(body, 'href', 2, (url, text) => `<a class="external" data-href="${url}">${text}</a>`)
  body = command(body, 'url', 1, (url) => `<a class="external" data-href="${url}">${url}</a>`)
  body = command(body, 'footnote', 1, (text) => ` <span class="tex-footnote">(${text})</span>`)
  body = command(body, 'cite[a-z]*', 1, (key) => `<span class="tex-ref">[${key}]</span>`)
  body = command(body, 'ref|eqref|autoref|cref|Cref|pageref', 1, (key) => `<span class="tex-ref">${key}</span>`)
  body = command(body, 'label|vspace|hspace|bibliographystyle|bibliography|pagestyle|thispagestyle|setcounter|input|include', 1, () => '')
  body = nested(body, 'textbf|mathbf', 1, (text) => `<strong>${text}</strong>`)
  body = nested(body, 'textit|emph|textsl', 1, (text) => `<em>${text}</em>`)
  body = nested(body, 'underline', 1, (text) => `<u>${text}</u>`)
  body = nested(body, 'texttt', 1, (text) => `<code>${text}</code>`)
  body = nested(body, 'textsc', 1, (text) => `<span class="tex-sc">${text}</span>`)
  body = nested(body, 'textsuperscript', 1, (text) => `<sup>${text}</sup>`)
  body = nested(body, 'textsubscript', 1, (text) => `<sub>${text}</sub>`)
  body = nested(body, 'text|mbox|textrm|textnormal|textsf', 1, (text) => text)

  body = body
    .replace(/\\begin\{(itemize|description)\}(?:\[[^\]]*\])?/g, '\n\n<ul>')
    .replace(/\\end\{(itemize|description)\}/g, '</ul>\n\n')
    .replace(/\\begin\{enumerate\}(?:\[[^\]]*\])?/g, '\n\n<ol>')
    .replace(/\\end\{enumerate\}/g, '</ol>\n\n')
    .replace(/\\item\s*\[([^\]]*)\]/g, '<li><strong>$1</strong> ')
    .replace(/\\item\b/g, '<li>')
    .replace(/\\begin\{abstract\}/g, '\n\n<div class="tex-abstract"><strong>Abstract.</strong> ')
    .replace(/\\begin\{(quote|quotation|verse)\}/g, '\n\n<blockquote>')
    .replace(/\\end\{(quote|quotation|verse)\}/g, '</blockquote>\n\n')
    .replace(/\\begin\{(center|flushleft|flushright)\}/g, '\n\n<div class="tex-$1">')
    .replace(/\\begin\{(figure|table)\*?\}(?:\[[^\]]*\])?/g, '\n\n<figure>')
    .replace(/\\end\{(figure|table)\*?\}/g, '</figure>\n\n')
    .replace(/\\begin\{([a-zA-Z]+)\*?\}(?:\[([^\]]*)\])?/g, (_m, env: string, note: string | undefined) =>
      THEOREMS[env] === undefined ? '' : `\n\n<div class="tex-env"><strong>${THEOREMS[env]}${note === undefined ? '' : ` (${note})`}.</strong> `
    )
    .replace(/\\end\{([a-zA-Z]+)\*?\}/g, (_m, env: string) => (THEOREMS[env] !== undefined || ['abstract', 'center', 'flushleft', 'flushright'].includes(env) ? '</div>\n\n' : ''))
    .replace(/\\maketitle\b/g, () =>
      title === null ? '' : `\n\n<header class="tex-title"><h1>${esc(title)}</h1>${author === null ? '' : `<p>${esc(author).replace(/\\and\b/g, ' · ').replace(/\\\\/g, ', ')}</p>`}${date === null || date === '' ? '' : `<p class="muted">${esc(date).replace(/\\today\b/, new Date().toLocaleDateString())}</p>`}</header>\n\n`
    )
    .replace(/\\(noindent|newpage|clearpage|tableofcontents|bigskip|medskip|smallskip|centering|hfill|vfill|linebreak|pagebreak|appendix|raggedright|small|large|Large|LARGE|huge|Huge|normalsize|footnotesize|scriptsize|tiny|bfseries|itshape|rmfamily|sffamily|ttfamily)\b/g, '')
    .replace(/\\par\b/g, '\n\n')
    .replace(/\\\\(?:\[[^\]]*\])?/g, '<br>')
    .replace(/\\(LaTeX|TeX)\b(?:\{\})?/g, '$1')
    .replace(/\\l?dots\b(?:\{\})?/g, '…')
    .replace(/\\today\b/g, new Date().toLocaleDateString())
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/~/g, '\xa0')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/``/g, '“')
    .replace(/''/g, '”')
    .replace(/[{}]/g, '')

  const blocks = body
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block !== '')
    .map((block) => (/^<(h\d|ul|ol|li|div|figure|table|blockquote|header|\/)/.test(block) || /^\x00\d+\x00$/.test(block) ? block : `<p>${block}</p>`))
  const html = blocks.join('\n').replace(/\x00(\d+)\x00/g, (_m, i: string) => stash[Number(i)] ?? '')
  return DOMPurify.sanitize(html, { ADD_ATTR: ['data-href'], ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|vault|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i })
}

export const texHeadings = (src: string): Heading[] => {
  const levels: Record<string, number> = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3 }
  const out: Heading[] = []
  src.split('\n').forEach((line, i) => {
    const m = /^[^%]*\\(part|chapter|section|subsection|subsubsection)\*?\s*(?:\[[^\]]*\])?\{(.*)\}/.exec(line)
    if (m !== null) out.push({ level: levels[m[1] ?? ''] ?? 1, text: (m[2] ?? '').replace(/\\[a-zA-Z]+|[{}$]/g, ''), line: i })
  })
  return out
}
