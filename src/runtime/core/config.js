/**
 * @fileoverview Global configuration options for the Smile application.
 * @description This module exports configuration settings used throughout the app.
 * Configuration values are populated from environment variables during build time
 * using Vite's import.meta.env string replacement.
 * @module config
 */

import { parseConsoleLogLevels } from './telemetry/console-capture.js'

/**
 * The experiment's color mode setting: 'light', 'dark' or 'system' (follow the
 * participant's OS/browser preference). 'auto' is accepted for 'system'.
 * Anything else, or unset, is 'light': dark mode changes how stimuli look, so
 * it is opt in.
 * @param {string|undefined} value
 * @returns {'light'|'dark'|'system'} The normalized setting
 */
export function normalizeColorMode(value) {
  const v = String(value ?? '').trim().toLowerCase()
  if (v === 'dark') return 'dark'
  if (v === 'system' || v === 'auto') return 'system'
  return 'light'
}

/**
 * Parses a numeric env setting. import.meta.env values are strings, and an
 * unset one is undefined; without a fallback the limits would silently turn
 * off (comparisons with NaN/undefined are always false).
 * @param {string|undefined} value - The env value
 * @param {number} fallback - Used when the value is unset or not a number
 * @returns {number} The parsed number
 */
function envNumber(value, fallback) {
  const n = Number(value)
  return value === undefined || value === '' || Number.isNaN(n) ? fallback : n
}

/**
 * Reference size for the dev tools' data meter, in characters of JSON
 * (~bytes): the 4.5 MB at which Vercel Functions reject a request body.
 * Display only. The limit on what a save may send is separate: it is
 * 4,000,000 bytes and is enforced in core/sync/loop.js.
 */
export const DATA_SIZE_REFERENCE = 4_500_000

/**
 * Parses a string in the format "WIDTHxHEIGHT" into width and height values
 * @param {string} value - String in format "WIDTHxHEIGHT" (e.g. "800x600")
 * @returns {{ width: number, height: number }} The parsed width and height as
 *   integers; both 0 when the value is unset
 */
function parseWidthHeight(value) {
  if (!value) return { width: 0, height: 0 }
  const w_h = value.split('x')
  return { width: Number.parseInt(w_h[0]), height: Number.parseInt(w_h[1]) }
}

/**
 * Global configuration object for the Smile application
 * @typedef {object} Config
 * @property {string} mode - Application mode ('development', 'production', 'testing')
 * @property {string} projectName - Name of the project
 * @property {string} projectRef - Project reference derived from deploy base path
 * @property {string} codeName - Project code name
 * @property {string} codeNameURL - Deploy URL for code name
 * @property {string} localStorageKey - Key for storing data in localStorage
 * @property {string} devLocalStorageKey - Key for storing dev data in localStorage
 * @property {object} github - GitHub repository information
 * @property {string} github.repoName - Repository name
 * @property {string} github.owner - Repository owner
 * @property {string} github.branch - Current branch name
 * @property {string} github.lastCommitMsg - Last commit message
 * @property {string} github.lastCommitHash - Last commit hash
 * @property {string} github.commitURL - URL to last commit
 * @property {boolean} allowRepeats - Whether to allow repeat participants
 * @property {number} maxWrites - The most saves one participant's browser sends
 * @property {number} maxSteps - Maximum rows in stepper tables
 * @property {number} dataSizeReference - Reference size for the dev tools' data meter (see DATA_SIZE_REFERENCE)
 * @property {string} randomSeed - Seed for random number generation
 * @property {string} deployURL - URL where app is deployed
 * @property {string} labURL - URL of the lab website
 * @property {string} brandLogoFn - Function name for brand logo
 * @property {string} googleAnalyticsID - Google Analytics tracking ID
 * @property {object} windowsizerRequest - Requested window dimensions
 * @property {boolean} windowsizerAggressive - Whether to force window sizing
 * @property {boolean} anonymousMode - Whether to enable anonymous mode
 */
const codeName = import.meta.env.VITE_CODE_NAME || 'unnamed-experiment'
const projectRef = (import.meta.env.VITE_DEPLOY_BASE_PATH || '/local/experiment/main/').slice(1, -1).replace(/\//g, '-')
const owner = import.meta.env.VITE_GIT_OWNER || 'local'
const repoName = import.meta.env.VITE_GIT_REPO_NAME || 'experiment'
const branch = import.meta.env.VITE_GIT_BRANCH_NAME || 'main'
const hash = import.meta.env.VITE_GIT_HASH || '0000000'

export default {
  mode: import.meta.env.MODE,
  smileVersion: import.meta.env.VITE_SMILE_VERSION || '(unknown)',
  projectName: import.meta.env.VITE_PROJECT_NAME || 'experiment',
  projectRef,
  codeName,
  codeNameURL: import.meta.env.VITE_CODE_NAME_DEPLOY_URL,
  localStorageKey: `smilestore-${codeName}`,
  devLocalStorageKey: `smilestore-${codeName}_dev`,
  github: {
    repoName,
    owner,
    branch,
    lastCommitMsg: import.meta.env.VITE_GIT_LAST_MSG || '(no commits yet)',
    lastCommitHash: hash,
    commitURL: `https://github.com/${owner}/${repoName}/commit/${hash}`,
  },
  allowRepeats: import.meta.env.VITE_ALLOW_REPEATS === 'true',
  maxWrites: envNumber(import.meta.env.VITE_MAX_WRITES, 10_000),
  maxSteps: envNumber(import.meta.env.VITE_MAX_STEPS, 5000),
  dataSizeReference: DATA_SIZE_REFERENCE,
  randomSeed: import.meta.env.VITE_RANDOM_SEED,
  deployURL: import.meta.env.VITE_DEPLOY_URL, // auto compute this
  labURL: import.meta.env.VITE_LAB_URL,
  brandLogoFn: import.meta.env.VITE_BRAND_LOGO_FN,
  advertisementImageFn: '/_smile/images/helpus.png',
  advertisementImageInvertDark: false,
  colorMode: normalizeColorMode(import.meta.env.VITE_COLOR_MODE), // 'light' | 'dark' | 'system'
  responsiveUI: import.meta.env.VITE_RESPONSIVE_UI === 'true',
  googleAnalyticsID: import.meta.env.VITE_GOOGLE_ANALYTICS,
  windowsizerRequest: parseWidthHeight(import.meta.env.VITE_WINDOWSIZER_REQUEST),
  windowsizerAggressive: import.meta.env.VITE_WINDOWSIZER_AGGRESSIVE === 'true',
  anonymousMode: import.meta.env.VITE_ANONYMOUS_MODE === 'true',
  unpaidStudy: import.meta.env.VITE_UNPAID_STUDY === 'true',
  captureConsoleLogs: import.meta.env.VITE_CAPTURE_CONSOLE_LOGS !== 'false',
  consoleLogLevels: parseConsoleLogLevels(import.meta.env.VITE_CONSOLE_LOG_LEVELS),
  consoleLogFlushInterval: envNumber(import.meta.env.VITE_CONSOLE_LOG_FLUSH_INTERVAL, 5000),
  consoleLogMaxEntries: envNumber(import.meta.env.VITE_CONSOLE_LOG_MAX_ENTRIES, 1000),
  captureInteractions: import.meta.env.VITE_CAPTURE_INTERACTIONS !== 'false',
  recordDOM: import.meta.env.VITE_RECORD_DOM === 'true',
}
