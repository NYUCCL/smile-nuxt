/**
 * @fileoverview Client-only plugin that records lightweight post-consent
 * interaction telemetry (#40) on experiment views and sends gzipped binary v1
 * chunks through the append channel to `POST /api/participants/:id/telemetry`.
 *
 * - Runs only after consent (`store.cookieState.consented && participantId`).
 * - Respects `VITE_CAPTURE_INTERACTIONS` (`store.config.captureInteractions`,
 *   default true) and per-route `meta.captureInteractions === false`.
 * - Tracks route + visit index and flushes chunks on route transitions,
 *   periodic timer, buffer threshold, and pagehide/visibility hidden.
 * - Never mutates Pinia synchronously inside high-frequency DOM listeners.
 */
import { defineNuxtPlugin, useRouter } from '#imports'
import { watch } from 'vue'
import useSmileStore from '../stores/smilestore'
import appconfig from '../core/config.js'
import { createAppendChannel } from '../core/sync/append.js'
import { gzipBytes, gzipText } from '../core/sync/compress.js'
import { EVENT_TYPE, bytesToBase64, isCenterClick } from '../core/telemetry/codec.js'
import { createInteractionTracker } from '../core/telemetry/interaction-tracker.js'

const SEND_TIMEOUT = 15_000

function browserStorage() {
  try {
    return localStorage
  }
  catch {
    return null
  }
}

async function postTelemetry(url, payload, keepalive) {
  const text = JSON.stringify(payload)
  try {
    const zipped = keepalive ? null : await gzipText(text)
    await $fetch(url, {
      method: 'POST',
      headers: zipped
        ? { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }
        : { 'Content-Type': 'application/json' },
      body: zipped ?? text,
      ...(keepalive ? { keepalive: true } : { timeout: SEND_TIMEOUT }),
    })
    return { status: 200 }
  }
  catch (err) {
    return {
      status: err?.statusCode ?? 0,
      message: String(err?.statusMessage || err),
      marker: err?.data?.data?.smile,
    }
  }
}

