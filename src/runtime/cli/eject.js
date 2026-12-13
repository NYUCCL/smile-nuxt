/**
 * Core engine for `smile eject` (#9): discovers ejectable components from
 * `@nyuccl/smile-nuxt` (builtins, layouts, forms, ui) and any installed
 * third-party libraries (via `.nuxt/smile-component-sources.json` from #50),
 * copies them into the project's `components/` directory, and rewrites
 * relative imports into `#smile-runtime/...` (or sibling local paths under
 * `--with-deps`).
 *
 * Discovery is completely dynamic — adding or modifying built-in components
 * requires no manual registry updates.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SMILE_PACKAGE_NAME = '@nyuccl/smile-nuxt'

export const EJECT_CATEGORIES = ['builtins', 'layouts', 'forms', 'ui', 'library']

const MODULE_CATEGORY_DIRS = [
  { category: 'builtins', subDir: 'components/builtins', recursive: false, isPrimitive: false },
  { category: 'layouts', subDir: 'components/layouts', recursive: false, isPrimitive: true },
  { category: 'forms', subDir: 'components/forms', recursive: false, isPrimitive: true },
  { category: 'ui', subDir: 'components/ui', recursive: true, isPrimitive: true },
]

function toPosix(p) {
  return p.split(sep).join('/').replace(/\\/g, '/')
}

/**
 * Resolves the default `@nyuccl/smile-nuxt` runtime directory and package version
 * relative to this file (`src/runtime/cli/eject.js` or `dist/runtime/cli/eject.js`).
 *
 * @returns {{ runtimeDir: string, moduleRoot: string, version: string }} Resolved paths and version
 */
export function resolveSmilePackage() {
  const runtimeDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const moduleRoot = resolve(runtimeDir, '..', '..')
  let version = '0.0.0'
  try {
    const pkg = JSON.parse(readFileSync(join(moduleRoot, 'package.json'), 'utf-8'))
    if (typeof pkg.version === 'string' && pkg.version) version = pkg.version
  }
  catch { /* ignore unreadable package.json */ }
  return { runtimeDir, moduleRoot, version }
}

function collectVueFiles(dir, recursive) {
  const files = []
  if (!existsSync(dir)) return files
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry)
    let st
    try {
      st = statSync(full)
    }
    catch {
      continue
    }
    if (st.isDirectory()) {
      if (recursive) files.push(...collectVueFiles(full, true))
    }
    else if (extname(entry) === '.vue') {
      files.push(full)
    }
  }
  return files
}

function resolveLibraryFile(projectDir, entry) {
  if (!entry?.displayPath) return null
  const direct = resolve(projectDir, entry.displayPath)
  if (existsSync(direct)) {
    const pkgRoot = entry.packageName
      ? resolve(projectDir, 'node_modules', entry.packageName)
      : dirname(direct)
    return { sourceFile: direct, packageRoot: existsSync(pkgRoot) ? pkgRoot : dirname(direct) }
  }
  if (entry.packageName) {
    try {
      const req = createRequire(join(projectDir, 'package.json'))
      const pkgJsonPath = req.resolve(`${entry.packageName}/package.json`)
      const pkgRoot = dirname(pkgJsonPath)
      const prefix = `node_modules/${entry.packageName}/`
      const subPath = entry.displayPath.startsWith(prefix)
        ? entry.displayPath.slice(prefix.length)
        : entry.displayPath.startsWith(`${entry.packageName}/`)
          ? entry.displayPath.slice(entry.packageName.length + 1)
          : null
      if (subPath) {
        const candidate = resolve(pkgRoot, subPath)
        if (existsSync(candidate)) {
          return { sourceFile: candidate, packageRoot: pkgRoot }
        }
      }
    }
    catch { /* ignore unresolvable library */ }
  }
  return null
}

function readPackageVersion(pkgRoot) {
  try {
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf-8'))
    return typeof pkg.version === 'string' ? pkg.version : ''
  }
  catch {
    return ''
  }
}

