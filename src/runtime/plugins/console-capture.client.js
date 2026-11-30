/**
 * @fileoverview Client-only plugin that captures browser console output and
 * uncaught exceptions (#39) and sends numbered batches through the append
 * channel (core/sync/append.js).
 *
 * - Pre-consent (no participantId): posts to POST /api/console-logs.
 * - Post-consent (participantId set): posts to POST /api/participants/:id/telemetry,
 *   which also backfills earlier pre-consent batches for the same sessionId.
 * - Respects build-time VITE_CAPTURE_CONSOLE_LOGS and runtime overrides via
 *   api.setRuntimeConfig('captureConsoleLogs', true) in design.js.
 */
import { defineNuxtPlugin, useRouter } from '#imports'
import { watch } from 'vue'
import useSmileStore from '../stores/smilestore'
import appconfig from '../core/config.js'
import { createAppendChannel } from '../core/sync/append.js'
import { gzipText } from '../core/sync/compress.js'
import { createConsoleCapture } from '../core/telemetry/console-capture.js'

const SEND_TIMEOUT = 15_000

function createSessionId() {
  return globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function getSessionId(key, forceNew = false) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (!forceNew) {
        const existing = sessionStorage.getItem(key)
        if (existing) return existing
      }
      const id = createSessionId()
      sessionStorage.setItem(key, id)
      return id
    }
  }
  catch {
    // sessionStorage unavailable
  }
  return createSessionId()
}

function hasSessionId(key) {
  try {
    return typeof sessionStorage === 'undefined' || Boolean(sessionStorage.getItem(key))
  }
  catch {
    return true
  }
}

function browserStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  }
  catch {
    return null
  }
}

async function postJson(url, payload, keepalive) {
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
      status: err?.statusCode ?? err?.status ?? 0,
      message: String(err?.data?.statusMessage || err?.statusMessage || err),
      marker: err?.data?.data?.smile,
    }
  }
}

