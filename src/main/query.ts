// Turns what is typed in the search box into something that can be matched against a file.
//   spaced repetition      both words, anywhere in the file
//   "spaced repetition"    exactly this phrase
//   -draft                 not this word
//   #memory                carries this tag (also tag:memory)
//   path:papers type:pdf   only in this folder, only this kind of file

export interface Query {
  words: string[]
  not: string[]
  tags: string[]
  paths: string[]
  kinds: string[]
}

// Ignores case, accents and the two ways Persian and Arabic keyboards write the same letter.
export const fold = (text: string): string => {
  const low = text.toLowerCase()
  if (/^[\x00-\x7f]*$/.test(low)) return low
  return low
    .normalize('NFKD')
    .replace(/[\u{300}-\u{36f}\u{64b}-\u{65f}\u{670}]/gu, '')
    .replace(/[\u{64a}\u{649}]/gu, '\u{6cc}')
    .replace(/\u{643}/gu, '\u{6a9}')
    .replace(/\u{200c}/gu, ' ')
}

const KIND_NAMES: Record<string, string> = { note: 'markdown', notes: 'markdown', md: 'markdown', images: 'image', picture: 'image', word: 'docx', music: 'audio', latex: 'tex' }

export const parseQuery = (input: string): Query | null => {
  const q: Query = { words: [], not: [], tags: [], paths: [], kinds: [] }
  for (const m of input.matchAll(/(-?)(?:(tag|path|file|type|kind):)?(?:"([^"]+)"|(\S+))/gi)) {
    const raw = fold((m[3] ?? m[4] ?? '').trim())
    const key = (m[2] ?? '').toLowerCase()
    if (raw === '') continue
    if (key === 'path' || key === 'file') q.paths.push(raw)
    else if (key === 'type' || key === 'kind') q.kinds.push(KIND_NAMES[raw] ?? raw)
    else if (key === 'tag' || (raw.startsWith('#') && raw.length > 1 && m[3] === undefined)) q.tags.push(raw.replace(/^#/, ''))
    else if (m[1] === '-') q.not.push(raw)
    else q.words.push(raw)
  }
  return Object.values(q).every((list) => list.length === 0) ? null : q
}

export const matchesFile = (q: Query, file: { name: string; body: string; tags: string[]; kind: string }): boolean =>
  (q.kinds.length === 0 || q.kinds.includes(file.kind)) &&
  q.paths.every((p) => file.name.includes(p)) &&
  // NOTE: a nested tag counts as its parent too, so #project also finds #project/sandox
  q.tags.every((t) => file.tags.some((own) => own === t || own.startsWith(t + '/'))) &&
  q.words.every((w) => file.body.includes(w) || file.name.includes(w)) &&
  !q.not.some((w) => file.body.includes(w) || file.name.includes(w))

const COMMON = new Set(
  `a about all also am an and any are as at be been but by can could did do does for from get give had has have he her his how i if in into is it its just like me more most my no not of on or our out she should so some such tell than that the their them then there these they this those to up us was we were what when where which who why will with would you your
  summarize summarise summary explain describe find show list note notes file files vault
  و در به از که این را با است برای آن یک تا های می هم یا چه چی چیست کجا کی چرا چطور من تو ما شما او`.split(/\s+/)
)

// The words of a question worth looking for. A plural or a verb ending is cut so “intervals” also finds “interval”.
export const queryWords = (question: string): string[] => {
  const words = (fold(question).match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).filter((w) => w.length > 1 && !COMMON.has(w))
  return [...new Set(words.map((w) => (/^[a-z]{6,}$/.test(w) ? w.replace(/(ings?|ed|ies|es|s)$/, '') : w)))]
}
