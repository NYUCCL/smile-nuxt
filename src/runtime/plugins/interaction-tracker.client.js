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
import { createDomRecorder, resolveDomRecordConfig } from '../core/telemetry/dom-recorder.js'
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
  const visitsKey = `${appconfig.localStorageKey}_interaction_visits`

  let tracker = null
  let channel = null
  let domRecorder = null
  let domChannel = null
  let domStartTimer = null
  let domStartToken = 0
  let rrwebPromise = null
  let removeListeners = null
  let activeRoute = 'unknown'
  let activeVisit = 0
  let domRoute = 'unknown'
  let domVisit = 0
  let currentParticipantId = store.cookieState.participantId ?? null
  let pendingEvents = []
  let uiFlushTimer = null

  /** Per-(route, visit) sequence counters; visitCounts persists across reloads per participant. */
  const visitCounts = new Map()
  const visitSeqs = new Map()
  const domVisitSeqs = new Map()

  function loadPersistedVisits(pid) {
    visitCounts.clear()
    if (!pid) return
    const st = browserStorage()
    if (!st) return
    try {
      const raw = st.getItem(visitsKey)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (parsed?.participantId === pid && parsed.counts && typeof parsed.counts === 'object') {
        for (const [route, count] of Object.entries(parsed.counts)) {
          if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) {
            visitCounts.set(route, count)
          }
        }
      }
    }
    catch {
      // Ignore corrupt persisted visits
    }
  }

  function persistVisits() {
    if (!currentParticipantId) return
    const st = browserStorage()
    if (!st) return
    try {
      st.setItem(visitsKey, JSON.stringify({
        participantId: currentParticipantId,
        counts: Object.fromEntries(visitCounts.entries()),
      }))
    }
    catch {
      // Storage blocked or quota exceeded
    }
  }

  function clearPersistedVisits() {
    visitCounts.clear()
    const st = browserStorage()
    if (!st) return
    try {
      st.removeItem(visitsKey)
    }
    catch {
      // Storage blocked
    }
  }

  loadPersistedVisits(currentParticipantId)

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
    const domConfig = isDevNonExperimentView
      ? null
      : resolveDomRecordConfig(store.config.recordDOM, view?.meta?.recordDOM)
    return { name, disabled, domConfig, isDevNonExperimentView }
  }

  function nextVisitFor(routeName) {
    const stored = visitCounts.get(routeName) ?? 0
    // Fallback floor from routeOrder in case localStorage was cleared across a reload
    const priorInOrder = Array.isArray(store.data?.routeOrder)
      ? Math.max(0, store.data.routeOrder.filter(r => r?.route === routeName).length - 1)
      : 0
    const visit = Math.max(stored, priorInOrder)
    visitCounts.set(routeName, visit + 1)
    persistVisits()
    return visit
  }

  function nextSeqFor(routeName, visit) {
    const key = `${routeName}#${visit}`
    const seq = visitSeqs.get(key) ?? 0
    visitSeqs.set(key, seq + 1)
    return seq
  }

  function nextDomSeqFor(routeName, visit) {
    const key = `${routeName}#${visit}`
    const seq = domVisitSeqs.get(key) ?? 0
    domVisitSeqs.set(key, seq + 1)
    return seq
  }

  function drainDomChunk() {
    if (!domRecorder) return null
    const drained = domRecorder.drain()
    if (!drained) return null
    const route = domRoute
    const visit = domVisit
    const seq = nextDomSeqFor(route, visit)
    return {
      participantId: currentParticipantId,
      route,
      visit,
      seq,
      stream: bytesToBase64(drained.bytes),
      encoding: 'raw',
    }
  }

  function ensureWindowListeners() {
    if (removeListeners) return
    const onHidden = () => {
      if (!currentParticipantId || store.browserEphemeral?.resetting) return
      channel?.hidden()
      domChannel?.hidden()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') onHidden()
    }
    const onOnline = () => {
      channel?.online()
      domChannel?.online()
    }
    window.addEventListener('pagehide', onHidden)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('online', onOnline)
    removeListeners = () => {
      window.removeEventListener('pagehide', onHidden)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('online', onOnline)
    }
  }

  function cleanupWindowListenersIfIdle() {
    if (!tracker && !domRecorder && removeListeners) {
      removeListeners()
      removeListeners = null
    }
  }

  async function maybeGzipBase64(streamB64, encoding, keepalive) {
    if (keepalive || encoding !== 'raw') return { stream: streamB64, encoding }
    const rawStr = atob(streamB64)
    const rawBytes = new Uint8Array(rawStr.length)
    for (let i = 0; i < rawStr.length; i += 1) rawBytes[i] = rawStr.charCodeAt(i)
    const gz = await gzipBytes(rawBytes)
    if (gz) return { stream: bytesToBase64(gz), encoding: 'gzip' }
    return { stream: streamB64, encoding }
  }

  function stopDomRecording(clearQueue = false) {
    domStartToken += 1
    if (domStartTimer) {
      clearTimeout(domStartTimer)
      domStartTimer = null
    }
    const oldChannel = domChannel
    domChannel = null
    if (oldChannel) {
      if (!clearQueue && domRecorder && currentParticipantId) {
        oldChannel.finish()
      }
      else {
        if (clearQueue) oldChannel.clear()
        oldChannel.stop()
      }
    }
    if (domRecorder) {
      domRecorder.stop()
      domRecorder = null
    }
    cleanupWindowListenersIfIdle()
  }

  function startDomRecording(routeName, visitNum, domConfig) {
    stopDomRecording(false)
    const token = ++domStartToken
    domRoute = routeName
    domVisit = visitNum

    // Wait briefly so the new route component finishes mounting before rrweb snapshots the DOM
    domStartTimer = setTimeout(async () => {
      domStartTimer = null
      if (token !== domStartToken || !currentParticipantId) return
      rrwebPromise ||= import('rrweb').catch((err) => {
        rrwebPromise = null
        console.warn('[SMILE DOM replay] Could not load rrweb:', err)
        return null
      })
      const rrweb = await rrwebPromise
      if (token !== domStartToken || !currentParticipantId || typeof rrweb?.record !== 'function') return

      const flushInterval = Number(store.config.consoleLogFlushInterval) || 5000
      domRecorder = createDomRecorder({
        recordFn: rrweb.record,
        config: domConfig,
        onThreshold: () => {
          setTimeout(() => domChannel?.flush(), 0)
        },
      })

      // Keep DOM replay chunks in memory (storage: null) so large uncompressed
      // initial snapshots are never dropped by localStorage byte caps before
      // send() gzips them, and never compete with participant data quota.
      domChannel = createAppendChannel({
        drain: drainDomChunk,
        storage: null,
        isOnline: () => navigator.onLine !== false,
        options: { flushInterval, maxQueue: 20 },
        send: async (chunk, { keepalive }) => {
          const pid = currentParticipantId
          if (!pid) return { status: 400, marker: 'refused' }
          const p = chunk.payload
          if (p.participantId && p.participantId !== pid) {
            return { status: 200 }
          }
          const compressed = await maybeGzipBase64(p.stream, p.encoding, keepalive)
          const res = await postTelemetry(
            `/api/participants/${encodeURIComponent(pid)}/telemetry`,
            {
              domReplay: {
                route: p.route,
                visit: p.visit,
                seq: p.seq,
                stream: compressed.stream,
                encoding: compressed.encoding,
              },
            },
            keepalive,
          )
          if (res.status >= 400) {
            console.warn(`[SMILE DOM replay] Upload failed (${res.status}): ${res.message || 'unknown error'}`)
          }
          return res
        },
      })
      domChannel.start()
      ensureWindowListeners()
      // Promptly flush the initial full DOM snapshot once buffered
      setTimeout(() => {
        if (token === domStartToken) domChannel?.flush()
      }, 400)
    }, 120)
  }

  function syncDomRecording(canRecord, name, domConfig) {
    if (canRecord && domConfig) {
      const visitNum = tracker ? activeVisit : (domRoute === name ? domVisit : nextVisitFor(name))
      if (!domRecorder || domRoute !== name || domVisit !== visitNum) {
        startDomRecording(name, visitNum, domConfig)
      }
    }
    else {
      stopDomRecording(false)
    }
  }

  function drainEncodedChunk() {
    if (!tracker) return null
    const drained = tracker.drain()
    if (!drained) return null
    const route = activeRoute
    const visit = activeVisit
    const seq = nextSeqFor(route, visit)
    return {
      participantId: currentParticipantId,
      route,
      visit,
      seq,
      stream: bytesToBase64(drained.bytes),
      encoding: 'raw',
      aggregates: drained.aggregates,
    }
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
        // Never upload a stale persisted chunk from a previous participant
        if (p.participantId && p.participantId !== pid) {
          return { status: 200 }
        }
        const compressed = await maybeGzipBase64(p.stream, p.encoding, keepalive)
        const res = await postTelemetry(
          `/api/participants/${encodeURIComponent(pid)}/telemetry`,
          {
            interactions: {
              route: p.route,
              visit: p.visit,
              seq: p.seq,
              stream: compressed.stream,
              encoding: compressed.encoding,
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
    ensureWindowListeners()
  }

  function stopTracking(clearQueue = false) {
    if (uiFlushTimer) clearTimeout(uiFlushTimer)
    uiFlushTimer = null
    pendingEvents = []
    const oldChannel = channel
    channel = null
    if (oldChannel) {
      if (!clearQueue && tracker && currentParticipantId) {
        oldChannel.finish()
      }
      else {
        if (clearQueue) oldChannel.clear()
        oldChannel.stop()
      }
    }
    else if (clearQueue) {
      try {
        browserStorage()?.removeItem(queueKey)
      }
      catch {
        // Storage blocked
      }
    }
    if (tracker) {
      tracker.detach()
      tracker = null
    }
    cleanupWindowListenersIfIdle()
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
    const { name, disabled, domConfig } = resolveRouteContext()
    const canRecord = consented && Boolean(pid) && !otherTab

    if (canRecord && enabled && !disabled) {
      startTracking()
    }
    else {
      stopTracking(false)
    }
    syncDomRecording(canRecord, name, domConfig)
  }

  // Watch consent, participantId, config, otherTab, and dev sub-view
  watch(
    () => [
      Boolean(store.cookieState.consented),
      store.cookieState.participantId,
      store.config.captureInteractions !== false,
      store.config.recordDOM,
      Boolean(store.browserEphemeral.otherTab),
      store.dev?.mainView,
    ],
    ([, pid], prev = []) => {
      const prevPid = prev[1]
      currentParticipantId = pid ?? null
      if (prevPid && prevPid !== pid) {
        clearPersistedVisits()
        visitSeqs.clear()
        domVisitSeqs.clear()
        stopTracking(true)
        stopDomRecording(true)
      }
      else if (!prevPid && pid) {
        loadPersistedVisits(pid)
      }
      syncActiveState()
    },
    { immediate: true },
  )

  // Flush and rotate route/visit on route navigation
  watch(
    () => [router.currentRoute.value.path, store.cookieState.lastRoute],
    () => {
      const { name, disabled, domConfig } = resolveRouteContext()
      if (disabled) {
        stopTracking(false)
      }
      else if (!tracker) {
        syncActiveState()
        return
      }
      else if (name !== activeRoute) {
        channel?.flush()
        activeRoute = name
        activeVisit = nextVisitFor(name)
        const tel = getTelemetry()
        tel.interactionRoute = activeRoute
        tel.interactionVisit = activeVisit
      }

      // Rotate or stop opt-in rrweb DOM recording for the new route
      const canRecord = Boolean(store.cookieState.consented)
        && Boolean(currentParticipantId)
        && !store.browserEphemeral.otherTab
      syncDomRecording(canRecord, name, domConfig)
    },
  )

  // Record stepper step transitions when active view's stepper moves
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
