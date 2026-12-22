import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, constants, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, join } from 'node:path'
import type { TexResult } from '@shared/types'
import { exists, resolveInVault } from './vault'

const ENGINES = ['latexmk', 'tectonic', 'xelatex', 'pdflatex']

// NOTE: apps launched from the Dock get a minimal PATH, so the usual TeX install locations are searched as well
const searchDirs = (): string[] => [
  ...(process.env.PATH ?? '').split(delimiter),
  '/Library/TeX/texbin',
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  join(homedir(), '.cargo/bin'),
  join(homedir(), '.local/bin')
].filter((d) => d !== '')

const findEngine = async (): Promise<{ name: string; bin: string } | null> => {
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  for (const name of ENGINES)
    for (const dir of searchDirs())
      for (const suffix of suffixes) {
        const bin = join(dir, name + suffix)
        if (await access(bin, constants.X_OK).then(() => true, () => false)) return { name, bin }
      }
  return null
}

export const engine = async (): Promise<string | null> => (await findEngine())?.name ?? null

// NOTE: latexmk runs a .latexmkrc found next to the document as a program, and TeX can be asked to run shell commands. A folder someone sent you must not be able to do either, so both are off; your own ~/.latexmkrc still counts.
const argsFor = (name: string, outDir: string, file: string, ownRc: string | null): string[] =>
  name === 'latexmk'
    ? ['-norc', ...(ownRc === null ? [] : ['-r', ownRc]), '-latexoption=-no-shell-escape', '-pdf', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', `-outdir=${outDir}`, file]
    : name === 'tectonic'
      ? ['--outdir', outDir, '--keep-logs', file]
      : ['-no-shell-escape', '-interaction=nonstopmode', '-halt-on-error', '-file-line-error', `-output-directory=${outDir}`, file]

export const compile = async (rel: string): Promise<TexResult> => {
  const found = await findEngine()
  if (found === null) return { ok: false, engine: null, pdf: null, log: 'No TeX engine found. Install Tectonic or MacTeX / TeX Live, then try again.' }
  const full = resolveInVault(rel)
  const outRel = `.sandox/tex/${createHash('sha1').update(rel).digest('hex').slice(0, 12)}`
  const outDir = resolveInVault(outRel)
  await mkdir(outDir, { recursive: true })
  const rc = join(homedir(), '.latexmkrc')
  const ownRc = await access(rc).then(() => rc, () => null)
  const log = await new Promise<string>((done) => {
    execFile(
      found.bin,
      argsFor(found.name, outDir, './' + basename(full), ownRc),
      { cwd: dirname(full), timeout: 180_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, PATH: searchDirs().join(delimiter) } },
      (err, stdout, stderr) => done(`${stdout}\n${stderr}${err !== null && err.killed === true ? '\nTimed out after 3 minutes.' : ''}`)
    )
  })
  const pdf = `${outRel}/${basename(full, extname(full))}.pdf`
  const errors = log.split('\n').filter((l) => /^(!|.*:\d+: |error:)/.test(l))
  const ok = (await exists(pdf)) && errors.length === 0
  return { ok, engine: found.name, pdf: (await exists(pdf)) ? pdf : null, log: (errors.length > 0 ? errors.slice(0, 40).join('\n') : log.split('\n').slice(-40).join('\n')).trim() }
}
