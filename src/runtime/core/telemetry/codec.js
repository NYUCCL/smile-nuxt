/**
 * @module telemetry/codec
 * @description Binary stream v1 encoder/decoder and per-chunk aggregate counter
 * calculation for lightweight client interaction telemetry (#40).
 *
 * Pure Uint8Array / DataView implementation (no DOM, Vue, or Node-only APIs)
 * so both the browser client and the Nitro server share one exact format.
 *
 * Header layout:
 * - version: uint8 (= 1)
 * - flags: uint8
 * - tStartWallMs: float64 (big-endian)
 * - viewportW: uint16, viewportH: uint16
 * - stringTableCount: uint16
 * - stringTableCount × [byteLen: uint16, utf8 bytes]
 *
 * Event records (repeated until EOF):
 * - deltaMs: uint16 (from monotonic clock; type 11 sync emitted for gaps > 65535)
 * - type: uint8 (0..12)
 * - type-specific fixed/variable payload
 */

export const CODEC_VERSION = 1
export const MAX_LAYOUT_ELEMENTS = 64

export const EVENT_TYPE = {
  POINTER_MOVE: 0,
  CLICK: 1,
  SCROLL: 2,
  KEY: 3,
  PASTE: 4,
  COPY: 5,
  FOCUS: 6,
  BLUR: 7,
  VISIBILITY: 8,
  RESIZE: 9,
  STEP: 10,
  SYNC: 11,
  LAYOUT: 12,
}

export const POINTER_TYPE = {
  mouse: 0,
  touch: 1,
  pen: 2,
  other: 3,
}
const POINTER_TYPE_NAMES = ['mouse', 'touch', 'pen', 'other']

export const CLICK_TYPE = {
  click: 0,
  dblclick: 1,
  contextmenu: 2,
}
const CLICK_TYPE_NAMES = ['click', 'dblclick', 'contextmenu']

export const KEY_CATEGORY = {
  char: 0,
  backspace: 1,
  enter: 2,
  nav: 3,
  modifier: 4,
  other: 5,
}
const KEY_CATEGORY_NAMES = ['char', 'backspace', 'enter', 'nav', 'modifier', 'other']

export const LAYOUT_ROLE = {
  other: 0,
  button: 1,
  input: 2,
  link: 3,
  select: 4,
  textarea: 5,
  region: 6,
}
const LAYOUT_ROLE_NAMES = ['other', 'button', 'input', 'link', 'select', 'textarea', 'region']

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const clampU8 = n => Math.max(0, Math.min(255, Math.round(n)))
const clampU16 = n => Math.max(0, Math.min(65535, Math.round(n)))
const clampI16 = n => Math.max(-32768, Math.min(32767, Math.round(n)))
const clampU32 = n => Math.max(0, Math.min(0xFFFFFFFF, Math.round(n)))

class ByteWriter {
  constructor(initialCapacity = 1024) {
    this.buf = new Uint8Array(initialCapacity)
    this.view = new DataView(this.buf.buffer)
    this.pos = 0
  }

  ensure(extra) {
    const needed = this.pos + extra
    if (needed <= this.buf.length) return
    let nextLen = this.buf.length
    while (nextLen < needed) nextLen *= 2
    const next = new Uint8Array(nextLen)
    next.set(this.buf.subarray(0, this.pos))
    this.buf = next
    this.view = new DataView(next.buffer)
  }

  u8(v) {
    this.ensure(1)
    this.view.setUint8(this.pos, clampU8(v))
    this.pos += 1
  }

  u16(v) {
    this.ensure(2)
    this.view.setUint16(this.pos, clampU16(v), false)
    this.pos += 2
  }

  i16(v) {
    this.ensure(2)
    this.view.setInt16(this.pos, clampI16(v), false)
    this.pos += 2
  }

  u32(v) {
    this.ensure(4)
    this.view.setUint32(this.pos, clampU32(v), false)
    this.pos += 4
  }

  f64(v) {
    this.ensure(8)
    this.view.setFloat64(this.pos, v, false)
    this.pos += 8
  }

