/**
 * @fileoverview Unit tests for opt-in rrweb DOM recorder helper (#40).
 */
import { describe, it, expect, vi } from 'vitest'
import {
  DOM_KEY_EVENT_TAG,
  createDomRecorder,
  resolveDomRecordConfig,
} from '../../../src/runtime/core/telemetry/dom-recorder.js'

describe('DOM replay recorder helper', () => {
  it('resolves global and per-route recordDOM settings with route precedence', () => {
    expect(resolveDomRecordConfig(false, undefined)).toBeNull()
    expect(resolveDomRecordConfig(undefined, undefined)).toBeNull()
    expect(resolveDomRecordConfig(true, undefined)).toEqual({ maskInputs: true, recordCanvas: false })
    expect(resolveDomRecordConfig(true, false)).toBeNull()
    expect(resolveDomRecordConfig(false, true)).toEqual({ maskInputs: true, recordCanvas: false })
    expect(resolveDomRecordConfig(false, { maskInputs: false, recordCanvas: true })).toEqual({
      maskInputs: false,
      recordCanvas: true,
    })
    expect(resolveDomRecordConfig({ maskInputs: false }, undefined)).toEqual({
      maskInputs: false,
      recordCanvas: false,
    })
  })

  it('buffers rrweb events, triggers threshold on count or full snapshot size, drains JSON bytes, and stops cleanly', () => {
    let emitFn = null
    const stopSpy = vi.fn()
    const recordFn = vi.fn((opts) => {
      emitFn = opts.emit
      return stopSpy
    })
    const onThreshold = vi.fn()
    const onEvent = vi.fn()

    const rec = createDomRecorder({
      recordFn,
      config: { maskInputs: true, recordCanvas: false },
      flushThreshold: 3,
      maxBytes: 500,
      onThreshold,
      onEvent,
    })

    expect(recordFn).toHaveBeenCalledTimes(1)
    const callOpts = recordFn.mock.calls[0][0]
    expect(callOpts.maskAllInputs).toBe(true)
    expect(callOpts.blockClass).toBe('smile-no-record')
    expect(callOpts.ignoreClass).toBe('smile-ignore-record')
    expect(callOpts.blockSelector).toContain('.sd-root')
    expect(callOpts.recordCanvas).toBe(false)

    // Empty drain returns null
    expect(rec.drain()).toBeNull()
    expect(rec.pendingCount()).toBe(0)

    // Invalid events are ignored
    emitFn(null)
    emitFn({ type: 'bad', timestamp: 1 })
    expect(rec.pendingCount()).toBe(0)

    // Valid events buffer and hit flushThreshold at 3
    emitFn({ type: 4, timestamp: 1000, data: { width: 1280, height: 720 } })
    emitFn({ type: 3, timestamp: 1100, data: { source: 2 } })
    expect(onThreshold).not.toHaveBeenCalled()
    emitFn({ type: 3, timestamp: 1200, data: { source: 2 } })
    expect(onThreshold).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledTimes(3)
    expect(rec.pendingCount()).toBe(3)

    const drained = rec.drain()
    expect(drained.events).toHaveLength(3)
    expect(JSON.parse(drained.jsonText)).toHaveLength(3)
    expect(drained.bytes).toBeInstanceOf(Uint8Array)
    expect(rec.pendingCount()).toBe(0)

    // Large full snapshot (type 2) triggers byte threshold immediately
    emitFn({ type: 2, timestamp: 1300, data: { payload: 'x'.repeat(600) } })
    expect(onThreshold).toHaveBeenCalledTimes(2)
    expect(rec.drain().events).toHaveLength(1)

    // Stop detaches recordFn and ignores subsequent emissions; second stop is a no-op
    rec.stop()
    rec.stop()
    expect(stopSpy).toHaveBeenCalledTimes(1)
    emitFn({ type: 3, timestamp: 1400, data: {} })
    expect(rec.pendingCount()).toBe(0)
  })

  it('records non-input keypresses as rrweb custom events, respects input masking, and detaches on stop', () => {
    const keyTarget = new EventTarget()
    const recordFn = vi.fn(() => vi.fn())
    const rec = createDomRecorder({
      recordFn,
      config: { maskInputs: true, recordCanvas: false },
      keyTarget,
    })

    const dispatchKey = (init, targetEl) => {
      const ev = new Event('keydown')
      Object.assign(ev, {
        key: init.key ?? '',
        code: init.code ?? '',
        repeat: Boolean(init.repeat),
        ctrlKey: Boolean(init.ctrlKey),
        altKey: Boolean(init.altKey),
        metaKey: Boolean(init.metaKey),
        shiftKey: Boolean(init.shiftKey),
      })
      Object.defineProperty(ev, 'target', { value: targetEl ?? null })
      keyTarget.dispatchEvent(ev)
    }

    // Task keypress on document body (e.g. Stroop r/b/g) is recorded
    dispatchKey({ key: 'r', code: 'KeyR' }, { tagName: 'BODY', closest: () => null })
    // Checkbox / button inputs are non-text and allowed
    dispatchKey({ key: ' ', code: 'Space', ctrlKey: true, altKey: true, metaKey: true, shiftKey: true }, { tagName: 'INPUT', type: 'checkbox', closest: () => null })
    // Ignored: repeats, standalone modifiers, empty key, dev chrome, smile-no-record, text inputs & contenteditable
    dispatchKey({ key: 'g', code: 'KeyG', repeat: true }, { tagName: 'BODY', closest: () => null })
    dispatchKey({ key: 'Shift', code: 'ShiftLeft' }, { tagName: 'BODY', closest: () => null })
    dispatchKey({ key: '', code: '' }, { tagName: 'BODY', closest: () => null })
    dispatchKey({ key: 'b', code: 'KeyB' }, { tagName: 'DIV', closest: sel => (sel.includes('.sd-root') ? {} : null) })
    dispatchKey({ key: 'a', code: 'KeyA' }, { tagName: 'INPUT', type: 'text', closest: () => null })
    dispatchKey({ key: 'a', code: 'KeyA' }, { tagName: 'INPUT', closest: () => null })
    dispatchKey({ key: 'a', code: 'KeyA' }, { tagName: 'TEXTAREA', closest: () => null })
    dispatchKey({ key: 'a', code: 'KeyA' }, { tagName: 'DIV', isContentEditable: true, closest: () => null })

    const drained = rec.drain()
    expect(drained.events).toHaveLength(2)
    expect(drained.events[0]).toMatchObject({
      type: 5,
      data: { tag: DOM_KEY_EVENT_TAG, payload: { key: 'r', code: 'KeyR' } },
    })
    expect(drained.events[1]).toMatchObject({
      type: 5,
      data: {
        tag: DOM_KEY_EVENT_TAG,
        payload: { key: ' ', code: 'Space', ctrl: true, alt: true, meta: true, shift: true },
      },
    })

    // Stop detaches listener so subsequent keypresses are ignored
    rec.stop()
    dispatchKey({ key: 'g', code: 'KeyG' }, { tagName: 'BODY', closest: () => null })
    expect(rec.pendingCount()).toBe(0)

    // With maskInputs: false, text-input keypresses are recorded too; non-string code falls back to ''
    const unmasked = createDomRecorder({
      recordFn: vi.fn(() => undefined),
      config: { maskInputs: false, recordCanvas: false },
      keyTarget,
    })
    const rawEv = new Event('keydown')
    Object.assign(rawEv, { key: 'x', code: null })
    Object.defineProperty(rawEv, 'target', { value: { tagName: 'INPUT', type: 'text', closest: () => null } })
    keyTarget.dispatchEvent(rawEv)
    expect(unmasked.drain().events[0].data.payload).toEqual({ key: 'x', code: '' })
    unmasked.stop()

    // keyTarget: null disables key listener cleanly
    const noKeys = createDomRecorder({
      recordFn: vi.fn(() => vi.fn()),
      keyTarget: null,
    })
    noKeys.stop()
  })
})
