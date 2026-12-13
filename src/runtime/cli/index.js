/**
 * CLI dispatcher for the `smile` binary (`bin/smile.mjs`).
 * Currently implements `smile eject` (#9).
 */
import { discoverEjectableComponents, ejectComponents, EJECT_CATEGORIES } from './eject.js'

const HELP_TEXT = `Usage:
  smile eject <ComponentName...> [options]
  smile eject --list

Copy one or more SMILE components into your project's components/ folder for
local editing. Relative imports are rewritten automatically to #smile-runtime/
so ejected files work without extra setup.

Options:
  --list, -l        List all available components grouped by category
  --with-deps       Also eject sibling component/helper files
  --force, -f       Overwrite existing files in the destination directory
  --dry-run         Show what would be written without creating files
  --json            Output machine-readable JSON (for scripts and coding agents)
  --dest <dir>      Destination directory relative to project root (default: components)
  --help, -h        Show this help message
`

/**
 * Parses CLI flags and positional arguments for `smile eject`.
 *
 * @param {string[]} args - Arguments after `eject`
 * @returns {{ names: string[], list: boolean, withDeps: boolean, force: boolean, dryRun: boolean, json: boolean, help: boolean, destDir: string }} Parsed options
 */
export function parseEjectArgs(args) {
  const parsed = {
    names: [],
    list: false,
    withDeps: false,
    force: false,
    dryRun: false,
    json: false,
    help: false,
    destDir: 'components',
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--list' || arg === '-l') {
      parsed.list = true
    }
    else if (arg === '--with-deps') {
      parsed.withDeps = true
    }
    else if (arg === '--force' || arg === '-f') {
      parsed.force = true
    }
    else if (arg === '--dry-run') {
      parsed.dryRun = true
    }
    else if (arg === '--json') {
      parsed.json = true
    }
    else if (arg === '--help' || arg === '-h') {
      parsed.help = true
    }
    else if (arg === '--dest') {
      const next = args[i + 1]
      if (!next || next.startsWith('-')) {
        throw new Error('Option --dest requires a directory argument.')
      }
      parsed.destDir = next
      i++
    }
    else if (arg.startsWith('--dest=')) {
      const val = arg.slice('--dest='.length)
      if (!val) throw new Error('Option --dest requires a directory argument.')
      parsed.destDir = val
    }
    else if (arg.startsWith('-')) {
      throw new Error(`Unknown option "${arg}". Run \`smile eject --help\` for usage.`)
    }
    else {
      parsed.names.push(arg)
    }
  }

  return parsed
}

/**
 * Formats the grouped `--list` output.
 *
 * @param {Map<string, object>} catalog - Output of discoverEjectableComponents()
 * @returns {string} Human-readable grouped list
 */
export function formatComponentList(catalog) {
  const lines = []
  for (const cat of EJECT_CATEGORIES) {
    const items = [...catalog.values()]
      .filter(entry => entry.category === cat)
      .sort((a, b) => a.name.localeCompare(b.name))
    if (items.length === 0) continue
    lines.push(`${cat} (${items.length}):`)
    for (const item of items) {
      const tags = []
      if (item.origin === 'library' && item.packageName) tags.push(item.packageName)
      if (item.alreadyEjected) tags.push('ejected')
      const suffix = tags.length ? `  [${tags.join(', ')}]` : ''
      lines.push(`  ${item.name}${suffix}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

/**
 * Runs the `smile` CLI with the given argv (excluding `node` and script path).
 *
 * @param {string[]} argv - CLI arguments
 * @param {object} [io] - Injectable I/O and cwd for testing
 * @param {string} [io.cwd] - Working directory
 * @param {(msg: string) => void} [io.stdout] - Standard output writer
 * @param {(msg: string) => void} [io.stderr] - Standard error writer
 * @param {string} [io.runtimeDir] - Optional runtime dir override
 * @returns {number} Exit code (0 on success, 1 on error)
 */
export function runCli(argv, io = {}) {
  const stdout = io.stdout || (msg => console.log(msg))
  const stderr = io.stderr || (msg => console.error(msg))
  const cwd = io.cwd || process.cwd()

  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    stdout(HELP_TEXT.trimEnd())
    return 0
  }

  if (command !== 'eject') {
    stderr(`Unknown command "${command}".\n\n${HELP_TEXT.trimEnd()}`)
    return 1
  }

  const wantsJson = rest.includes('--json')
  try {
    const opts = parseEjectArgs(rest)
    if (opts.help) {
      stdout(HELP_TEXT.trimEnd())
      return 0
    }

    if (opts.list) {
      const catalog = discoverEjectableComponents({
        projectDir: cwd,
        destDir: opts.destDir,
        runtimeDir: io.runtimeDir,
      })
      if (opts.json) {
        const components = [...catalog.values()]
          .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
          .map(item => ({
            name: item.name,
            category: item.category,
            origin: item.origin,
            packageName: item.packageName,
            displayPath: item.displayPath,
            alreadyEjected: item.alreadyEjected,
            isPrimitive: item.isPrimitive,
          }))
        stdout(JSON.stringify({ components }, null, 2))
      }
      else {
        stdout(formatComponentList(catalog))
      }
      return 0
    }

    const result = ejectComponents(opts.names, {
      projectDir: cwd,
      destDir: opts.destDir,
      withDeps: opts.withDeps,
      force: opts.force,
      dryRun: opts.dryRun,
      runtimeDir: io.runtimeDir,
    })

    if (opts.json) {
      stdout(JSON.stringify({
        dryRun: opts.dryRun,
        files: result.files.map(f => ({
          name: f.name,
          relativeDest: f.relativeDest,
          isDependency: f.isDependency,
          isPrimitive: f.isPrimitive,
        })),
        warnings: result.warnings,
      }, null, 2))
    }
    else {
      const prefix = opts.dryRun ? '[dry-run] Would eject' : 'Ejected'
      for (const file of result.files) {
        const depNote = file.isDependency ? ' (dependency)' : ''
        stdout(`${prefix} ${file.relativeDest}${depNote}`)
      }
      for (const warn of result.warnings) {
        stderr(warn)
      }
    }
    return 0
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    stderr(wantsJson ? JSON.stringify({ error: message }) : message)
    return 1
  }
}
