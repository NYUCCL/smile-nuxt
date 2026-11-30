/**
 * @fileoverview Unit tests for the telemetry append channel (core/sync/append.js).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createAppendChannel } from '../../../src/runtime/core/sync/append.js'
import { BAD_TOKEN, REFUSED } from '../../../src/runtime/shared/save-answers.js'

function makeMemoryStorage() {
  const map = new Map()
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: (k) => { map.delete(k) },
  }
}

describe('createAppendChannel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('numbers chunks sequentially, sends FIFO one at a time, and persists across reloads', async () => {
    const storage = makeMemoryStorage()
    const sent = []
    let finishFirst
    const send = vi.fn((chunk) => {
      sent.push(chunk)
      if (chunk.seq === 0) {
        return new Promise((resolve) => {
          finishFirst = () => resolve({ status: 200 })
        })
      }
      return Promise.resolve({ status: 200 })
    })

    const ch = createAppendChannel({ send, storage, storageKey: 'q' })
    ch.push(['a'])
    ch.push(['b'])
    expect(ch.pendingCount).toBe(2)
    expect(send).toHaveBeenCalledTimes(1)

    finishFirst()
    await vi.runAllTimersAsync()
    expect(sent.map(c => c.seq)).toEqual([0, 1])
    expect(ch.pendingCount).toBe(0)

    // New channel restores nextSeq from storage
    const ch2 = createAppendChannel({ send: vi.fn().mockResolvedValue({ status: 200 }), storage, storageKey: 'q' })
    ch2.push(['c'])
    await vi.runAllTimersAsync()
    expect(ch2.pendingCount).toBe(0)
    expect(JSON.parse(storage.getItem('q')).nextSeq).toBe(3)
  })

  it('drops the oldest chunk when maxQueue or maxStorageBytes is exceeded', async () => {
    const storage = makeMemoryStorage()
    const send = vi.fn().mockResolvedValue({ status: 500 })
    const ch = createAppendChannel({
      send,
      storage,
      storageKey: 'q2',
      isOnline: () => false, // queue without sending
      options: { maxQueue: 2, maxStorageBytes: 500 },
    })
    ch.push('first')
    ch.push('second')
    ch.push('third')
    expect(ch.pendingCount).toBe(2)
    const saved = JSON.parse(storage.getItem('q2'))
    expect(saved.queue.map(c => c.payload)).toEqual(['second', 'third'])
  })

  it('retries transient failures with backoff and resumes immediately on online()', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({ status: 503 })
      .mockResolvedValueOnce({ status: 200 })
    const ch = createAppendChannel({ send, random: () => 0, options: { backoffStart: 1000 } })
    ch.push({ x: 1 })
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(1)
    expect(ch.pendingCount).toBe(1)

    ch.online()
    await Promise.resolve()
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(2)
    expect(ch.pendingCount).toBe(0)
  })

  it('drops a marked 400/413 chunk and continues; stops on marked 429 or 403', async () => {
    const send = vi.fn()
      .mockResolvedValueOnce({ status: 400, marker: REFUSED })
      .mockResolvedValueOnce({ status: 200 })
    const ch = createAppendChannel({ send })
    ch.push('bad')
    ch.push('good')
    await vi.runAllTimersAsync()
    expect(send).toHaveBeenCalledTimes(2)
    expect(ch.pendingCount).toBe(0)
    expect(ch.isStopped).toBe(false)

    const ch429 = createAppendChannel({ send: vi.fn().mockResolvedValue({ status: 429, marker: REFUSED }) })
    ch429.push('over')
    await vi.runAllTimersAsync()
    expect(ch429.isStopped).toBe(true)

    const ch403 = createAppendChannel({ send: vi.fn().mockResolvedValue({ status: 403, marker: BAD_TOKEN }) })
    ch403.push('gone')
    await vi.runAllTimersAsync()
    expect(ch403.isStopped).toBe(true)
  })

  it('drains on interval and sends with keepalive on hidden() when within size cap', async () => {
    const items = ['e1']
    const send = vi.fn().mockResolvedValue({ status: 200 })
    const ch = createAppendChannel({
      drain: () => (items.length ? items.splice(0) : null),
      send,
      options: { flushInterval: 1000, keepaliveBytes: 100 },
    })
    ch.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(send).toHaveBeenCalledWith({ seq: 0, payload: ['e1'] }, { keepalive: false })

    items.push('e2')
    ch.hidden()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenLastCalledWith({ seq: 1, payload: ['e2'] }, { keepalive: true })

    // Too large for keepalive is skipped on close
    items.push('x'.repeat(200))
    ch.hidden()
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(2)

    ch.clear()
    ch.stop()
    expect(ch.pendingCount).toBe(0)
    expect(ch.isStopped).toBe(true)
  })

  it('recovers from corrupt storage, trims by maxStorageBytes, and handles storage/drain/send throws', async () => {
    const storage = makeMemoryStorage()
    storage.setItem('corrupt', '{not json')
    const send = vi.fn()
      .mockRejectedValueOnce(new Error('network blew up'))
      .mockResolvedValueOnce({ status: 200 })

    const ch = createAppendChannel({
      send,
      drain: () => {
        throw new Error('drain boom')
      },
      storage,
      storageKey: 'corrupt',
      random: () => 0,
      options: { maxStorageBytes: 60, backoffStart: 200 },
    })

    // flush() with throwing drain does not throw
    await ch.flush()
    expect(ch.pendingCount).toBe(0)

    // Pushing an entry larger than maxStorageBytes trims cleanly
    ch.push('x'.repeat(200))
    await vi.advanceTimersByTimeAsync(0)
    expect(ch.pendingCount).toBe(0)

    // Throwing send triggers backoff retry and succeeds on retry
    const chRetry = createAppendChannel({
      send,
      random: () => 0,
      options: { backoffStart: 200 },
    })
    chRetry.push('retry-me')
    await vi.advanceTimersByTimeAsync(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(chRetry.pendingCount).toBe(1)

    await vi.advanceTimersByTimeAsync(250)
    expect(send).toHaveBeenCalledTimes(2)
    expect(chRetry.pendingCount).toBe(0)
  })

  it('respects maxPerMinute throttling, maxSends cap, and storage quota errors', async () => {
    const throwingStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    const send = vi.fn().mockResolvedValue({ status: 200 })
    const ch = createAppendChannel({
      send,
      storage: throwingStorage,
      storageKey: 'quota',
      options: { maxPerMinute: 1, maxSends: 2 },
    })
    ch.push('one')
    ch.push('two')
    ch.push('three')
    await vi.advanceTimersByTimeAsync(0)
    // Only 1 sent due to maxPerMinute = 1
    expect(send).toHaveBeenCalledTimes(1)

    // After 60s window passes, second sends; pushing another hits maxSends = 2 and stops
    await vi.advanceTimersByTimeAsync(60_100)
    expect(send).toHaveBeenCalledTimes(2)
    ch.push('four')
    await vi.advanceTimersByTimeAsync(0)
    expect(ch.isStopped).toBe(true)

    // clear() on throwing storage does not throw
    expect(() => ch.clear()).not.toThrow()
  })

  it('restores queued chunks from storage and handles edge cases in hidden, online, start, push, and flush', async () => {
    const storage = makeMemoryStorage()
    storage.setItem('q-restore', JSON.stringify({
      nextSeq: 5,
      queue: [{ seq: 3, payload: 'restored' }, null, { seq: 'bad' }],
    }))
    const send = vi.fn().mockResolvedValueOnce({ status: 500 }).mockResolvedValue({ status: 200 })
    const ch = createAppendChannel({
      send,
      storage,
      storageKey: 'q-restore',
      serialize: () => {
        throw new Error('cannot serialize')
      },
    })
    expect(ch.pendingCount).toBe(1)

    // start() twice is idempotent; push(null) is ignored; default drain returns null
    ch.start()
    ch.start()
    ch.push(null)
    ch.hidden() // serialize throws -> skipped safely
    await ch.flush() // fails with 500
    expect(ch.pendingCount).toBe(1)

    // online() retries and succeeds
    ch.online()
    await vi.advanceTimersByTimeAsync(0)
    expect(ch.pendingCount).toBe(0)

    // hidden() and online() on empty queue / stopped channel are no-ops
    ch.hidden()
    ch.online()
    ch.stop()
    ch.start()
    ch.hidden()
    ch.online()
    expect(ch.isStopped).toBe(true)
  })

  it('finish() drains buffered data and lets in-flight and queued chunks finish before stopping', async () => {
    let resolveFirst
    let callCount = 0
    const send = vi.fn().mockImplementation(() => {
      callCount += 1
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveFirst = () => resolve({ status: 200 })
        })
      }
      return Promise.resolve({ status: 200 })
    })

    let pendingDrain = 'chunk-2'
    const ch = createAppendChannel({
      send,
      drain: () => {
        const out = pendingDrain
        pendingDrain = null
        return out
      },
    })

    // Start chunk-1 in flight, then call finish() which drains chunk-2 behind it
    ch.push('chunk-1')
    expect(send).toHaveBeenCalledTimes(1)
    ch.finish()
    expect(ch.isStopped).toBe(false)
    // Further pushes after finish() are ignored
    ch.push('ignored-after-finish')
    expect(ch.pendingCount).toBe(2)

    // Completing chunk-1 automatically pumps chunk-2 and then stops
    resolveFirst()
    await vi.advanceTimersByTimeAsync(0)
    await Promise.resolve()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0].payload).toBe('chunk-2')
    expect(ch.pendingCount).toBe(0)
    expect(ch.isStopped).toBe(true)

    // Calling finish() when already empty stops immediately
    const idle = createAppendChannel({ send: vi.fn() })
    idle.finish()
    idle.finish()
    expect(idle.isStopped).toBe(true)

    // Refused chunk during finish() drops it and stops once queue empties
    const refuseSend = vi.fn().mockResolvedValue({ status: 400, marker: 'refused' })
    const chRefuse = createAppendChannel({ send: refuseSend })
    chRefuse.push('bad')
    chRefuse.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(chRefuse.isStopped).toBe(true)
  })
})