  bytes(arr) {
    this.ensure(arr.length)
    this.buf.set(arr, this.pos)
    this.pos += arr.length
  }

  finish() {
    return this.buf.slice(0, this.pos)
  }
}

class ByteReader {
  /** @param {Uint8Array} bytes */
  constructor(bytes) {
    this.buf = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.pos = 0
  }

  remaining() {
    return this.buf.length - this.pos
  }

  require(n) {
    if (this.pos + n > this.buf.length) {
      throw new Error('Unexpected end of interaction stream')
    }
  }

  u8() {
    this.require(1)
    const v = this.view.getUint8(this.pos)
    this.pos += 1
    return v
  }

  u16() {
    this.require(2)
    const v = this.view.getUint16(this.pos, false)
    this.pos += 2
    return v
  }

  i16() {
    this.require(2)
    const v = this.view.getInt16(this.pos, false)
    this.pos += 2
    return v
  }

  u32() {
    this.require(4)
    const v = this.view.getUint32(this.pos, false)
    this.pos += 4
    return v
  }

  f64() {
    this.require(8)
    const v = this.view.getFloat64(this.pos, false)
    this.pos += 8
    return v
  }

  slice(n) {
    this.require(n)
    const out = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    return out
  }
}

/**
 * Encodes an interaction chunk into binary stream v1.
 *
 * Events carry monotonic `t` (ms since chunk start, non-negative). Gaps larger
 * than 65,535 ms automatically emit a `sync` (type 11) record before the event.
 *
 * @param {object} chunk - Chunk header and events
 * @param {number} [chunk.flags] - Optional uint8 header flags
 * @param {number} chunk.tStartWallMs - Wall-clock anchor (ms since epoch)
 * @param {number} chunk.viewportW - Initial viewport width
 * @param {number} chunk.viewportH - Initial viewport height
 * @param {Array<Record<string, any>>} chunk.events - Ordered events with `t` and `type`
 * @returns {Uint8Array} Encoded binary stream
 */
