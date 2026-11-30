/**
 * @fileoverview Unit tests for createInteractionTracker (#40).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  classifyKeyCategory,
  describeTarget,
  classifyLayoutRole,
  snapshotLayout,
  createInteractionTracker,
} from '../../../src/runtime/core/telemetry/interaction-tracker.js'
import { decodeInteractionChunk } from '../../../src/runtime/core/telemetry/codec.js'

describe('interaction-tracker helpers', () => {
  it('classifies key categories without inspecting text values', () => {
    expect(classifyKeyCategory({ key: 'a' })).toBe('char')
    expect(classifyKeyCategory({ key: 'Backspace' })).toBe('backspace')
    expect(classifyKeyCategory({ key: 'Delete' })).toBe('backspace')
    expect(classifyKeyCategory({ key: 'Enter' })).toBe('enter')
    expect(classifyKeyCategory({ key: 'Shift' })).toBe('modifier')
    expect(classifyKeyCategory({ key: 'ArrowDown' })).toBe('nav')
    expect(classifyKeyCategory({ key: 'Tab' })).toBe('nav')
    expect(classifyKeyCategory({ key: 'F12' })).toBe('other')
  })

  it('describes targets structurally without text content and classifies layout roles', () => {
    const btn = document.createElement('button')
    btn.setAttribute('data-testid', 'next-btn')
    btn.textContent = 'Secret label'
    expect(describeTarget(btn)).toBe('button[data-testid=next-btn]')
    expect(classifyLayoutRole(btn)).toBe('button')

    const inp = document.createElement('input')
    inp.id = 'age'
    expect(describeTarget(inp)).toBe('input#age')
    expect(classifyLayoutRole(inp)).toBe('input')

    const sel = document.createElement('select')
    sel.setAttribute('name', 'gender')
    expect(describeTarget(sel)).toBe('select[name=gender]')
    expect(classifyLayoutRole(sel)).toBe('select')

    const div = document.createElement('div')
    div.setAttribute('role', 'button')
    expect(describeTarget(div)).toBe('div[role=button]')
    expect(classifyLayoutRole(div)).toBe('button')

    const ta = document.createElement('textarea')
    expect(describeTarget(ta)).toBe('textarea')
    expect(classifyLayoutRole(ta)).toBe('textarea')

    const link = document.createElement('a')
    expect(classifyLayoutRole(link)).toBe('link')

    const reg = document.createElement('div')
    reg.setAttribute('data-testid', 'card')
    expect(classifyLayoutRole(reg)).toBe('region')
    expect(classifyLayoutRole(document.createElement('span'))).toBe('other')
    expect(describeTarget(null)).toBe('')
  })

  it('snapshots visible interactive elements while skipping dev chrome', () => {
    document.body.innerHTML = `
      <div class="sd-root"><button id="dev-btn">Dev</button></div>
      <main>
        <button id="go">Go</button>
        <input name="email" />
      </main>
    `
    for (const el of document.querySelectorAll('button, input')) {
      el.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 32, right: 110, bottom: 52, x: 10, y: 20, toJSON: () => ({}) })
    }
    const items = snapshotLayout(document)
    expect(items).toHaveLength(2)
    expect(items.map(i => i.target)).toEqual(['button#go', 'input[name=email]'])
    expect(snapshotLayout(null)).toEqual([])
  })
})

describe('createInteractionTracker', () => {
  let clock = 0
  let wall = 1730000000000
  let tracker

  beforeEach(() => {
    clock = 0
    wall = 1730000000000
    document.body.innerHTML = `
      <div class="sd-root"><button id="dev-only">Dev</button></div>
      <div id="stage">
        <button id="submit-btn">Submit</button>
        <textarea id="response"></textarea>
      </div>
    `
    const btn = document.getElementById('submit-btn')
    btn.getBoundingClientRect = () => ({ left: 100, top: 100, width: 100, height: 40, right: 200, bottom: 140, x: 100, y: 100, toJSON: () => ({}) })
    const ta = document.getElementById('response')
    ta.getBoundingClientRect = () => ({ left: 50, top: 200, width: 300, height: 80, right: 350, bottom: 280, x: 50, y: 200, toJSON: () => ({}) })
  })

  afterEach(() => {
    tracker?.detach()
    tracker = null
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('captures throttled pointer moves, clicks with center coordinates, key dwell/IKI, paste/copy, scroll, focus/blur/visibility, resize, step, and layout', () => {
    const onThreshold = vi.fn()
    const onEvent = vi.fn()
    tracker = createInteractionTracker({
      now: () => clock,
      wallNow: () => wall,
      flushThreshold: 100,
      onThreshold,
      onEvent,
    })

    const btn = document.getElementById('submit-btn')
    const devBtn = document.getElementById('dev-only')
    const ta = document.getElementById('response')

    // Dev chrome events are ignored across all listeners
    devBtn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 5, clientY: 5 }))
    devBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }))
    devBtn.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', code: 'KeyA' }))
    devBtn.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a', code: 'KeyA' }))
    devBtn.dispatchEvent(new Event('paste', { bubbles: true }))
    devBtn.dispatchEvent(new Event('copy', { bubbles: true }))
    devBtn.dispatchEvent(new Event('scroll', { bubbles: true }))
    expect(tracker.bufferedCount).toBe(0)

    // Pointer move: second event within 16ms is throttled; third after 20ms is recorded
    clock = 100
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 110, clientY: 110, pointerType: 'mouse' }))
    clock = 105
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 115, clientY: 115, pointerType: 'mouse' }))
    clock = 125
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 150, clientY: 120, pointerType: 'mouse' }))

    // Center click on button (150, 120 is exact center of left=100,w=100,top=100,h=40)
    clock = 150
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 120, button: 0 }))
    clock = 180
    btn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 110, clientY: 110, button: 0 }))

    // Keydown + repeat (ignored) + keyup -> dwell = 60ms
    clock = 200
    ta.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', code: 'KeyA', shiftKey: true }))
    clock = 220
    ta.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', code: 'KeyA', repeat: true }))
    clock = 260
    ta.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a', code: 'KeyA', shiftKey: true }))
    // Unpaired synthetic keyup -> 0ms dwell
    clock = 300
    ta.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'b', code: 'KeyB' }))

    // Paste & copy
    clock = 350
    const pasteEv = new Event('paste', { bubbles: true })
    Object.defineProperty(pasteEv, 'clipboardData', { value: { getData: () => 'pasted text' } })
    ta.dispatchEvent(pasteEv)

    clock = 380
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'copied' })
    ta.dispatchEvent(new Event('copy', { bubbles: true }))

    // Scroll (throttled at 33ms)
    clock = 400
    document.dispatchEvent(new Event('scroll'))
    clock = 410
    document.dispatchEvent(new Event('scroll'))
    clock = 450
    ta.dispatchEvent(new Event('scroll', { bubbles: true }))

    // Focus, blur, visibility, resize, step, layout
    clock = 500
    window.dispatchEvent(new Event('blur'))
    clock = 550
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    clock = 1050
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    clock = 1100
    window.dispatchEvent(new Event('focus'))
    clock = 1150
    window.dispatchEvent(new Event('resize'))
    clock = 1180
    tracker.captureLayout()
    clock = 1200
    tracker.recordStep('trial/2', 2)

    const drained = tracker.drain()
    expect(drained).not.toBeNull()
    expect(tracker.drain()).toBeNull()

    const decoded = decodeInteractionChunk(drained.bytes)
    const names = decoded.events.map(e => e.name)
    expect(names).toContain('pointermove')
    expect(names).toContain('click')
    expect(names).toContain('key')
    expect(names).toContain('paste')
    expect(names).toContain('copy')
    expect(names).toContain('scroll')
    expect(names).toContain('blur')
    expect(names).toContain('visibility')
    expect(names).toContain('focus')
    expect(names).toContain('resize')
    expect(names).toContain('layout')
    expect(names).toContain('step')

    expect(drained.aggregates.moveCount).toBe(2)
    expect(drained.aggregates.clickCount).toBe(2)
    expect(drained.aggregates.centerClickCount).toBe(1)
    expect(drained.aggregates.keyCount).toBe(2)
    expect(drained.aggregates.pasteCount).toBe(1)
    expect(drained.aggregates.blurCount).toBe(1)
    expect(drained.aggregates.hiddenMs).toBe(500)
    expect(onEvent).toHaveBeenCalled()

    // Detach stops further recording (including captureLayout and recordStep)
    expect(tracker.totalEvents).toBeGreaterThan(0)
    tracker.detach()
    tracker.detach() // idempotent
    expect(tracker.isAttached).toBe(false)
    tracker.captureLayout()
    tracker.recordStep('ignored', 0)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 120 }))
    expect(tracker.bufferedCount).toBe(0)
  })

  it('fires onThreshold, handles contextmenu and clipboard/selection errors gracefully', () => {
    const onThreshold = vi.fn()
    tracker = createInteractionTracker({
      now: () => clock,
      wallNow: () => wall,
      flushThreshold: 2,
      onThreshold,
    })
    const ta = document.getElementById('response')
    clock = 10
    ta.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 210, button: 2 }))
    clock = 20
    const badPaste = new Event('paste', { bubbles: true })
    Object.defineProperty(badPaste, 'clipboardData', {
      value: {
        getData: () => {
          throw new Error('denied')
        },
      },
    })
    ta.dispatchEvent(badPaste)
    expect(onThreshold).toHaveBeenCalled()

    vi.spyOn(window, 'getSelection').mockImplementation(() => {
      throw new Error('denied')
    })
    clock = 30
    ta.dispatchEvent(new Event('copy', { bubbles: true }))
    const drained = tracker.drain()
    expect(drained.aggregates.clickCount).toBe(1)
    expect(drained.aggregates.pasteCount).toBe(1)
  })
})