/** @type {import('#app').Plugin} */
export default defineNuxtPlugin((nuxtApp) => {
  const store = useSmileStore()
  const router = useRouter()
  const queueKey = `${appconfig.localStorageKey}_interaction_queue`

  let tracker = null
  let channel = null
  let removeListeners = null
  let activeRoute = 'unknown'
  let activeVisit = 0
  let currentParticipantId = store.cookieState.participantId ?? null
  let pendingEvents = []
  let uiFlushTimer = null
  let layoutTimer = null

  /** Per-(route, visit) sequence counters so chunk seq restarts cleanly per visit. */
  const visitCounts = new Map()
  const visitSeqs = new Map()

  const MAX_RECENT_EVENTS = 100
  const getTelemetry = () => store.browserEphemeral.telemetry

  function describeNotableEvent(ev, route, wallTime) {
    switch (ev.type) {
      case EVENT_TYPE.CLICK:
        return {
          time: wallTime,
          kind: 'click',
          route,
          trusted: ev.isTrusted !== false,
          detail: `${ev.clickType} (${ev.x}, ${ev.y})${ev.target ? ` on ${ev.target}` : ''}${isCenterClick(ev) ? ' [center]' : ''}`,
        }
      case EVENT_TYPE.PASTE:
        return { time: wallTime, kind: 'paste', route, trusted: ev.isTrusted !== false, detail: `Pasted ${ev.charLen} chars${ev.target ? ` into ${ev.target}` : ''}` }
      case EVENT_TYPE.COPY:
        return { time: wallTime, kind: 'copy', route, trusted: ev.isTrusted !== false, detail: `Copied ${ev.charLen} chars` }
      case EVENT_TYPE.BLUR:
        return { time: wallTime, kind: 'blur', route, trusted: true, detail: 'Window blurred' }
      case EVENT_TYPE.FOCUS:
        return { time: wallTime, kind: 'focus', route, trusted: true, detail: 'Window focused' }
      case EVENT_TYPE.VISIBILITY:
        return { time: wallTime, kind: 'visibility', route, trusted: true, detail: ev.visible ? 'Tab visible' : 'Tab hidden' }
      case EVENT_TYPE.RESIZE:
        return { time: wallTime, kind: 'resize', route, trusted: true, detail: `Viewport ${ev.w}×${ev.h}` }
      case EVENT_TYPE.STEP:
        return { time: wallTime, kind: 'step', route, trusted: true, detail: `${ev.stepPath} (#${ev.stepIndex})` }
      case EVENT_TYPE.LAYOUT:
        return { time: wallTime, kind: 'layout', route, trusted: true, detail: `Wireframe snapshot (${ev.elements.length} elements)` }
      default:
        return null
    }
  }

  function flushUiCounters() {
    uiFlushTimer = null
    if (pendingEvents.length === 0) return
    const batch = pendingEvents
    pendingEvents = []
    const t = getTelemetry()
    if (!t) return
    t.interactionEvents += batch.length
    const c = t.interactionCounts
    const nowWall = Date.now()
    for (const item of batch) {
      const ev = item.ev
      if (ev.type === EVENT_TYPE.POINTER_MOVE) c.moves += 1
      else if (ev.type === EVENT_TYPE.CLICK) {
        c.clicks += 1
        if (isCenterClick(ev)) c.centerClicks += 1
      }
      else if (ev.type === EVENT_TYPE.KEY) c.keys += 1
      else if (ev.type === EVENT_TYPE.PASTE) c.pastes += 1
      else if (ev.type === EVENT_TYPE.COPY) c.copies = (c.copies ?? 0) + 1
      else if (ev.type === EVENT_TYPE.SCROLL) c.scrolls += 1
      else if (ev.type === EVENT_TYPE.BLUR) c.blurs += 1
      if (ev.isTrusted === false) c.untrusted += 1

      const notable = describeNotableEvent(ev, item.route, nowWall)
      if (notable) t.interactionRecent.push(notable)
    }
    if (t.interactionRecent.length > MAX_RECENT_EVENTS) {
      t.interactionRecent.splice(0, t.interactionRecent.length - MAX_RECENT_EVENTS)
    }
    t.interactionPending = channel?.pendingCount ?? 0
  }

  function noteEvents(ev) {
    pendingEvents.push({ ev, route: activeRoute })
    if (!uiFlushTimer) {
      uiFlushTimer = setTimeout(flushUiCounters, 250)
    }
  }

  function resolveRouteContext() {
    const rawPath = router.currentRoute.value.path || '/'
    const isDevNonExperimentView = rawPath.startsWith('/dev')
      && Boolean(store.dev?.mainView)
      && store.dev.mainView !== 'devmode'
      && store.dev.mainView !== 'presentation'
    const stripped = rawPath.replace(/^\/(?:dev|presentation)(?=\/|$)/, '') || '/'
    const timeline = nuxtApp.$timeline
    const view = timeline ? timeline.getViewForPath(stripped) : null
    const name = view?.name || store.cookieState.lastRoute || 'unknown'
    const disabled = isDevNonExperimentView || view?.meta?.captureInteractions === false
    return { name, disabled }
  }

  function nextVisitFor(routeName) {
    const count = visitCounts.get(routeName) ?? 0
    visitCounts.set(routeName, count + 1)
    return count
  }

  function nextSeqFor(routeName, visit) {
    const key = `${routeName}#${visit}`
    const seq = visitSeqs.get(key) ?? 0
    visitSeqs.set(key, seq + 1)
    return seq
  }

  function drainEncodedChunk() {
    if (!tracker) return null
    const drained = tracker.drain()
    if (!drained) return null
    const route = activeRoute
    const visit = activeVisit
    const seq = nextSeqFor(route, visit)
    return {
      route,
      visit,
      seq,
      stream: bytesToBase64(drained.bytes),
      encoding: 'raw',
      aggregates: drained.aggregates,
    }
  }

  function scheduleLayoutSnapshot() {
    if (layoutTimer) clearTimeout(layoutTimer)
    layoutTimer = setTimeout(() => {
      layoutTimer = null
      tracker?.captureLayout()
    }, 150)
  }

  function startTracking() {
    if (tracker) return
    const { name, disabled } = resolveRouteContext()
    if (disabled) return

    activeRoute = name
    activeVisit = nextVisitFor(name)

    const tel = getTelemetry()
    tel.interactionActive = true
    tel.interactionRoute = activeRoute
    tel.interactionVisit = activeVisit

    const flushInterval = Number(store.config.consoleLogFlushInterval) || 5000

    tracker = createInteractionTracker({
      onEvent: noteEvents,
      onThreshold: () => {
        setTimeout(() => channel?.flush(), 0)
      },
    })

    channel = createAppendChannel({
      drain: drainEncodedChunk,
      storage: browserStorage(),
      storageKey: queueKey,
      isOnline: () => navigator.onLine !== false,
      options: { flushInterval },
      send: async (chunk, { keepalive }) => {
        const pid = currentParticipantId
        if (!pid) return { status: 400, marker: 'refused' }
        const p = chunk.payload
        let streamB64 = p.stream
        let encoding = p.encoding
        // Compress binary stream before wrapping in JSON when not using keepalive
        if (!keepalive && encoding === 'raw') {
          const rawStr = atob(streamB64)
          const rawBytes = new Uint8Array(rawStr.length)
          for (let i = 0; i < rawStr.length; i += 1) rawBytes[i] = rawStr.charCodeAt(i)
          const gz = await gzipBytes(rawBytes)
          if (gz) {
            streamB64 = bytesToBase64(gz)
            encoding = 'gzip'
          }
        }
        const res = await postTelemetry(
          `/api/participants/${encodeURIComponent(pid)}/telemetry`,
          {
            interactions: {
              route: p.route,
              visit: p.visit,
              seq: p.seq,
              stream: streamB64,
              encoding,
            },
          },
          keepalive,
        )
        const t = getTelemetry()
        const ok = res.status >= 200 && res.status < 300
        if (ok) t.interactionChunksSent += 1
        t.interactionPending = Math.max(0, (channel?.pendingCount ?? 0) - (ok ? 1 : 0))
        return res
      },
    })

    channel.start()
    scheduleLayoutSnapshot()

    const onHidden = () => {
      if (!currentParticipantId) return
      channel?.hidden()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onHidden()
    }
    const onOnline = () => channel?.online()

    window.addEventListener('pagehide', onHidden)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnline)

    removeListeners = () => {
      window.removeEventListener('pagehide', onHidden)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', onOnline)
    }
  }

  function stopTracking(clearQueue = false) {
    removeListeners?.()
    removeListeners = null
    if (uiFlushTimer) clearTimeout(uiFlushTimer)
    uiFlushTimer = null
    pendingEvents = []
    if (layoutTimer) clearTimeout(layoutTimer)
    layoutTimer = null
    const oldChannel = channel
    channel = null
    if (tracker) {
      if (!clearQueue && oldChannel && currentParticipantId) {
        oldChannel.flush().finally(() => oldChannel.stop())
      }
      else if (oldChannel) {
        if (clearQueue) oldChannel.clear()
        oldChannel.stop()
      }
      tracker.detach()
      tracker = null
    }
    else if (oldChannel) {
      if (clearQueue) oldChannel.clear()
      oldChannel.stop()
    }
    const tel = getTelemetry()
    tel.interactionActive = false
    if (clearQueue) {
      tel.interactionEvents = 0
      tel.interactionChunksSent = 0
      tel.interactionPending = 0
      tel.interactionRecent.splice(0, tel.interactionRecent.length)
      Object.keys(tel.interactionCounts).forEach((k) => {
        tel.interactionCounts[k] = 0
      })
    }
  }

  function syncActiveState() {
    const enabled = store.config.captureInteractions !== false
    const consented = Boolean(store.cookieState.consented)
    const pid = store.cookieState.participantId
    const otherTab = Boolean(store.browserEphemeral.otherTab)
    const { disabled } = resolveRouteContext()
    if (enabled && consented && pid && !otherTab && !disabled) {
      startTracking()
    }
    else {
      stopTracking(false)
    }
  }

  // Watch consent, participantId, config, otherTab, and dev sub-view
  watch(
    () => [
      Boolean(store.cookieState.consented),
      store.cookieState.participantId,
      store.config.captureInteractions !== false,
      Boolean(store.browserEphemeral.otherTab),
      store.dev?.mainView,
    ],
    ([, pid], prev = []) => {
      const prevPid = prev[1]
      currentParticipantId = pid ?? null
      if (prevPid && prevPid !== pid) {
        visitCounts.clear()
        visitSeqs.clear()
        stopTracking(true)
      }
      syncActiveState()
    },
    { immediate: true },
  )

  // Flush and rotate route/visit on route navigation
  watch(
    () => [router.currentRoute.value.path, store.cookieState.lastRoute],
    () => {
      const { name, disabled } = resolveRouteContext()
      if (disabled) {
        stopTracking(false)
        return
      }
      if (!tracker) {
        syncActiveState()
        return
      }
      if (name !== activeRoute) {
        channel?.flush()
        activeRoute = name
        activeVisit = nextVisitFor(name)
        const tel = getTelemetry()
        tel.interactionRoute = activeRoute
        tel.interactionVisit = activeVisit
        scheduleLayoutSnapshot()
      }
    },
  )

  // Record stepper step transitions & wireframe snapshot when active view's stepper moves
  watch(
    () => {
      const stepState = store.localState.viewSteppers[activeRoute]
      return stepState?.data?.stepperState?.paths ?? stepState?.data?.index ?? null
    },
    (val, prev) => {
      if (!tracker || val === null || val === prev) return
      const pathStr = Array.isArray(val) ? val.join('/') : String(val)
      const idx = store.localState.viewSteppers[activeRoute]?.data?.index ?? 0
      tracker.recordStep(pathStr, idx)
      scheduleLayoutSnapshot()
    },
    { deep: true },
  )

  // Expose recordStep / captureLayout hook on nuxtApp for custom views if needed
  return {
    provide: {
      interactionTracker: {
        recordStep: (stepPath, stepIndex = 0) => tracker?.recordStep(stepPath, stepIndex),
        captureLayout: () => tracker?.captureLayout(),
        flush: () => channel?.flush(),
      },
    },
  }
})
