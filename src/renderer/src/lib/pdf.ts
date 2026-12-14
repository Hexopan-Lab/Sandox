import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export interface OpenPdf {
  doc: PDFDocumentProxy
  close: () => Promise<void>
}

export const openPdf = async (path: string): Promise<OpenPdf> => {
  const task = getDocument({ data: await window.sandox.vault.readBinary(path) })
  return { doc: await task.promise, close: () => task.destroy() }
}

export const pdfText = async (path: string, maxChars: number): Promise<string> => {
  const { doc, close } = await openPdf(path)
  const pages: string[] = []
  let total = 0
  for (let i = 1; i <= doc.numPages && total < maxChars; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    const text = content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join('')
    pages.push(`--- page ${i} ---\n${text}`)
    total += text.length
  }
  await close()
  return pages.join('\n')
}
