/**
 * @fileoverview Unit tests for DOM replay metadata, stage scaling, and
 * synchronized interaction/console annotations (#40, #45).
 */
import { describe, it, expect } from 'vitest'
import { EVENT_TYPE } from '../../../src/runtime/core/telemetry/codec.js'
import {
  buildReplayAnnotations,
  computeStageScale,
  describePlaybackEvent,
  extractDomKeyEvents,
  extractDomMeta,
  findActiveFeedIndex,
  formatKeyCapLabel,
  getActiveDomKeys,
} from '../../../src/runtime/core/telemetry/playback.js'

function makeSampleChunks() {
  const t0 = 1730000000000
  return [
    {
      seq: 1,
      tStartWallMs: t0 + 3000,
      events: [
        { t: 0, type: EVENT_TYPE.RESIZE, w: 1024, h: 768 },
        {
          t: 200,
          type: EVENT_TYPE.CLICK,
          x: 300,
          y: 300,
          relX: 12,
          relY: 20,
          targetW: 80,
          targetH: 30,
          target: 'button#done',
          clickType: 'dblclick',
          isTrusted: false,
        },
        { t: 9000, type: EVENT_TYPE.CLICK, x: 1, y: 1, relX: 0, relY: 0, targetW: 0, targetH: 0, target: '', clickType: 'click', isTrusted: true },
      ],
    },
    {
      seq: 0,
      tStartWallMs: t0,
      events: [
        {
          t: 300,
          type: EVENT_TYPE.CLICK,
          x: 160,
          y: 218,
          relX: 128,
          relY: 128,
          targetW: 120,
          targetH: 36,
          target: 'button#next',
          clickType: 'click',
          isTrusted: true,
        },
        { t: 450, type: EVENT_TYPE.KEY, category: 'char', dwellMs: 80, ikiMs: 120, shift: false, ctrl: false, alt: false, meta: false, isTrusted: true },
        { t: 500, type: EVENT_TYPE.KEY, category: 'enter', dwellMs: 0, ikiMs: 50, shift: false, ctrl: true, alt: false, meta: false, isTrusted: false },
        { t: 600, type: EVENT_TYPE.PASTE, charLen: 42, target: 'input[name=age]', isTrusted: true },
        { t: 700, type: EVENT_TYPE.COPY, charLen: 15, isTrusted: true },
        { t: 800, type: EVENT_TYPE.STEP, stepPath: 'block1/trial2', stepIndex: 2 },
        { t: 900, type: EVENT_TYPE.BLUR },
        { t: 1200, type: EVENT_TYPE.VISIBILITY, visible: false },
        { t: 1800, type: EVENT_TYPE.VISIBILITY, visible: true },
        { t: 2000, type: EVENT_TYPE.FOCUS },
      ],
    },
  ]
}