/**
 * Dynamically discovers every ejectable component in `@nyuccl/smile-nuxt` and
 * any third-party libraries recorded in `.nuxt/smile-component-sources.json`.
 *
 * @param {object} [options] - Discovery options
 * @param {string} [options.projectDir] - Consumer project root (default: process.cwd())
 * @param {string} [options.destDir] - Destination folder relative to projectDir (default: 'components')
 * @param {string} [options.runtimeDir] - Override `@nyuccl/smile-nuxt` runtime directory (for tests)
 * @param {string} [options.moduleVersion] - Override `@nyuccl/smile-nuxt` version (for tests)
 * @returns {Map<string, object>} Map of PascalCase component name to descriptor
 */
export function discoverEjectableComponents(options = {}) {
  const projectDir = resolve(options.projectDir || process.cwd())
  const destDir = options.destDir || 'components'
  const pkgInfo = resolveSmilePackage()
  const runtimeDir = resolve(options.runtimeDir || pkgInfo.runtimeDir)
  const moduleVersion = options.moduleVersion ?? pkgInfo.version

  const catalog = new Map()

  for (const spec of MODULE_CATEGORY_DIRS) {
    const dir = join(runtimeDir, spec.subDir)
    for (const file of collectVueFiles(dir, spec.recursive)) {
      const name = basename(file, '.vue')
      const localPath = join(projectDir, destDir, `${name}.vue`)
      catalog.set(name, {
        name,
        category: spec.category,
        origin: 'module',
        packageName: SMILE_PACKAGE_NAME,
        packageVersion: moduleVersion,
        sourceFile: file,
        runtimeDir,
        packageRoot: resolve(runtimeDir, '..', '..'),
        displayPath: toPosix(relative(runtimeDir, file)),
        isPrimitive: spec.isPrimitive,
        alreadyEjected: existsSync(localPath),
      })
    }
  }

  // Also include third-party library components from #50's manifest when present
  const manifestPath = join(projectDir, '.nuxt', 'smile-component-sources.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      if (manifest && typeof manifest === 'object') {
        for (const [name, entry] of Object.entries(manifest)) {
          if (entry?.origin !== 'library' || catalog.has(name)) continue
          const resolved = resolveLibraryFile(projectDir, entry)
          if (!resolved) continue
          const localPath = join(projectDir, destDir, `${name}.vue`)
          catalog.set(name, {
            name,
            category: 'library',
            origin: 'library',
            packageName: entry.packageName || 'library',
            packageVersion: readPackageVersion(resolved.packageRoot),
            sourceFile: resolved.sourceFile,
            runtimeDir: null,
            packageRoot: resolved.packageRoot,
            displayPath: entry.displayPath,
            isPrimitive: false,
            alreadyEjected: existsSync(localPath),
          })
        }
      }
    }
    catch { /* ignore unreadable/corrupt manifest */ }
  }

  return catalog
}

/**
 * Resolves a relative ESM import specifier against a source file on disk.
 *
 * @param {string} fromFile - Absolute path of the importing file
 * @param {string} specifier - Relative import specifier (e.g. `./utils`, `../../lib/utils`, `.`)
 * @returns {string | null} Absolute path of the resolved target file, or null if not found
 */
export function resolveRelativeImport(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier)
  try {
    if (existsSync(base) && statSync(base).isFile()) return base
  }
  catch { /* ignore */ }

  for (const ext of ['.js', '.ts', '.mjs', '.vue', '.cjs', '.json']) {
    const candidate = `${base}${ext}`
    try {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
    }
    catch { /* ignore */ }
  }

  try {
    if (existsSync(base) && statSync(base).isDirectory()) {
      for (const idx of ['index.js', 'index.ts', 'index.mjs', 'index.vue']) {
        const candidate = join(base, idx)
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
      }
    }
  }
  catch { /* ignore */ }

  return null
}

/**
 * Finds all static and dynamic ESM import/export string literal specifiers in a
 * JavaScript/TypeScript source string, ignoring comments and regular strings.
 * Returns exact `{ start, end, quote, value }` spans for the string literals.
 *
 * @param {string} code - Script source text
 * @returns {Array<{ start: number, end: number, quote: string, value: string }>} Located specifiers
 */
