/**
 * @fileoverview Component tests for ParticipantPlaybackPanel rrweb DOM replayer (#40, #45).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { EVENT_TYPE, bytesToBase64, encodeInteractionChunk } from '../../src/runtime/core/telemetry/codec.js'

const replayerInstances = []

class MockReplayer {
  constructor(events, config) {
    this.events = events
    this.config = { ...config }
    this.handlers = new Map()
    this.currentTime = 0
    this.destroyed = false
    this.playCalls = []
    this.pauseCalls = []
    this.configUpdates = []
    if (config?.root) {
      const wrapper = document.createElement('div')
      wrapper.className = 'replayer-wrapper'
      config.root.appendChild(wrapper)
    }
    replayerInstances.push(this)
  }

  on(event, fn) {
    this.handlers.set(event, fn)
    return this
  }

  emit(event, payload) {
    this.handlers.get(event)?.(payload)
  }

  setConfig(cfg) {
    this.config = { ...this.config, ...cfg }
    this.configUpdates.push(cfg)
  }

  getCurrentTime() {
    return this.currentTime
  }

  play(offset = 0) {
    this.currentTime = offset
    this.playCalls.push(offset)
    this.emit('start')
  }

  pause(offset) {
    if (typeof offset === 'number') this.currentTime = offset
    this.pauseCalls.push(offset)
    this.emit('pause')
  }

  destroy() {
    this.destroyed = true
  }
}

vi.mock('rrweb', () => ({
  Replayer: MockReplayer,
}))

const { default: ParticipantPlaybackPanel } = await import('../../src/runtime/components/dev/dashboard/ParticipantPlaybackPanel.vue')

function buildInteractionsPayload() {
  const t0 = 1730000000000
  const streamA = bytesToBase64(encodeInteractionChunk({
    tStartWallMs: t0,
    viewportW: 1200,
    viewportH: 800,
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
        button: 0,
        clickType: 'click',
        isTrusted: true,
      },
      { t: 500, type: EVENT_TYPE.PASTE, charLen: 24, target: 'input[name=age]', isTrusted: true },
      { t: 600, type: EVENT_TYPE.BLUR },
      { t: 700, type: EVENT_TYPE.VISIBILITY, visible: false },
      { t: 800, type: EVENT_TYPE.VISIBILITY, visible: true },
      { t: 900, type: EVENT_TYPE.FOCUS },
      { t: 1200, type: EVENT_TYPE.STEP, stepPath: 'trial/1', stepIndex: 1 },
    ],
  }))

  return {
    participantId: 'p-1',
    webdriver: false,
    totals: { chunkCount: 1, eventCount: 5 },
    visits: [
      { route: 'welcome', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0 - 2000, tEnd: t0 - 500, hasDomReplay: false },
      { route: 'demograph', visit: 0, chunkCount: 1, eventCount: 5, tStart: t0, tEnd: t0 + 2500, hasDomReplay: true },
      { route: 'task', visit: 1, chunkCount: 0, eventCount: 0, tStart: t0 + 5000, tEnd: t0 + 5000, hasDomReplay: true },
    ],
    chunks: [
      { route: 'demograph', visit: 0, seq: 0, eventCount: 5, tStart: t0, tEnd: t0 + 2500, stream: streamA },
      { route: 'demograph', visit: 0, seq: 1, eventCount: 0, tStart: t0, tEnd: t0, stream: 'bad-stream!' },
    ],
  }
}

describe('ParticipantPlaybackPanel (rrweb DOM replay)', () => {
  let fetchMock

  beforeEach(() => {
    replayerInstances.length = 0
    fetchMock = vi.fn()
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows empty state with RouteOrder and canvas limitation note when no visits exist', async () => {
    fetchMock.mockResolvedValue({ participantId: 'p-empty', visits: [], chunks: [] })
    const wrapper = mount(ParticipantPlaybackPanel, {
      props: {
        projectId: 'proj-1',
        participantId: 'p-empty',
        routeOrder: [{ route: 'welcome', timeDelta: 1000 }],
      },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('No DOM recordings are stored')
    expect(wrapper.text()).toContain('<canvas>')
    expect(wrapper.text()).toContain('welcome')
  })

  it('renders fetch error and reloads when participantId changes', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network down'))
    fetchMock.mockResolvedValueOnce({ participantId: 'p-2', visits: [], chunks: [] })

    const wrapper = mount(ParticipantPlaybackPanel, {
      props: { projectId: 'proj-1', participantId: 'p-err' },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Network down')

    await wrapper.setProps({ participantId: 'p-2' })
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('No DOM recordings are stored')
  })

  it('auto-selects first DOM-recorded visit, mounts Replayer, syncs controls/scrubber/events, and caches visits', async () => {
    const t0 = 1730000000000
    const domEvents = [
      { type: 4, timestamp: t0, data: { width: 1280, height: 800 } },
      { type: 2, timestamp: t0 + 20, data: {} },
      { type: 3, timestamp: t0 + 12500, data: {} },
    ]
    const singleEvent = [
      { type: 2, timestamp: t0 + 5000, data: {} },
    ]

    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) return buildInteractionsPayload()
      if (url.includes('route=demograph')) return { events: domEvents }
      if (url.includes('route=task')) return { events: singleEvent }
      return { events: [] }
    })

    const rafQueue = []
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const wrapper = mount(ParticipantPlaybackPanel, {
      props: {
        projectId: 'proj-1',
        participantId: 'p-1',
        consoleEntries: [
          { time: t0 + 550, type: 'error', message: 'Uncaught error', route: 'demograph' },
        ],
      },
    })
    await flushPromises()

    // Auto-selected `demograph` (first visit with hasDomReplay: true)
    expect(wrapper.text()).toContain('DOM Replay')
    expect(wrapper.text()).toContain('2/3 visits recorded')
    expect(replayerInstances).toHaveLength(1)
    const inst = replayerInstances[0]
    expect(inst.pauseCalls).toEqual([0])
    expect(wrapper.find('.sd-stage-bar-left').text()).toContain('1280×800')
    expect(wrapper.find('.sd-stage-bar-left').text()).toContain('3 DOM events')

    // Replayer resize & skip-start/skip-end events update header
    inst.emit('resize', { width: 1024, height: 768 })
    inst.emit('skip-start')
    await flushPromises()
    expect(wrapper.find('.sd-stage-bar-left').text()).toContain('1024×768')
    expect(wrapper.find('.sd-stage-chip.is-skip').text()).toContain('Skipping idle')
    inst.emit('skip-end')
    await flushPromises()
    expect(wrapper.find('.sd-stage-chip.is-skip').exists()).toBe(false)

    // Play, tick clock via rAF, pause, seek via scrubber & feed rows, keyboard shortcuts
    const playBtn = wrapper.find('.sd-play-btn')
    await playBtn.trigger('click')
    expect(inst.playCalls).toEqual([0])
    expect(playBtn.text()).toContain('Pause')

    inst.currentTime = 1100
    rafQueue.shift()?.()
    await flushPromises()
    expect(wrapper.find('.sd-clock').text()).toContain('0:01.1')

    // Seek while playing calls replayer.play(ms)
    const scrubber = wrapper.find('.sd-scrub-input')
    await scrubber.setValue('700')
    expect(inst.playCalls.at(-1)).toBe(700)

    // Spacebar on panel pauses; Spacebar on input is ignored
    await scrubber.trigger('keydown', { code: 'Space' })
    expect(playBtn.text()).toContain('Pause')
    await wrapper.find('.sd-pb-panel').trigger('keydown', { code: 'Space' })
    expect(playBtn.text()).toContain('Play')

    // Arrow keys and feed row seek while paused call replayer.pause(ms)
    await wrapper.find('.sd-pb-panel').trigger('keydown', { code: 'ArrowRight' })
    await wrapper.find('.sd-pb-panel').trigger('keydown', { code: 'ArrowLeft' })
    const feedRows = wrapper.findAll('.sd-feed-row')
    expect(feedRows.length).toBeGreaterThan(0)
    await feedRows[0].trigger('click')
    expect(inst.pauseCalls.at(-1)).toBe(300)

    // Speed & skip-idle update replayer config
    await wrapper.findAll('.sd-speed-btn')[3].trigger('click') // 4x
    expect(inst.config.speed).toBe(4)
    await wrapper.find('button[title*="Skip quiet"]').trigger('click')
    expect(inst.config.skipInactive).toBe(false)

    // Finish event clamps playhead (>= 10s exercises two-digit seconds clock), and Play wraps back to 0
    inst.emit('finish')
    await flushPromises()
    expect(wrapper.find('.sd-clock').text()).toContain('0:12.5')
    await playBtn.trigger('click')
    expect(inst.playCalls.at(-1)).toBe(0)
    await wrapper.find('button[aria-label="Restart visit"]').trigger('click')
    expect(inst.pauseCalls.at(-1)).toBe(0)

    // Clicking already-selected visit pill is a no-op
    const pillsInitial = wrapper.findAll('.sd-visit-pill:not(.sd-session-pill)')
    await pillsInitial[1].trigger('click')
    expect(replayerInstances).toHaveLength(1)

    // Prev visit (`welcome`, hasDomReplay: false) destroys replayer and explains opt-in
    await wrapper.find('button[aria-label="Previous visit"]').trigger('click')
    await flushPromises()
    expect(inst.destroyed).toBe(true)
    expect(wrapper.text()).toContain('No DOM recording for welcome')
    // Keyboard shortcuts when no replayer is mounted are safe no-ops
    await wrapper.find('.sd-pb-panel').trigger('keydown', { code: 'Space' })
    await wrapper.find('.sd-pb-panel').trigger('keydown', { code: 'ArrowRight' })

    // Re-selecting `demograph` uses cached events (no extra /dom-replay fetch)
    const fetchCallsBefore = fetchMock.mock.calls.length
    const pills = wrapper.findAll('.sd-visit-pill:not(.sd-session-pill)')
    await pills[1].trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls.length).toBe(fetchCallsBefore)
    expect(replayerInstances).toHaveLength(2)

    // Next visit (`task` with single event) duplicates event so Replayer gets >= 2 events
    await wrapper.find('button[aria-label="Next visit"]').trigger('click')
    await flushPromises()
    expect(replayerInstances).toHaveLength(3)
    expect(replayerInstances[2].events).toHaveLength(2)

    // Unmount destroys active Replayer cleanly
    wrapper.unmount()
    expect(replayerInstances[2].destroyed).toBe(true)
  })

  it('shows error when /dom-replay fetch fails and handles empty DOM event arrays', async () => {
    let observedCb = null
    class MockResizeObserver {
      constructor(cb) { observedCb = cb }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver)

    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) {
        return {
          participantId: 'p-1',
          visits: [{ route: 'demograph', visit: 0, chunkCount: 0, eventCount: 0, tStart: 1000, tEnd: 2000, hasDomReplay: true }],
          chunks: [],
        }
      }
      if (fetchMock.mock.calls.length === 2) throw new Error('DOM replay unavailable')
      return { events: [] }
    })

    const wrapper = mount(ParticipantPlaybackPanel, {
      props: { projectId: 'proj-1', participantId: 'p-1' },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('1/1 visit recorded')
    expect(wrapper.text()).toContain('DOM replay unavailable')

    // Trigger ResizeObserver + reload button -> returns empty events array
    const canvas = wrapper.find('.sd-stage-canvas').element
    canvas.getBoundingClientRect = () => ({ width: 640, height: 400 })
    observedCb?.()
    await wrapper.find('.sd-icon-btn').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('No DOM events stored in this visit.')
  })

  it('crops /dev-recorded sessions to .device-container without shifting internal iframe layout', async () => {
    const t0 = 1730000000000
    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) {
        return {
          participantId: 'p-dev',
          visits: [{ route: 'demograph', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0, tEnd: t0 + 1000, hasDomReplay: true }],
          chunks: [],
        }
      }
      return {
        events: [
          { type: 4, timestamp: t0, data: { width: 1280, height: 800 } },
          { type: 2, timestamp: t0 + 20, data: {} },
          { type: 3, timestamp: t0 + 1000, data: {} },
        ],
      }
    })

    // Attach a mock iframe with a .device-container inside the Replayer instance
    let currentRect = { left: 140, top: 80, width: 800, height: 600 }
    let hasContainer = true
    const origPause = MockReplayer.prototype.pause
    MockReplayer.prototype.pause = function patchedPause(offset) {
      if (!this.iframe) {
        this.iframe = {
          contentDocument: {
            querySelector: sel => (hasContainer && sel.includes('.device-container')
              ? { getBoundingClientRect: () => currentRect }
              : null),
          },
        }
      }
      return origPause.call(this, offset)
    }

    vi.useFakeTimers()
    try {
      const wrapper = mount(ParticipantPlaybackPanel, {
        props: { projectId: 'proj-1', participantId: 'p-dev' },
      })
      await flushPromises()

      expect(wrapper.find('.sd-stage-chip.is-crop').text()).toBe('Experiment viewport')
      expect(wrapper.find('.sd-stage-bar-left').text()).toContain('800×600')
      expect(wrapper.find('.sd-rrweb-mount').attributes('style')).toContain('translate(-140px, -80px)')

      // When container already matches full viewport, delayed crop check clears cropRect
      currentRect = { left: 0, top: 0, width: 1280, height: 800 }
      vi.advanceTimersByTime(200)
      await flushPromises()
      expect(wrapper.find('.sd-stage-chip.is-crop').exists()).toBe(false)

      // When no container exists (production view), resize check keeps cropRect null
      hasContainer = false
      replayerInstances[0].emit('resize', { width: 1280, height: 800 })
      await flushPromises()
      expect(wrapper.find('.sd-stage-chip.is-crop').exists()).toBe(false)
    }
    finally {
      vi.useRealTimers()
      MockReplayer.prototype.pause = origPause
    }
  })

  it('displays floating keycap popover overlay and timeline entries for recorded DOM keypresses', async () => {
    const t0 = 1730000000000
    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) {
        return {
          participantId: 'p-stroop',
          visits: [{ route: 'stroop', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0, tEnd: t0 + 4000, hasDomReplay: true }],
          chunks: [],
        }
      }
      return {
        events: [
          { type: 4, timestamp: t0, data: { width: 1000, height: 700 } },
          { type: 2, timestamp: t0 + 20, data: {} },
          { type: 5, timestamp: t0 + 1000, data: { tag: 'smile:key', payload: { key: 'r', code: 'KeyR' } } },
          { type: 5, timestamp: t0 + 1400, data: { tag: 'smile:key', payload: { key: 'b', code: 'KeyB' } } },
          { type: 3, timestamp: t0 + 4000, data: {} },
        ],
      }
    })

    const wrapper = mount(ParticipantPlaybackPanel, {
      props: { projectId: 'proj-1', participantId: 'p-stroop' },
    })
    await flushPromises()

    // At t = 0, no keycap popover yet; feed rows list both keypresses
    expect(wrapper.find('.sd-key-hud').exists()).toBe(false)
    expect(wrapper.findAll('.sd-feed-row').map(r => r.text())).toEqual([
      expect.stringContaining('Pressed R'),
      expect.stringContaining('Pressed B'),
    ])

    // Seeking to t = 1500 displays both R and B with B highlighted as latest
    await wrapper.find('.sd-scrub-input').setValue('1500')
    await flushPromises()
    const caps = wrapper.findAll('.sd-keycap')
    expect(caps.map(c => c.text())).toEqual(['R', 'B'])
    expect(caps[0].classes()).not.toContain('is-latest')
    expect(caps[1].classes()).toContain('is-latest')

    // Seeking past the 900ms display window hides the popover again
    await wrapper.find('.sd-scrub-input').setValue('3000')
    await flushPromises()
    expect(wrapper.find('.sd-key-hud').exists()).toBe(false)

    // In Full session mode on a single recorded visit, pressing Play all at the end wraps back to 0
    await wrapper.find('.sd-session-pill').trigger('click')
    await wrapper.find('.sd-scrub-input').setValue('4000')
    await wrapper.find('.sd-play-btn').trigger('click')
    await flushPromises()
    expect(replayerInstances[0].playCalls.at(-1)).toBe(0)
  })

  it('selects Full session at top so Play runs through all recorded visits in sequence', async () => {
    const t0 = 1730000000000
    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) {
        return {
          participantId: 'p-all',
          visits: [
            { route: 'demograph', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0, tEnd: t0 + 1000, hasDomReplay: true },
            { route: 'canvas', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0 + 1500, tEnd: t0 + 2000, hasDomReplay: false },
            { route: 'stroop', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0 + 2500, tEnd: t0 + 3500, hasDomReplay: true },
          ],
          chunks: [],
        }
      }
      if (url.includes('route=demograph')) {
        return {
          events: [
            { type: 4, timestamp: t0, data: { width: 800, height: 600 } },
            { type: 2, timestamp: t0 + 10, data: {} },
            { type: 3, timestamp: t0 + 1000, data: {} },
          ],
        }
      }
      return {
        events: [
          { type: 4, timestamp: t0 + 2500, data: { width: 800, height: 600 } },
          { type: 2, timestamp: t0 + 2510, data: {} },
          { type: 3, timestamp: t0 + 3500, data: {} },
        ],
      }
    })

    vi.useFakeTimers()
    try {
      const wrapper = mount(ParticipantPlaybackPanel, {
        props: { projectId: 'proj-1', participantId: 'p-all' },
      })
      await flushPromises()

      const sessionBtn = wrapper.find('.sd-session-pill')
      const playBtn = wrapper.find('.sd-play-btn')
      expect(sessionBtn.text()).toContain('Full session')
      expect(playBtn.text()).toContain('Play')

      // Selecting Full session highlights it, shows Session 1/2, and labels the button "Play all"
      await sessionBtn.trigger('click')
      await flushPromises()
      expect(sessionBtn.classes()).toContain('active')
      expect(wrapper.find('.sd-stage-chip.is-session').text()).toBe('Session 1/2')
      expect(playBtn.text()).toContain('Play all')

      // Pressing Play all starts playback on `demograph`
      await playBtn.trigger('click')
      await flushPromises()
      expect(playBtn.text()).toContain('Pause')
      expect(replayerInstances[0].playCalls).toEqual([0])

      // Finishing `demograph` auto-advances past unrecorded `canvas` to `stroop` and starts playing
      replayerInstances[0].emit('finish')
      vi.advanceTimersByTime(400)
      await flushPromises()
      expect(replayerInstances).toHaveLength(2)
      expect(wrapper.find('.sd-stage-route').text()).toContain('stroop')
      expect(wrapper.find('.sd-stage-chip.is-session').text()).toBe('Session 2/2')
      expect(replayerInstances[1].playCalls).toEqual([0])

      // Finishing last recorded visit stops at end while staying in Full session mode
      replayerInstances[1].emit('finish')
      await flushPromises()
      expect(playBtn.text()).toContain('Play all')

      // Pressing Play all again from end of last visit wraps back to first recorded visit (`demograph`)
      await playBtn.trigger('click')
      await flushPromises()
      expect(replayerInstances).toHaveLength(3)
      expect(wrapper.find('.sd-stage-route').text()).toContain('demograph')
      expect(replayerInstances[2].playCalls).toEqual([0])

      // Pausing keeps Full session mode active; Restart on visit 1 rewinds to 0
      await playBtn.trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-stage-chip.is-session').exists()).toBe(true)
      await wrapper.find('button[aria-label="Restart visit"]').trigger('click')
      await flushPromises()
      expect(replayerInstances[2].pauseCalls.at(-1)).toBe(0)

      // Seeking to end of visit 1 and pressing Play all advances to next recorded visit (`stroop`)
      await wrapper.find('.sd-scrub-input').setValue('1000')
      await playBtn.trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-stage-route').text()).toContain('stroop')

      // Restarting in Full session mode from visit 2 jumps back to visit 1 (`demograph`)
      await wrapper.find('button[aria-label="Restart visit"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-stage-route').text()).toContain('demograph')
      expect(wrapper.find('.sd-stage-chip.is-session').exists()).toBe(true)

      // Clicking a specific route pill exits Full session mode
      const routePills = wrapper.findAll('.sd-visit-pill:not(.sd-session-pill)')
      await routePills[2].trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-stage-chip.is-session').exists()).toBe(false)
      expect(playBtn.text()).toBe('Play')

      // Clicking Full session from a later visit resets to first recorded visit (`demograph`)
      await sessionBtn.trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-stage-route').text()).toContain('demograph')
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('shows a notice when DOM replay lacks an initial FullSnapshot and reports skipped corrupt chunks', async () => {
    const t0 = 1730000000000
    fetchMock.mockImplementation(async (url) => {
      if (url.includes('/interactions')) {
        return {
          participantId: 'p-corrupt',
          visits: [{ route: 'stroop', visit: 0, chunkCount: 0, eventCount: 0, tStart: t0, tEnd: t0 + 1000, hasDomReplay: true }],
          chunks: [],
        }
      }
      return {
        corruptChunkCount: 2,
        events: [
          { type: 4, timestamp: t0, data: { width: 1000, height: 700 } },
          { type: 3, timestamp: t0 + 500, data: {} },
        ],
      }
    })

    const wrapper = mount(ParticipantPlaybackPanel, {
      props: { projectId: 'proj-1', participantId: 'p-corrupt' },
    })
    await flushPromises()

    expect(replayerInstances).toHaveLength(0)
    expect(wrapper.text()).toContain('missing its initial full snapshot')
    expect(wrapper.find('.sd-stage-chip.is-skip').text()).toBe('2 corrupt chunks skipped')
  })
})
