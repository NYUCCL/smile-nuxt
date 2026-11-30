/**
 * @fileoverview Unit tests for the console-capture client plugin
 * (plugins/console-capture.client.js).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import useSmileStore from '../../../src/runtime/stores/smilestore'
import appconfig from '../../../src/runtime/core/config.js'
import consoleCapturePlugin from '../../../src/runtime/plugins/console-capture.client.js'

describe('console-capture plugin', () => {
  let store
  let scope
  let fetchMock
  let origWarn
  let origError
  let origLog

  function startPlugin() {
    scope = effectScope()
    scope.run(() => consoleCapturePlugin())
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    store = useSmileStore()
    store.config.captureConsoleLogs = false
    store.config.consoleLogFlushInterval = 1000
    store.config.consoleLogMaxEntries = 50
    store.config.consoleLogLevels = 'warn,error,exception'

    origLog = console.log
    origWarn = console.warn
    origError = console.error
    console.warn = vi.fn()
    console.error = vi.fn()
    console.log = vi.fn()

    fetchMock = vi.fn(async () => ({ success: true }))
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(async () => {
    store.config.captureConsoleLogs = false
    await nextTick()
    scope?.stop()
    scope = null
    store.config.captureConsoleLogs = true
    console.log = origLog
    console.warn = origWarn
    console.error = origError
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stays inactive when captureConsoleLogs is false and activates when toggled on at runtime', async () => {
    const preWarn = console.warn
    startPlugin()
    expect(console.warn).toBe(preWarn)

    store.config.captureConsoleLogs = true
    await nextTick()
    expect(console.warn).not.toBe(preWarn)

    store.cookieState.lastRoute = 'welcome'
    await nextTick()
    console.warn('pre-consent warning')
    // Telemetry buffer updates asynchronously (macrotask), never synchronously during console.*
    expect(store.browserEphemeral.telemetry.consoleLogs).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1000)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/console-logs')
    const opts = fetchMock.mock.calls[0][1]
    expect(opts.method).toBe('POST')
    expect(store.browserEphemeral.telemetry.consoleActive).toBe(true)
    expect(store.browserEphemeral.telemetry.consoleBatchesSent).toBe(1)
    expect(store.browserEphemeral.telemetry.consoleLogs).toHaveLength(1)
    expect(store.browserEphemeral.telemetry.consoleLogs[0].route).toBe('welcome')

    // Disabling restores the console method
    store.config.captureConsoleLogs = false
    await nextTick()
    expect(console.warn).toBe(preWarn)
    expect(store.browserEphemeral.telemetry.consoleActive).toBe(false)
  })

  it('routes post-consent batches to /api/participants/:id/telemetry and flushes when participantId appears', async () => {
    store.config.captureConsoleLogs = true
    sessionStorage.setItem(`${appconfig.localStorageKey}_console_session`, 'existing-sess')
    startPlugin()

    store.cookieState.lastRoute = 'consent'
    console.error('consent problem')

    // Participant consents before the interval fires -> flushes to telemetry endpoint immediately
    store.cookieState.participantId = 'part-123'
    await nextTick()
    await vi.advanceTimersByTimeAsync(0)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/participants/part-123/telemetry')

    // Switching to a new participant rotates the console sessionId and resets seq to 0
    store.cookieState.participantId = 'part-456'
    await nextTick()
    expect(store.browserEphemeral.telemetry.consoleSessionId).not.toBe('existing-sess')
  })

  it('sends with keepalive on pagehide and hidden visibilitychange, and retries on online', async () => {
    store.config.captureConsoleLogs = true
    fetchMock.mockRejectedValueOnce({ statusCode: 503, data: { statusMessage: 'down' } })
    fetchMock.mockResolvedValue({ success: true })

    startPlugin()
    console.error('first failure')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Going online triggers immediate retry
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // pagehide sends plain JSON with keepalive: true
    console.warn('leaving page')
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ keepalive: true })
    expect(JSON.parse(fetchMock.mock.calls[2][1].body).entries[0].message).toBe('leaving page')

    // visibilitychange hidden also flushes with keepalive; visible does nothing
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    console.warn('tab hidden')
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls[3][1]).toMatchObject({ keepalive: true })
  })

  it('stops capturing when another tab takes over and handles storage errors gracefully', async () => {
    const origLocal = Object.getOwnPropertyDescriptor(window, 'localStorage')
    const origSession = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new Error('blocked') },
    })
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() { throw new Error('blocked') },
    })
    try {
      const preError = console.error
      store.config.captureConsoleLogs = true
      startPlugin()
      expect(console.error).not.toBe(preError)

      // Another tab takes over -> detaches console patch
      store.browserEphemeral.otherTab = 'newer-tab'
      await nextTick()
      expect(console.error).toBe(preError)
    }
    finally {
      if (origLocal) Object.defineProperty(window, 'localStorage', origLocal)
      if (origSession) Object.defineProperty(window, 'sessionStorage', origSession)
    }
  })

  it('flushes immediately when maxEntries threshold is reached and stops on marked 429', async () => {
    store.config.captureConsoleLogs = true
    store.config.consoleLogMaxEntries = 2
    fetchMock.mockRejectedValueOnce({ statusCode: 429, data: { statusMessage: 'cap', data: { smile: 'refused' } } })

    startPlugin()
    console.error('one')
    console.error('two')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Further errors do not send because capture detached and channel stopped
    console.error('three')
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('pauses console capture on non-experiment /dev views (dashboard/docs/config) and resumes in devmode', async () => {
    const { useRouter } = await import('#imports')
    const { reactive } = await import('vue')
    const currentRoute = reactive({ value: { path: '/dev/task' } })
    vi.mocked(useRouter).mockReturnValue({ currentRoute })

    store.config.captureConsoleLogs = true
    store.dev.mainView = 'devmode'
    startPlugin()
    await nextTick()
    expect(store.browserEphemeral.telemetry.consoleActive).toBe(true)

    // Switch to Data Dashboard under /dev -> pauses capture and drains buffered entries
    console.warn('before dashboard')
    store.dev.mainView = 'dashboard'
    await nextTick()
    expect(store.browserEphemeral.telemetry.consoleActive).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Warnings logged while on dashboard are not captured
    console.warn('dashboard chatter')
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Returning to devmode resumes capture
    store.dev.mainView = 'devmode'
    await nextTick()
    expect(store.browserEphemeral.telemetry.consoleActive).toBe(true)
  })
})