describe('telemetry DOM replay helpers', () => {
  it('extracts start time, duration, and viewport metadata from rrweb events', () => {
    expect(extractDomMeta([])).toEqual({
      tStartWallMs: 0,
      durationMs: 0,
      viewport: { w: 1280, h: 720 },
    })

    const meta = extractDomMeta([
      { type: 4, timestamp: 1730000000000, data: { width: 1440, height: 900 } },
      { type: 2, timestamp: 1730000000050, data: {} },
      { type: 3, timestamp: 1730000004500, data: {} },
    ])
    expect(meta).toEqual({
      tStartWallMs: 1730000000000,
      durationMs: 4500,
      viewport: { w: 1440, h: 900 },
    })
  })

  it('computes aspect-preserving stage scale factors clamped at 1', () => {
    expect(computeStageScale(720, 450, 1440, 900)).toEqual({ scale: 0.5, scaledW: 720, scaledH: 450 })
    expect(computeStageScale(2000, 1200, 800, 600)).toEqual({ scale: 1, scaledW: 800, scaledH: 600 })
    expect(computeStageScale(0, 0, 0, 0)).toEqual({ scale: 1, scaledW: 1280, scaledH: 720 })
  })

  it('builds aligned scrubber markers, inactive bands, and feed events from chunks and console logs', () => {
    const t0 = 1730000000000
    const res = buildReplayAnnotations(makeSampleChunks(), {
      tStartWallMs: t0,
      durationMs: 4000,
      route: 'survey',
      consoleEntries: [
        null,
        { time: t0 - 5000, type: 'error', message: 'Before visit', route: 'survey' },
        { time: t0 + 650, type: 'error', message: 'TypeError: boom', route: 'survey' },
        { time: t0 + 750, type: 'warn', message: 'Slow frame', route: 'survey' },
        { time: t0 + 750, type: 'log', message: 'Ignored info log', route: 'survey' },
        { time: t0 + 750, type: 'error', message: 'Other route', route: 'other' },
      ],
    })

    expect(res.inactiveBands).toEqual([
      { startMs: 1200, endMs: 1800, kind: 'hidden' },
      { startMs: 900, endMs: 2000, kind: 'blur' },
    ])

    const kinds = res.markers.map(m => m.kind)
    expect(kinds).toContain('click')
    expect(kinds).toContain('untrusted')
    expect(kinds).toContain('paste')
    expect(kinds).toContain('copy')
    expect(kinds).toContain('step')
    expect(kinds).toContain('error')
    expect(kinds).toContain('warn')
    expect(res.feedEvents.some(f => f.detail.includes('Other route'))).toBe(false)
    expect(res.feedEvents.some(f => f.detail.includes('Before visit'))).toBe(false)
    expect(res.feedEvents.some(f => f.detail.includes('TypeError: boom'))).toBe(true)

    expect(findActiveFeedIndex(res.feedEvents, 0)).toBe(-1)
    expect(findActiveFeedIndex(res.feedEvents, 650)).toBeGreaterThanOrEqual(0)
    expect(findActiveFeedIndex(res.feedEvents, 99999)).toBe(res.feedEvents.length - 1)
  })

  it('closes unclosed blur and hidden bands cleanly and handles empty input', () => {
    expect(buildReplayAnnotations(null)).toEqual({ markers: [], inactiveBands: [], feedEvents: [] })

    const res = buildReplayAnnotations([
      {
        seq: 0,
        tStartWallMs: 1000,
        events: [
          { t: 100, type: EVENT_TYPE.BLUR },
          { t: 200, type: EVENT_TYPE.VISIBILITY, visible: false },
          { t: 900, type: EVENT_TYPE.KEY, category: 'backspace', dwellMs: 30, isTrusted: true },
        ],
      },
    ])
    expect(res.inactiveBands).toEqual([
      { startMs: 100, endMs: 900, kind: 'blur' },
      { startMs: 200, endMs: 900, kind: 'hidden' },
    ])
  })

  it('describes all interaction event types cleanly', () => {
    expect(describePlaybackEvent({ type: EVENT_TYPE.CLICK, clickType: 'contextmenu', target: 'div#a', x: 1, y: 2, isTrusted: false, relX: 0, relY: 0, targetW: 0, targetH: 0 }))
      .toContain('Right-click on div#a at (1, 2) (untrusted)')
    expect(describePlaybackEvent({ type: EVENT_TYPE.KEY, category: 'backspace', dwellMs: 40, shift: true, ctrl: true, alt: true, meta: true, isTrusted: true }))
      .toContain('Ctrl+Meta+Alt+Shift+backspace')
    expect(describePlaybackEvent({ type: EVENT_TYPE.PASTE, charLen: 1, target: '' })).toBe('Paste 1 char')
    expect(describePlaybackEvent({ type: EVENT_TYPE.COPY, charLen: 5 })).toBe('Copy 5 chars')
    expect(describePlaybackEvent({ type: EVENT_TYPE.FOCUS })).toBe('Window focused')
    expect(describePlaybackEvent({ type: EVENT_TYPE.BLUR })).toBe('Window lost focus')
    expect(describePlaybackEvent({ type: EVENT_TYPE.VISIBILITY, visible: true })).toBe('Tab visible')
    expect(describePlaybackEvent({ type: EVENT_TYPE.RESIZE, w: 640, h: 480 })).toBe('Viewport resized to 640×480')
    expect(describePlaybackEvent({ type: EVENT_TYPE.STEP, stepPath: 'p1', stepIndex: 1 })).toBe('Step p1 (#1)')
    expect(describePlaybackEvent({ type: EVENT_TYPE.STEP, stepPath: '', stepIndex: 0 })).toBe('Step change (#0)')
    expect(describePlaybackEvent({ type: 99, name: 'custom' })).toBe('custom')
    expect(describePlaybackEvent({ type: 99 })).toBe('Event')
  })

  it('formats keycap labels, extracts DOM key events, computes active overlay keys, and annotates timeline', () => {
    expect(formatKeyCapLabel(null)).toBe('?')
    expect(formatKeyCapLabel({ key: 'r', code: 'KeyR' })).toBe('R')
    expect(formatKeyCapLabel({ key: ' ', code: 'Space' })).toBe('Space')
    expect(formatKeyCapLabel({ key: '', code: 'Space' })).toBe('Space')
    expect(formatKeyCapLabel({ key: '1', code: 'Digit1' })).toBe('1')
    expect(formatKeyCapLabel({ key: 'Enter', code: 'Enter' })).toBe('↵ Enter')
    expect(formatKeyCapLabel({ key: 'ArrowLeft', code: 'ArrowLeft', shift: true })).toBe('Shift+←')
    expect(formatKeyCapLabel({ key: 'c', code: 'KeyC', ctrl: true, meta: true, alt: true })).toBe('Ctrl+⌘+Alt+C')
    expect(formatKeyCapLabel({ key: 'F1', code: 'F1' })).toBe('F1')
    expect(formatKeyCapLabel({ key: '', code: '' })).toBe('?')

    expect(extractDomKeyEvents([])).toEqual([])
    const t0 = 1730000000000
    const keys = extractDomKeyEvents([
      { type: 4, timestamp: t0, data: { width: 800, height: 600 } },
      { type: 5, timestamp: t0 + 900, data: { tag: 'other', payload: { key: 'z' } } },
      { type: 5, timestamp: t0 + 800, data: { tag: 'smile:key', payload: { key: 'g', code: 'KeyG' } } },
      { type: 5, timestamp: t0 + 200, data: { tag: 'smile:key', payload: { key: 'r', code: 'KeyR' } } },
      { type: 5, timestamp: t0 + 400, data: { tag: 'smile:key', payload: { key: 'b', code: 'KeyB' } } },
      { type: 5, timestamp: t0 + 600, data: { tag: 'smile:key', payload: { key: ' ', code: 'Space' } } },
    ], t0)
    expect(keys.map(k => [k.relMs, k.label])).toEqual([
      [200, 'R'],
      [400, 'B'],
      [600, 'Space'],
      [800, 'G'],
    ])

    expect(getActiveDomKeys([], 500)).toEqual([])
    expect(getActiveDomKeys(keys, 100)).toEqual([])
    // At t=850 with window 900 and maxKeys 3, returns last 3 active keys with newest flagged
    const active = getActiveDomKeys(keys, 850, 900, 3)
    expect(active.map(k => [k.label, k.isLatest])).toEqual([
      ['B', false],
      ['Space', false],
      ['G', true],
    ])
    // After window elapses, overlay clears
    expect(getActiveDomKeys(keys, 2500, 900)).toEqual([])

    const ann = buildReplayAnnotations([], {
      tStartWallMs: t0,
      durationMs: 2000,
      domKeyEvents: [null, ...keys],
    })
    expect(ann.markers.filter(m => m.kind === 'key')).toHaveLength(4)
    expect(ann.feedEvents.map(f => f.detail)).toEqual([
      'Pressed R',
      'Pressed B',
      'Pressed Space',
      'Pressed G',
    ])

    // Also covers durationMs=0 and fallback id/wallMs for minimal domKeyEvents
    const minimalAnn = buildReplayAnnotations([], {
      tStartWallMs: t0,
      domKeyEvents: [{ relMs: 150, label: 'Space' }],
    })
    expect(minimalAnn.feedEvents).toEqual([
      { id: 'dkey-0', relMs: 150, wallMs: t0 + 150, kind: 'key', label: 'Key', detail: 'Pressed Space' },
    ])
  })
})
