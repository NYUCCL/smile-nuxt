/**
 * @module telemetry/interaction-tracker
 * @description Lightweight DOM interaction recorder (#40). Captures pointer
 * kinematics (~60 Hz), click target geometry/center offset, privacy-preserving
 * keystroke dwell & IKI (never character values), paste/copy character lengths,
 * scroll (~30 Hz, window + scrollable containers), focus/blur/visibility,
 * resize, stepper markers, and interactive wireframe layout snapshots.
 *
 * Encodes buffered events into binary stream v1 via `encodeInteractionChunk()`.
 * Pure JS (no Vue or Pinia) so it can be unit-tested in isolation.
 */

import {
  EVENT_TYPE,
  MAX_LAYOUT_ELEMENTS,
  encodeInteractionChunk,
  computeChunkAggregates,
} from './codec.js'

const POINTER_THROTTLE_MS = 16 // ~60 Hz
const SCROLL_THROTTLE_MS = 33 // ~30 Hz
const DEFAULT_FLUSH_THRESHOLD = 400
const LAYOUT_SELECTOR = 'button, a[href], input, select, textarea, [role="button"], [data-testid]'

/**
 * Classifies a KeyboardEvent into a coarse privacy-preserving category.
 * Never returns or inspects specific character values for text keys.
 * @param {KeyboardEvent | { key?: string, code?: string }} e - Keyboard event
 * @returns {'char' | 'backspace' | 'enter' | 'nav' | 'modifier' | 'other'} Coarse key category
 */
export function classifyKeyCategory(e) {
  const key = String(e?.key || '')
  if (key === 'Backspace' || key === 'Delete') return 'backspace'
  if (key === 'Enter') return 'enter'
  if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta' || key === 'CapsLock') return 'modifier'
  if (
    key === 'Tab'
    || key === 'Escape'
    || key === 'Home'
    || key === 'End'
    || key === 'PageUp'
    || key === 'PageDown'
    || key.startsWith('Arrow')
  ) {
    return 'nav'
  }
  if (key.length === 1) return 'char'
  return 'other'
}

/**
 * Produces a short, privacy-preserving DOM target identifier (`tag#id`,
 * `tag[data-testid=...]`, or `tag[name=...]`). Never includes element text
 * content or input values.
 * @param {EventTarget | null | undefined} target - Event target
 * @returns {string} Short structural identifier
 */
export function describeTarget(target) {
  if (!target || typeof target.tagName !== 'string') return ''
  const tag = target.tagName.toLowerCase()
  const testId = target.getAttribute('data-testid')
  if (testId) return `${tag}[data-testid=${testId.slice(0, 48)}]`
  if (target.id) return `${tag}#${String(target.id).slice(0, 48)}`
  const name = target.getAttribute('name')
  if (name) return `${tag}[name=${name.slice(0, 48)}]`
  const role = target.getAttribute('role')
  if (role) return `${tag}[role=${role.slice(0, 32)}]`
  return tag
}

/**
 * Maps an element to a coarse wireframe role for layout snapshots.
 * @param {Element} el - DOM element
 * @returns {'button' | 'input' | 'link' | 'select' | 'textarea' | 'region' | 'other'} Wireframe role
 */
export function classifyLayoutRole(el) {
  const tag = el.tagName.toLowerCase()
  if (tag === 'button') return 'button'
  if (tag === 'a') return 'link'
  if (tag === 'input') return 'input'
  if (tag === 'select') return 'select'
  if (tag === 'textarea') return 'textarea'
  if (el.getAttribute('role') === 'button') return 'button'
  if (el.getAttribute('data-testid')) return 'region'
  return 'other'
}

/**
 * Checks whether an element sits inside the dev tools chrome (so dev clicks in
 * `/dev` mode are not mixed into experiment interaction streams).
 * @param {EventTarget | null | undefined} target - Event target
 * @returns {boolean} True when target is inside dev tools chrome
 */
