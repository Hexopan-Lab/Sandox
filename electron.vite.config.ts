import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

const PDFJS = resolve('node_modules/pdfjs-dist')
const PDFJS_DIRS = ['cmaps', 'standard_fonts', 'wasm']

// Character maps, fonts and decoders that pdf.js loads while it runs, served under pdfjs/ in development and copied there by the build.
const pdfjsAssets = (): Plugin => ({
  name: 'pdfjs-assets',
  configureServer(server) {
    server.middlewares.use('/pdfjs', (req, res, next) => {
      const [, dir = '', name = ''] = (req.url ?? '').split('?')[0]?.split('/') ?? []
      const file = join(PDFJS, dir, basename(decodeURIComponent(name)))
      if (!PDFJS_DIRS.includes(dir) || !existsSync(file)) return next()
      if (name.endsWith('.wasm')) res.setHeader('content-type', 'application/wasm')
      res.end(readFileSync(file))
    })
  },
  generateBundle() {
    for (const dir of PDFJS_DIRS) for (const name of readdirSync(join(PDFJS, dir)).filter((n) => !n.startsWith('quickjs'))) this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(join(PDFJS, dir, name)) })
  }
})

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), mcp: resolve('src/main/mcp.ts') } } }
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [react(), pdfjsAssets()],
    build: { target: 'esnext' },
    worker: { format: 'es' }
  }
})