export function findImportSpecifiers(code) {
  const results = []
  const len = code.length
  let i = 0

  const isIdentStart = ch => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_' || ch === '$'
  const isIdentPart = ch => isIdentStart(ch) || (ch >= '0' && ch <= '9')

  function skipWsAndComments(pos) {
    let p = pos
    while (p < len) {
      const c = code[p]
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
        p++
        continue
      }
      if (c === '/' && code[p + 1] === '/') {
        p += 2
        while (p < len && code[p] !== '\n') p++
        continue
      }
      if (c === '/' && code[p + 1] === '*') {
        p += 2
        while (p < len && !(code[p] === '*' && code[p + 1] === '/')) p++
        p += 2
        continue
      }
      break
    }
    return p
  }

  function readString(pos) {
    const quote = code[pos]
    if (quote !== '\'' && quote !== '"') return null
    let p = pos + 1
    while (p < len) {
      if (code[p] === '\\') {
        p += 2
        continue
      }
      if (code[p] === quote) {
        return { start: pos, end: p + 1, quote, value: code.slice(pos + 1, p) }
      }
      if (code[p] === '\n') return null
      p++
    }
    return null
  }

  function skipTemplate(pos) {
    let p = pos + 1
    while (p < len) {
      if (code[p] === '\\') {
        p += 2
        continue
      }
      if (code[p] === '`') return p + 1
      p++
    }
    return p
  }

  while (i < len) {
    const ch = code[i]

    // Skip comments
    if (ch === '/' && code[i + 1] === '/') {
      i += 2
      while (i < len && code[i] !== '\n') i++
      continue
    }
    if (ch === '/' && code[i + 1] === '*') {
      i += 2
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++
      i += 2
      continue
    }
    // Skip strings & templates outside import/export contexts
    if (ch === '\'' || ch === '"') {
      const s = readString(i)
      i = s ? s.end : i + 1
      continue
    }
    if (ch === '`') {
      i = skipTemplate(i)
      continue
    }

    if (isIdentStart(ch)) {
      const start = i
      while (i < len && isIdentPart(code[i])) i++
      const word = code.slice(start, i)

      // Check previous non-whitespace char so `foo.import(...)` is ignored
      let prev = start - 1
      while (prev >= 0 && (code[prev] === ' ' || code[prev] === '\t')) prev--
      if (prev >= 0 && code[prev] === '.') continue

      if (word === 'import') {
        const after = skipWsAndComments(i)
        // Dynamic import('...')
        if (code[after] === '(') {
          const argPos = skipWsAndComments(after + 1)
          const str = readString(argPos)
          if (str) {
            results.push(str)
            i = str.end
          }
          continue
        }
        // Side-effect import '...'
        if (code[after] === '\'' || code[after] === '"') {
          const str = readString(after)
          if (str) {
            results.push(str)
            i = str.end
          }
          continue
        }
        // Static import ... from '...'
        if (code[after] !== '.') {
          let p = after
          let braceDepth = 0
          while (p < len) {
            p = skipWsAndComments(p)
            if (p >= len) break
            const c = code[p]
            if (c === '{') {
              braceDepth++
              p++
              continue
            }
            if (c === '}') {
              braceDepth = Math.max(0, braceDepth - 1)
              p++
              continue
            }
            if (c === ';') {
              p++
              break
            }
            if (braceDepth === 0 && isIdentStart(c)) {
              const ws = p
              while (p < len && isIdentPart(code[p])) p++
              if (code.slice(ws, p) === 'from') {
                const strPos = skipWsAndComments(p)
                const str = readString(strPos)
                if (str) {
                  results.push(str)
                  p = str.end
                }
                break
              }
              continue
            }
            p++
          }
          i = p
          continue
        }
      }

      if (word === 'export') {
        const after = skipWsAndComments(i)
        // Only re-exports (`export { ... } from '...'` or `export * ... from '...'`) have `from`
        if (code[after] === '{' || code[after] === '*') {
          let p = after
          let braceDepth = 0
          while (p < len) {
            p = skipWsAndComments(p)
            if (p >= len) break
            const c = code[p]
            if (c === '{') {
              braceDepth++
              p++
              continue
            }
            if (c === '}') {
              braceDepth = Math.max(0, braceDepth - 1)
              p++
              continue
            }
            if (c === ';') {
              p++
              break
            }
            if (braceDepth === 0 && isIdentStart(c)) {
              const ws = p
              while (p < len && isIdentPart(code[p])) p++
              if (code.slice(ws, p) === 'from') {
                const strPos = skipWsAndComments(p)
                const str = readString(strPos)
                if (str) {
                  results.push(str)
                  p = str.end
                }
                break
              }
              continue
            }
            p++
          }
          i = p
        }
      }
      continue
    }

    i++
  }

  return results
}

