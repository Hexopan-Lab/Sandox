// Builds the on-device assistant helper. It needs macOS 26 or later with the Swift compiler; everywhere else the app is built without it and the Ask panel shows search results only.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'

const source = 'native/brain.swift'
const out = 'build/brain/arm64/sandox-brain'

if (process.platform !== 'darwin') process.exit(0)
if (existsSync(out) && statSync(out).mtimeMs > statSync(source).mtimeMs) process.exit(0)
mkdirSync('build/brain/arm64', { recursive: true })
const run = spawnSync('xcrun', ['swiftc', '-parse-as-library', '-O', '-target', 'arm64-apple-macosx26.0', '-o', out, source], { stdio: 'inherit' })
// A release must not quietly go out without it.
if (run.status !== 0 && process.env.REQUIRE_BRAIN === '1') process.exit(1)
if (run.status !== 0) console.warn('The on-device assistant was not built, so this build of Sandox will not have it.')