export function encodeInteractionChunk(chunk) {
  const {
    flags = 0,
    tStartWallMs = Date.now(),
    viewportW = 0,
    viewportH = 0,
    events = [],
  } = chunk || {}

  // Build string table (index 0 = empty / window)
  /** @type {string[]} */
  const strings = ['']
  const strMap = new Map([['', 0]])
  const intern = (str) => {
    const s = typeof str === 'string' ? str.slice(0, 128) : ''
    if (!s) return 0
    const existing = strMap.get(s)
    if (existing !== undefined) return existing
    const idx = strings.length
    strings.push(s)
    strMap.set(s, idx)
    return idx
  }

  // First pass: encode event bodies while interning strings
  const body = new ByteWriter(Math.max(256, events.length * 12))
  let prevT = 0

  for (const ev of events) {
    const t = Math.max(prevT, Math.round(ev.t || 0))
    let delta = t - prevT
    if (delta > 65535) {
      // Emit sync record to advance clock by arbitrary u32 gap
      body.u16(0)
      body.u8(EVENT_TYPE.SYNC)
      body.u32(delta)
      delta = 0
    }
    prevT = t

    const type = ev.type
    body.u16(delta)
    body.u8(type)

    switch (type) {
      case EVENT_TYPE.POINTER_MOVE: {
        const pt = POINTER_TYPE[ev.pointerType] ?? POINTER_TYPE.mouse
        const trusted = ev.isTrusted === false ? 0 : 1
        body.u16(ev.x)
        body.u16(ev.y)
        body.u8((pt & 0x03) | (trusted << 2))
        break
      }
      case EVENT_TYPE.CLICK: {
        const btn = Math.max(0, Math.min(7, ev.button || 0))
        const ct = CLICK_TYPE[ev.clickType] ?? CLICK_TYPE.click
        const trusted = ev.isTrusted === false ? 0 : 1
        body.u16(ev.x)
        body.u16(ev.y)
        body.u8(ev.relX)
        body.u8(ev.relY)
        body.u16(ev.targetW)
        body.u16(ev.targetH)
        body.u16(intern(ev.target))
        body.u8((btn & 0x07) | ((ct & 0x03) << 3) | (trusted << 5))
        break
      }
      case EVENT_TYPE.SCROLL: {
        body.u16(ev.scrollX)
        body.u16(ev.scrollY)
        body.i16(ev.deltaY)
        body.u16(intern(ev.target))
        break
      }
      case EVENT_TYPE.KEY: {
        const cat = KEY_CATEGORY[ev.category] ?? KEY_CATEGORY.other
        const mods = (ev.shift ? 1 : 0)
          | (ev.ctrl ? 2 : 0)
          | (ev.alt ? 4 : 0)
          | (ev.meta ? 8 : 0)
          | (ev.isTrusted === false ? 0 : 16)
        body.u16(ev.ikiMs)
        body.u16(ev.dwellMs)
        body.u8(cat)
        body.u8(mods)
        break
      }
      case EVENT_TYPE.PASTE: {
        body.u16(ev.charLen)
        body.u16(intern(ev.target))
        body.u8(ev.isTrusted === false ? 0 : 1)
        break
      }
      case EVENT_TYPE.COPY: {
        body.u16(ev.charLen)
        body.u8(ev.isTrusted === false ? 0 : 1)
        break
      }
      case EVENT_TYPE.FOCUS:
      case EVENT_TYPE.BLUR:
        break
      case EVENT_TYPE.VISIBILITY: {
        body.u8(ev.visible ? 1 : 0)
        break
      }
      case EVENT_TYPE.RESIZE: {
        body.u16(ev.w)
        body.u16(ev.h)
        break
      }
      case EVENT_TYPE.STEP: {
        body.u16(intern(ev.stepPath))
        body.u16(ev.stepIndex)
        break
      }
      case EVENT_TYPE.LAYOUT: {
        const items = ev.elements.slice(0, MAX_LAYOUT_ELEMENTS)
        body.u8(items.length)
        for (const el of items) {
          const role = LAYOUT_ROLE[el.role] ?? LAYOUT_ROLE.other
          body.u16(el.x)
          body.u16(el.y)
          body.u16(el.w)
          body.u16(el.h)
          body.u8(role)
          body.u16(intern(el.target))
        }
        break
      }
    }
  }

  // Write header + string table + event body
  const out = new ByteWriter(64 + strings.length * 16 + body.pos)
  out.u8(CODEC_VERSION)
  out.u8(flags)
  out.f64(tStartWallMs)
  out.u16(viewportW)
  out.u16(viewportH)
  out.u16(strings.length)
  for (const s of strings) {
    const utf8 = encoder.encode(s)
    out.u16(utf8.length)
    out.bytes(utf8)
  }
  out.bytes(body.finish())
  return out.finish()
}

/**
 * Decodes a binary stream v1 Uint8Array back into structured header + events.
 * Throws on invalid version, unknown event types, or truncated payload.
 *
 * @param {Uint8Array} bytes - Binary stream v1 bytes
 * @returns {{
 *   version: number,
 *   flags: number,
 *   tStartWallMs: number,
 *   viewportW: number,
 *   viewportH: number,
 *   strings: string[],
 *   events: Array<Record<string, any>>,
 * }} Decoded interaction chunk
 */