function isRelativeSpecifier(spec) {
  return spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')
}

function rewriteScriptCode(scriptCode, rewriteSpecifier) {
  const spans = findImportSpecifiers(scriptCode)
  if (spans.length === 0) return scriptCode
  let out = ''
  let cursor = 0
  for (const span of spans) {
    const replacement = rewriteSpecifier(span.value)
    if (replacement !== null && replacement !== span.value) {
      out += scriptCode.slice(cursor, span.start)
      out += `${span.quote}${replacement}${span.quote}`
      cursor = span.end
    }
  }
  out += scriptCode.slice(cursor)
  return out
}

/**
 * Finds `<script ...>...</script>` blocks in a `.vue` file and rewrites relative
 * imports inside them (leaving `<template>` and `<style>` untouched). For `.js`
 * and `.ts` files, rewrites the whole file.
 *
 * @param {string} content - Raw file text
 * @param {string} sourceFile - Absolute source file path
 * @param {(specifier: string) => string | null} rewriteSpecifier - Mapper returning replacement specifier or null
 * @returns {string} Rewritten source text
 */
export function rewriteImportsInFile(content, sourceFile, rewriteSpecifier) {
  if (extname(sourceFile) !== '.vue') {
    return rewriteScriptCode(content, rewriteSpecifier)
  }

  let out = ''
  let cursor = 0
  const lower = content.toLowerCase()
  while (cursor < content.length) {
    const openStart = lower.indexOf('<script', cursor)
    if (openStart === -1) break
    const nextChar = lower[openStart + 7]
    if (nextChar && nextChar !== '>' && nextChar !== ' ' && nextChar !== '\t' && nextChar !== '\r' && nextChar !== '\n') {
      out += content.slice(cursor, openStart + 7)
      cursor = openStart + 7
      continue
    }
    const openEnd = content.indexOf('>', openStart)
    if (openEnd === -1) break
    const closeStart = lower.indexOf('</script>', openEnd + 1)
    if (closeStart === -1) break

    out += content.slice(cursor, openEnd + 1)
    const body = content.slice(openEnd + 1, closeStart)
    out += rewriteScriptCode(body, rewriteSpecifier)
    cursor = closeStart
  }
  out += content.slice(cursor)
  return out
}

function isInsideDir(filePath, dirPath) {
  if (!dirPath) return false
  const f = toPosix(resolve(filePath))
  const d = toPosix(resolve(dirPath))
  return f.startsWith(d.endsWith('/') ? d : `${d}/`)
}

/**
 * Chooses a collision-free filename inside `destDir` for a sibling helper file
 * ejected via `--with-deps`. `.vue` files keep their PascalCase basename so Nuxt
 * registers them under their component name; generic helper names (`index.*`,
 * `utils.*`) are prefixed with their parent folder (e.g. `button-index.js`).
 *
 * @param {string} filePath - Absolute source path
 * @param {string} destRoot - Absolute destination directory
 * @returns {string} Absolute destination path
 */
function destPathForDependency(filePath, destRoot) {
  const ext = extname(filePath)
  const base = basename(filePath, ext)
  if (ext === '.vue') {
    return join(destRoot, `${base}${ext}`)
  }
  if (base === 'index' || base === 'utils') {
    const folder = basename(dirname(filePath))
    return join(destRoot, `${folder}-${base}${ext}`)
  }
  return join(destRoot, `${base}${ext}`)
}

