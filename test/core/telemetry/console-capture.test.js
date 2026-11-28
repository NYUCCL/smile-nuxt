/**
 * @fileoverview Unit tests for client console & exception capture (core/telemetry/console-capture.js).
 */
import { describe, it, expect, vi } from 'vitest'
import {
  parseConsoleLogLevels,
  formatArg,
  formatConsoleArgs,
  createConsoleCapture,
} from '../../../src/runtime/core/telemetry/console-capture.js'

describe('console-capture helpers', () => {
  it('parses level lists from strings and arrays with safe defaults', () => {
    expect(parseConsoleLogLevels(undefined)).toEqual(['log', 'warn', 'error', 'exception'])
    expect(parseConsoleLogLevels('log, WARN, bogus, error, warn')).toEqual(['log', 'warn', 'error'])
    expect(parseConsoleLogLevels(['error', 'exception'])).toEqual(['error', 'exception'])
    expect(parseConsoleLogLevels('bogus')).toEqual(['log', 'warn', 'error', 'exception'])
  })

  it('formats primitives, Errors, circular objects, BigInts, and truncates long strings', () => {
    expect(formatArg('hi')).toBe('hi')
    expect(formatArg(null)).toBe('null')
    expect(formatArg(undefined)).toBe('undefined')
    expect(formatArg(42n)).toBe('42')
    expect(formatArg(Symbol('s'))).toBe('Symbol(s)')
    const err = new Error('boom')
    expect(formatArg(err)).toContain('boom')
    const stackless = new Error('no stack')
    stackless.stack = ''
    expect(formatArg(stackless)).toBe('Error: no stack')
    const weirdStack = new Error('real msg')
    weirdStack.stack = 'at something.js:1:1'
    expect(formatArg(weirdStack)).toContain('Error: real msg')
    expect(formatArg({ big: 10n })).toBe('{"big":"10n"}')
    expect(formatArg(function namedFn() {})).toBe('[Function namedFn]')
    expect(formatArg(() => {})).toBe('[Function anonymous]')
    expect(formatArg({ __v_isVNode: true, type: { __name: 'MyView' } })).toBe('[VNode <MyView>]')
    expect(formatArg({ __v_isVNode: true, type: 'div' })).toBe('[VNode <div>]')
    expect(formatArg({ __v_isVNode: true })).toBe('[VNode <VNode>]')
    expect(formatArg({ __name: 'TrialA', render: () => null })).toBe('[Component TrialA]')
    expect(formatArg({ setup: () => null })).toBe('[Component Anonymous]')
    const el = document.createElement('button')
    el.id = 'next'
    expect(formatArg(el)).toBe('[Node <button#next>]')
    expect(formatArg(document.createTextNode('hi'))).toBe('[Node <#text>]')
    expect(formatArg(window)).toBe('[Window]')
    expect(formatArg([1, 'hello', 'z'.repeat(250), [2, [3, [4]]]])).toContain('[Array(1)]')
    expect(formatArg({ a: { b: { c: { d: 1 } } }, long: 'y'.repeat(250) })).toContain('[Object]')
    expect(formatArg(Array.from({ length: 25 }, (_, i) => i))).toContain('+5')
    expect(formatArg(['aaaa', 'bbbb', 'cccc'], 10)).toContain('…')
    expect(formatArg({ a: 'aaaa', b: 'bbbb', c: 'cccc' }, 10)).toContain('"…":"…"')
    const wide = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i]))
    expect(formatArg(wide)).toContain('+5')
    const throwingGetter = Object.defineProperty({}, 'boom', {
      enumerable: true,
      get() {
        throw new Error('nope')
      },
    })
    expect(formatArg(throwingGetter)).toContain('[Unreadable]')
    const cyc = { a: 1 }
    cyc.self = cyc
    expect(formatArg(cyc)).toContain('[Circular]')
    expect(formatConsoleArgs(['a'.repeat(50)], 10)).toBe('aaaaaaaaa…')
    expect(formatConsoleArgs(['a'.repeat(20), 'b'.repeat(20)], 15)).toBe('aaaaaaaaaaaaaa…')
  })
})

