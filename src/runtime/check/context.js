/**
 * Builds the read-only project context passed to every check's `run(ctx)`.
 *
 * Scanning the project once up front keeps all checks fast (<50ms on a typical
 * experiment) and makes unit testing straightforward against temp fixture dirs.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readCheckIgnoresFromNuxtConfig, readProjectEnv } from './env.js'

const IGNORED_DIRS = new Set([
  'node_modules',
  '.nuxt',
  '.output',
  '.data',
  '.git',
  '.vercel',
  'dist',
  'test-results',
  'playwright-report',
  'analysis',
])

const CODE_EXTENSIONS = new Set(['.vue', '.js', '.mjs', '.cjs', '.ts', '.mts'])
const CSS_EXTENSIONS = new Set(['.css'])

/**
 * Resolves the module's runtime directory (`src/runtime` in this repo,
 * `dist/runtime` in a published package).
 *
 * @param {string} [override] - Optional override for testing
 * @returns {string} Absolute path to runtime directory
 */
export function resolveRuntimeDir(override) {
  if (override) return resolve(override)
  // This file lives at <runtime>/check/context.js
  return resolve(dirname(fileURLToPath(import.meta.url)), '..')
}

/**
 * Computes SHA-256 hex digest of a file.
 *
 * @param {string} filePath - Absolute path
 * @returns {string | null} Hex digest or null if unreadable
 */
export function sha256File(filePath) {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex')
  }
  catch {
    return null
  }
}

/**
 * Recursively collects files under `dir`, skipping ignored directories.
 *
 * @param {string} dir - Directory to walk
 * @param {string} rootDir - Root for relative paths
 * @param {(relPath: string, fullPath: string) => boolean} [filter] - Optional file filter
 * @returns {Array<{ relPath: string, fullPath: string, ext: string, size: number }>} Collected files
 */
function walkFiles(dir, rootDir, filter) {
  if (!existsSync(dir)) return []
  const out = []
  function visit(current) {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    }
    catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        visit(join(current, entry.name))
      }
      else if (entry.isFile()) {
        const fullPath = join(current, entry.name)
        const relPath = relative(rootDir, fullPath).split(sep).join('/')
        if (filter && !filter(relPath, fullPath)) continue
        let size = 0
        try {
          size = statSync(fullPath).size
        }
        catch { /* ignore */ }
        out.push({ relPath, fullPath, ext: extname(entry.name).toLowerCase(), size })
      }
    }
  }
  visit(dir)
  out.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return out
}

/**
 * Reads component names (PascalCase basenames) inside a directory recursively.
 *
 * @param {string} dir - Directory to scan
 * @returns {Set<string>} Set of `.vue` component basenames
 */
function scanVueNames(dir) {
  const names = new Set()
  for (const file of walkFiles(dir, dir, rel => rel.endsWith('.vue'))) {
    const base = file.relPath.split('/').pop()
    if (base) names.add(base.slice(0, -4))
  }
  return names
}

/**
 * Safely runs a short `git` command in `cwd`. Returns null if git is absent or
 * `cwd` is not a git repository.
 *
 * @param {string} cwd - Working directory
 * @param {string[]} args - Git arguments
 * @returns {string | null} Trimmed stdout or null
 */
function runGit(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString('utf-8')
  }
  catch {
    return null
  }
}

/**
 * Builds the check context for a SMILE project.
 *
 * @param {object} [options]
 * @param {string} [options.projectDir] - Project root (defaults to `process.cwd()`)
 * @param {string} [options.envDir] - Env directory (defaults to `projectDir`)
 * @param {string} [options.runtimeDir] - Override for module runtime directory
 * @param {Record<string, string>} [options.ignore] - Explicit ignore map (merged over nuxt.config)
 * @param {boolean} [options.skipGit] - Skip git subprocesses (useful in isolated tests/builds)
 * @param {Record<string, string>} [options.processEnv] - Override process.env (for tests)
 * @returns {object} Project context object
 */
