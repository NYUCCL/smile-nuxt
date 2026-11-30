// @ts-check
/**
 * @module sync/append
 * @description Append channel for numbered telemetry chunks (console logs #39,
 * interaction chunks #40, DOM replay chunks #40). Shares the sync loop's
 * classification and retry/backoff/offline/keepalive rules without sharing its
 * save budget (`VITE_MAX_WRITES`).
 *
 * - Each enqueued chunk gets a monotonically increasing `seq` (0, 1, 2, ...).
 * - One send in flight at a time, in FIFO order.
 * - Optional localStorage queue persists unsent chunks across reloads; when the
 *   queue hits `maxQueue` or `maxStorageBytes`, the oldest chunk is dropped
 *   first (never the participant's snapshot).
 * - Plain functions and timers: no Vue, no Pinia, no fetch. Never throws.
 */

import { classify, byteSize } from './loop.js'

const monotonic = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

export const APPEND_DEFAULTS = {
  flushInterval: 5000,
  maxQueue: 25,
  maxStorageBytes: 250_000,
  maxPerMinute: 30,
  maxSends: 500,
  backoffStart: 1000,
  backoffMax: 60_000,
  keepaliveBytes: 60_000,
}

/**
 * @typedef {object} QueuedChunk
 * @property {number} seq - Sequence number within this session/channel
 * @property {unknown} payload - Channel-specific payload
 */

/**
 * @typedef {object} AppendSendAnswer
 * @property {number} status - HTTP status (0 for no answer)
 * @property {string} [message] - Error text
 * @property {string} [marker] - Server `data.smile` marker
 */

/**
 * @typedef {object} AppendChannelDeps
 * @property {(chunk: QueuedChunk, info: { keepalive: boolean }) => Promise<AppendSendAnswer>|AppendSendAnswer} send - Sends one chunk
 * @property {() => unknown|null} [drain] - Returns buffered data to enqueue as a new chunk (or null if empty)
 * @property {(chunk: QueuedChunk) => string} [serialize] - Estimates/serializes chunk size for keepalive check
 * @property {Storage|null} [storage] - Optional Storage for surviving reloads
 * @property {string} [storageKey] - Key under `storage`
 * @property {() => boolean} [isOnline] - Whether the browser is online
 * @property {() => number} [random] - RNG in [0, 1) for backoff jitter
 * @property {Partial<typeof APPEND_DEFAULTS>} [options] - Overrides for APPEND_DEFAULTS
 */

/**
 * @param {AppendChannelDeps} deps - Channel dependencies
 */
