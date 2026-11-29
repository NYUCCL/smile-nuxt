/**
 * @fileoverview Unit tests for binary stream v1 codec, aggregate counters,
 * kinematic features, and transparent human-detection flags (#40).
 */
import { describe, it, expect } from 'vitest'
import {
  CODEC_VERSION,
  EVENT_TYPE,
  MAX_LAYOUT_ELEMENTS,
  encodeInteractionChunk,
  decodeInteractionChunk,
  computeChunkAggregates,
  isCenterClick,
  bytesToBase64,
  base64ToBytes,
} from '../../../src/runtime/core/telemetry/codec.js'
import {
  computeInteractionFeatures,
  computeSpeedFftRatio,
  evaluateHumanFlags,
} from '../../../src/runtime/core/telemetry/features.js'

describe('telemetry binary codec v1', () => {
  it('round-trips every event type, string table entries, and large sync gaps', () => {
    const tStartWallMs = 1730000000000
    const events = [
      { t: 0, type: EVENT_TYPE.POINTER_MOVE, x: 100, y: 200, pointerType: 'mouse', isTrusted: true },
      { t: 20, type: EVENT_TYPE.POINTER_MOVE, x: 120, y: 210, pointerType: 'touch', isTrusted: false },
      {
        t: 50,
        type: EVENT_TYPE.CLICK,
        x: 150,
        y: 250,
        relX: 128,
        relY: 127,
        targetW: 100,
        targetH: 40,
        target: 'button#next',
        button: 0,
        clickType: 'click',
        isTrusted: true,
      },
      {
        t: 80,
        type: EVENT_TYPE.CLICK,
        x: 150,
        y: 250,
        relX: 10,
        relY: 20,
        targetW: 100,
        targetH: 40,
        target: 'button#next', // reused string table entry
        button: 2,
        clickType: 'contextmenu',
        isTrusted: false,
      },
      { t: 100, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 420, deltaY: -120, target: '' },
      { t: 130, type: EVENT_TYPE.SCROLL, scrollX: 10, scrollY: 600, deltaY: 180, target: 'div#list' },
      { t: 200, type: EVENT_TYPE.KEY, ikiMs: 140, dwellMs: 65, category: 'char', shift: true, ctrl: false, alt: false, meta: false, isTrusted: true },
      { t: 250, type: EVENT_TYPE.KEY, ikiMs: 50, dwellMs: 0, category: 'enter', shift: false, ctrl: true, alt: true, meta: true, isTrusted: false },
      { t: 300, type: EVENT_TYPE.PASTE, charLen: 240, target: 'textarea#resp', isTrusted: true },
      { t: 350, type: EVENT_TYPE.COPY, charLen: 32, isTrusted: false },
      { t: 400, type: EVENT_TYPE.BLUR },
      { t: 450, type: EVENT_TYPE.VISIBILITY, visible: false },
      // Gap > 65535 ms forces a sync (type 11) record
      { t: 70450, type: EVENT_TYPE.VISIBILITY, visible: true },
      { t: 70500, type: EVENT_TYPE.FOCUS },
      { t: 70600, type: EVENT_TYPE.RESIZE, w: 1280, h: 720 },
      { t: 70700, type: EVENT_TYPE.STEP, stepPath: 'block1/trial3', stepIndex: 3 },
      {
        t: 70800,
        type: EVENT_TYPE.LAYOUT,
        elements: [
          { x: 10, y: 20, w: 120, h: 40, role: 'button', target: 'button#next' },
          { x: 50, y: 100, w: 300, h: 36, role: 'input', target: 'input[name=age]' },
        ],
      },
    ]

    const bytes = encodeInteractionChunk({ flags: 3, tStartWallMs, viewportW: 1440, viewportH: 900, events })
    const b64 = bytesToBase64(bytes)
    const roundTripped = base64ToBytes(b64)
    expect(roundTripped).toEqual(bytes)

    const decoded = decodeInteractionChunk(roundTripped)
    expect(decoded.version).toBe(CODEC_VERSION)
    expect(decoded.flags).toBe(3)
    expect(decoded.tStartWallMs).toBe(tStartWallMs)
    expect(decoded.viewportW).toBe(1440)
    expect(decoded.viewportH).toBe(900)
    expect(decoded.events).toHaveLength(events.length)

    // Verify specific decoded fields
    expect(decoded.events[0]).toMatchObject({ t: 0, name: 'pointermove', x: 100, y: 200, pointerType: 'mouse', isTrusted: true })
    expect(decoded.events[1]).toMatchObject({ t: 20, pointerType: 'touch', isTrusted: false })
    expect(decoded.events[2]).toMatchObject({ t: 50, target: 'button#next', relX: 128, relY: 127, clickType: 'click', isTrusted: true })
    expect(decoded.events[3]).toMatchObject({ t: 80, button: 2, clickType: 'contextmenu', isTrusted: false })
    expect(decoded.events[4]).toMatchObject({ t: 100, deltaY: -120, target: '' })
    expect(decoded.events[5]).toMatchObject({ t: 130, deltaY: 180, target: 'div#list' })
    expect(decoded.events[6]).toMatchObject({ t: 200, ikiMs: 140, dwellMs: 65, category: 'char', shift: true, isTrusted: true })
    expect(decoded.events[7]).toMatchObject({ t: 250, dwellMs: 0, category: 'enter', ctrl: true, alt: true, meta: true, isTrusted: false })
    expect(decoded.events[8]).toMatchObject({ t: 300, charLen: 240, target: 'textarea#resp', isTrusted: true })
    expect(decoded.events[9]).toMatchObject({ t: 350, charLen: 32, isTrusted: false })
    expect(decoded.events[10]).toMatchObject({ t: 400, name: 'blur' })
    expect(decoded.events[11]).toMatchObject({ t: 450, visible: false })
    expect(decoded.events[12]).toMatchObject({ t: 70450, visible: true })
    expect(decoded.events[13]).toMatchObject({ t: 70500, name: 'focus' })
    expect(decoded.events[14]).toMatchObject({ t: 70600, w: 1280, h: 720 })
    expect(decoded.events[15]).toMatchObject({ t: 70700, stepPath: 'block1/trial3', stepIndex: 3 })
    expect(decoded.events[16].elements).toEqual([
      { x: 10, y: 20, w: 120, h: 40, role: 'button', target: 'button#next' },
      { x: 50, y: 100, w: 300, h: 36, role: 'input', target: 'input[name=age]' },
    ])

    // Verify aggregate counts
    const agg = computeChunkAggregates(decoded)
    expect(agg).toEqual({
      eventCount: events.length,
      moveCount: 2,
      clickCount: 2,
      centerClickCount: 1,
      keyCount: 2,
      pasteCount: 1,
      copyCount: 1,
      untrustedCount: 4,
      blurCount: 1,
      hiddenMs: 70000,
      tStart: tStartWallMs,
      tEnd: tStartWallMs + 70800,
    })
  })

  it('caps layout wireframes at MAX_LAYOUT_ELEMENTS and handles trailing hidden time and validation errors', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ x: i, y: 0, w: 20, h: 20, role: 'button', target: `b${i}` }))
    const bytes = encodeInteractionChunk({
      tStartWallMs: 1000,
      viewportW: 800,
      viewportH: 600,
      events: [
        { t: 0, type: EVENT_TYPE.LAYOUT, elements: many },
        { t: 100, type: EVENT_TYPE.VISIBILITY, visible: false },
        { t: 600, type: EVENT_TYPE.BLUR },
      ],
    })
    const decoded = decodeInteractionChunk(bytes)
    expect(decoded.events[0].elements).toHaveLength(MAX_LAYOUT_ELEMENTS)
    expect(computeChunkAggregates(decoded).hiddenMs).toBe(500)

    expect(isCenterClick(null)).toBe(false)
    expect(isCenterClick({ relX: 128, relY: 128, targetW: 10, targetH: 40 })).toBe(false)
    expect(isCenterClick({ relX: 128, relY: 128, targetW: 20, targetH: 20 })).toBe(true)

    expect(() => decodeInteractionChunk(new Uint8Array(4))).toThrow('Invalid interaction stream')
    const badVer = bytes.slice()
    badVer[0] = 99
    expect(() => decodeInteractionChunk(badVer)).toThrow('Unsupported interaction stream version')

    const badType = new Uint8Array(bytes.length + 3)
    badType.set(bytes)
    badType[bytes.length + 2] = 99
    expect(() => decodeInteractionChunk(badType)).toThrow('Unknown interaction event type')

    expect(() => decodeInteractionChunk(bytes.slice(0, bytes.length - 5))).toThrow('Unexpected end')
  })
})