export function buildCheckContext(options = {}) {
  const projectDir = resolve(options.projectDir || process.cwd())
  const envDir = resolve(options.envDir || projectDir)
  const runtimeDir = resolveRuntimeDir(options.runtimeDir)
  const processEnv = options.processEnv ?? process.env

  const readText = (relPath) => {
    const p = join(projectDir, relPath)
    if (!existsSync(p)) return null
    try {
      return readFileSync(p, 'utf-8')
    }
    catch {
      return null
    }
  }

  let pkg = null
  const pkgText = readText('package.json')
  if (pkgText) {
    try {
      pkg = JSON.parse(pkgText)
    }
    catch { /* invalid JSON */ }
  }

  const env = readProjectEnv(envDir)

  // Project source files in standard experiment folders
  const codeDirs = ['components', 'composables', 'utils', 'layouts', 'pages', 'plugins']
  const codeFiles = []
  for (const dir of codeDirs) {
    for (const f of walkFiles(join(projectDir, dir), projectDir, rel => CODE_EXTENSIONS.has(extname(rel).toLowerCase()))) {
      codeFiles.push({ ...f, content: readText(f.relPath) ?? '' })
    }
  }
  const designText = readText('design.js')
  if (designText !== null) {
    codeFiles.unshift({
      relPath: 'design.js',
      fullPath: join(projectDir, 'design.js'),
      ext: '.js',
      size: Buffer.byteLength(designText),
      content: designText,
    })
  }

  const cssFiles = walkFiles(join(projectDir, 'assets'), projectDir, rel => CSS_EXTENSIONS.has(extname(rel).toLowerCase()))
    .map(f => ({ ...f, content: readText(f.relPath) ?? '' }))

  const publicFiles = walkFiles(join(projectDir, 'public'), join(projectDir, 'public'))

  // Built-in component catalogs from the module's runtime directory
  const builtinViewNames = scanVueNames(join(runtimeDir, 'components/builtins'))
  const builtinPrimitiveNames = new Set([
    ...scanVueNames(join(runtimeDir, 'components/ui')),
    ...scanVueNames(join(runtimeDir, 'components/forms')),
    ...scanVueNames(join(runtimeDir, 'components/layouts')),
  ])
  const localComponentNames = scanVueNames(join(projectDir, 'components'))

  // Config-level ignores: nuxt.config.* merged with explicit options.ignore
  const configIgnores = readCheckIgnoresFromNuxtConfig(projectDir)
  const ignore = { ...configIgnores, ...(options.ignore || {}) }

  // Git metadata (optional, gracefully skipped when not a git repo)
  let git = { isRepo: false, trackedFiles: new Set(), statusLines: [] }
  if (!options.skipGit) {
    const inside = runGit(projectDir, ['rev-parse', '--is-inside-work-tree'])
    if (inside && inside.trim() === 'true') {
      const trackedOut = runGit(projectDir, ['ls-files']) || ''
      const statusOut = runGit(projectDir, ['status', '--porcelain']) || ''
      git = {
        isRepo: true,
        trackedFiles: new Set(trackedOut.split('\n').map(s => s.trim()).filter(Boolean)),
        statusLines: statusOut.split('\n').map(s => s.trimEnd()).filter(Boolean),
      }
    }
  }

  return {
    projectDir,
    envDir,
    runtimeDir,
    processEnv,
    pkg,
    env,
    designText,
    codeFiles,
    cssFiles,
    publicFiles,
    builtinViewNames,
    builtinPrimitiveNames,
    localComponentNames,
    ignore,
    git,
    readText,
    sha256File,
  }
}

/**
 * Helper to compute the 1-based line number of a character index in `text`.
 *
 * @param {string} text - File contents
 * @param {number} index - Character offset
 * @returns {number} 1-based line number
 */
export function lineAt(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}
