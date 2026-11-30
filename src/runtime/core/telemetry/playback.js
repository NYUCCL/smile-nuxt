/**
 * @module telemetry/playback
 * @description Pure timeline annotation and viewport-scaling helpers for
 * rrweb DOM session replay (#40, #45). Extracts metadata from rrweb event
 * streams, aligns interaction telemetry markers (clicks, pastes, copies,
 * steps, blur/hidden bands) and console errors onto the replay timeline,
 * and computes aspect-preserving stage scale factors.
 *
 * Pure JS (no Vue or DOM APIs) so all logic can be unit-tested directly.
 */

import { EVENT_TYPE, isCenterClick } from './codec.js'
import { DOM_KEY_EVENT_TAG } from './dom-recorder.js'

const DEFAULT_VIEWPORT_W = 1280
const DEFAULT_VIEWPORT_H = 720
const RRWEB_META_TYPE = 4
const RRWEB_CUSTOM_TYPE = 5

const SPECIAL_KEY_LABELS = {
  ' ': 'Space',
  'Spacebar': 'Space',
  'Enter': '↵ Enter',
  'Escape': 'Esc',
  'Backspace': '⌫',
  'Delete': 'Del',
  'Tab': 'Tab',
  'ArrowUp': '↑',
  'ArrowDown': '↓',
  'ArrowLeft': '←',
  'ArrowRight': '→',
}

/**
 * Formats a recorded DOM keydown payload into a compact keycap label
 * (e.g. `R`, `Space`, `↵ Enter`, `Ctrl+C`).
 *
 * @param {{ key?: string, code?: string, ctrl?: boolean, alt?: boolean, meta?: boolean, shift?: boolean }} payload - Recorded key payload
 * @returns {string} Display label for a keycap badge
 */
export function formatKeyCapLabel(payload) {
  if (!payload || typeof payload !== 'object') return '?'
  const rawKey = typeof payload.key === 'string' ? payload.key : ''
  const rawCode = typeof payload.code === 'string' ? payload.code : ''

  let base
  if (rawKey in SPECIAL_KEY_LABELS) {
    base = SPECIAL_KEY_LABELS[rawKey]
  }
  else if (rawCode === 'Space') {
    base = 'Space'
  }
  else if (rawKey.length === 1) {
    base = /^[a-z]$/i.test(rawKey) ? rawKey.toUpperCase() : rawKey
  }
  else {
    base = rawKey || rawCode || '?'
  }

  const mods = []
  if (payload.ctrl) mods.push('Ctrl')
  if (payload.meta) mods.push('⌘')
  if (payload.alt) mods.push('Alt')
  if (payload.shift && rawKey.length !== 1) mods.push('Shift')

  return mods.length > 0 ? `${mods.join('+')}+${base}` : base
}

/**
 * Extracts recorded `smile:key` custom events from an rrweb event stream,
 * aligned to `tStartWallMs`.
 *
 * @param {Array<{ type: number, timestamp: number, data?: { tag?: string, payload?: Record<string, any> } }>} events - rrweb events
 * @param {number} [tStartWallMs] - Wall-clock start of the replay stream
 * @returns {Array<{ id: string, relMs: number, wallMs: number, label: string, key: string, code: string }>} Sorted key events
 */
export function extractDomKeyEvents(events, tStartWallMs = 0) {
  if (!Array.isArray(events) || events.length === 0) return []
  const base = Number(tStartWallMs) || 0
  /** @type {Array<{ id: string, relMs: number, wallMs: number, label: string, key: string, code: string }>} */
  const out = []
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (!ev || ev.type !== RRWEB_CUSTOM_TYPE || ev.data?.tag !== DOM_KEY_EVENT_TAG || !ev.data?.payload) continue
    const wallMs = Math.round(ev.timestamp)
    const relMs = Math.max(0, wallMs - base)
    out.push({
      id: `dom-key-${i}`,
      relMs,
      wallMs,
      label: formatKeyCapLabel(ev.data.payload),
      key: String(ev.data.payload.key || ''),
      code: String(ev.data.payload.code || ''),
    })
  }
  out.sort((a, b) => a.relMs - b.relMs)
  return out
}

