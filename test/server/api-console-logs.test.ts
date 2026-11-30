// @vitest-environment node
import { gzipSync } from 'node:zlib'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { startServer, gzipped, projectConfig, type TestServer, type Browser } from './handler-helpers'
import * as schema from '../../src/runtime/server/database/schema'
import {
  MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT,
  MAX_DOM_REPLAY_STREAM_BYTES,
  MAX_INTERACTION_STREAM_BYTES,
  MAX_LOG_BATCHES_PER_SESSION,
  MAX_PRECONSENT_LOG_BATCHES_PER_PROJECT,
  parseDomReplayChunk,
  parseInteractionChunk,
} from '../../src/runtime/server/utils/telemetry-save'
import { EVENT_TYPE, encodeInteractionChunk, decodeInteractionChunk, bytesToBase64, base64ToBytes } from '../../src/runtime/core/telemetry/codec.js'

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

describe('interaction telemetry ingest, manifest, and human-detection aggregates (#40)', () => {
  it('stores raw and gzipped binary v1 chunks, deduplicates retries, serves manifest/streams, and exposes SQL flags', async () => {
    const created = await browser.post('/api/participants', { data: { consented: true } })
    const pid = created.body.id as string

    const rawChunk0 = encodeInteractionChunk({
      tStartWallMs: 1730000000000,
      viewportW: 1200,
      viewportH: 800,
      events: [
        // 5 untrusted center clicks with 0 pointer moves -> triggers untrusted_events, no_pointer_moves, center_clicks
        ...Array.from({ length: 5 }, (_, i) => ({
          t: i * 100,
          type: EVENT_TYPE.CLICK,
          x: 200,
          y: 200,
          relX: 128,
          relY: 128,
          targetW: 100,
          targetH: 40,
          target: 'button#next',
          button: 0,
          clickType: 'click',
          isTrusted: i > 0,
        })),
        { t: 600, type: EVENT_TYPE.PASTE, charLen: 50, target: 'textarea#ans', isTrusted: true },
        { t: 700, type: EVENT_TYPE.BLUR },
        { t: 800, type: EVENT_TYPE.VISIBILITY, visible: false },
        { t: 1800, type: EVENT_TYPE.VISIBILITY, visible: true },
      ],
    })

    // 1. Store raw base64 chunk
    const r0 = await browser.post(`/api/participants/${pid}/telemetry`, {
      interactions: { route: 'stroop', visit: 0, seq: 0, stream: bytesToBase64(rawChunk0), encoding: 'raw' },
    })
    expect(r0.status).toBe(200)
    expect(r0.body).toEqual({
      success: true,
      interactions: { route: 'stroop', visit: 0, seq: 0, eventCount: 9, duplicate: false },
    })

    // Duplicate retry on (participant, route, visit, seq) is ignored cleanly
    const dup = await browser.post(`/api/participants/${pid}/telemetry`, {
      interactions: { route: 'stroop', visit: 0, seq: 0, stream: bytesToBase64(rawChunk0), encoding: 'raw' },
    })
    expect(dup.status).toBe(200)
    expect(dup.body.interactions.duplicate).toBe(true)

    // 2. Store gzipped base64 chunk on a second route
    const rawChunk1 = encodeInteractionChunk({
      tStartWallMs: 1730000010000,
      viewportW: 1200,
      viewportH: 800,
      events: [
        { t: 0, type: EVENT_TYPE.KEY, ikiMs: 80, dwellMs: 50, category: 'char', isTrusted: true },
      ],
    })
    const gzStream = gzipSync(Buffer.from(rawChunk1)).toString('base64')
    const r1 = await browser.post(`/api/participants/${pid}/telemetry`, {
      interactions: { route: 'feedback', visit: 0, seq: 0, stream: gzStream, encoding: 'gzip' },
    })
    expect(r1.status).toBe(200)
    expect(r1.body.interactions).toMatchObject({ route: 'feedback', visit: 0, seq: 0, eventCount: 1, duplicate: false })

    // Attach private_data with webdriver: true so webdriver flag is tested end-to-end
    const now = new Date()
    await server.db.insert(schema.privateData).values({
      id: `priv-${pid}`,
      participantId: pid,
      data: { browserFingerprint: { webdriver: true } },
      createdAt: now,
      updatedAt: now,
    })

    // 3. Manifest without streams
    const manifest = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/interactions`)
    expect(manifest.status).toBe(200)
    expect(manifest.body.webdriver).toBe(true)
    expect(manifest.body.totals).toMatchObject({
      chunkCount: 2,
      eventCount: 10,
      moveCount: 0,
      clickCount: 5,
      centerClickCount: 5,
      keyCount: 1,
      pasteCount: 1,
      untrustedCount: 1,
      blurCount: 1,
      hiddenMs: 1000,
    })
    expect(manifest.body.visits).toHaveLength(2)
    expect(manifest.body.chunks).toBeUndefined()

    // 4. With includeStreams=1 filtered by route & visit -> returns decodable binary v1 stream
    const withStreams = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/interactions?includeStreams=1&route=stroop&visit=0`)
    expect(withStreams.status).toBe(200)
    expect(withStreams.body.chunks).toHaveLength(1)
    const decoded = decodeInteractionChunk(base64ToBytes(withStreams.body.chunks[0].stream))
    expect(decoded.events).toHaveLength(9)

    // 5. Participants list & stats include SQL-aggregated counts and human-detection flags
    const list = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants`)
    expect(list.body[0].interactionSummary).toMatchObject({ clickCount: 5, centerClickCount: 5, untrustedCount: 1 })
    expect(list.body[0].telemetryFlags.map((f: { code: string }) => f.code)).toEqual([
      'untrusted_events',
      'webdriver',
      'no_pointer_moves',
      'center_clicks',
      'heavy_paste',
    ])
    expect(list.body[0].telemetryFlags[1].description).toContain('navigator.webdriver === true')

    const stats = await browser.get(`/api/projects/${enc(PROJECT_ID)}/stats`)
    expect(stats.status).toBe(200)
    expect(stats.body.humanDetection.tracked).toBe(1)
    expect(stats.body.humanDetection.flagged).toBe(1)
    expect(stats.body.humanDetection.flags.length).toBeGreaterThanOrEqual(3)

    // 6. Malformed interaction payloads are refused with 400
    for (const bad of [
      { interactions: 'not-an-object' },
      { interactions: { route: '', visit: 0, seq: 0, stream: 'AA==' } },
      { interactions: { route: 'task', visit: -1, seq: 0, stream: 'AA==' } },
      { interactions: { route: 'task', visit: 0, seq: -1, stream: 'AA==' } },
      { interactions: { route: 'task', visit: 0, seq: 0, stream: '' } },
      { interactions: { route: 'task', visit: 0, seq: 0, stream: 'AA==', encoding: 'brotli' } },
      { interactions: { route: 'task', visit: 0, seq: 0, stream: 'not-gzip', encoding: 'gzip' } },
      { interactions: { route: 'task', visit: 0, seq: 0, stream: Buffer.from([99, 0, 0, 0]).toString('base64'), encoding: 'raw' } },
    ]) {
      const res = await browser.post(`/api/participants/${pid}/telemetry`, bad)
      expect(res.status).toBe(400)
    }

    // Oversize raw interaction stream (> 200 KB) refused with 413
    const oversize = parseInteractionChunk({
      route: 'task', visit: 0, seq: 0, encoding: 'raw',
      stream: Buffer.alloc(MAX_INTERACTION_STREAM_BYTES + 1).toString('base64'),
    })
    expect(oversize).toMatchObject({ ok: false, status: 413 })

    // Unknown participant on interactions GET returns 404
    expect((await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/missing-pid/interactions`)).status).toBe(404)

    // Geo endpoint resolves public IPs (mocked) and handles empty/duplicate IPs gracefully
    const noIpGeo = await browser.get(`/api/projects/${enc(PROJECT_ID)}/geo`)
    expect(noIpGeo.status).toBe(200)
    expect(noIpGeo.body).toMatchObject({ source: 'none', uniqueIps: 0, duplicateIps: 0 })

    await server.db.update(schema.privateData).set({
      data: { browserFingerprint: { ip: '8.8.8.8', webdriver: true } },
    })
    // Add two more participants (one sharing 8.8.8.8, one with an unresolvable IP) to test dedup & fail caching
    const now2 = new Date()
    await server.db.insert(schema.participants).values([
      { id: 'p-dup', projectId: PROJECT_ID, data: {}, createdAt: now2, updatedAt: now2 },
      { id: 'p-badip', projectId: PROJECT_ID, data: {}, createdAt: now2, updatedAt: now2 },
    ])
    await server.db.insert(schema.privateData).values([
      { id: 'priv-dup', participantId: 'p-dup', data: { browserFingerprint: { ip: '8.8.8.8' } }, createdAt: now2, updatedAt: now2 },
      { id: 'priv-badip', participantId: 'p-badip', data: { browserFingerprint: { ip: '9.9.9.9' } }, createdAt: now2, updatedAt: now2 },
    ])

    const origFetch = globalThis.fetch
    // Offline/error lookup fails gracefully without throwing
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline')
    }))
    try {
      const offlineGeo = await browser.get(`/api/projects/${enc(PROJECT_ID)}/geo`)
      expect(offlineGeo.status).toBe(200)
      expect(offlineGeo.body).toMatchObject({ source: 'none', uniqueIps: 2, duplicateIps: 1 })
    }
    finally {
      vi.stubGlobal('fetch', origFetch)
    }

    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [
        { status: 'success', query: '8.8.8.8', country: 'United States', regionName: 'New York', city: 'New York', lat: 40.71, lon: -74.01 },
        { status: 'fail', query: '9.9.9.9' },
      ],
    })))
    try {
      const ipGeo = await browser.get(`/api/projects/${enc(PROJECT_ID)}/geo`)
      expect(ipGeo.status).toBe(200)
      expect(ipGeo.body).toMatchObject({
        source: 'ip',
        uniqueIps: 2,
        duplicateIps: 1,
        countries: [{ label: 'United States', value: 2 }],
        cities: [{ label: 'New York, New York, United States', value: 2 }],
      })
      expect(ipGeo.body.points).toHaveLength(1)
    }
    finally {
      vi.stubGlobal('fetch', origFetch)
    }

    // Deleting participant cascades interaction_chunks
    expect((await browser.delete(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}`)).status).toBe(200)
  })

  it('stores gzipped and raw rrweb DOM replay chunks idempotently and serves them via GET /dom-replay', async () => {
    const created = await browser.post('/api/participants', { data: { consented: true } })
    expect(created.status).toBe(200)
    const pid = created.body.id as string

    const t0 = 1730000000000
    const chunk0Events = [
      { type: 4, timestamp: t0, data: { href: 'http://localhost/demograph', width: 1280, height: 800 } },
      { type: 2, timestamp: t0 + 10, data: { node: { type: 0, id: 1, childNodes: [] } } },
    ]
    const chunk1Events = [
      { type: 3, timestamp: t0 + 500, data: { source: 2, type: 2, id: 1, x: 100, y: 200 } },
    ]

    // Raw base64 JSON chunk
    const rawB64 = Buffer.from(JSON.stringify(chunk0Events), 'utf8').toString('base64')
    const r0 = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'demograph', visit: 0, seq: 0, stream: rawB64, encoding: 'raw' },
    })
    expect(r0.status).toBe(200)
    expect(r0.body.domReplay).toMatchObject({ route: 'demograph', visit: 0, seq: 0, eventCount: 2, duplicate: false })

    // Duplicate retry is idempotent
    const r0Dup = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'demograph', visit: 0, seq: 0, stream: rawB64, encoding: 'raw' },
    })
    expect(r0Dup.status).toBe(200)
    expect(r0Dup.body.domReplay.duplicate).toBe(true)

    // Gzipped base64 JSON chunk
    const gzB64 = gzipSync(Buffer.from(JSON.stringify(chunk1Events), 'utf8')).toString('base64')
    const r1 = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'demograph', visit: 0, seq: 1, stream: gzB64, encoding: 'gzip' },
    })
    expect(r1.status).toBe(200)
    expect(r1.body.domReplay).toMatchObject({ route: 'demograph', visit: 0, seq: 1, eventCount: 1, duplicate: false })

    // Interactions manifest includes DOM-only visits with hasDomReplay: true
    const manifest = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/interactions`)
    expect(manifest.status).toBe(200)
    expect(manifest.body.visits).toHaveLength(1)
    expect(manifest.body.visits[0]).toMatchObject({
      route: 'demograph',
      visit: 0,
      hasDomReplay: true,
      tStart: t0,
      tEnd: t0 + 500,
    })

    // GET /dom-replay returns concatenated sorted events for the requested route+visit
    const replay = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/dom-replay?route=demograph&visit=0`)
    expect(replay.status).toBe(200)
    expect(replay.body).toMatchObject({
      participantId: pid,
      route: 'demograph',
      visit: 0,
      chunkCount: 2,
      eventCount: 3,
      tStart: t0,
      tEnd: t0 + 500,
    })
    expect(replay.body.events.map((e: { type: number }) => e.type)).toEqual([4, 2, 3])

    // Unfiltered GET /dom-replay also works; unknown participant returns 404
    const replayAll = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/dom-replay`)
    expect(replayAll.status).toBe(200)
    expect(replayAll.body.eventCount).toBe(3)
    expect((await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/missing-pid/dom-replay`)).status).toBe(404)

    // Malformed domReplay payloads are refused with 400
    for (const bad of [
      { domReplay: 'not-an-object' },
      { domReplay: { route: '', visit: 0, seq: 0, stream: rawB64 } },
      { domReplay: { route: 'demograph', visit: -1, seq: 0, stream: rawB64 } },
      { domReplay: { route: 'demograph', visit: 0, seq: -1, stream: rawB64 } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: '' } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: rawB64, encoding: 'brotli' } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: 'not-gzip', encoding: 'gzip' } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: Buffer.from('{bad', 'utf8').toString('base64'), encoding: 'raw' } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: Buffer.from('[]', 'utf8').toString('base64'), encoding: 'raw' } },
      { domReplay: { route: 'demograph', visit: 0, seq: 0, stream: Buffer.from('[{"type":"bad"}]', 'utf8').toString('base64'), encoding: 'raw' } },
    ]) {
      const res = await browser.post(`/api/participants/${pid}/telemetry`, bad)
      expect(res.status).toBe(400)
    }

    // Oversize raw DOM replay chunk refused with 413
    const oversizeDom = parseDomReplayChunk({
      route: 'demograph',
      visit: 0,
      seq: 0,
      encoding: 'raw',
      stream: Buffer.alloc(MAX_DOM_REPLAY_STREAM_BYTES + 1).toString('base64'),
    })
    expect(oversizeDom).toMatchObject({ ok: false, status: 413 })

    // Second DOM visit + interaction visit on another route exercises multi-visit sorting and route+visit stream filtering
    const chunk2Events = [{ type: 4, timestamp: t0 - 1000, data: { width: 1000, height: 700 } }]
    const r2 = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'intro', visit: 0, seq: 0, stream: Buffer.from(JSON.stringify(chunk2Events), 'utf8').toString('base64'), encoding: 'raw' },
    })
    expect(r2.status).toBe(200)
    const intBytes = encodeInteractionChunk({
      tStartWallMs: t0 + 1000,
      viewportW: 1000,
      viewportH: 700,
      events: [{ t: 0, type: EVENT_TYPE.POINTER_MOVE, x: 5, y: 5, pointerType: 'mouse', isTrusted: true }],
    })
    expect((await browser.post(`/api/participants/${pid}/telemetry`, {
      interactions: { route: 'task', visit: 0, seq: 0, stream: bytesToBase64(intBytes), encoding: 'raw' },
    })).status).toBe(200)

    const multiManifest = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/interactions?includeStreams=1&route=task&visit=0`)
    expect(multiManifest.status).toBe(200)
    expect(multiManifest.body.visits.map((v: { route: string }) => v.route)).toEqual(['intro', 'demograph', 'task'])
    expect(multiManifest.body.chunks).toHaveLength(1)

    // Uncompressed + corrupt stored DOM replay chunks are handled cleanly on read
    const nowDom = new Date()
    await server.db.insert(schema.domReplayChunks).values([
      {
        participantId: pid,
        route: 'demograph',
        visit: 0,
        seq: 2,
        stream: Buffer.from(JSON.stringify([{ type: 3, timestamp: t0 + 700, data: {} }]), 'utf8'),
        eventCount: 1,
        tStart: t0 + 700,
        tEnd: t0 + 700,
        createdAt: nowDom,
      },
      {
        participantId: pid,
        route: 'demograph',
        visit: 0,
        seq: 3,
        stream: Buffer.from('{corrupt-json', 'utf8'),
        eventCount: 0,
        tStart: t0 + 800,
        tEnd: t0 + 800,
        createdAt: nowDom,
      },
      {
        participantId: pid,
        route: 'demograph',
        visit: 0,
        seq: 4,
        stream: Buffer.from([0x1F, 0x8B, 0x00, 0xFF, 0xFF]),
        eventCount: 0,
        tStart: t0 + 900,
        tEnd: t0 + 900,
        createdAt: nowDom,
      },
      {
        participantId: pid,
        route: 'demograph',
        visit: 0,
        seq: 5,
        stream: Buffer.from('{"not":"an-array"}', 'utf8'),
        eventCount: 0,
        tStart: t0 + 950,
        tEnd: t0 + 950,
        createdAt: nowDom,
      },
    ])
    const replayMixed = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/dom-replay?route=demograph&visit=0`)
    expect(replayMixed.status).toBe(200)
    expect(replayMixed.body.eventCount).toBe(4)
    expect(replayMixed.body.corruptChunkCount).toBe(3)

    // Corrupt gzip interaction chunk is skipped cleanly rather than throwing 500
    await server.db.insert(schema.interactionChunks).values({
      participantId: pid,
      route: 'demograph',
      visit: 0,
      seq: 99,
      stream: Buffer.from([0x1F, 0x8B, 0x00, 0xFF, 0xFF]),
      eventCount: 0,
      tStart: t0 + 960,
      tEnd: t0 + 960,
      createdAt: nowDom,
    })
    const interCorrupt = await browser.get(`/api/projects/${enc(PROJECT_ID)}/participants/${pid}/interactions?includeStreams=1&route=demograph&visit=0`)
    expect(interCorrupt.status).toBe(200)
    expect(interCorrupt.body.corruptChunkCount).toBe(1)

    // Oversize telemetry body (> 750 KB) with domReplay is refused with 413
    const hugeDom = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'demograph', visit: 0, seq: 9, stream: 'A'.repeat(760_000), encoding: 'raw' },
    })
    expect(hugeDom.status).toBe(413)

    // Reaching MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT returns 429
    const padRows = Array.from({ length: MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT }, (_, i) => ({
      participantId: pid,
      route: 'cap',
      visit: 0,
      seq: i,
      stream: Buffer.from('[]', 'utf8'),
      eventCount: 0,
      tStart: t0,
      tEnd: t0,
      createdAt: nowDom,
    }))
    await server.db.insert(schema.domReplayChunks).values(padRows)
    const capRes = await browser.post(`/api/participants/${pid}/telemetry`, {
      domReplay: { route: 'cap-over', visit: 0, seq: 0, stream: rawB64, encoding: 'raw' },
    })
    expect(capRes.status).toBe(429)
  })

  it('prunes oldest unlinked pre-consent console_logs batches when exceeding project FIFO cap', async () => {
    const now = new Date()
    // Ensure project exists via one pre-consent post
    const seed = await browser.post('/api/console-logs', {
      sessionId: 'pre-oldest',
      seq: 0,
      entries: [{ time: 1, type: 'error', message: 'oldest' }],
    })
    expect(seed.status).toBe(200)

    // Seed up to the rolling cap with distinct sessionIds
    const filler = Array.from({ length: MAX_PRECONSENT_LOG_BATCHES_PER_PROJECT }, (_, i) => ({
      projectId: PROJECT_ID,
      sessionId: `pre-fill-${i}`,
      participantId: null,
      seq: 0,
      entries: [{ time: 2 + i, type: 'warn', message: `fill-${i}` }],
      errorCount: 0,
      warnCount: 1,
      createdAt: now,
    }))
    await server.db.insert(schema.consoleLogs).values(filler)

    // One more pre-consent POST triggers FIFO pruning back down to the cap
    const latest = await browser.post('/api/console-logs', {
      sessionId: 'pre-newest',
      seq: 0,
      entries: [{ time: 9999, type: 'error', message: 'newest' }],
    })
    expect(latest.status).toBe(200)

    const remaining = await server.db.select({ sessionId: schema.consoleLogs.sessionId }).from(schema.consoleLogs).all()
    expect(remaining.length).toBe(MAX_PRECONSENT_LOG_BATCHES_PER_PROJECT)
    expect(remaining.some(r => r.sessionId === 'pre-oldest')).toBe(false)
    expect(remaining.some(r => r.sessionId === 'pre-newest')).toBe(true)
  })
})
