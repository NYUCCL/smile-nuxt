/**
 * Extensible project check registry for `smile check` (#65).
 *
 * Each check is registered with:
 * - `id`: unique kebab-case identifier (e.g. 'consent-placeholder')
 * - `area`: one of CHECK_AREAS keys ('content', 'recruitment', 'data', ...)
 * - `severity`: default severity ('error' | 'warn' | 'info')
 * - `summary`: one-line description for `--list` and `--explain`
 * - `explain`: detailed explanation of why the check matters and how to resolve it
 * - `run(ctx)`: function returning an array of findings (each with `message`,
 *   optional `file`, optional `line`, `fix`, and optional `severity`/`why` overrides)
 */

/** Ordered check areas and their human-readable labels. */
export const CHECK_AREAS = [
  { id: 'content', label: 'Consent & content' },
  { id: 'recruitment', label: 'Recruitment & completion' },
  { id: 'data', label: 'Data' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'randomization', label: 'Randomization & reproducibility' },
  { id: 'styles', label: 'Styles' },
  { id: 'assets', label: 'Assets' },
  { id: 'deploy', label: 'Environment & deploy' },
  { id: 'health', label: 'Project health' },
]

export const AREA_LABELS = Object.fromEntries(CHECK_AREAS.map(a => [a.id, a.label]))
export const VALID_AREA_IDS = new Set(CHECK_AREAS.map(a => a.id))

/** @type {Map<string, object>} */
const registry = new Map()

/**
 * Registers a check in the global registry.
 *
 * @param {object} check - Check definition
 * @param {string} check.id - Unique check ID
 * @param {string} check.area - Area ID (must be in CHECK_AREAS)
 * @param {'error'|'warn'|'info'} check.severity - Default severity
 * @param {string} check.summary - Short one-line summary
 * @param {string} check.explain - Full explanation for `--explain <id>`
 * @param {(ctx: object) => Array<object>} check.run - Check execution function
 * @returns {object} The registered check definition
 */
export function registerCheck(check) {
  if (!check || typeof check.id !== 'string' || !check.id) {
    throw new Error('Check definition must include a non-empty string `id`.')
  }
  if (!VALID_AREA_IDS.has(check.area)) {
    throw new Error(`Check "${check.id}" has unknown area "${check.area}". Valid areas: ${[...VALID_AREA_IDS].join(', ')}`)
  }
  if (!['error', 'warn', 'info'].includes(check.severity)) {
    throw new Error(`Check "${check.id}" has invalid severity "${check.severity}".`)
  }
  if (typeof check.run !== 'function') {
    throw new TypeError(`Check "${check.id}" must provide a \`run(ctx)\` function.`)
  }
  registry.set(check.id, check)
  return check
}

/**
 * Returns all registered checks, optionally filtered by area IDs.
 *
 * @param {string[]} [onlyAreas] - Optional list of area IDs to include
 * @returns {Array<object>} Registered check definitions
 */
export function getChecks(onlyAreas) {
  const list = [...registry.values()]
  if (!onlyAreas || onlyAreas.length === 0) return list
  const allowed = new Set(onlyAreas)
  return list.filter(c => allowed.has(c.area))
}

/**
 * Looks up a single registered check by ID.
 *
 * @param {string} id - Check ID
 * @returns {object | undefined} Check definition
 */
export function getCheckById(id) {
  return registry.get(id)
}
