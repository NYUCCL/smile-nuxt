/**
 * Classifies registered Nuxt components by their origin (built-in SMILE module,
 * project file, or third-party library package) for the dev tools (#50, #51).
 *
 * Output contains only relative display paths — never absolute host filesystem
 * paths — so even when dev tools are deployed behind auth, machine paths are
 * never exposed.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, relative, resolve, sep } from 'node:path'

export type ComponentOrigin = 'module' | 'project' | 'library'

export interface ComponentSourceEntry {
  origin: ComponentOrigin
  fileName: string
  displayPath: string
  overridesBuiltin?: boolean
  packageName?: string
}

export type ComponentSourceManifest = Record<string, ComponentSourceEntry>

export interface ComponentInput {
  pascalName: string
  filePath?: string
  priority?: number
}

export interface ClassifyOptions {
  /** Consumer project rootDir (nuxt.options.rootDir). */
  rootDir: string
  /** Root directory of @nyuccl/smile-nuxt (package root containing src/ or dist/). */
  moduleRoot: string
  /** Runtime directory of @nyuccl/smile-nuxt (src/runtime or dist/runtime). */
  runtimeDir: string
  /** Built-in view names from @nyuccl/smile-nuxt (used to flag project/library overrides). */
  builtinNames: Set<string>
  /** Optional custom realpath function (for testing symlink behavior). */
  realpath?: (p: string) => string
}

const SMILE_PACKAGE_NAME = '@nyuccl/smile-nuxt'

function toPosix(p: string): string {
  return p.split(sep).join('/').replace(/\\/g, '/')
}

function safeRealpath(p: string, realpathFn: (path: string) => string = realpathSync): string {
  try {
    return toPosix(realpathFn(p))
  }
  catch {
    return toPosix(resolve(p))
  }
}

function isInside(filePath: string, dirPath: string): boolean {
  const dir = dirPath.endsWith('/') ? dirPath : `${dirPath}/`
  return filePath.startsWith(dir)
}

/**
 * Extracts package name and path after the rightmost `/node_modules/` segment.
 * Handles both standard `node_modules/<pkg>/...` and pnpm's realpath layout
 * `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/...`.
 */
export function parseNodeModulesPath(posixPath: string): { packageName: string, displayPath: string } | null {
  const marker = '/node_modules/'
  const idx = posixPath.lastIndexOf(marker)
  if (idx === -1) return null
  const rest = posixPath.slice(idx + marker.length)
  if (!rest) return null
  const parts = rest.split('/')
  if (parts[0]?.startsWith('@')) {
    if (parts.length < 2 || !parts[1]) return null
    return {
      packageName: `${parts[0]}/${parts[1]}`,
      displayPath: `node_modules/${rest}`,
    }
  }
  if (!parts[0]) return null
  return {
    packageName: parts[0],
    displayPath: `node_modules/${rest}`,
  }
}

/**
 * Walks upward from a file outside `rootDir` and `node_modules` (for example,
 * a locally linked or workspace package) to find its nearest package.json name.
 */
function findNearestPackage(filePath: string, maxLevels = 8): { name: string, dir: string } | null {
  let dir = dirname(filePath)
  for (let i = 0; i < maxLevels; i++) {
    const pkgPath = resolve(dir, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(pkgPath, 'utf-8')) as { name?: unknown }
        if (typeof parsed.name === 'string' && parsed.name.trim()) {
          return { name: parsed.name.trim(), dir: toPosix(dir) }
        }
      }
      catch { /* ignore unreadable/invalid package.json */ }
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * Classifies a single registered component by its file path.
 */
export function classifyComponentFile(
  pascalName: string,
  filePath: string,
  opts: ClassifyOptions,
): ComponentSourceEntry | null {
  if (!filePath) return null
  const realpathFn = opts.realpath ?? realpathSync
  const realFile = safeRealpath(filePath, realpathFn)
  const realRuntime = safeRealpath(opts.runtimeDir, realpathFn)
  const realModuleRoot = safeRealpath(opts.moduleRoot, realpathFn)
  const realRootDir = safeRealpath(opts.rootDir, realpathFn)
  const fileName = basename(realFile)

  // 1. Check @nyuccl/smile-nuxt runtime first. Checking runtimeDir (not
  //    moduleRoot) keeps playground/ components classified as 'project' even
  //    when playground/ lives inside the smile-nuxt repo.
  if (isInside(realFile, realRuntime)) {
    const fromNm = parseNodeModulesPath(realFile)
    const relFromModule = toPosix(relative(realModuleRoot, realFile))
    return {
      origin: 'module',
      packageName: SMILE_PACKAGE_NAME,
      fileName,
      displayPath: fromNm ? fromNm.displayPath : `${SMILE_PACKAGE_NAME}/${relFromModule}`,
    }
  }

  // 2. Check any node_modules package (handles npm, yarn, and pnpm .pnpm realpaths).
  const nm = parseNodeModulesPath(realFile)
  if (nm) {
    if (nm.packageName === SMILE_PACKAGE_NAME) {
      return {
        origin: 'module',
        packageName: SMILE_PACKAGE_NAME,
        fileName,
        displayPath: nm.displayPath,
      }
    }
    const entry: ComponentSourceEntry = {
      origin: 'library',
      packageName: nm.packageName,
      fileName,
      displayPath: nm.displayPath,
    }
    if (opts.builtinNames.has(pascalName)) entry.overridesBuiltin = true
    return entry
  }

  // 3. Project file inside rootDir (and not inside node_modules).
  if (isInside(realFile, realRootDir)) {
    const rel = toPosix(relative(realRootDir, realFile))
    const entry: ComponentSourceEntry = {
      origin: 'project',
      fileName,
      displayPath: rel,
    }
    if (opts.builtinNames.has(pascalName)) entry.overridesBuiltin = true
    return entry
  }

  // 4. Linked / workspace package outside rootDir and node_modules.
  const linkedPkg = findNearestPackage(realFile)
  if (linkedPkg) {
    const rel = toPosix(relative(linkedPkg.dir, realFile))
    const origin: ComponentOrigin = linkedPkg.name === SMILE_PACKAGE_NAME ? 'module' : 'library'
    const entry: ComponentSourceEntry = {
      origin,
      packageName: linkedPkg.name,
      fileName,
      displayPath: `${linkedPkg.name}/${rel}`,
    }
    if (origin !== 'module' && opts.builtinNames.has(pascalName)) entry.overridesBuiltin = true
    return entry
  }

  return null
}

/**
 * Builds the complete component-name -> source manifest from Nuxt's
 * `components:extend` component list.
 */
export function buildComponentSourcesManifest(
  components: ComponentInput[],
  opts: ClassifyOptions,
): ComponentSourceManifest {
  const manifest: ComponentSourceManifest = {}
  const priorities = new Map<string, number>()

  for (const c of components) {
    if (!c.pascalName || !c.filePath) continue
    const priority = c.priority ?? 0
    const prevPriority = priorities.get(c.pascalName)
    if (prevPriority !== undefined && priority < prevPriority) continue

    const entry = classifyComponentFile(c.pascalName, c.filePath, opts)
    if (!entry) continue
    manifest[c.pascalName] = entry
    priorities.set(c.pascalName, priority)
  }

  return manifest
}
