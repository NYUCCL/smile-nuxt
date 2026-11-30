import { gunzipSync } from 'node:zlib'
import { and, asc, eq, sql } from 'drizzle-orm'
import { createError, defineEventHandler, getQuery, getRouterParam } from 'h3'
import { domReplayChunks, interactionChunks, participants, privateData } from '../../../../../database/schema'
import { requireProjectAccess } from '../../../../../utils/project'

interface VisitSummary {
  route: string
  visit: number
  chunkCount: number
  eventCount: number
  moveCount: number
  clickCount: number
  centerClickCount: number
  keyCount: number
  pasteCount: number
  copyCount: number
  untrustedCount: number
  blurCount: number
  hiddenMs: number
  tStart: number | null
  tEnd: number | null
  hasDomReplay: boolean
}

/**
 * GET /api/projects/:id/participants/:participantId/interactions
 * Returns the route+visit manifest and additive aggregate totals for a
 * participant's interaction chunks (#40). When `?includeStreams=1` is passed
 * (optionally narrowed by `?route=...&visit=...`), also returns decompressed
 * base64 binary v1 streams for client-side kinematic analysis and playback.
 * Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const participantId = getRouterParam(event, 'participantId', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  if (!participantId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing participantId' })
  }

  const participant = await db
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.projectId, projectId!)))
    .get()

  if (!participant) {
    throw createError({ statusCode: 404, statusMessage: 'Participant not found' })
  }

  const query = getQuery(event)
  const includeStreams = query.includeStreams === '1' || query.includeStreams === 'true'
  const filterRoute = typeof query.route === 'string' && query.route ? query.route : null
  const filterVisit = query.visit !== undefined && query.visit !== '' && Number.isFinite(Number(query.visit))
    ? Number(query.visit)
    : null

  const [rows, domRows, privRow] = await Promise.all([
    db
      .select({
        route: interactionChunks.route,
        visit: interactionChunks.visit,
        seq: interactionChunks.seq,
        stream: interactionChunks.stream,
        eventCount: interactionChunks.eventCount,
        moveCount: interactionChunks.moveCount,
        clickCount: interactionChunks.clickCount,
        centerClickCount: interactionChunks.centerClickCount,
        keyCount: interactionChunks.keyCount,
        pasteCount: interactionChunks.pasteCount,
        copyCount: interactionChunks.copyCount,
        untrustedCount: interactionChunks.untrustedCount,
        blurCount: interactionChunks.blurCount,
        hiddenMs: interactionChunks.hiddenMs,
        tStart: interactionChunks.tStart,
        tEnd: interactionChunks.tEnd,
      })
      .from(interactionChunks)
      .where(eq(interactionChunks.participantId, participantId))
      .orderBy(asc(interactionChunks.tStart), asc(interactionChunks.visit), asc(interactionChunks.seq))
      .all(),
    db
      .select({
        route: domReplayChunks.route,
        visit: domReplayChunks.visit,
        n: sql<number>`count(*)`,
        eventCount: sql<number>`coalesce(sum(${domReplayChunks.eventCount}), 0)`,
        tStart: sql<number | null>`min(${domReplayChunks.tStart})`,
        tEnd: sql<number | null>`max(${domReplayChunks.tEnd})`,
      })
      .from(domReplayChunks)
      .where(eq(domReplayChunks.participantId, participantId))
      .groupBy(domReplayChunks.route, domReplayChunks.visit)
      .all(),
    db
      .select({
        webdriver: sql<number>`json_extract(${privateData.data}, '$.browserFingerprint.webdriver')`,
      })
      .from(privateData)
      .where(eq(privateData.participantId, participantId))
      .get(),
  ])

  const domReplaySet = new Set(domRows.map(r => `${r.route}#${r.visit}`))
  const visitMap = new Map<string, VisitSummary>()
  const totals = {
    chunkCount: rows.length,
    eventCount: 0,
    moveCount: 0,
    clickCount: 0,
    centerClickCount: 0,
    keyCount: 0,
    pasteCount: 0,
    copyCount: 0,
    untrustedCount: 0,
    blurCount: 0,
    hiddenMs: 0,
  }

  const chunks: Array<{
    route: string
    visit: number
    seq: number
    eventCount: number
    tStart: number | null
    tEnd: number | null
    stream?: string
  }> = []
  let corruptChunkCount = 0

  for (const row of rows) {
    totals.eventCount += row.eventCount
    totals.moveCount += row.moveCount
    totals.clickCount += row.clickCount
    totals.centerClickCount += row.centerClickCount
    totals.keyCount += row.keyCount
    totals.pasteCount += row.pasteCount
    totals.copyCount += row.copyCount
    totals.untrustedCount += row.untrustedCount
    totals.blurCount += row.blurCount
    totals.hiddenMs += row.hiddenMs

    const key = `${row.route}#${row.visit}`
    let v = visitMap.get(key)
    if (!v) {
      v = {
        route: row.route,
        visit: row.visit,
        chunkCount: 0,
        eventCount: 0,
        moveCount: 0,
        clickCount: 0,
        centerClickCount: 0,
        keyCount: 0,
        pasteCount: 0,
        copyCount: 0,
        untrustedCount: 0,
        blurCount: 0,
        hiddenMs: 0,
        tStart: row.tStart,
        tEnd: row.tEnd,
        hasDomReplay: domReplaySet.has(key),
      }
      visitMap.set(key, v)
    }
    v.chunkCount += 1
    v.eventCount += row.eventCount
    v.moveCount += row.moveCount
    v.clickCount += row.clickCount
    v.centerClickCount += row.centerClickCount
    v.keyCount += row.keyCount
    v.pasteCount += row.pasteCount
    v.copyCount += row.copyCount
    v.untrustedCount += row.untrustedCount
    v.blurCount += row.blurCount
    v.hiddenMs += row.hiddenMs
    if (row.tStart !== null && (v.tStart === null || row.tStart < v.tStart)) v.tStart = row.tStart
    if (row.tEnd !== null && (v.tEnd === null || row.tEnd > v.tEnd)) v.tEnd = row.tEnd

    if (includeStreams) {
      if (filterRoute && row.route !== filterRoute) continue
      if (filterVisit !== null && row.visit !== filterVisit) continue
      try {
        const buf = Buffer.isBuffer(row.stream) ? row.stream : Buffer.from(row.stream as Uint8Array)
        const isGzip = buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B
        const raw = isGzip ? gunzipSync(buf) : buf
        chunks.push({
          route: row.route,
          visit: row.visit,
          seq: row.seq,
          eventCount: row.eventCount,
          tStart: row.tStart,
          tEnd: row.tEnd,
          stream: raw.toString('base64'),
        })
      }
      catch {
        corruptChunkCount += 1
      }
    }
  }

  // Include visits that only recorded DOM replay chunks (e.g. captureInteractions: false)
  for (const d of domRows) {
    const key = `${d.route}#${d.visit}`
    if (!visitMap.has(key)) {
      visitMap.set(key, {
        route: d.route,
        visit: d.visit,
        chunkCount: 0,
        eventCount: 0,
        moveCount: 0,
        clickCount: 0,
        centerClickCount: 0,
        keyCount: 0,
        pasteCount: 0,
        copyCount: 0,
        untrustedCount: 0,
        blurCount: 0,
        hiddenMs: 0,
        tStart: d.tStart,
        tEnd: d.tEnd,
        hasDomReplay: true,
      })
    }
  }

  const visits = [...visitMap.values()].sort((a, b) => (a.tStart ?? 0) - (b.tStart ?? 0) || a.visit - b.visit)

  return {
    participantId,
    webdriver: Number(privRow?.webdriver) === 1,
    totals,
    visits,
    ...(includeStreams ? { chunks, corruptChunkCount } : {}),
  }
})