/**
 * Returns the most recent DOM keypresses active at `playheadMs` within a
 * trailing display window, for rendering a floating keycap overlay.
 *
 * @param {Array<{ id: string, relMs: number, label: string }>} keyEvents - Sorted DOM key events
 * @param {number} playheadMs - Current replay playhead in ms
 * @param {number} [windowMs] - How long each keycap remains visible after press
 * @param {number} [maxKeys] - Maximum simultaneous keycaps to show
 * @returns {Array<{ id: string, relMs: number, label: string, ageMs: number, isLatest: boolean }>} Active keycaps
 */
export function getActiveDomKeys(keyEvents, playheadMs, windowMs = 900, maxKeys = 4) {
  if (!Array.isArray(keyEvents) || keyEvents.length === 0) return []
  const t = Number(playheadMs) || 0
  const recent = []
  for (let i = 0; i < keyEvents.length; i += 1) {
    const ev = keyEvents[i]
    if (ev.relMs > t) break
    const ageMs = t - ev.relMs
    if (ageMs <= windowMs) {
      recent.push({ ...ev, ageMs })
    }
  }
  const sliced = recent.length > maxKeys ? recent.slice(recent.length - maxKeys) : recent
  return sliced.map((item, idx) => ({
    ...item,
    isLatest: idx === sliced.length - 1,
  }))
}

/**
 * Formats a short readable description for a discrete interaction event.
 * @param {Record<string, any>} ev - Normalized timeline event
 * @returns {string} Short literal summary
 */
export function describePlaybackEvent(ev) {
  switch (ev.type) {
    case EVENT_TYPE.CLICK: {
      const verb = ev.clickType === 'dblclick' ? 'Double-click' : ev.clickType === 'contextmenu' ? 'Right-click' : 'Click'
      const target = ev.target ? ` on ${ev.target}` : ''
      const flags = []
      if (ev.isTrusted === false) flags.push('untrusted')
      if (isCenterClick(ev)) flags.push('center')
      const suffix = flags.length > 0 ? ` (${flags.join(', ')})` : ''
      return `${verb}${target} at (${ev.x}, ${ev.y})${suffix}`
    }
    case EVENT_TYPE.KEY: {
      const mods = []
      if (ev.ctrl) mods.push('Ctrl')
      if (ev.meta) mods.push('Meta')
      if (ev.alt) mods.push('Alt')
      if (ev.shift && ev.category !== 'char') mods.push('Shift')
      const prefix = mods.length > 0 ? `${mods.join('+')}+` : ''
      return `Key ${prefix}${ev.category} (dwell ${ev.dwellMs} ms${ev.isTrusted === false ? ', untrusted' : ''})`
    }
    case EVENT_TYPE.PASTE:
      return `Paste ${ev.charLen} ${ev.charLen === 1 ? 'char' : 'chars'}${ev.target ? ` into ${ev.target}` : ''}`
    case EVENT_TYPE.COPY:
      return `Copy ${ev.charLen} ${ev.charLen === 1 ? 'char' : 'chars'}`
    case EVENT_TYPE.FOCUS:
      return 'Window focused'
    case EVENT_TYPE.BLUR:
      return 'Window lost focus'
    case EVENT_TYPE.VISIBILITY:
      return ev.visible ? 'Tab visible' : 'Tab hidden'
    case EVENT_TYPE.RESIZE:
      return `Viewport resized to ${ev.w}×${ev.h}`
    case EVENT_TYPE.STEP:
      return `Step ${ev.stepPath || 'change'} (#${ev.stepIndex ?? 0})`
    default:
      return ev.name || 'Event'
  }
}

