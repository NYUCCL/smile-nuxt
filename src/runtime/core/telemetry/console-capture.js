// @ts-check
/**
 * @module telemetry/console-capture
 * @description Client-side console and uncaught exception interceptor (#39).
 * Plain JS (no Vue/Nuxt/fetch) so it can be unit-tested directly and wired
 * into the append channel by plugins/console-capture.client.js.
 */

export const VALID_LOG_LEVELS = new Set(['log', 'warn', 'error', 'exception'])
export const DEFAULT_LOG_LEVELS = ['warn', 'error', 'exception']

/**
 * Parse a level list from an env string ("warn,error") or array into a
 * normalized array of valid level names.
 * @param {string | string[] | undefined | null} value - Raw setting
 * @returns {string[]} Normalized level names
 */
export function parseConsoleLogLevels(value) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string' && value.trim()
      ? value.split(',')
      : null
  if (!raw) return [...DEFAULT_LOG_LEVELS]
  const out = []
  const seen = new Set()
  for (const item of raw) {
    const level = String(item ?? '').trim().toLowerCase()
    if (VALID_LOG_LEVELS.has(level) && !seen.has(level)) {
      seen.add(level)
      out.push(level)
    }
  }
  return out.length > 0 ? out : [...DEFAULT_LOG_LEVELS]
}

/**
 * Safely stringify one console argument (handles Errors, circular references,
 * BigInts, symbols, and oversized objects).
 * @param {unknown} value - Argument passed to console.*
 * @returns {string} Serialized representation
 */
export function formatArg(value) {
  if (typeof value === 'string') return value
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (typeof value === 'symbol') return value.toString()
  if (value instanceof Error) {
    const base = `${value.name || 'Error'}: ${value.message || ''}`.trim()
    if (value.stack) {
      const lines = value.stack.split('\n').slice(0, 4).join('\n')
      return lines.includes(value.message) ? lines : `${base}\n${lines}`
    }
    return base
  }
  const seen = new WeakSet()
  try {
    return JSON.stringify(value, (_key, val) => {
      if (typeof val === 'bigint') return `${val}n`
      if (val && typeof val === 'object') {
        if (seen.has(val)) return '[Circular]'
        seen.add(val)
      }
      return val
    })
  }
  catch {
    return String(value)
  }
}

/**
 * Join and truncate console arguments to a bounded string.
 * @param {unknown[]} args - Console arguments
 * @param {number} [maxChars] - Maximum characters
 * @returns {string} Joined message
 */
export function formatConsoleArgs(args, maxChars = 2048) {
  const joined = args.map(formatArg).join(' ')
  if (joined.length <= maxChars) return joined
  return `${joined.slice(0, Math.max(0, maxChars - 1))}…`
}

/**
 * @typedef {object} ConsoleCaptureOptions
 * @property {Console} [targetConsole] - Console object to patch
 * @property {Window & typeof globalThis | null} [targetWindow] - Window for error/unhandledrejection listeners
 * @property {string[] | string} [levels] - Which levels to capture
 * @property {number} [maxEntries] - Max total entries per session before detaching
 * @property {number} [maxPerFlush] - Max entries kept in one flush buffer
 * @property {number} [maxMessageChars] - Max chars per entry message
 * @property {() => string | undefined} [getRoute] - Optional current route name getter
 * @property {() => void} [onThreshold] - Called when buffer reaches flush threshold
 */

/**
 * Attaches console and exception interceptors with runaway-loop protection.
 * @param {ConsoleCaptureOptions} [options] - Capture configuration
 */
