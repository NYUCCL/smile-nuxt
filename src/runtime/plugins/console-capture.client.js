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
import { defineNuxtPlugin } from '#imports'
import { watch } from 'vue'
import useSmileStore from '../stores/smilestore'
import appconfig from '../core/config.js'
import { createAppendChannel } from '../core/sync/append.js'
import { gzipText } from '../core/sync/compress.js'
import { createConsoleCapture } from '../core/telemetry/console-capture.js'

const SEND_TIMEOUT = 15_000

function getSessionId(key) {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const existing = sessionStorage.getItem(key)
      if (existing) return existing
      const id = globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      sessionStorage.setItem(key, id)
      return id
    }
  }
  catch {
    // sessionStorage unavailable
  }
  return globalThis.crypto?.randomUUID?.() ?? `s-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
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
  const sessionKey = `${appconfig.localStorageKey}_console_session`
  const queueKey = `${appconfig.localStorageKey}_console_queue`

  let capture = null
  let channel = null
  let sessionId = null
  let removeListeners = null

  function startCapture() {
    if (capture) return
    sessionId = getSessionId(sessionKey)

    const levels = store.config?.consoleLogLevels ?? appconfig.consoleLogLevels
    const maxEntries = Number(store.config?.consoleLogMaxEntries ?? appconfig.consoleLogMaxEntries) || 500
    const flushInterval = Number(store.config?.consoleLogFlushInterval ?? appconfig.consoleLogFlushInterval) || 5000

    capture = createConsoleCapture({
      levels,
      maxEntries,
      getRoute: () => store.cookieState?.lastRoute,
      onThreshold: () => channel?.flush(),
    })

    channel = createAppendChannel({
      drain: () => capture?.drain() ?? null,
      storage: browserStorage(),
      storageKey: queueKey,
      isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      options: { flushInterval },
      send: async (chunk, { keepalive }) => {
        const participantId = store.cookieState?.participantId
        const batch = { sessionId, seq: chunk.seq, entries: chunk.payload }
        if (participantId) {
          return postJson(`/api/participants/${encodeURIComponent(participantId)}/telemetry`, { consoleLogs: batch }, keepalive)
        }
        return postJson('/api/console-logs', batch, keepalive)
      },
    })

    channel.start()

    const onHidden = () => channel?.hidden()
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

  function stopCapture() {
    removeListeners?.()
    removeListeners = null
    capture?.detach()
    capture = null
    channel?.stop()
    channel = null
  }

  watch(
    () => Boolean(store.config?.captureConsoleLogs),
    (enabled) => {
      if (enabled && !store.browserEphemeral?.otherTab) startCapture()
      else if (!enabled) stopCapture()
    },
    { immediate: true },
  )

  // Flush queued pre-consent logs once the participant consents so the server backfills participantId
  watch(
    () => store.cookieState?.participantId,
    (id) => {
      if (id && channel) channel.flush()
    },
  )

  // Stop telemetry when another tab takes over
  watch(
    () => store.browserEphemeral?.otherTab,
    (other) => {
      if (other) stopCapture()
    },
  )
})