describe('createConsoleCapture', () => {
  function makeFakeConsole() {
    return {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }
  }

  function makeFakeWindow() {
    const listeners = new Map()
    return {
      addEventListener: vi.fn((type, fn) => listeners.set(type, fn)),
      removeEventListener: vi.fn(type => listeners.delete(type)),
      emit: (type, ev) => listeners.get(type)?.(ev),
    }
  }

  it('captures configured levels while still calling original console methods', () => {
    const origLog = vi.fn()
    const origInfo = vi.fn()
    const origDebug = vi.fn()
    const origWarn = vi.fn()
    const origError = vi.fn()
    const fakeConsole = { log: origLog, info: origInfo, debug: origDebug, warn: origWarn, error: origError }
    const fakeWindow = makeFakeWindow()

    const cap = createConsoleCapture({
      targetConsole: fakeConsole,
      targetWindow: fakeWindow,
      levels: ['warn', 'error', 'exception'],
      getRoute: () => 'trial',
    })

    fakeConsole.log('ignored')
    fakeConsole.info('also ignored')
    fakeConsole.warn('careful', { n: 1 })
    fakeConsole.error('failed')
    fakeWindow.emit('error', { error: new TypeError('bad ref') })
    fakeWindow.emit('unhandledrejection', { reason: 'rejected!' })

    expect(origLog).toHaveBeenCalledWith('ignored')
    expect(origInfo).toHaveBeenCalledWith('also ignored')
    expect(origWarn).toHaveBeenCalledWith('careful', { n: 1 })
    expect(origError).toHaveBeenCalledWith('failed')

    const drained = cap.drain()
    expect(drained).toHaveLength(4)
    expect(drained.map(e => e.type)).toEqual(['warn', 'error', 'exception', 'exception'])
    expect(drained[0]).toMatchObject({ type: 'warn', message: 'careful {"n":1}', route: 'trial' })
    expect(drained[2].message).toContain('bad ref')
    expect(drained[3].message).toContain('rejected!')
    expect(cap.drain()).toBeNull()

    cap.detach()
    expect(cap.isAttached).toBe(false)
    expect(fakeConsole.warn).toBe(origWarn)
    expect(fakeConsole.error).toBe(origError)

    // Default levels capture log, info, debug, warn, error, and exceptions
    const fullCap = createConsoleCapture({ targetConsole: fakeConsole, targetWindow: fakeWindow })
    fakeConsole.log('plain log')
    fakeConsole.info('info msg')
    fakeConsole.debug('debug msg')
    const full = fullCap.drain()
    expect(full.map(e => [e.type, e.message])).toEqual([
      ['log', 'plain log'],
      ['log', 'info msg'],
      ['log', 'debug msg'],
    ])
    fullCap.detach()
    expect(fakeConsole.info).toBe(origInfo)
    expect(fakeConsole.debug).toBe(origDebug)
  })

  it('detaches automatically after maxEntries and reports dropped entries per flush', () => {
    const fakeConsole = makeFakeConsole()
    const onThreshold = vi.fn()
    const cap = createConsoleCapture({
      targetConsole: fakeConsole,
      targetWindow: null,
      levels: ['error'],
      maxEntries: 5,
      maxPerFlush: 3,
      onThreshold,
    })

    for (let i = 0; i < 10; i += 1) fakeConsole.error(`err ${i}`)
    expect(cap.isAttached).toBe(false)
    expect(cap.totalCaptured).toBe(5)
    expect(onThreshold).toHaveBeenCalled()
    const drained = cap.drain()
    expect(drained).toHaveLength(3)
    expect(drained[2].message).toContain('Dropped 2 console log entries')
    expect(cap.bufferedCount).toBe(0)
  })

  it('handles ErrorEvent without error object and throwing getRoute', () => {
    const fakeConsole = makeFakeConsole()
    const fakeWindow = makeFakeWindow()
    const cap = createConsoleCapture({
      targetConsole: fakeConsole,
      targetWindow: fakeWindow,
      levels: ['error', 'exception'],
      getRoute: () => {
        throw new Error('no router')
      },
    })

    fakeWindow.emit('error', { message: 'Script error', filename: 'app.js', lineno: 42 })
    const drained = cap.drain()
    expect(drained).toHaveLength(1)
    expect(drained[0].message).toBe('Script error (app.js:42)')
    expect(drained[0].route).toBeUndefined()
    cap.detach()
    cap.detach() // idempotent
  })

  it('guards against reentrant logging, truncates long exception messages, and handles maxEntries=0', () => {
    const fakeConsole = { log: null, warn: vi.fn(), error: vi.fn() }
    const fakeWindow = makeFakeWindow()
    const cap = createConsoleCapture({
      targetConsole: fakeConsole,
      targetWindow: fakeWindow,
      levels: ['log', 'warn', 'error', 'exception'],
      maxMessageChars: 12,
      getRoute: () => {
        fakeConsole.warn('nested inside getRoute')
        return 'task'
      },
    })

    fakeConsole.error('outer')
    fakeWindow.emit('error', { message: 'x'.repeat(40) })
    const drained = cap.drain()
    expect(drained).toHaveLength(2)
    expect(drained[1].message).toHaveLength(12)
    cap.detach()

    const zeroCap = createConsoleCapture({
      targetConsole: fakeConsole,
      targetWindow: null,
      levels: ['error'],
      maxEntries: 0,
    })
    fakeConsole.error('immediate detach')
    expect(zeroCap.isAttached).toBe(false)
    expect(zeroCap.drain()).toBeNull()
  })
})