/** @type {import('#app').Plugin} */
export default defineNuxtPlugin(() => {
  if (typeof window === 'undefined') return

  const store = useSmileStore()
  const router = useRouter()
  const sessionKey = `${appconfig.localStorageKey}_console_session`
  const queueKey = `${appconfig.localStorageKey}_console_queue`

  let capture = null
  let channel = null
  let sessionId = null
  let removeListeners = null
  let currentRoute = store.cookieState?.lastRoute
  let currentParticipantId = store.cookieState?.participantId
  let pendingDevEntries = []
  let devFlushTimer = null

  const MAX_DEV_BUFFER = 500
  const getTelemetry = () => store.browserEphemeral?.telemetry

  // Defer Pinia mutations to a macrotask so console.* calls made during a Vue
  // render or reactive flush never trigger recursive updates.
  function flushDevEntries() {
    devFlushTimer = null
    if (pendingDevEntries.length === 0) return
    const batch = pendingDevEntries
    pendingDevEntries = []
    const t = getTelemetry()
    if (!t) return
    t.consoleLogs.push(...batch)
    if (t.consoleLogs.length > MAX_DEV_BUFFER) {
      t.consoleLogs.splice(0, t.consoleLogs.length - MAX_DEV_BUFFER)
    }
  }

  function queueDevEntry(entry) {
    pendingDevEntries.push(entry)
    if (pendingDevEntries.length > MAX_DEV_BUFFER) {
      pendingDevEntries.splice(0, pendingDevEntries.length - MAX_DEV_BUFFER)
    }
    if (!devFlushTimer) {
      devFlushTimer = setTimeout(flushDevEntries, 0)
    }
  }

  function startCapture(forceNewSession = false) {
    if (capture) return
    sessionId = getSessionId(sessionKey, forceNewSession)

    const levels = store.config?.consoleLogLevels ?? appconfig.consoleLogLevels
    const maxEntries = Number(store.config?.consoleLogMaxEntries ?? appconfig.consoleLogMaxEntries) || 1000
    const flushInterval = Number(store.config?.consoleLogFlushInterval ?? appconfig.consoleLogFlushInterval) || 5000

    const tel = getTelemetry()
    if (tel) {
      tel.consoleActive = true
      tel.consoleSessionId = sessionId
    }

    capture = createConsoleCapture({
      levels,
      maxEntries,
      getRoute: () => currentRoute,
      onThreshold: () => {
        setTimeout(() => channel?.flush(), 0)
      },
      onEntry: queueDevEntry,
    })

    channel = createAppendChannel({
      drain: () => capture?.drain() ?? null,
      storage: browserStorage(),
      storageKey: queueKey,
      isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      options: { flushInterval },
      send: async (chunk, { keepalive }) => {
        const participantId = currentParticipantId
        const batch = { sessionId, seq: chunk.seq, entries: chunk.payload }
        const url = participantId
          ? `/api/participants/${encodeURIComponent(participantId)}/telemetry`
          : '/api/console-logs'
        const body = participantId ? { consoleLogs: batch } : batch
        const res = await postJson(url, body, keepalive)
        const t = getTelemetry()
        if (t) {
          if (res.status >= 200 && res.status < 300) t.consoleBatchesSent += 1
          else if (res.status === 429 && res.marker) t.consoleActive = false
          t.consolePending = Math.max(0, (channel?.pendingCount ?? 0) - (res.status >= 200 && res.status < 300 ? 1 : 0))
        }
        return res
      },
    })

    if (tel) tel.consolePending = channel.pendingCount
    channel.start()

    const onHidden = () => {
      // Skip flushing if resetLocalState() just cleared our session key before reloading
      if (!hasSessionId(sessionKey) || store.browserEphemeral?.resetting) return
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

  function isDevNonExperimentView() {
    const rawPath = router?.currentRoute?.value?.path || window.location.pathname || '/'
    const mainView = store.dev?.mainView
    return rawPath.startsWith('/dev')
      && Boolean(mainView)
      && mainView !== 'devmode'
      && mainView !== 'presentation'
  }

  function stopCapture(drainBeforeStop = false) {
    removeListeners?.()
    removeListeners = null
    if (devFlushTimer) clearTimeout(devFlushTimer)
    devFlushTimer = null
    pendingDevEntries = []
    const oldChannel = channel
    channel = null
    if (oldChannel) {
      if (drainBeforeStop) oldChannel.finish()
      else oldChannel.stop()
    }
    capture?.detach()
    capture = null
    const tel = getTelemetry()
    if (tel) tel.consoleActive = false
  }

  watch(
    () => store.cookieState?.lastRoute,
    (route) => {
      currentRoute = route
    },
    { immediate: true },
  )

  watch(
    () => [
      Boolean(store.config?.captureConsoleLogs),
      Boolean(store.browserEphemeral?.otherTab),
      store.dev?.mainView,
      router?.currentRoute?.value?.path,
    ],
    ([enabled, otherTab]) => {
      if (enabled && !otherTab && !isDevNonExperimentView()) startCapture()
      else stopCapture(Boolean(enabled) && !otherTab)
    },
    { immediate: true },
  )

  // Flush queued pre-consent logs once the participant consents so the server backfills participantId.
  // If the participant ID changes from one participant to another (or is cleared), start a fresh
  // console session so the new participant does not share the previous participant's batch budget.
  watch(
    () => store.cookieState?.participantId,
    (id, prevId) => {
      currentParticipantId = id
      if (prevId && prevId !== id && capture) {
        channel?.clear()
        stopCapture(false)
        if (store.config?.captureConsoleLogs && !store.browserEphemeral?.otherTab && !isDevNonExperimentView()) {
          startCapture(true)
        }
        return
      }
      if (id && channel) channel.flush()
    },
    { immediate: true },
  )
})
