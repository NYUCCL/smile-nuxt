import { gunzipSync } from 'node:zlib'
import { and, asc, eq } from 'drizzle-orm'
import { createError, defineEventHandler, getQuery, getRouterParam } from 'h3'
import { domReplayChunks, participants } from '../../../../../database/schema'
import { requireProjectAccess } from '../../../../../utils/project'

/**
 * GET /api/projects/:id/participants/:participantId/dom-replay
 * Returns decompressed opt-in rrweb DOM replay events (#40) for a
 * participant, optionally narrowed by `?route=...&visit=...`.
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
  const filterRoute = typeof query.route === 'string' && query.route ? query.route : null
  const filterVisit = query.visit !== undefined && query.visit !== '' && Number.isFinite(Number(query.visit))
    ? Number(query.visit)
    : null

  const conditions = [eq(domReplayChunks.participantId, participantId)]
  if (filterRoute) conditions.push(eq(domReplayChunks.route, filterRoute))
  if (filterVisit !== null) conditions.push(eq(domReplayChunks.visit, filterVisit))

  const rows = await db
    .select({
      route: domReplayChunks.route,
      visit: domReplayChunks.visit,
      seq: domReplayChunks.seq,
      stream: domReplayChunks.stream,
      eventCount: domReplayChunks.eventCount,
      tStart: domReplayChunks.tStart,
      tEnd: domReplayChunks.tEnd,
    })
    .from(domReplayChunks)
    .where(and(...conditions))
    .orderBy(asc(domReplayChunks.tStart), asc(domReplayChunks.visit), asc(domReplayChunks.seq))
    .all()

  const events: Array<{ type: number, timestamp: number, [key: string]: unknown }> = []
  let tStart: number | null = null
  let tEnd: number | null = null
  let corruptChunkCount = 0

  for (const row of rows) {
    if (row.tStart !== null && (tStart === null || row.tStart < tStart)) tStart = row.tStart
    if (row.tEnd !== null && (tEnd === null || row.tEnd > tEnd)) tEnd = row.tEnd

    try {
      const buf = Buffer.isBuffer(row.stream) ? row.stream : Buffer.from(row.stream as Uint8Array)
      const isGzip = buf.length >= 2 && buf[0] === 0x1F && buf[1] === 0x8B
      const raw = isGzip ? gunzipSync(buf) : buf
      const parsed = JSON.parse(raw.toString('utf8'))
      if (!Array.isArray(parsed)) {
        corruptChunkCount += 1
        continue
      }
      for (const ev of parsed) {
        if (ev && typeof ev === 'object' && typeof ev.timestamp === 'number') {
          events.push(ev)
        }
      }
    }
    catch {
      corruptChunkCount += 1
    }
  }

  events.sort((a, b) => a.timestamp - b.timestamp)

  return {
    participantId,
    route: filterRoute,
    visit: filterVisit,
    chunkCount: rows.length,
    corruptChunkCount,
    eventCount: events.length,
    tStart,
    tEnd,
    events,
  }
})
