/**
 * @fileoverview Unit tests for the interaction-tracker client plugin
 * (plugins/interaction-tracker.client.js).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, reactive } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useRouter } from '#imports'
import useSmileStore from '../../../src/runtime/stores/smilestore'
import interactionTrackerPlugin from '../../../src/runtime/plugins/interaction-tracker.client.js'

describe('interaction-tracker plugin', () => {
  let store
  let scope
  let fetchMock
  let currentRoute
  let viewMeta

  function startPlugin() {
    scope = effectScope()
    return scope.run(() => interactionTrackerPlugin({
      $timeline: {
        getViewForPath: path => ({ name: path.replace(/^\//, '') || 'welcome', meta: viewMeta[path] || {} }),
      },
    }))
  }

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    localStorage.clear()
    store = useSmileStore()
    store.config.captureInteractions = true
    store.config.consoleLogFlushInterval = 1000
    store.cookieState.consented = false
    store.cookieState.participantId = null
    store.cookieState.lastRoute = 'welcome'

    currentRoute = reactive({ value: { path: '/welcome' } })
    viewMeta = {}
    vi.mocked(useRouter).mockReturnValue({ currentRoute })

    fetchMock = vi.fn(async () => ({ success: true }))
    vi.stubGlobal('$fetch', fetchMock)

    document.body.innerHTML = '<button id="go">Go</button>'
    const btn = document.getElementById('go')
    btn.getBoundingClientRect = () => ({ left: 10, top: 10, width: 80, height: 32, right: 90, bottom: 42, x: 10, y: 10, toJSON: () => ({}) })
  })

  afterEach(async () => {
    store.config.captureInteractions = false
    await nextTick()
    scope?.stop()
    scope = null
    store.config.captureInteractions = true
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stays inactive before consent and records post-consent chunks per route with layout snapshots and step markers', async () => {
    const provided = startPlugin()

    // Pre-consent click is not recorded
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).not.toHaveBeenCalled()

    // Participant consents and gets participantId -> tracker starts
    store.cookieState.consented = true
    store.cookieState.participantId = 'part-99'
    currentRoute.value = { path: '/task' }
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)

    // Trigger click + explicit step marker
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    provided.provide.interactionTracker.recordStep('block1/trial0', 0)
    await vi.advanceTimersByTimeAsync(1100)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/participants/part-99/telemetry')
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(sentBody.interactions).toMatchObject({ route: 'task', visit: 0, seq: 0 })
    expect(typeof sentBody.interactions.stream).toBe('string')
    expect(store.browserEphemeral.telemetry.interactionChunksSent).toBe(1)
    expect(store.browserEphemeral.telemetry.interactionEvents).toBeGreaterThan(0)

    // Navigating to a route with captureInteractions: false under /dev stops tracking cleanly
    viewMeta['/private-form'] = { captureInteractions: false }
    currentRoute.value = { path: '/dev/private-form' }
    await nextTick()
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Navigating back to a tracked route under /dev resumes and increments visit count
    currentRoute.value = { path: '/dev/task' }
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    await vi.advanceTimersByTimeAsync(1100)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).interactions).toMatchObject({ route: 'task', visit: 1, seq: 0 })

    // Navigating directly to another tracked route flushes and rotates activeRoute
    currentRoute.value = { path: '/dev/debrief' }
    await nextTick()
    expect(store.browserEphemeral.telemetry.interactionRoute).toBe('debrief')
    expect(store.browserEphemeral.telemetry.interactionVisit).toBe(0)

    // Switching to Data Dashboard in /dev pauses tracking so dev UI clicks are not recorded
    store.dev.mainView = 'dashboard'
    await nextTick()
    expect(store.browserEphemeral.telemetry.interactionActive).toBe(false)
    store.dev.mainView = 'devmode'
    await nextTick()
    expect(store.browserEphemeral.telemetry.interactionActive).toBe(true)
  })

  it('flushes on pagehide, stops on otherTab takeover, and resets on participant switch', async () => {
    store.cookieState.consented = true
    store.cookieState.participantId = 'part-1'
    currentRoute.value = { path: '/stroop' }
    startPlugin()
    await nextTick()

    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ keepalive: true })

    // Switching participant resets visit counters
    store.cookieState.participantId = 'part-2'
    await nextTick()
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/participants/part-2/telemetry')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).interactions.visit).toBe(0)

    // Another tab takes over -> stops tracking
    store.browserEphemeral.otherTab = 'newer-tab'
    await nextTick()
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    await vi.advanceTimersByTimeAsync(1200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('tracks stepper transitions, visibility/online events, gzipped chunks, and failed POST recovery', async () => {
    store.cookieState.consented = true
    store.cookieState.participantId = 'part-gz'
    currentRoute.value = { path: '/task' }
    fetchMock.mockRejectedValueOnce({ statusCode: 503, data: { statusMessage: 'busy' } })
    fetchMock.mockResolvedValue({ success: true })

    const provided = startPlugin()
    await nextTick()
    await vi.advanceTimersByTimeAsync(200)

    // Stepper state transition records a step marker + exercise all notable event types in live feed
    store.localState.viewSteppers.task = { data: { index: 1, stepperState: { paths: ['block', '1'] } } }
    await nextTick()
    provided.provide.interactionTracker.captureLayout()
    const btn = document.getElementById('go')
    const pasteEv = new Event('paste', { bubbles: true })
    Object.defineProperty(pasteEv, 'clipboardData', { value: { getData: () => 'abc' } })
    btn.dispatchEvent(pasteEv)
    btn.dispatchEvent(new Event('copy', { bubbles: true }))
    btn.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a', code: 'KeyA' }))
    document.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('resize'))
    // Generate enough pointer moves to trigger gzipBytes compression (> 128 bytes)
    for (let i = 0; i < 30; i += 1) {
      await vi.advanceTimersByTimeAsync(25)
      btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10 + i, clientY: 20 + i }))
    }

    // Flush hits 503 first, then online event retries and succeeds
    await provided.provide.interactionTracker.flush()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    // Live telemetry counters and notable events updated via macrotask
    await vi.advanceTimersByTimeAsync(300)
    expect(store.browserEphemeral.telemetry.interactionActive).toBe(true)
    expect(store.browserEphemeral.telemetry.interactionCounts.moves).toBeGreaterThan(0)
    expect(store.browserEphemeral.telemetry.interactionCounts.pastes).toBe(1)
    expect(store.browserEphemeral.telemetry.interactionCounts.blurs).toBe(1)
    expect(store.browserEphemeral.telemetry.interactionCounts.keys).toBe(1)
    expect(store.browserEphemeral.telemetry.interactionCounts.scrolls).toBe(1)
    const kinds = new Set(store.browserEphemeral.telemetry.interactionRecent.map(e => e.kind))
    expect(kinds.has('step')).toBe(true)
    expect(kinds.has('paste')).toBe(true)
    expect(kinds.has('copy')).toBe(true)
    expect(kinds.has('blur')).toBe(true)
    expect(kinds.has('focus')).toBe(true)
    expect(kinds.has('resize')).toBe(true)
    expect(kinds.has('layout')).toBe(true)

    // visibilitychange hidden flushes with keepalive; visible is ignored
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 26 }))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ keepalive: true })
    await vi.advanceTimersByTimeAsync(300)
    expect(store.browserEphemeral.telemetry.interactionRecent.some(e => e.kind === 'visibility')).toBe(true)

    // Ring buffer caps interactionRecent at 100 entries
    for (let i = 0; i < 105; i += 1) {
      provided.provide.interactionTracker.recordStep(`s/${i}`, i)
    }
    await vi.advanceTimersByTimeAsync(300)
    expect(store.browserEphemeral.telemetry.interactionRecent).toHaveLength(100)
  })

  it('handles blocked localStorage cleanly', async () => {
    const origLocal = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked')
      },
    })
    try {
      store.cookieState.consented = true
      store.cookieState.participantId = 'part-blocked'
      currentRoute.value = { path: '/task' }
      startPlugin()
      await nextTick()
      expect(store.browserEphemeral.telemetry.interactionActive).toBe(true)
    }
    finally {
      if (origLocal) Object.defineProperty(window, 'localStorage', origLocal)
    }
  })
})