describe('kinematic features and human-detection flags', () => {
  it('computes pointer kinematics, click metrics, keystroke dynamics, scroll velocity, and flags', () => {
    // Build a realistic sequence of 16 pointer moves + clicks + keys + scrolls + paste + visibility
    const events = []
    for (let i = 0; i < 16; i += 1) {
      const t = i * 20
      const x = 100 + i * 15 + (i % 2 === 0 ? 0 : 4)
      const y = 200 + Math.round(Math.sin(i * 0.5) * 30)
      events.push({ t, type: EVENT_TYPE.POINTER_MOVE, x, y, pointerType: 'mouse', isTrusted: true })
    }
    // Add a pause segment (1 px drift over 200 ms = 5 px/s < 20 px/s)
    const last = events[events.length - 1]
    events.push({ t: 500, type: EVENT_TYPE.POINTER_MOVE, x: last.x + 1, y: last.y, pointerType: 'mouse', isTrusted: true })
    // Clicks (one center click, one off-center dblclick, one untrusted)
    events.push({ t: 600, type: EVENT_TYPE.CLICK, x: 340, y: 200, relX: 128, relY: 128, targetW: 80, targetH: 40, clickType: 'click', isTrusted: true })
    events.push({ t: 1100, type: EVENT_TYPE.CLICK, x: 340, y: 200, relX: 20, relY: 20, targetW: 80, targetH: 40, clickType: 'dblclick', isTrusted: false })
    // Keys
    for (let k = 0; k < 12; k += 1) {
      events.push({ t: 1500 + k * 100, type: EVENT_TYPE.KEY, ikiMs: 100, dwellMs: 0, category: 'char', isTrusted: true })
    }
    // Scrolls
    events.push({ t: 3000, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 100, deltaY: 100 })
    events.push({ t: 3200, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 250, deltaY: 150 })
    events.push({ t: 3400, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 350, deltaY: 100 })
    // Paste, copy, blur, focus, hidden
    events.push({ t: 3500, type: EVENT_TYPE.PASTE, charLen: 150, isTrusted: true })
    events.push({ t: 3600, type: EVENT_TYPE.COPY, charLen: 20, isTrusted: true })
    events.push({ t: 3700, type: EVENT_TYPE.BLUR })
    events.push({ t: 3800, type: EVENT_TYPE.VISIBILITY, visible: false })
    events.push({ t: 4800, type: EVENT_TYPE.VISIBILITY, visible: true })
    events.push({ t: 4900, type: EVENT_TYPE.FOCUS })

    const features = computeInteractionFeatures([{ tStartWallMs: 10_000, events }])
    expect(features.durationMs).toBe(4900)
    expect(features.pointer.moveCount).toBe(17)
    expect(features.pointer.speedMean).toBeGreaterThan(0)
    expect(features.pointer.accMean).toBeGreaterThan(0)
    expect(features.pointer.jerkMean).toBeGreaterThan(0)
    expect(features.pointer.turnRateMean).toBeGreaterThan(0)
    expect(features.pointer.speedFftRatio).toBeGreaterThan(0)
    expect(features.pointer.pauseRatio).toBeGreaterThan(0)
    expect(features.pointer.teleportClickCount).toBe(1) // second click had 0 moves since first

    expect(features.clicks.count).toBe(2)
    expect(features.clicks.centerClickCount).toBe(1)
    expect(features.clicks.centerClickRatio).toBe(0.5)
    expect(features.clicks.dblClickRate).toBe(0.5)
    expect(features.clicks.iciMean).toBe(500)

    expect(features.keys.count).toBe(12)
    expect(features.keys.zeroDwellRatio).toBe(1)
    expect(features.keys.ikiMean).toBe(100)
    expect(features.keys.categories.char).toBe(12)

    expect(features.scroll.count).toBe(3)
    expect(features.scroll.velocityMean).toBeGreaterThan(0)
    expect(features.scroll.isiMean).toBe(200)

    expect(features.clipboard).toEqual({ pasteCount: 1, pasteChars: 150, copyCount: 1, copyChars: 20 })
    expect(features.attention).toEqual({ focusCount: 1, blurCount: 1, hiddenMs: 1000, untrustedCount: 1 })
  })

  it('handles empty inputs and evaluates all human-detection flag conditions', () => {
    expect(computeSpeedFftRatio([1, 2, 3])).toBeNull()
    expect(computeSpeedFftRatio(Array.from({ length: 16 }, () => 5))).toBeNull()
    expect(computeInteractionFeatures([]).pointer.moveCount).toBe(0)
    expect(evaluateHumanFlags(null)).toEqual([])

    const flags = evaluateHumanFlags({
      untrustedCount: 2,
      webdriver: true,
      clickCount: 6,
      moveCount: 0,
      centerClickCount: 5,
      keyCount: 20,
      zeroDwellRatio: 0.75,
      dwellStd: 1.2,
      pasteCount: 4,
      pasteChars: 120,
      copyCount: 2,
      copyChars: 90,
      blurCount: 6,
      hiddenMs: 75_000,
    })
    expect(flags.map(f => f.code)).toEqual([
      'untrusted_events',
      'webdriver',
      'no_pointer_moves',
      'center_clicks',
      'zero_dwell_typing',
      'constant_typing_cadence',
      'heavy_paste',
      'copy_detected',
      'frequent_tab_away',
    ])
    expect(flags.find(f => f.code === 'heavy_paste').severity).toBe('high')
    expect(flags.find(f => f.code === 'copy_detected').severity).toBe('high')

    // Single small paste/copy flags at medium severity
    const singleClipboard = evaluateHumanFlags({ pasteCount: 1, pasteChars: 12, copyCount: 1, copyChars: 10 })
    expect(singleClipboard.map(f => [f.code, f.severity, f.detail])).toEqual([
      ['heavy_paste', 'medium', '1 paste event (12 chars)'],
      ['copy_detected', 'medium', '1 copy event (10 chars)'],
    ])

    // Clean human session triggers zero flags
    expect(evaluateHumanFlags({
      untrustedCount: 0,
      webdriver: false,
      clickCount: 20,
      moveCount: 800,
      centerClickCount: 1,
      keyCount: 50,
      zeroDwellRatio: 0,
      dwellStd: 22,
      pasteCount: 0,
      blurCount: 1,
      hiddenMs: 2000,
    })).toEqual([])

    // Exercise > 2s pointer gap reset, trailing hidden duration, and > 256-sample FFT subsampling
    const longSpeeds = Array.from({ length: 300 }, (_, i) => 100 + Math.sin((2 * Math.PI * i) / 300) * 50)
    expect(computeSpeedFftRatio(longSpeeds)).toBeGreaterThan(1)
    const gapFeatures = computeInteractionFeatures([{
      tStartWallMs: 5000,
      events: [
        { t: 0, type: EVENT_TYPE.POINTER_MOVE, x: 0, y: 0, pointerType: 'mouse', isTrusted: true },
        { t: 50, type: EVENT_TYPE.POINTER_MOVE, x: 50, y: 1, pointerType: 'mouse', isTrusted: false },
        { t: 100, type: EVENT_TYPE.POINTER_MOVE, x: 0, y: 2, pointerType: 'mouse', isTrusted: true },
        { t: 150, type: EVENT_TYPE.POINTER_MOVE, x: 50, y: -2, pointerType: 'mouse', isTrusted: true },
        { t: 200, type: EVENT_TYPE.POINTER_MOVE, x: 50, y: -2, pointerType: 'mouse', isTrusted: true },
        { t: 3500, type: EVENT_TYPE.POINTER_MOVE, x: 100, y: 50, pointerType: 'mouse', isTrusted: true },
        { t: 3510, type: EVENT_TYPE.CLICK, x: 10, y: 10, relX: 10, relY: 10, targetW: 50, targetH: 50, clickType: 'click', isTrusted: true },
        { t: 3510, type: EVENT_TYPE.CLICK, x: 10, y: 10, relX: 10, relY: 10, targetW: 50, targetH: 50, clickType: 'click', isTrusted: true },
        { t: 3520, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 10, deltaY: 10 },
        { t: 9520, type: EVENT_TYPE.SCROLL, scrollX: 0, scrollY: 20, deltaY: 10 },
        { t: 9530, type: EVENT_TYPE.KEY, ikiMs: 0, dwellMs: 25, category: 'char', isTrusted: false },
        { t: 9540, type: EVENT_TYPE.PASTE, charLen: 5, isTrusted: false },
        { t: 9550, type: EVENT_TYPE.COPY, charLen: 3, isTrusted: false },
        { t: 9600, type: EVENT_TYPE.VISIBILITY, visible: false },
        { t: 9610, type: EVENT_TYPE.VISIBILITY, visible: false },
        { t: 10100, type: EVENT_TYPE.FOCUS },
      ],
    }])
    expect(gapFeatures.attention.hiddenMs).toBe(500)
    expect(gapFeatures.attention.untrustedCount).toBe(4)
    expect(gapFeatures.clicks.iciCv).toBeNull()

    // Pure low-frequency cosine wave (highPower ~ 0 -> capped ratio 999), empty chunk, and flag singular/hidden-only branches
    const pureLow = Array.from({ length: 8 }, (_, i) => Math.cos((2 * Math.PI * i) / 8))
    expect(computeSpeedFftRatio(pureLow)).toBe(999)
    expect(computeInteractionFeatures([{ tStartWallMs: 0, events: [] }]).durationMs).toBe(0)
    expect(evaluateHumanFlags({ untrustedCount: 1, blurCount: 0, hiddenMs: 70_000 }).map(f => f.detail)).toEqual([
      '1 untrusted event',
      '70s hidden',
    ])
    expect(computeChunkAggregates({}).eventCount).toBe(0)
    const defaultsEncoded = decodeInteractionChunk(encodeInteractionChunk({
      events: [
        { t: 0, type: EVENT_TYPE.POINTER_MOVE, x: 1, y: 2, pointerType: 'unknown' },
        { t: 10, type: EVENT_TYPE.CLICK, x: 1, y: 2, relX: 0, relY: 0, targetW: 10, targetH: 10, clickType: 'unknown' },
        { t: 20, type: EVENT_TYPE.KEY, ikiMs: 0, dwellMs: 0, category: 'unknown' },
        { t: 30, type: EVENT_TYPE.LAYOUT, elements: [{ x: 0, y: 0, w: 10, h: 10, role: 'unknown', target: '' }] },
      ],
    }))
    expect(defaultsEncoded.events).toHaveLength(4)
  })
})