/**
 * Extracts start timestamp, total duration, and initial viewport dimensions
 * from an array of rrweb events.
 *
 * @param {Array<{ type: number, timestamp: number, data?: { width?: number, height?: number } }>} events - rrweb events
 * @returns {{ tStartWallMs: number, durationMs: number, viewport: { w: number, h: number } }} Extracted metadata
 */
export function extractDomMeta(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return {
      tStartWallMs: 0,
      durationMs: 0,
      viewport: { w: DEFAULT_VIEWPORT_W, h: DEFAULT_VIEWPORT_H },
    }
  }

  let tStart = Infinity
  let tEnd = -Infinity
  let viewport = { w: DEFAULT_VIEWPORT_W, h: DEFAULT_VIEWPORT_H }
  let foundViewport = false

  for (const ev of events) {
    if (ev.timestamp < tStart) tStart = ev.timestamp
    if (ev.timestamp > tEnd) tEnd = ev.timestamp
    if (!foundViewport && ev.type === RRWEB_META_TYPE && ev.data?.width > 0 && ev.data?.height > 0) {
      viewport = { w: Math.round(ev.data.width), h: Math.round(ev.data.height) }
      foundViewport = true
    }
  }

  const startMs = Math.round(tStart)
  const endMs = Math.round(tEnd)
  return {
    tStartWallMs: startMs,
    durationMs: Math.max(0, endMs - startMs),
    viewport,
  }
}

/**
 * Computes an aspect-preserving scale factor so a recorded viewport fits
 * cleanly inside a dashboard stage container without overflow.
 *
 * @param {number} containerW - Available container width in px
 * @param {number} containerH - Available container height in px
 * @param {number} viewportW - Recorded viewport width in px
 * @param {number} viewportH - Recorded viewport height in px
 * @returns {{ scale: number, scaledW: number, scaledH: number }} Scale and rendered pixel box
 */
export function computeStageScale(containerW, containerH, viewportW, viewportH) {
  const vw = viewportW > 0 ? viewportW : DEFAULT_VIEWPORT_W
  const vh = viewportH > 0 ? viewportH : DEFAULT_VIEWPORT_H
  const cw = containerW > 0 ? containerW : vw
  const ch = containerH > 0 ? containerH : vh
  const scale = Math.min(1, cw / vw, ch / vh)
  return {
    scale,
    scaledW: Math.max(1, Math.round(vw * scale)),
    scaledH: Math.max(1, Math.round(vh * scale)),
  }
}

/**
 * Builds scrubber markers, blur/hidden bands, and a clickable discrete event
 * feed from decoded interaction chunks and console log entries, aligned onto
 * a DOM replay window `[tStartWallMs, tStartWallMs + durationMs]`.
 *
 * @param {Array<Record<string, any>>} decodedChunks - Decoded interaction chunks for the visit
 * @param {object} [options] - Alignment options
 * @param {number} [options.tStartWallMs] - Wall-clock start of the DOM replay stream
 * @param {number} [options.durationMs] - Total duration of the DOM replay stream
 * @param {Array<{ time: number, type: string, message: string, route?: string }>} [options.consoleEntries] - Participant console logs
 * @param {string} [options.route] - Route name for filtering console logs
 * @param {Array<{ id: string, relMs: number, wallMs: number, label: string }>} [options.domKeyEvents] - Recorded DOM keypresses
 * @returns {{
 *   markers: Array<{ relMs: number, kind: string, label: string }>,
 *   inactiveBands: Array<{ startMs: number, endMs: number, kind: 'hidden' | 'blur' }>,
 *   feedEvents: Array<{ id: string, relMs: number, wallMs: number, kind: string, label: string, detail: string }>,
 * }} Aligned replay annotations
 */