/**
 * Builds the eject header comment for an ejected `.vue` or `.js`/`.ts` file.
 *
 * @param {object} info - Source metadata
 * @param {string} info.packageName - Source package name
 * @param {string} info.packageVersion - Source package version
 * @param {string} info.displayPath - Relative path inside source package
 * @param {string} info.sourceFile - Source file path (for extension)
 * @returns {string} Header line with trailing newline
 */
function buildHeaderComment({ packageName, packageVersion, displayPath, sourceFile }) {
  const pkg = packageVersion ? `${packageName}@${packageVersion}` : packageName
  const text = `Ejected from ${pkg} (${displayPath})`
  return extname(sourceFile) === '.vue' ? `<!-- ${text} -->\n` : `// ${text}\n`
}

/**
 * Finds close component name matches for a helpful error message when the user
 * typos a component name.
 *
 * @param {string} query - Requested component name
 * @param {Iterable<string>} names - Available component names
 * @returns {string[]} Up to 5 suggested names
 */
export function suggestComponentNames(query, names) {
  const q = query.toLowerCase()
  const all = [...names]
  const exactCi = all.filter(n => n.toLowerCase() === q)
  if (exactCi.length) return exactCi
  const contains = all.filter(n => n.toLowerCase().includes(q) || q.includes(n.toLowerCase()))
  return contains.slice(0, 5)
}

/**
 * Ejects one or more components (and optionally their sibling dependencies
 * inside `components/`) into the project's destination directory.
 *
 * @param {string[]} names - Component names to eject
 * @param {object} [options] - Eject options
 * @param {string} [options.projectDir] - Project root directory (default: process.cwd())
 * @param {string} [options.destDir] - Destination directory relative to projectDir (default: 'components')
 * @param {boolean} [options.withDeps] - Also eject sibling `.vue`/`.js`/`.ts` files inside `components/`
 * @param {boolean} [options.force] - Overwrite existing files
 * @param {boolean} [options.dryRun] - Compute changes without writing files
 * @param {string} [options.runtimeDir] - Override `@nyuccl/smile-nuxt` runtime directory (for tests)
 * @param {string} [options.moduleVersion] - Override `@nyuccl/smile-nuxt` version (for tests)
 * @returns {{ files: Array<{ name: string, sourceFile: string, destFile: string, relativeDest: string, content: string, isDependency: boolean, isPrimitive: boolean }>, warnings: string[] }} Planned/written files and warnings
 */
