/**
 * CLI dispatcher for the `smile` binary (`bin/smile.mjs`).
 * Implements `smile eject` (#9) and `smile check` (#65).
 */
import { discoverEjectableComponents, ejectComponents, EJECT_CATEGORIES } from './eject.js'
import {
  CHECK_AREAS,
  formatCheckExplain,
  formatCheckList,
  formatCheckReport,
  runChecks,
} from '../check/index.js'

const TOP_HELP_TEXT = `Usage:
  smile check [options]                  Check experiment readiness before deploying
  smile eject <ComponentName...> [opts]  Copy SMILE components locally for editing

Run \`smile <command> --help\` for command-specific options.
`

const EJECT_HELP_TEXT = `Usage:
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

const CHECK_HELP_TEXT = `Usage:
  smile check [options]

Check a SMILE experiment project for template leftovers, recruitment settings,
timeline issues, unlayered vendor CSS, missing/large assets, and deploy risks.

Options:
  --strict            Exit non-zero if any warnings or errors are found (for CI/deploy gates)
  --json              Output machine-readable JSON (for scripts and coding agents)
  --only <area>       Run only one area (repeatable or comma-separated)
                      Areas: ${CHECK_AREAS.map(a => a.id).join(', ')}
  --explain <id>      Show detailed explanation and fix guidance for one check ID
  --list, -l          List all registered checks grouped by area
  --help, -h          Show this help message

Silence individual checks in nuxt.config.ts with a reason:
  smile: { check: { ignore: { 'consent-placeholder': 'pilot, no IRB text yet' } } }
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
 * Parses CLI flags for `smile check`.
 *
 * @param {string[]} args - Arguments after `check`
 * @returns {{ strict: boolean, json: boolean, list: boolean, help: boolean, only: string[], explain: string | null }} Parsed check options
 */
export function parseCheckArgs(args) {
  const parsed = {
    strict: false,
    json: false,
    list: false,
    help: false,
    only: [],
    explain: null,
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--strict') {
      parsed.strict = true
    }
    else if (arg === '--json') {
      parsed.json = true
    }
    else if (arg === '--list' || arg === '-l') {
      parsed.list = true
    }
    else if (arg === '--help' || arg === '-h') {
      parsed.help = true
    }
    else if (arg === '--only') {
      const next = args[i + 1]
      if (!next || next.startsWith('-')) {
        throw new Error('Option --only requires an area name.')
      }
      parsed.only.push(...next.split(',').map(s => s.trim()).filter(Boolean))
      i++
    }
    else if (arg.startsWith('--only=')) {
      const val = arg.slice('--only='.length)
      if (!val) throw new Error('Option --only requires an area name.')
      parsed.only.push(...val.split(',').map(s => s.trim()).filter(Boolean))
    }
    else if (arg === '--explain') {
      const next = args[i + 1]
      if (!next || next.startsWith('-')) {
        throw new Error('Option --explain requires a check ID.')
      }
      parsed.explain = next
      i++
    }
    else if (arg.startsWith('--explain=')) {
      const val = arg.slice('--explain='.length)
      if (!val) throw new Error('Option --explain requires a check ID.')
      parsed.explain = val
    }
    else if (arg.startsWith('-')) {
      throw new Error(`Unknown option "${arg}". Run \`smile check --help\` for usage.`)
    }
    else {
      throw new Error(`Unexpected argument "${arg}". Run \`smile check --help\` for usage.`)
    }
  }

  return parsed
}

/**
 * Formats the grouped `--list` output for `smile eject`.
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

function runCheckCommand(rest, io) {
  const { stdout, stderr, cwd } = io
  const wantsJson = rest.includes('--json')
  try {
    const opts = parseCheckArgs(rest)
    if (opts.help) {
      stdout(CHECK_HELP_TEXT.trimEnd())
      return 0
    }
    if (opts.list) {
      if (opts.json) {
        stdout(JSON.stringify({ areas: CHECK_AREAS, report: formatCheckList() }, null, 2))
      }
      else {
        stdout(formatCheckList())
      }
      return 0
    }
    if (opts.explain) {
      const text = formatCheckExplain(opts.explain)
      stdout(opts.json ? JSON.stringify({ id: opts.explain, explanation: text }, null, 2) : text)
      return 0
    }

    const report = runChecks({
      projectDir: cwd,
      runtimeDir: io.runtimeDir,
      only: opts.only,
      skipGit: io.skipGit,
      processEnv: io.processEnv,
    })

    if (opts.json) {
      stdout(JSON.stringify({
        counts: report.counts,
        checksRun: report.checksRun,
        findings: report.findings,
        ignored: report.ignored,
      }, null, 2))
    }
    else {
      stdout(formatCheckReport(report))
    }

    if (report.counts.error > 0) return 1
    if (opts.strict && report.counts.warn > 0) return 1
    return 0
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    stderr(wantsJson ? JSON.stringify({ error: message }) : message)
    return 1
  }
}

function runEjectCommand(rest, io) {
  const { stdout, stderr, cwd } = io
  const wantsJson = rest.includes('--json')
  try {
    const opts = parseEjectArgs(rest)
    if (opts.help) {
      stdout(EJECT_HELP_TEXT.trimEnd())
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

/**
 * Runs the `smile` CLI with the given argv (excluding `node` and script path).
 *
 * @param {string[]} argv - CLI arguments
 * @param {object} [io] - Injectable I/O and cwd for testing
 * @param {string} [io.cwd] - Working directory
 * @param {(msg: string) => void} [io.stdout] - Standard output writer
 * @param {(msg: string) => void} [io.stderr] - Standard error writer
 * @param {string} [io.runtimeDir] - Optional runtime dir override
 * @param {boolean} [io.skipGit] - Optional skipGit flag for tests
 * @param {Record<string, string>} [io.processEnv] - Optional processEnv override for tests
 * @returns {number} Exit code (0 on success, 1 on error)
 */
export function runCli(argv, io = {}) {
  const resolvedIo = {
    stdout: io.stdout || (msg => console.log(msg)),
    stderr: io.stderr || (msg => console.error(msg)),
    cwd: io.cwd || process.cwd(),
    runtimeDir: io.runtimeDir,
    skipGit: io.skipGit,
    processEnv: io.processEnv,
  }

  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    resolvedIo.stdout(TOP_HELP_TEXT.trimEnd())
    return 0
  }

  if (command === 'check') {
    return runCheckCommand(rest, resolvedIo)
  }

  if (command === 'eject') {
    return runEjectCommand(rest, resolvedIo)
  }

  resolvedIo.stderr(`Unknown command "${command}".\n\n${TOP_HELP_TEXT.trimEnd()}`)
  return 1
}
