// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { startServer, gzipped, projectConfig, type TestServer, type Browser } from './handler-helpers'
import { MAX_LOG_BATCHES_PER_SESSION } from '../../src/runtime/server/utils/telemetry-save'

vi.mock('h3', async () => (await import('./handler-helpers')).loadH3())
vi.mock('nitropack/runtime', async () => (await import('./handler-helpers')).nitroRuntime())

let server: TestServer
let browser: Browser

beforeEach(async () => {
  vi.stubEnv('SMILE_DEV_ACCESS', 'open')
  vi.stubEnv('SMILE_DASHBOARD_SCOPE', '')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  Object.assign(projectConfig, { owner: 'nyuccl', repo: 'stroop', branch: 'main' })
  server = await startServer()
  browser = server.browser()
})
afterEach(() => {
  server.close()
  vi.restoreAllMocks()
})

const enc = encodeURIComponent
const PROJECT_ID = 'nyuccl:stroop:main:live'

describe('console log capture and telemetry endpoints (#39)', () => {
  it('stores pre-consent logs, deduplicates retries, and backfills participantId after consent', async () => {
    // 1. Pre-consent log (no participant cookie required, gzipped body)
    const pre = await browser.post('/api/console-logs', gzipped({
      sessionId: 'sess-1',
      seq: 0,
      entries: [
        { time: 1000, type: 'warn', message: 'slow image', route: 'welcome' },
        { time: 1100, type: 'exception', message: 'ReferenceError: x', route: 'welcome' },
      ],
    }))
    expect(pre.status).toBe(200)
    expect(pre.body).toEqual({ success: true, seq: 0, duplicate: false })

    // Duplicate retry on (sessionId, seq) is ignored cleanly
    const dup = await browser.post('/api/console-logs', {
      sessionId: 'sess-1',
      seq: 0,
      entries: [{ time: 1000, type: 'warn', message: 'slow image' }],
    })
    expect(dup.status).toBe(200)
    expect(dup.body).toEqual({ success: true, seq: 0, duplicate: true })

    // Visible in project pre-consent view before consent
    const preList = await browser.get(`/api/projects/${enc(PROJECT_ID)}/console-logs?scope=preconsent`)
    expect(preList.status).toBe(200)
    expect(preList.body.summary).toMatchObject({ totalBatches: 1, preConsentBatches: 1, errorCount: 1, warnCount: 1 })

    // 2. Participant consents (creates row + sets signed cookie)
    const created = await browser.post('/api/participants', { data: { consented: true } })
    const pid = created.body.id as string

    // 3. Post-consent telemetry batch backfills seq 0 with participantId
    const post = await browser.post(`/api/participants/${pid}/telemetry`, {
      consoleLogs: {
        sessionId: 'sess-1',
        seq: 1,
        entries: [{ time: 2000, type: 'error', message: 'trial error', route: 'task' }],
      },
    })
    expect(post.status).toBe(200)
    expect(post.body).toEqual({ success: true, consoleLogs: { seq: 1, duplicate: false } })

    // Pre-consent list is now empty; participant logs include both batches in chronological order
    const preAfter = await browser.get(`/api/projects/${enc(PROJECT_ID)}/console-logs?scope=preconsent`)
    expect(preAfter.body.batches).toHaveLength(0)

    const pLogs = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/console-logs`)
    expect(pLogs.status).toBe(200)
    expect(pLogs.body).toMatchObject({ participantId: pid, batchCount: 2, errorCount: 2, warnCount: 1 })
    expect(pLogs.body.entries.map((e: { type: string }) => e.type)).toEqual(['warn', 'exception', 'error'])

    // Participants list reports SQL-aggregated consoleErrorCount and consoleWarnCount
    const list = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants`)
    expect(list.body[0]).toMatchObject({ id: pid, consoleErrorCount: 2, consoleWarnCount: 1 })

    // Deleting participant removes their console logs
    expect((await browser.delete(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}`)).status).toBe(200)
    expect((await browser.get(`/api/projects/${enc(PROJECT_ID)}/console-logs`)).body.batches).toHaveLength(0)
  })

  it('rejects malformed payloads with marked 400/413 and enforces the per-session batch cap with marked 429', async () => {
    for (const bad of [
      {},
      { sessionId: '', seq: 0, entries: [{ time: 1, type: 'error', message: 'x' }] },
      { sessionId: 's', seq: -1, entries: [{ time: 1, type: 'error', message: 'x' }] },
      { sessionId: 's', seq: 0, entries: [] },
      { sessionId: 's', seq: 0, entries: [{ time: 1, type: 'nope', message: 'x' }] },
    ]) {
      const res = await browser.post('/api/console-logs', bad)
      expect(res.status).toBe(400)
      expect(res.body.data).toEqual({ smile: 'refused' })
    }

    const tooMany = await browser.post('/api/console-logs', {
      sessionId: 's-many',
      seq: 0,
      entries: Array.from({ length: 201 }, (_, i) => ({ time: i, type: 'log', message: 'x' })),
    })
    expect(tooMany.status).toBe(413)
    expect(tooMany.body.data).toEqual({ smile: 'refused' })

    for (let seq = 0; seq < MAX_LOG_BATCHES_PER_SESSION; seq += 1) {
      const res = await browser.post('/api/console-logs', {
        sessionId: 's-cap',
        seq,
        entries: [{ time: seq, type: 'warn', message: 'loop' }],
      })
      expect(res.status).toBe(200)
    }
    const over = await browser.post('/api/console-logs', {
      sessionId: 's-cap',
      seq: MAX_LOG_BATCHES_PER_SESSION,
      entries: [{ time: 999, type: 'warn', message: 'one too many' }],
    })
    expect(over.status).toBe(429)
    expect(over.body.data).toEqual({ smile: 'refused' })
  })

  it('gates POST /api/participants/:id/telemetry behind participant auth and validates body', async () => {
    const created = await browser.post('/api/participants', { data: { consented: true } })
    const pid = created.body.id as string

    // Stranger without cookie is refused (403 bad-token)
    const stranger = server.browser()
    const denied = await stranger.post(`/api/participants/${pid}/telemetry`, {
      consoleLogs: { sessionId: 's', seq: 0, entries: [{ time: 1, type: 'error', message: 'x' }] },
    })
    expect(denied.status).toBe(403)

    // Empty/invalid telemetry sections refused with 400
    expect((await browser.post(`/api/participants/${pid}/telemetry`, {})).status).toBe(400)
    expect((await browser.post(`/api/participants/${pid}/telemetry`, { consoleLogs: 'bad' })).status).toBe(400)

    // Non-object entry refused with 400; non-string message and missing time normalized
    const nonObj = await browser.post(`/api/participants/${pid}/telemetry`, {
      consoleLogs: { sessionId: 's-norm', seq: 0, entries: ['not-an-object'] },
    })
    expect(nonObj.status).toBe(400)

    const norm = await browser.post(`/api/participants/${pid}/telemetry`, {
      consoleLogs: { sessionId: 's-norm', seq: 0, entries: [{ type: 'log', message: 12345 }] },
    })
    expect(norm.status).toBe(200)

    // Oversize body (>150 KB) refused with 413 on both endpoints
    const huge = { sessionId: 's-big', seq: 0, entries: [{ time: 1, type: 'log', message: 'a'.repeat(160_000) }] }
    expect((await browser.post('/api/console-logs', huge)).status).toBe(413)
    expect((await browser.post(`/api/participants/${pid}/telemetry`, { consoleLogs: huge })).status).toBe(413)

    // Unknown participant on participant logs GET returns 404
    expect((await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/missing-pid/console-logs`)).status).toBe(404)

    // Deleted participant on telemetry POST returns 404 NO_PARTICIPANT
    expect((await browser.delete(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}`)).status).toBe(200)
    const gone = await browser.post(`/api/participants/${pid}/telemetry`, {
      consoleLogs: { sessionId: 's-gone', seq: 0, entries: [{ time: 1, type: 'error', message: 'after delete' }] },
    })
    expect(gone.status).toBe(404)
    expect(gone.body.data).toEqual({ smile: 'no-participant' })
  })
})