export function decodeInteractionChunk(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) {
    throw new Error('Invalid interaction stream buffer')
  }
  const r = new ByteReader(bytes)
  const version = r.u8()
  if (version !== CODEC_VERSION) {
    throw new Error(`Unsupported interaction stream version: ${version}`)
  }
  const flags = r.u8()
  const tStartWallMs = r.f64()
  const viewportW = r.u16()
  const viewportH = r.u16()
  const stringCount = r.u16()

  /** @type {string[]} */
  const strings = []
  for (let i = 0; i < stringCount; i += 1) {
    const len = r.u16()
    strings.push(decoder.decode(r.slice(len)))
  }
  const strAt = idx => strings[idx] ?? ''

  /** @type {Array<Record<string, any>>} */
  const events = []
  let t = 0

  while (r.remaining() > 0) {
    const delta = r.u16()
    const type = r.u8()
    t += delta

    switch (type) {
      case EVENT_TYPE.POINTER_MOVE: {
        const x = r.u16()
        const y = r.u16()
        const meta = r.u8()
        events.push({
          t,
          type,
          name: 'pointermove',
          x,
          y,
          pointerType: POINTER_TYPE_NAMES[meta & 0x03] ?? 'other',
          isTrusted: Boolean((meta >> 2) & 1),
        })
        break
      }
      case EVENT_TYPE.CLICK: {
        const x = r.u16()
        const y = r.u16()
        const relX = r.u8()
        const relY = r.u8()
        const targetW = r.u16()
        const targetH = r.u16()
        const targetIdx = r.u16()
        const meta = r.u8()
        events.push({
          t,
          type,
          name: 'click',
          x,
          y,
          relX,
          relY,
          targetW,
          targetH,
          target: strAt(targetIdx),
          button: meta & 0x07,
          clickType: CLICK_TYPE_NAMES[(meta >> 3) & 0x03] ?? 'click',
          isTrusted: Boolean((meta >> 5) & 1),
        })
        break
      }
      case EVENT_TYPE.SCROLL: {
        const scrollX = r.u16()
        const scrollY = r.u16()
        const deltaY = r.i16()
        const targetIdx = r.u16()
        events.push({
          t,
          type,
          name: 'scroll',
          scrollX,
          scrollY,
          deltaY,
          target: strAt(targetIdx),
        })
        break
      }
      case EVENT_TYPE.KEY: {
        const ikiMs = r.u16()
        const dwellMs = r.u16()
        const cat = r.u8()
        const mods = r.u8()
        events.push({
          t,
          type,
          name: 'key',
          ikiMs,
          dwellMs,
          category: KEY_CATEGORY_NAMES[cat] ?? 'other',
          shift: Boolean(mods & 1),
          ctrl: Boolean(mods & 2),
          alt: Boolean(mods & 4),
          meta: Boolean(mods & 8),
          isTrusted: Boolean(mods & 16),
        })
        break
      }
      case EVENT_TYPE.PASTE: {
        const charLen = r.u16()
        const targetIdx = r.u16()
        const meta = r.u8()
        events.push({
          t,
          type,
          name: 'paste',
          charLen,
          target: strAt(targetIdx),
          isTrusted: Boolean(meta & 1),
        })
        break
      }
      case EVENT_TYPE.COPY: {
        const charLen = r.u16()
        const meta = r.u8()
        events.push({
          t,
          type,
          name: 'copy',
          charLen,
          isTrusted: Boolean(meta & 1),
        })
        break
      }
      case EVENT_TYPE.FOCUS: {
        events.push({ t, type, name: 'focus' })
        break
      }
      case EVENT_TYPE.BLUR: {
        events.push({ t, type, name: 'blur' })
        break
      }
      case EVENT_TYPE.VISIBILITY: {
        const state = r.u8()
        events.push({ t, type, name: 'visibility', visible: state === 1 })
        break
      }
      case EVENT_TYPE.RESIZE: {
        const w = r.u16()
        const h = r.u16()
        events.push({ t, type, name: 'resize', w, h })
        break
      }
      case EVENT_TYPE.STEP: {
        const stepPathIdx = r.u16()
        const stepIndex = r.u16()
        events.push({ t, type, name: 'step', stepPath: strAt(stepPathIdx), stepIndex })
        break
      }
      case EVENT_TYPE.SYNC: {
        const gap = r.u32()
        t += gap
        break
      }
      case EVENT_TYPE.LAYOUT: {
        const count = r.u8()
        const elements = []
        for (let i = 0; i < count; i += 1) {
          const x = r.u16()
          const y = r.u16()
          const w = r.u16()
          const h = r.u16()
          const role = r.u8()
          const targetIdx = r.u16()
          elements.push({
            x,
            y,
            w,
            h,
            role: LAYOUT_ROLE_NAMES[role] ?? 'other',
            target: strAt(targetIdx),
          })
        }
        events.push({ t, type, name: 'layout', elements })
        break
      }
      default:
        throw new Error(`Unknown interaction event type: ${type}`)
    }
  }

  return { version, flags, tStartWallMs, viewportW, viewportH, strings, events }
}

