/**
 * Public entry point for SMILE's project checker (`smile check`, #65).
 * Importing this file registers all built-in checks.
 */
import './checks/content.js'
import './checks/recruitment.js'
import './checks/data.js'
import './checks/timeline.js'
import './checks/randomization.js'
import './checks/styles.js'
import './checks/assets.js'
import './checks/deploy.js'
import './checks/health.js'

export { CHECK_AREAS, AREA_LABELS, VALID_AREA_IDS, registerCheck, getChecks, getCheckById } from './registry.js'
export { buildCheckContext, resolveRuntimeDir, sha256File, lineAt } from './context.js'
export { parseEnv, readProjectEnv, readCheckIgnoresFromNuxtConfig } from './env.js'
export { runChecks, formatCheckReport, formatBuildSummary, formatCheckExplain, formatCheckList } from './runner.js'