export function buildReplayAnnotations(decodedChunks, options = {}) {
  const chunks = Array.isArray(decodedChunks)
    ? [...decodedChunks].filter(Boolean).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    : []

  const tStartWallMs = Number(options.tStartWallMs) || (chunks[0]?.tStartWallMs ?? 0)
  const durationMs = Math.max(0, Number(options.durationMs) || 0)
  const windowPad = 250

  /** @type {Array<Record<string, any>>} */
  const events = []
  for (const chunk of chunks) {
    const base = Number(chunk.tStartWallMs) || tStartWallMs
    for (const ev of chunk.events || []) {
      const wallMs = base + (Number(ev.t) || 0)
      if (durationMs > 0 && (wallMs < tStartWallMs - windowPad || wallMs > tStartWallMs + durationMs + windowPad)) {
        continue
      }
      const relMs = Math.max(0, Math.min(durationMs || Infinity, Math.round(wallMs - tStartWallMs)))
      events.push({ ...ev, wallMs, relMs })
    }
  }
  events.sort((a, b) => a.relMs - b.relMs)

  /** @type {Array<{ relMs: number, kind: string, label: string }>} */
  const markers = []
  /** @type {Array<{ startMs: number, endMs: number, kind: 'hidden' | 'blur' }>} */
  const inactiveBands = []
  /** @type {Array<{ id: string, relMs: number, wallMs: number, kind: string, label: string, detail: string }>} */
  const feedEvents = []

  let blurStart = null
  let hiddenStart = null

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]
    if (ev.type === EVENT_TYPE.CLICK) {
      const kind = ev.isTrusted === false ? 'untrusted' : 'click'
      const detail = describePlaybackEvent(ev)
      markers.push({ relMs: ev.relMs, kind, label: detail })
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind, label: ev.isTrusted === false ? 'Untrusted click' : 'Click', detail })
    }
    else if (ev.type === EVENT_TYPE.PASTE) {
      const detail = describePlaybackEvent(ev)
      markers.push({ relMs: ev.relMs, kind: 'paste', label: detail })
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'paste', label: 'Paste', detail })
    }
    else if (ev.type === EVENT_TYPE.COPY) {
      const detail = describePlaybackEvent(ev)
      markers.push({ relMs: ev.relMs, kind: 'copy', label: detail })
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'copy', label: 'Copy', detail })
    }
    else if (ev.type === EVENT_TYPE.STEP) {
      const detail = describePlaybackEvent(ev)
      markers.push({ relMs: ev.relMs, kind: 'step', label: detail })
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'step', label: 'Step', detail })
    }
    else if (ev.type === EVENT_TYPE.BLUR) {
      if (blurStart === null) blurStart = ev.relMs
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'blur', label: 'Blur', detail: describePlaybackEvent(ev) })
    }
    else if (ev.type === EVENT_TYPE.FOCUS) {
      if (blurStart !== null) {
        inactiveBands.push({ startMs: blurStart, endMs: Math.max(blurStart, ev.relMs), kind: 'blur' })
        blurStart = null
      }
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'focus', label: 'Focus', detail: describePlaybackEvent(ev) })
    }
    else if (ev.type === EVENT_TYPE.VISIBILITY) {
      if (!ev.visible) {
        if (hiddenStart === null) hiddenStart = ev.relMs
      }
      else if (hiddenStart !== null) {
        inactiveBands.push({ startMs: hiddenStart, endMs: Math.max(hiddenStart, ev.relMs), kind: 'hidden' })
        hiddenStart = null
      }
      feedEvents.push({
        id: `ev-${i}`,
        relMs: ev.relMs,
        wallMs: ev.wallMs,
        kind: ev.visible ? 'focus' : 'hidden',
        label: ev.visible ? 'Visible' : 'Hidden',
        detail: describePlaybackEvent(ev),
      })
    }
    else if (ev.type === EVENT_TYPE.RESIZE) {
      feedEvents.push({ id: `ev-${i}`, relMs: ev.relMs, wallMs: ev.wallMs, kind: 'resize', label: 'Resize', detail: describePlaybackEvent(ev) })
    }
    else if (ev.type === EVENT_TYPE.KEY) {
      const isUntrusted = ev.isTrusted === false
      const detail = describePlaybackEvent(ev)
      if (isUntrusted) {
        markers.push({ relMs: ev.relMs, kind: 'untrusted', label: detail })
      }
      if (isUntrusted || ev.category === 'enter' || ev.category === 'backspace') {
        feedEvents.push({
          id: `ev-${i}`,
          relMs: ev.relMs,
          wallMs: ev.wallMs,
          kind: isUntrusted ? 'untrusted' : 'key',
          label: isUntrusted ? 'Untrusted key' : 'Key',
          detail,
        })
      }
    }
  }

  const endCap = durationMs > 0 ? durationMs : (events.length > 0 ? events[events.length - 1].relMs : 0)
  if (blurStart !== null) {
    inactiveBands.push({ startMs: blurStart, endMs: Math.max(blurStart, endCap), kind: 'blur' })
  }
  if (hiddenStart !== null) {
    inactiveBands.push({ startMs: hiddenStart, endMs: Math.max(hiddenStart, endCap), kind: 'hidden' })
  }

  const consoleEntries = Array.isArray(options.consoleEntries) ? options.consoleEntries : []
  const visitRoute = options.route || null
  for (let i = 0; i < consoleEntries.length; i += 1) {
    const entry = consoleEntries[i]
    if (!entry || typeof entry.time !== 'number') continue
    if (entry.type !== 'error' && entry.type !== 'exception' && entry.type !== 'warn') continue
    if (visitRoute && entry.route && entry.route !== visitRoute) continue
    if (entry.time < tStartWallMs - windowPad || entry.time > tStartWallMs + endCap + windowPad) continue
    const relMs = Math.max(0, Math.min(endCap, Math.round(entry.time - tStartWallMs)))
    const kind = entry.type === 'warn' ? 'warn' : 'error'
    const label = `Console ${entry.type}: ${String(entry.message || '').slice(0, 140)}`
    markers.push({ relMs, kind, label })
    feedEvents.push({
      id: `log-${i}`,
      relMs,
      wallMs: entry.time,
      kind,
      label: entry.type === 'warn' ? 'Console warn' : 'Console error',
      detail: String(entry.message || '').slice(0, 200),
    })
  }

  const domKeyEvents = Array.isArray(options.domKeyEvents) ? options.domKeyEvents : []
  for (let i = 0; i < domKeyEvents.length; i += 1) {
    const kev = domKeyEvents[i]
    if (!kev || typeof kev.relMs !== 'number') continue
    const relMs = durationMs > 0 ? Math.max(0, Math.min(durationMs, kev.relMs)) : Math.max(0, kev.relMs)
    const detail = `Pressed ${kev.label}`
    markers.push({ relMs, kind: 'key', label: detail })
    feedEvents.push({
      id: kev.id || `dkey-${i}`,
      relMs,
      wallMs: kev.wallMs ?? (tStartWallMs + relMs),
      kind: 'key',
      label: 'Key',
      detail,
    })
  }

  markers.sort((a, b) => a.relMs - b.relMs)
  feedEvents.sort((a, b) => a.relMs - b.relMs)

  return { markers, inactiveBands, feedEvents }
}

/**
 * Finds the index of the latest feed event at or before `playheadMs`.
 *
 * @param {Array<{ relMs: number }>} feedEvents - Sorted discrete feed events
 * @param {number} playheadMs - Current playhead offset in ms
 * @returns {number} Active feed index, or -1 if playhead is before all events
 */
export function findActiveFeedIndex(feedEvents, playheadMs) {
  let idx = -1
  for (let i = 0; i < feedEvents.length; i += 1) {
    if (feedEvents[i].relMs > playheadMs) break
    idx = i
  }
  return idx
}
