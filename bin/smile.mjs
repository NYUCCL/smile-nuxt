#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distEntry = resolve(root, 'dist/runtime/cli/index.js')
const srcEntry = resolve(root, 'src/runtime/cli/index.js')
// In a published install only dist/ is shipped; in this repo prefer src/ so edits take effect immediately.
const entry = existsSync(srcEntry) ? srcEntry : distEntry

const { runCli } = await import(pathToFileURL(entry).href)
process.exitCode = runCli(process.argv.slice(2))