export function ejectComponents(names, options = {}) {
  const projectDir = resolve(options.projectDir || process.cwd())
  const destDir = options.destDir || 'components'
  const destRoot = resolve(projectDir, destDir)
  const withDeps = !!options.withDeps
  const force = !!options.force
  const dryRun = !!options.dryRun

  const catalog = discoverEjectableComponents({
    projectDir,
    destDir,
    runtimeDir: options.runtimeDir,
    moduleVersion: options.moduleVersion,
  })

  if (!names || names.length === 0) {
    throw new Error('Specify at least one component name to eject (or pass --list).')
  }

  // Validate all requested names up front before writing anything
  const primaries = []
  for (const rawName of names) {
    const cleanName = rawName.endsWith('.vue') ? rawName.slice(0, -4) : rawName
    const entry = catalog.get(cleanName)
    if (!entry) {
      const suggestions = suggestComponentNames(cleanName, catalog.keys())
      const hint = suggestions.length ? ` Did you mean: ${suggestions.join(', ')}?` : ' Run `smile eject --list` to see available components.'
      throw new Error(`Unknown component "${rawName}".${hint}`)
    }
    primaries.push(entry)
  }

  // Collect all files to eject (primaries + optional sibling deps inside components/)
  // Map<absSourceFile, { entryMeta, destFile, isDependency }>
  const plan = new Map()
  const queue = []

  for (const entry of primaries) {
    const absSource = resolve(entry.sourceFile)
    if (plan.has(absSource)) continue
    const destFile = join(destRoot, `${entry.name}.vue`)
    const item = {
      name: entry.name,
      sourceFile: absSource,
      destFile,
      runtimeDir: entry.runtimeDir,
      packageName: entry.packageName,
      packageVersion: entry.packageVersion,
      packageRoot: entry.packageRoot,
      displayPath: entry.displayPath,
      isPrimitive: entry.isPrimitive,
      isDependency: false,
    }
    plan.set(absSource, item)
    queue.push(item)
  }

  if (withDeps) {
    while (queue.length > 0) {
      const current = queue.shift()
      const raw = readFileSync(current.sourceFile, 'utf-8')
      const siblingScope = current.runtimeDir
        ? join(current.runtimeDir, 'components')
        : dirname(current.sourceFile)

      rewriteImportsInFile(raw, current.sourceFile, (spec) => {
        if (!isRelativeSpecifier(spec)) return null
        const target = resolveRelativeImport(current.sourceFile, spec)
        if (!target || plan.has(target)) return null
        // Only pull in sibling files inside components/ (not framework internals
        // like composables/, stores/, core/, shared/, utils/, lib/).
        if (!isInsideDir(target, siblingScope)) return null

        const depDest = destPathForDependency(target, destRoot)
        const depDisplay = current.runtimeDir
          ? toPosix(relative(current.runtimeDir, target))
          : toPosix(relative(current.packageRoot, target))
        const depItem = {
          name: basename(target, extname(target)),
          sourceFile: target,
          destFile: depDest,
          runtimeDir: current.runtimeDir,
          packageName: current.packageName,
          packageVersion: current.packageVersion,
          packageRoot: current.packageRoot,
          displayPath: depDisplay,
          isPrimitive: false,
          isDependency: true,
        }
        plan.set(target, depItem)
        queue.push(depItem)
        return null
      })
    }
  }

  // Check for existing destination files before writing anything
  if (!force) {
    const conflicts = [...plan.values()]
      .filter(item => existsSync(item.destFile))
      .map(item => toPosix(relative(projectDir, item.destFile)))
    if (conflicts.length > 0) {
      throw new Error(
        `Refusing to overwrite existing file(s): ${conflicts.join(', ')}. Pass --force to overwrite.`,
      )
    }
  }

  // Rewrite imports and build final file contents
  const files = []
  const warnings = []

  for (const item of plan.values()) {
    const raw = readFileSync(item.sourceFile, 'utf-8')
    const rewritten = rewriteImportsInFile(raw, item.sourceFile, (spec) => {
      if (!isRelativeSpecifier(spec)) return null
      const target = resolveRelativeImport(item.sourceFile, spec)
      if (!target) return null

      // If the target is also being ejected, link to its local ejected path
      const plannedTarget = plan.get(target)
      if (plannedTarget) {
        let rel = toPosix(relative(dirname(item.destFile), plannedTarget.destFile))
        if (!rel.startsWith('.')) rel = `./${rel}`
        return rel
      }

      // Otherwise map module-internal files to `#smile-runtime/...`
      if (item.runtimeDir && isInsideDir(target, item.runtimeDir)) {
        const rel = toPosix(relative(item.runtimeDir, target))
        return `#smile-runtime/${rel}`
      }

      // Third-party library internal file -> `<packageName>/<subpath>`
      if (item.packageRoot && isInsideDir(target, item.packageRoot)) {
        const rel = toPosix(relative(item.packageRoot, target))
        return `${item.packageName}/${rel}`
      }

      return null
    })

    const header = buildHeaderComment(item)
    const content = `${header}${rewritten}`
    const relativeDest = toPosix(relative(projectDir, item.destFile))

    if (!dryRun) {
      mkdirSync(dirname(item.destFile), { recursive: true })
      writeFileSync(item.destFile, content, 'utf-8')
    }

    if (item.isPrimitive && !item.isDependency) {
      warnings.push(
        `Note: <${item.name}> is a shared UI/layout/form component used inside SMILE's built-in views as well. `
        + `Editing ${relativeDest} will affect built-in views that use <${item.name}>.`,
      )
    }

    files.push({
      name: item.name,
      sourceFile: item.sourceFile,
      destFile: item.destFile,
      relativeDest,
      content,
      isDependency: item.isDependency,
      isPrimitive: item.isPrimitive,
    })
  }

  return { files, warnings }
}
