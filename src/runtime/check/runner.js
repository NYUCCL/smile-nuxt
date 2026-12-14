/**
 * Executes registered checks against a project context and formats output
 * (human-readable report, JSON report, `--explain`, `--list`, and build summary).
 */
import { AREA_LABELS, CHECK_AREAS, VALID_AREA_IDS, getCheckById, getChecks } from './registry.js'
import { buildCheckContext } from './context.js'

/**
 * Runs all registered (or selected) checks against a SMILE project.
 *
 * @param {object} [options]
 * @param {string} [options.projectDir] - Project root directory
 * @param {string} [options.envDir] - Env directory (defaults to projectDir)
 * @param {string} [options.runtimeDir] - Override module runtime directory
 * @param {string[]} [options.only] - Optional list of area IDs to run
 * @param {Record<string, string>} [options.ignore] - Optional explicit ignore overrides
 * @param {boolean} [options.skipGit] - Skip git checks
 * @param {Record<string, string>} [options.processEnv] - Override process.env
 * @returns {{
 *   projectDir: string,
 *   findings: Array<object>,
 *   ignored: Array<object>,
 *   counts: { error: number, warn: number, info: number, ignored: number, total: number },
 *   areas: Array<{ id: string, label: string, findings: Array<object> }>,
 *   checksRun: number,
 * }} Check report summary and grouped findings
 */
export function runChecks(options = {}) {
  const only = (options.only || []).map(a => a.trim().toLowerCase()).filter(Boolean)
  for (const area of only) {
    if (!VALID_AREA_IDS.has(area)) {
      throw new Error(`Unknown check area "${area}". Valid areas: ${CHECK_AREAS.map(a => a.id).join(', ')}`)
    }
  }

  const ctx = buildCheckContext(options)
  const checks = getChecks(only.length ? only : undefined)

  const findings = []
  const ignored = []

  for (const check of checks) {
    let rawResults
    try {
      rawResults = check.run(ctx) || []
    }
    catch (err) {
      rawResults = [{
        severity: 'info',
        message: `Check "${check.id}" could not complete: ${err instanceof Error ? err.message : String(err)}`,
        fix: 'Report this issue if it persists.',
      }]
    }

    for (const raw of rawResults) {
      const finding = {
        id: check.id,
        area: check.area,
        areaLabel: AREA_LABELS[check.area] || check.area,
        severity: raw.severity || check.severity,
        message: raw.message,
        ...(raw.file ? { file: raw.file } : {}),
        ...(typeof raw.line === 'number' ? { line: raw.line } : {}),
        ...(raw.why ? { why: raw.why } : {}),
        fix: raw.fix || '',
      }

      if (Object.prototype.hasOwnProperty.call(ctx.ignore, check.id)) {
        ignored.push({ ...finding, reason: ctx.ignore[check.id] })
      }
      else {
        findings.push(finding)
      }
    }
  }

  const counts = { error: 0, warn: 0, info: 0, ignored: ignored.length, total: findings.length }
  for (const f of findings) {
    if (f.severity === 'error') counts.error++
    else if (f.severity === 'warn') counts.warn++
    else counts.info++
  }

  const areas = CHECK_AREAS
    .map(a => ({
      id: a.id,
      label: a.label,
      findings: findings.filter(f => f.area === a.id),
    }))
    .filter(a => a.findings.length > 0)

  return {
    projectDir: ctx.projectDir,
    findings,
    ignored,
    counts,
    areas,
    checksRun: checks.length,
  }
}

const ICONS = {
  error: '✖',
  warn: '⚠',
  info: 'ℹ',
}

/**
 * Formats a `runChecks()` report for terminal display.
 *
 * @param {ReturnType<typeof runChecks>} report
 * @returns {string} Formatted text
 */
export function formatCheckReport(report) {
  const lines = []

  if (report.findings.length === 0) {
    const ign = report.counts.ignored > 0 ? ` (${report.counts.ignored} ignored)` : ''
    lines.push(`✓ No issues found across ${report.checksRun} checks${ign}.`)
    return lines.join('\n')
  }

  for (const area of report.areas) {
    lines.push(area.label)
    for (const f of area.findings) {
      const icon = ICONS[f.severity] || '•'
      const loc = f.file ? (f.line ? `${f.file}:${f.line} ` : `${f.file} `) : ''
      lines.push(`  ${icon} ${loc}${f.message}  [${f.id}]`)
      if (f.fix) {
        lines.push(`    → ${f.fix}`)
      }
    }
    lines.push('')
  }

  const parts = []
  parts.push(`${report.counts.error} ${report.counts.error === 1 ? 'error' : 'errors'}`)
  parts.push(`${report.counts.warn} ${report.counts.warn === 1 ? 'warning' : 'warnings'}`)
  if (report.counts.info > 0) {
    parts.push(`${report.counts.info} info`)
  }
  if (report.counts.ignored > 0) {
    parts.push(`${report.counts.ignored} ignored`)
  }
  lines.push(`${parts.join(', ')} · pnpm smile:check --explain <id> for details`)

  return lines.join('\n')
}

/**
 * Formats a single compact line for the end of `nuxt build`.
 *
 * @param {ReturnType<typeof runChecks>} report
 * @returns {string} One-line summary
 */
export function formatBuildSummary(report) {
  const { error, warn, info, ignored } = report.counts
  if (error === 0 && warn === 0) {
    const extra = [
      info > 0 ? `${info} info` : '',
      ignored > 0 ? `${ignored} ignored` : '',
    ].filter(Boolean).join(', ')
    return `Project checks: passed${extra ? ` (${extra})` : ''}.`
  }

  const parts = []
  if (error > 0) parts.push(`${error} ${error === 1 ? 'error' : 'errors'}`)
  if (warn > 0) parts.push(`${warn} ${warn === 1 ? 'warning' : 'warnings'}`)
  const ids = [...new Set(report.findings.filter(f => f.severity !== 'info').map(f => f.id))]
  const preview = ids.slice(0, 4).join(', ') + (ids.length > 4 ? `, +${ids.length - 4} more` : '')
  return `Project checks: ${parts.join(', ')} (${preview}) — run \`pnpm smile:check\` for details.`
}

/**
 * Formats detailed explanation output for `--explain <id>`.
 *
 * @param {string} id - Check ID
 * @returns {string} Explanation text
 */
export function formatCheckExplain(id) {
  const check = getCheckById(id)
  if (!check) {
    throw new Error(`Unknown check "${id}". Run \`smile check --list\` to see all available checks.`)
  }
  const areaLabel = AREA_LABELS[check.area] || check.area
  return [
    `${check.id}  (${areaLabel} · ${check.severity})`,
    '',
    check.summary,
    '',
    check.explain.trim(),
    '',
    'To silence this check in nuxt.config.ts:',
    `  smile: { check: { ignore: { '${check.id}': 'your reason here' } } }`,
  ].join('\n')
}

/**
 * Formats `--list` output grouped by area.
 *
 * @returns {string} Grouped check list
 */
export function formatCheckList() {
  const checks = getChecks()
  const lines = []
  for (const area of CHECK_AREAS) {
    const items = checks.filter(c => c.area === area.id)
    if (items.length === 0) continue
    lines.push(`${area.label} (${area.id}):`)
    for (const item of items) {
      lines.push(`  ${item.id.padEnd(28)} [${item.severity.padEnd(5)}] ${item.summary}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
