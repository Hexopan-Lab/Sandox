import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { useStore } from '../store'
import { kindOf } from './files'

GlobalWorkerOptions.workerSrc = workerUrl

export interface OpenPdf {
  doc: PDFDocumentProxy
  close: () => Promise<void>
}

// NOTE: scanned pages (JBIG2, JPEG 2000) and Asian fonts need these extra files, which the build copies next to the page
const asset = (dir: string): string => new URL(`pdfjs/${dir}/`, document.baseURI).href

export const openPdf = async (path: string): Promise<OpenPdf> => {
  const task = getDocument({
    data: await window.sandox.vault.readBinary(path),
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm')
  })
  return { doc: await task.promise, close: () => task.destroy() }
}

const reading = new Map<string, Promise<string[]>>()

// The text of every page. It is read once, then kept in the vault's cache for search and for the assistant.
export const pdfPages = async (path: string): Promise<string[]> => {
  const known = await window.sandox.vault.pdfPages(path)
  if (known !== null) return known
  const running = reading.get(path)
  if (running !== undefined) return running
  const job = (async (): Promise<string[]> => {
    const { doc, close } = await openPdf(path)
    const pages: string[] = []
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        pages.push(content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('').trim())
        page.cleanup()
      }
    } finally {
      await close()
    }
    await window.sandox.vault.keepPdfPages(path, pages)
    return pages
  })()
  reading.set(path, job)
  try {
    return await job
  } finally {
    reading.delete(path)
  }
}

export const pdfText = async (path: string, maxChars: number): Promise<string> =>
  (await pdfPages(path)).map((text, i) => `--- page ${i + 1} ---\n${text}`).join('\n').slice(0, maxChars)

let busy = false
const broken = new Set<string>()

// Reads the PDFs nobody has opened yet, one at a time in the background, so search can look inside them.
export const readNewPdfs = async (): Promise<void> => {
  const root = useStore.getState().vault?.root
  if (busy || root === undefined || !useStore.getState().files.some((f) => kindOf(f) === 'pdf')) return
  busy = true
  try {
    for (const path of await window.sandox.vault.unreadPdfs()) {
      if (useStore.getState().vault?.root !== root) return
      const key = `${root}|${path}|${useStore.getState().meta[path]?.mtime ?? 0}`
      if (broken.has(key)) continue
      // NOTE: a damaged or locked PDF is skipped until it changes, so it does not hold up the others
      await pdfPages(path).catch(() => broken.add(key))
    }
  } finally {
    busy = false
  }
}