function isInsideDevChrome(target) {
  return Boolean(target && typeof target.closest === 'function' && target.closest('.sd-root, [data-slot="sidebar"]'))
}

/**
 * Captures bounding boxes of up to `MAX_LAYOUT_ELEMENTS` visible interactive or
 * `data-testid` elements (no text content).
 * @param {Document | Element | null} [root] - Root document or container
 * @returns {Array<{ x: number, y: number, w: number, h: number, role: string, target: string }>} Wireframe elements
 */
export function snapshotLayout(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return []
  const nodes = root.querySelectorAll(LAYOUT_SELECTOR)
  const out = []
  for (let i = 0; i < nodes.length && out.length < MAX_LAYOUT_ELEMENTS; i += 1) {
    const el = nodes[i]
    if (isInsideDevChrome(el)) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    out.push({
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
      role: classifyLayoutRole(el),
      target: describeTarget(el),
    })
  }
  return out
}

/**
 * Creates and attaches a lightweight DOM interaction tracker.
 *
 * @param {object} [opts] - Tracker options
 * @param {Window} [opts.win] - Window object (defaults to `window`)
 * @param {Document} [opts.doc] - Document object (defaults to `document`)
 * @param {() => number} [opts.now] - Monotonic clock in ms (defaults to `performance.now`)
 * @param {() => number} [opts.wallNow] - Wall clock in ms (defaults to `Date.now`)
 * @param {number} [opts.flushThreshold] - Event count that calls `onThreshold`
 * @param {() => void} [opts.onThreshold] - Called when buffer reaches `flushThreshold`
 * @param {(ev: Record<string, any>) => void} [opts.onEvent] - Called when an event is recorded
 * @param {boolean} [opts.ignoreDevChrome] - Ignore events originating inside `.sd-root` (default true)
 */