/**
 * Whether a click falls within the central 2% of a target element that is at
 * least 16x16 CSS pixels.
 * @param {{ relX?: number, relY?: number, targetW?: number, targetH?: number }} ev - Click event
 * @returns {boolean} True when click hit the exact geometric center window
 */
export function isCenterClick(ev) {
  if (!ev || ev.targetW < 16 || ev.targetH < 16) return false
  const rx = ev.relX / 255
  const ry = ev.relY / 255
  return Math.abs(rx - 0.5) <= 0.02 && Math.abs(ry - 0.5) <= 0.02
}

/**
 * Computes the 8 additive per-chunk aggregate counters stored alongside the
 * binary stream in `interaction_chunks`, plus `eventCount`, `tStart`, `tEnd`.
 *
 * @param {{ tStartWallMs?: number, events?: Array<Record<string, any>> }} decoded - Decoded chunk
 * @returns {{
 *   eventCount: number,
 *   moveCount: number,
 *   clickCount: number,
 *   centerClickCount: number,
 *   keyCount: number,
 *   pasteCount: number,
 *   copyCount: number,
 *   untrustedCount: number,
 *   blurCount: number,
 *   hiddenMs: number,
 *   tStart: number,
 *   tEnd: number,
 * }} Additive chunk summary
 */
export function computeChunkAggregates(decoded) {
  const events = Array.isArray(decoded?.events) ? decoded.events : []
  const tStart = Math.round(Number(decoded?.tStartWallMs) || 0)
  let maxT = 0
  let moveCount = 0
  let clickCount = 0
  let centerClickCount = 0
  let keyCount = 0
  let pasteCount = 0
  let copyCount = 0
  let untrustedCount = 0
  let blurCount = 0
  let hiddenMs = 0
  /** @type {number | null} */
  let hiddenSince = null

  for (const ev of events) {
    const t = Math.max(0, Math.round(Number(ev.t) || 0))
    if (t > maxT) maxT = t

    switch (ev.type) {
      case EVENT_TYPE.POINTER_MOVE:
        moveCount += 1
        if (ev.isTrusted === false) untrustedCount += 1
        break
      case EVENT_TYPE.CLICK:
        clickCount += 1
        if (isCenterClick(ev)) centerClickCount += 1
        if (ev.isTrusted === false) untrustedCount += 1
        break
      case EVENT_TYPE.KEY:
        keyCount += 1
        if (ev.isTrusted === false) untrustedCount += 1
        break
      case EVENT_TYPE.PASTE:
        pasteCount += 1
        if (ev.isTrusted === false) untrustedCount += 1
        break
      case EVENT_TYPE.COPY:
        copyCount += 1
        if (ev.isTrusted === false) untrustedCount += 1
        break
      case EVENT_TYPE.BLUR:
        blurCount += 1
        break
      case EVENT_TYPE.VISIBILITY:
        if (!ev.visible) {
          if (hiddenSince === null) hiddenSince = t
        }
        else if (hiddenSince !== null) {
          hiddenMs += Math.max(0, t - hiddenSince)
          hiddenSince = null
        }
        break
    }
  }

  if (hiddenSince !== null && maxT > hiddenSince) {
    hiddenMs += maxT - hiddenSince
  }

  return {
    eventCount: events.length,
    moveCount,
    clickCount,
    centerClickCount,
    keyCount,
    pasteCount,
    copyCount,
    untrustedCount,
    blurCount,
    hiddenMs,
    tStart,
    tEnd: tStart + maxT,
  }
}

/**
 * Encodes a Uint8Array to base64 (works in browser and Node 18+).
 * @param {Uint8Array} bytes - Input bytes
 * @returns {string} Base64 string
 */
export function bytesToBase64(bytes) {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

/**
 * Decodes a base64 string to Uint8Array (works in browser and Node 18+).
 * @param {string} str - Base64 string
 * @returns {Uint8Array} Decoded bytes
 */
export function base64ToBytes(str) {
  const binary = atob(str)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}