export function createConsoleCapture(options = {}) {
  const {
    targetConsole = typeof console !== 'undefined' ? console : null,
    targetWindow = typeof window !== 'undefined' ? window : null,
    levels = DEFAULT_LOG_LEVELS,
    maxEntries = 500,
    maxPerFlush = 200,
    maxMessageChars = 2048,
    getRoute = () => undefined,
    onThreshold = () => {},
  } = options

  const enabledLevels = new Set(parseConsoleLogLevels(levels))
  /** @type {Array<{ time: number, type: string, message: string, route?: string }>} */
  let buffer = []
  let droppedInWindow = 0
  let totalCaptured = 0
  let attached = false
  let reentrant = false

  /** @type {Partial<Record<'log' | 'warn' | 'error', (...args: unknown[]) => void>>} */
  const originals = {}

  /** @param {string} type @param {string} message */
  const record = (type, message) => {
    if (!attached) return
    if (totalCaptured >= maxEntries) {
      detach()
      return
    }
    totalCaptured += 1
    if (buffer.length >= maxPerFlush) {
      droppedInWindow += 1
      if (totalCaptured >= maxEntries) detach()
      return
    }
    /** @type {{ time: number, type: string, message: string, route?: string }} */
    const entry = {
      time: Date.now(),
      type,
      message: message.length <= maxMessageChars ? message : `${message.slice(0, Math.max(0, maxMessageChars - 1))}…`,
    }
    const prevReentrant = reentrant
    reentrant = true
    try {
      const route = getRoute()
      if (typeof route === 'string' && route) entry.route = route
    }
    catch {
      // route lookup is best effort
    }
    finally {
      reentrant = prevReentrant
    }
    buffer.push(entry)
    if (totalCaptured >= maxEntries) {
      detach()
      onThreshold()
    }
    else if (buffer.length >= maxPerFlush) {
      onThreshold()
    }
  }

  /** @param {ErrorEvent} event */
  const handleError = (event) => {
    const err = event?.error
    const msg = err ? formatArg(err) : `${event?.message || 'Uncaught error'}${event?.filename ? ` (${event.filename}:${event.lineno ?? 0})` : ''}`
    record('exception', msg)
  }

  /** @param {PromiseRejectionEvent} event */
  const handleRejection = (event) => {
    const reason = event?.reason
    record('exception', `Unhandled promise rejection: ${formatArg(reason)}`)
  }

  /** @type {readonly ('log' | 'warn' | 'error')[]} */
  const METHODS = ['log', 'warn', 'error']

  function attach() {
    if (attached) return
    attached = true
    if (targetConsole) {
      for (const method of METHODS) {
        if (!enabledLevels.has(method)) continue
        const orig = targetConsole[method]
        if (typeof orig !== 'function') continue
        originals[method] = orig
        targetConsole[method] = (/** @type {unknown[]} */ ...args) => {
          orig.apply(targetConsole, args)
          if (reentrant) return
          reentrant = true
          try {
            record(method, formatConsoleArgs(args, maxMessageChars))
          }
          finally {
            reentrant = false
          }
        }
      }
    }
    if (targetWindow && enabledLevels.has('exception')) {
      targetWindow.addEventListener('error', handleError)
      targetWindow.addEventListener('unhandledrejection', handleRejection)
    }
  }

  function detach() {
    if (!attached) return
    attached = false
    if (targetConsole) {
      for (const method of METHODS) {
        const orig = originals[method]
        if (orig) targetConsole[method] = orig
      }
    }
    if (targetWindow && enabledLevels.has('exception')) {
      targetWindow.removeEventListener('error', handleError)
      targetWindow.removeEventListener('unhandledrejection', handleRejection)
    }
  }

  /** @returns {Array<{ time: number, type: string, message: string, route?: string }> | null} Buffered entries, or null if empty */
  function drain() {
    if (buffer.length === 0) return null
    const out = buffer
    if (droppedInWindow > 0) {
      if (out.length >= maxPerFlush) out.pop()
      out.push({
        time: Date.now(),
        type: 'warn',
        message: `[smile] Dropped ${droppedInWindow} console log entries in one flush interval`,
      })
    }
    buffer = []
    droppedInWindow = 0
    return out
  }

  attach()

  return {
    drain,
    detach,
    get isAttached() {
      return attached
    },
    get totalCaptured() {
      return totalCaptured
    },
    get bufferedCount() {
      return buffer.length
    },
  }
}