export function createInteractionTracker(opts = {}) {
  const {
    win = window,
    doc = document,
    now = () => performance.now(),
    wallNow = () => Date.now(),
    flushThreshold = DEFAULT_FLUSH_THRESHOLD,
    onThreshold,
    onEvent,
    ignoreDevChrome = true,
  } = opts

  /** @type {Array<Record<string, any>>} */
  let buffer = []
  let chunkStartMono = now()
  let chunkStartWall = wallNow()
  let attached = true
  let totalEvents = 0

  let lastPointerMono = -Infinity
  let lastScrollMono = -Infinity
  let lastScrollY = 0
  let lastKeydownMono = null
  /** @type {Map<string, { downMono: number, ikiMs: number, category: string, shift: boolean, ctrl: boolean, alt: boolean, meta: boolean, isTrusted: boolean }>} */
  const pressedKeys = new Map()

  const relTime = () => Math.max(0, Math.round(now() - chunkStartMono))

  const pushEvent = (ev) => {
    if (!attached) return
    if (buffer.length === 0) {
      chunkStartMono = now()
      chunkStartWall = wallNow()
      ev.t = 0
    }
    buffer.push(ev)
    totalEvents += 1
    if (onEvent) onEvent(ev)
    if (onThreshold && buffer.length >= flushThreshold) {
      onThreshold()
    }
  }

  const onPointerMove = (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    const tMono = now()
    if (tMono - lastPointerMono < POINTER_THROTTLE_MS) return
    lastPointerMono = tMono
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.POINTER_MOVE,
      x: Math.max(0, Math.round(e.clientX)),
      y: Math.max(0, Math.round(e.clientY)),
      pointerType: e.pointerType || 'mouse',
      isTrusted: e.isTrusted !== false,
    })
  }

  const makeClickHandler = clickType => (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    const rect = e.target && typeof e.target.getBoundingClientRect === 'function'
      ? e.target.getBoundingClientRect()
      : null
    const targetW = rect ? Math.max(0, Math.round(rect.width)) : 0
    const targetH = rect ? Math.max(0, Math.round(rect.height)) : 0
    const relX = rect && rect.width > 0
      ? Math.max(0, Math.min(255, Math.round(((e.clientX - rect.left) / rect.width) * 255)))
      : 0
    const relY = rect && rect.height > 0
      ? Math.max(0, Math.min(255, Math.round(((e.clientY - rect.top) / rect.height) * 255)))
      : 0
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.CLICK,
      x: Math.max(0, Math.round(e.clientX)),
      y: Math.max(0, Math.round(e.clientY)),
      relX,
      relY,
      targetW,
      targetH,
      target: describeTarget(e.target),
      button: e.button,
      clickType,
      isTrusted: e.isTrusted !== false,
    })
  }

  const onClick = makeClickHandler('click')
  const onDblClick = makeClickHandler('dblclick')
  const onContextMenu = makeClickHandler('contextmenu')

  const onScroll = (e) => {
    const isWindow = e.target === doc || e.target === win
    if (ignoreDevChrome && !isWindow && isInsideDevChrome(e.target)) return
    const tMono = now()
    if (tMono - lastScrollMono < SCROLL_THROTTLE_MS) return
    lastScrollMono = tMono
    const scrollX = Math.max(0, Math.round(isWindow ? win.scrollX : e.target.scrollLeft))
    const scrollY = Math.max(0, Math.round(isWindow ? win.scrollY : e.target.scrollTop))
    const deltaY = scrollY - lastScrollY
    lastScrollY = scrollY
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.SCROLL,
      scrollX,
      scrollY,
      deltaY,
      target: isWindow ? '' : describeTarget(e.target),
    })
  }

  const onKeyDown = (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    if (e.repeat) return
    const code = e.code || e.key
    const tMono = now()
    const ikiMs = lastKeydownMono === null ? 0 : Math.max(0, Math.min(65535, Math.round(tMono - lastKeydownMono)))
    lastKeydownMono = tMono
    pressedKeys.set(code, {
      downMono: tMono,
      ikiMs,
      category: classifyKeyCategory(e),
      shift: Boolean(e.shiftKey),
      ctrl: Boolean(e.ctrlKey),
      alt: Boolean(e.altKey),
      meta: Boolean(e.metaKey),
      isTrusted: e.isTrusted !== false,
    })
  }

  const onKeyUp = (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    const code = e.code || e.key
    const pending = pressedKeys.get(code)
    const tMono = now()
    if (pending) {
      pressedKeys.delete(code)
      const dwellMs = Math.max(0, Math.min(65535, Math.round(tMono - pending.downMono)))
      pushEvent({
        t: relTime(),
        type: EVENT_TYPE.KEY,
        ikiMs: pending.ikiMs,
        dwellMs,
        category: pending.category,
        shift: pending.shift,
        ctrl: pending.ctrl,
        alt: pending.alt,
        meta: pending.meta,
        isTrusted: pending.isTrusted && e.isTrusted !== false,
      })
    }
    else {
      // Synthetic keyup without prior keydown (0 ms dwell)
      pushEvent({
        t: relTime(),
        type: EVENT_TYPE.KEY,
        ikiMs: 0,
        dwellMs: 0,
        category: classifyKeyCategory(e),
        shift: Boolean(e.shiftKey),
        ctrl: Boolean(e.ctrlKey),
        alt: Boolean(e.altKey),
        meta: Boolean(e.metaKey),
        isTrusted: e.isTrusted !== false,
      })
    }
  }

  const onPaste = (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    let charLen
    try {
      charLen = e.clipboardData?.getData('text')?.length ?? 0
    }
    catch {
      charLen = 0
    }
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.PASTE,
      charLen,
      target: describeTarget(e.target),
      isTrusted: e.isTrusted !== false,
    })
  }

  const onCopy = (e) => {
    if (ignoreDevChrome && isInsideDevChrome(e.target)) return
    let charLen
    try {
      charLen = win?.getSelection?.()?.toString?.()?.length ?? 0
    }
    catch {
      charLen = 0
    }
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.COPY,
      charLen,
      isTrusted: e.isTrusted !== false,
    })
  }

  const onFocus = () => {
    pushEvent({ t: relTime(), type: EVENT_TYPE.FOCUS })
  }

  const onBlur = () => {
    pressedKeys.clear()
    pushEvent({ t: relTime(), type: EVENT_TYPE.BLUR })
  }

  const onVisibilityChange = () => {
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.VISIBILITY,
      visible: doc.visibilityState !== 'hidden',
    })
  }

  const onResize = () => {
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.RESIZE,
      w: Math.max(0, Math.round(win.innerWidth)),
      h: Math.max(0, Math.round(win.innerHeight)),
    })
    captureLayout()
  }

  function captureLayout() {
    if (!attached) return
    const elements = snapshotLayout(doc)
    if (elements.length === 0) return
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.LAYOUT,
      elements,
    })
  }

  function recordStep(stepPath, stepIndex = 0) {
    if (!attached) return
    pushEvent({
      t: relTime(),
      type: EVENT_TYPE.STEP,
      stepPath: String(stepPath),
      stepIndex: Math.max(0, Math.round(stepIndex)),
    })
  }

  doc.addEventListener('pointermove', onPointerMove, { passive: true, capture: true })
  doc.addEventListener('click', onClick, { passive: true, capture: true })
  doc.addEventListener('dblclick', onDblClick, { passive: true, capture: true })
  doc.addEventListener('contextmenu', onContextMenu, { passive: true, capture: true })
  doc.addEventListener('scroll', onScroll, { passive: true, capture: true })
  doc.addEventListener('keydown', onKeyDown, { passive: true, capture: true })
  doc.addEventListener('keyup', onKeyUp, { passive: true, capture: true })
  doc.addEventListener('paste', onPaste, { passive: true, capture: true })
  doc.addEventListener('copy', onCopy, { passive: true, capture: true })
  doc.addEventListener('visibilitychange', onVisibilityChange)
  win.addEventListener('focus', onFocus)
  win.addEventListener('blur', onBlur)
  win.addEventListener('resize', onResize, { passive: true })

  return {
    captureLayout,
    recordStep,

    /**
     * Drains buffered events into an encoded binary v1 chunk + aggregate counts.
     * Returns `null` when the buffer is empty.
     */
    drain() {
      if (buffer.length === 0) return null
      const events = buffer
      const tStartWallMs = chunkStartWall
      buffer = []
      chunkStartMono = now()
      chunkStartWall = wallNow()

      const viewportW = Math.max(0, Math.round(win.innerWidth))
      const viewportH = Math.max(0, Math.round(win.innerHeight))
      const bytes = encodeInteractionChunk({ tStartWallMs, viewportW, viewportH, events })
      const aggregates = computeChunkAggregates({ tStartWallMs, events })
      return { bytes, aggregates }
    },

    detach() {
      if (!attached) return
      attached = false
      pressedKeys.clear()
      doc.removeEventListener('pointermove', onPointerMove, { capture: true })
      doc.removeEventListener('click', onClick, { capture: true })
      doc.removeEventListener('dblclick', onDblClick, { capture: true })
      doc.removeEventListener('contextmenu', onContextMenu, { capture: true })
      doc.removeEventListener('scroll', onScroll, { capture: true })
      doc.removeEventListener('keydown', onKeyDown, { capture: true })
      doc.removeEventListener('keyup', onKeyUp, { capture: true })
      doc.removeEventListener('paste', onPaste, { capture: true })
      doc.removeEventListener('copy', onCopy, { capture: true })
      doc.removeEventListener('visibilitychange', onVisibilityChange)
      win.removeEventListener('focus', onFocus)
      win.removeEventListener('blur', onBlur)
      win.removeEventListener('resize', onResize)
    },

    get bufferedCount() {
      return buffer.length
    },

    get totalEvents() {
      return totalEvents
    },

    get isAttached() {
      return attached
    },
  }
}
