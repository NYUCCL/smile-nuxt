/**
 * @module telemetry/dom-recorder
 * @description Opt-in rrweb DOM session recorder helper (#40). Resolves
 * effective per-route and global `recordDOM` configuration and buffers rrweb
 * events into chunked UTF-8 JSON payloads for the append channel.
 *
 * Pure JS (accepts an injected `recordFn` from `rrweb`) so it can be
 * unit-tested without bundling or touching a live DOM.
 */

const DEFAULT_FLUSH_THRESHOLD = 60
const DEFAULT_MAX_BYTES = 180_000
const RRWEB_CUSTOM_TYPE = 5
export const DOM_KEY_EVENT_TAG = 'smile:key'
const textEncoder = new TextEncoder()

const IGNORED_KEYS = new Set([
  'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock',
  'Dead', 'Unidentified', 'Process', 'AltGraph',
])

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden',
])

const EXCLUDED_KEY_SELECTOR = '.sd-root, [data-slot="sidebar"], .smile-no-record, .smile-ignore-record'

/**
 * Returns true when an element accepts free-text entry whose keystrokes should
 * be withheld while input masking is active.
 *
 * @param {any} el - Event target element
 * @returns {boolean} True for text inputs, textareas, and contenteditable nodes
 */
function isTextEntryElement(el) {
  if (!el || typeof el !== 'object') return false
  if (el.isContentEditable) return true
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : ''
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') {
    const type = typeof el.type === 'string' ? el.type.toLowerCase() : 'text'
    return !NON_TEXT_INPUT_TYPES.has(type)
  }
  return false
}

/**
 * Resolves the effective DOM recording configuration from global config and
 * route `meta.recordDOM`. Route metadata overrides the global setting.
 *
 * @param {boolean | { maskInputs?: boolean, recordCanvas?: boolean } | undefined} globalSetting - `store.config.recordDOM`
 * @param {boolean | { maskInputs?: boolean, recordCanvas?: boolean } | undefined} routeSetting - `view.meta.recordDOM`
 * @returns {{ maskInputs: boolean, recordCanvas: boolean } | null} Normalized config, or null when disabled
 */
export function resolveDomRecordConfig(globalSetting, routeSetting) {
  const effective = routeSetting !== undefined ? routeSetting : globalSetting
  if (!effective) return null
  if (typeof effective === 'object') {
    return {
      maskInputs: effective.maskInputs !== false,
      recordCanvas: Boolean(effective.recordCanvas),
    }
  }
  return {
    maskInputs: true,
    recordCanvas: false,
  }
}

/**
 * Starts an rrweb DOM recorder using the provided `recordFn` and buffers
 * emitted events for periodic or threshold-driven flushing.
 *
 * @param {object} opts - Recorder options
 * @param {(options: Record<string, any>) => (() => void) | undefined} opts.recordFn - `rrweb.record` function
 * @param {{ maskInputs?: boolean, recordCanvas?: boolean }} [opts.config] - Resolved DOM recording options
 * @param {number} [opts.flushThreshold] - Event count triggering `onThreshold`
 * @param {number} [opts.maxBytes] - Approximate JSON byte budget triggering `onThreshold`
 * @param {() => void} [opts.onThreshold] - Called when buffer reaches threshold
 * @param {(ev: Record<string, any>) => void} [opts.onEvent] - Called for each emitted rrweb event
 * @param {EventTarget | null} [opts.keyTarget] - Target for keydown capture (defaults to `document` when available; pass `null` to disable)
 * @returns {{
 *   drain: () => { events: Array<Record<string, any>>, jsonText: string, bytes: Uint8Array } | null,
 *   pendingCount: () => number,
 *   stop: () => void,
 * }} Recorder handle
 */
export function createDomRecorder(opts) {
  const {
    recordFn,
    config = { maskInputs: true, recordCanvas: false },
    flushThreshold = DEFAULT_FLUSH_THRESHOLD,
    maxBytes = DEFAULT_MAX_BYTES,
    onThreshold,
    onEvent,
    keyTarget = typeof document !== 'undefined' ? document : null,
  } = opts

  /** @type {Array<Record<string, any>>} */
  let buffer = []
  let approxBytes = 0
  let stopped = false

  function pushEvent(ev) {
    if (stopped || !ev || typeof ev.type !== 'number' || typeof ev.timestamp !== 'number') return
    buffer.push(ev)
    approxBytes += 128
    // Full snapshots (type === 2) can be large; check serialized size so they flush promptly
    if (ev.type === 2) {
      approxBytes += JSON.stringify(ev).length
    }
    onEvent?.(ev)
    if (buffer.length >= flushThreshold || approxBytes >= maxBytes) {
      onThreshold?.()
    }
  }

  const maskInputs = config.maskInputs !== false

  const stopFn = recordFn({
    emit: pushEvent,
    maskAllInputs: maskInputs,
    blockClass: 'smile-no-record',
    ignoreClass: 'smile-ignore-record',
    blockSelector: '.sd-root, [data-slot="sidebar"]',
    recordCanvas: Boolean(config.recordCanvas),
    slimDOMOptions: {
      comment: true,
      headWhitespace: true,
    },
    sampling: {
      mousemove: 50,
      mouseInteraction: true,
      scroll: 100,
      input: 'last',
    },
  })

  function onKeyDown(e) {
    if (stopped || !e || e.repeat) return
    const key = typeof e.key === 'string' ? e.key : ''
    if (!key || IGNORED_KEYS.has(key)) return
    const targetEl = e.target
    if (targetEl && typeof targetEl.closest === 'function' && targetEl.closest(EXCLUDED_KEY_SELECTOR)) {
      return
    }
    if (maskInputs && isTextEntryElement(targetEl)) {
      return
    }
    pushEvent({
      type: RRWEB_CUSTOM_TYPE,
      timestamp: Date.now(),
      data: {
        tag: DOM_KEY_EVENT_TAG,
        payload: {
          key,
          code: typeof e.code === 'string' ? e.code : '',
          ...(e.ctrlKey ? { ctrl: true } : {}),
          ...(e.altKey ? { alt: true } : {}),
          ...(e.metaKey ? { meta: true } : {}),
          ...(e.shiftKey ? { shift: true } : {}),
        },
      },
    })
  }

  if (keyTarget && typeof keyTarget.addEventListener === 'function') {
    keyTarget.addEventListener('keydown', onKeyDown, { capture: true, passive: true })
  }

  function drain() {
    if (buffer.length === 0) return null
    const events = buffer
    buffer = []
    approxBytes = 0
    const jsonText = JSON.stringify(events)
    const bytes = textEncoder.encode(jsonText)
    return { events, jsonText, bytes }
  }

  function pendingCount() {
    return buffer.length
  }

  function stop() {
    if (stopped) return
    stopped = true
    if (keyTarget && typeof keyTarget.removeEventListener === 'function') {
      keyTarget.removeEventListener('keydown', onKeyDown, { capture: true })
    }
    if (typeof stopFn === 'function') stopFn()
  }

  return {
    drain,
    pendingCount,
    stop,
  }
}