export function createAppendChannel(deps) {
  const {
    send,
    drain = () => null,
    serialize = chunk => JSON.stringify(chunk.payload),
    storage = null,
    storageKey = '',
    isOnline = () => true,
    random = Math.random,
  } = deps
  const o = { ...APPEND_DEFAULTS, ...deps.options }

  /** @type {QueuedChunk[]} */
  let queue = []
  let nextSeq = 0
  let totalSends = 0
  /** @type {number[]} */
  let recentSends = []
  let failures = 0
  let inFlight = false
  let finishing = false
  let stopped = false
  /** @type {ReturnType<typeof setTimeout>|null} */
  let retryTimer = null
  /** @type {ReturnType<typeof setInterval>|null} */
  let intervalTimer = null

  // Restore any unsent chunks from storage
  if (storage && storageKey) {
    try {
      const raw = storage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          if (typeof parsed.nextSeq === 'number' && Number.isSafeInteger(parsed.nextSeq) && parsed.nextSeq >= 0) {
            nextSeq = parsed.nextSeq
          }
          if (Array.isArray(parsed.queue)) {
            queue = parsed.queue
              .filter(/** @param {unknown} c */ c => Boolean(c && typeof c === 'object' && typeof (/** @type {QueuedChunk} */ (c)).seq === 'number'))
              .slice(-o.maxQueue)
          }
        }
      }
    }
    catch {
      // Corrupt stored queue: start empty
    }
  }

  const persist = () => {
    if (!storage || !storageKey) return
    try {
      if (queue.length === 0) {
        storage.setItem(storageKey, JSON.stringify({ nextSeq, queue: [] }))
        return
      }
      // Drop oldest chunks until within storage byte cap
      let text = JSON.stringify({ nextSeq, queue })
      while (queue.length > 0 && byteSize(text, o.maxStorageBytes) > o.maxStorageBytes) {
        queue.shift()
        text = JSON.stringify({ nextSeq, queue })
      }
      storage.setItem(storageKey, text)
    }
    catch {
      // Quota exceeded or storage blocked: drop oldest and keep in memory
      if (queue.length > 1) queue.shift()
    }
  }

  const clearRetry = () => {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
  }

  /** @param {number} delay */
  const scheduleRetry = (delay) => {
    clearRetry()
    retryTimer = setTimeout(() => {
      retryTimer = null
      pump()
    }, delay)
  }

  /** @param {unknown} payload */
  const enqueue = (payload) => {
    if (stopped || finishing || payload === null || payload === undefined) return false
    const chunk = { seq: nextSeq, payload }
    nextSeq += 1
    queue.push(chunk)
    while (queue.length > o.maxQueue) queue.shift()
    persist()
    return true
  }

  const collect = () => {
    if (stopped) return false
    try {
      const payload = drain()
      if (payload === null || payload === undefined) return false
      return enqueue(payload)
    }
    catch {
      return false
    }
  }

  async function pump() {
    if (stopped || inFlight || queue.length === 0) return
    if (totalSends >= o.maxSends) {
      stopped = true
      clearRetry()
      return
    }
    if (!isOnline()) return

    const now = monotonic()
    recentSends = recentSends.filter(t => now - t < 60_000)
    if (recentSends.length >= o.maxPerMinute) {
      const wait = Math.max(100, (recentSends[0] ?? now) + 60_000 - now)
      scheduleRetry(wait)
      return
    }

    const head = queue[0]
    if (!head) return
    inFlight = true
    recentSends.push(now)
    totalSends += 1

    /** @type {AppendSendAnswer} */
    let res
    try {
      res = await send(head, { keepalive: false })
    }
    catch (err) {
      res = { status: 0, message: String(err) }
    }
    inFlight = false
    if (stopped) return

    const status = Number(res?.status) || 0
    // A 429 marked by our own server means the session batch cap was reached: stop retrying
    if (status === 429 && res?.marker) {
      stopped = true
      clearRetry()
      return
    }

    const kind = classify(status, res?.marker)
    if (kind === 'ok') {
      failures = 0
      if (queue[0]?.seq === head.seq) queue.shift()
      persist()
      if (queue.length > 0) pump()
      else if (finishing) stop()
      return
    }
    if (kind === 'gone') {
      stop()
      return
    }
    if (kind === 'stop' || kind === 'conflict') {
      // Unsendable chunk: drop it so later chunks can still go through
      failures = 0
      if (queue[0]?.seq === head.seq) queue.shift()
      persist()
      if (queue.length > 0) pump()
      else if (finishing) stop()
      return
    }

    // Retry with exponential backoff
    failures += 1
    const wait = Math.min(o.backoffMax, o.backoffStart * 2 ** (failures - 1)) * (0.5 + random() / 2)
    scheduleRetry(wait)
  }

  function stop() {
    stopped = true
    finishing = false
    clearRetry()
    if (intervalTimer) clearInterval(intervalTimer)
    intervalTimer = null
  }

  return {
    /** Starts the periodic flush timer. */
    start() {
      if (stopped || finishing || intervalTimer) return
      intervalTimer = setInterval(() => {
        if (collect() || queue.length > 0) pump()
      }, o.flushInterval)
    },

    /**
     * Enqueues a chunk immediately and starts pumping if idle.
     * @param {unknown} payload - Chunk payload
     */
    push(payload) {
      if (!enqueue(payload)) return
      if (!inFlight && !retryTimer) pump()
    },

    /** Drains buffered data and flushes immediately. */
    async flush() {
      collect()
      await pump()
    },

    /**
     * Stops periodic collection, drains any remaining buffered data once,
     * lets all queued and in-flight chunks finish sending in FIFO order, and
     * then stops permanently. Never drops in-flight or queued chunks.
     */
    finish() {
      if (stopped || finishing) return
      if (intervalTimer) clearInterval(intervalTimer)
      intervalTimer = null
      collect()
      finishing = true
      if (queue.length === 0 && !inFlight) {
        stop()
        return
      }
      if (!inFlight && !retryTimer) pump()
    },

    /** Page is hidden or closing: drain and send head chunk with keepalive if it fits. */
    hidden() {
      if (stopped || totalSends >= o.maxSends) return
      collect()
      const head = queue[0]
      if (!head) return
      let text
      try {
        text = serialize(head)
      }
      catch {
        return
      }
      if (byteSize(text, o.keepaliveBytes) > o.keepaliveBytes) return
      totalSends += 1
      Promise.resolve()
        .then(() => send(head, { keepalive: true }))
        .then((res) => {
          if (stopped) return
          if (classify(Number(res?.status) || 0, res?.marker) === 'ok') {
            if (queue[0]?.seq === head.seq) queue.shift()
            persist()
          }
        })
        .catch(() => {})
    },

    /** Browser came back online: retry now. */
    online() {
      if (stopped || inFlight) return
      failures = 0
      clearRetry()
      if (queue.length > 0) pump()
    },

    /** Stops permanently (reset, tab takeover, or cap reached). */
    stop,

    /** Clears persisted queue (e.g. on participant reset). */
    clear() {
      queue = []
      nextSeq = 0
      if (storage && storageKey) {
        try {
          storage.removeItem(storageKey)
        }
        catch {
          // ignored
        }
      }
    },

    get pendingCount() {
      return queue.length
    },

    get isStopped() {
      return stopped
    },
  }
}
