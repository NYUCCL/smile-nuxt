import { and, asc, eq } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { consoleLogs, participants } from '../../../../../database/schema'
import { requireProjectAccess } from '../../../../../utils/project'
import type { ConsoleLogEntry } from '../../../../../utils/telemetry-save'

/**
 * GET /api/projects/:id/participants/:participantId/console-logs
 * Returns all captured console log entries for one participant in chronological
 * order. Requires dev auth and project scope (#39).
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const participantId = getRouterParam(event, 'participantId', { decode: true })

  if (!projectId || !participantId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing project id or participant id' })
  }

  const { db } = await requireProjectAccess(event, projectId)

  const participant = await db
    .select({ id: participants.id })
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.projectId, projectId)))
    .get()

  if (!participant) {
    throw createError({ statusCode: 404, statusMessage: 'Participant not found in this project' })
  }

  const batches = await db
    .select({
      sessionId: consoleLogs.sessionId,
      seq: consoleLogs.seq,
      entries: consoleLogs.entries,
      errorCount: consoleLogs.errorCount,
      warnCount: consoleLogs.warnCount,
      createdAt: consoleLogs.createdAt,
    })
    .from(consoleLogs)
    .where(and(eq(consoleLogs.projectId, projectId), eq(consoleLogs.participantId, participantId)))
    .orderBy(asc(consoleLogs.createdAt), asc(consoleLogs.seq))
    .all()

  let errorCount = 0
  let warnCount = 0
  const entries: Array<ConsoleLogEntry & { sessionId: string, seq: number }> = []

  for (const batch of batches) {
    errorCount += batch.errorCount
    warnCount += batch.warnCount
    if (Array.isArray(batch.entries)) {
      for (const entry of batch.entries as ConsoleLogEntry[]) {
        entries.push({ ...entry, sessionId: batch.sessionId, seq: batch.seq })
      }
    }
  }

  entries.sort((a, b) => a.time - b.time)

  return {
    participantId,
    batchCount: batches.length,
    errorCount,
    warnCount,
    entries,
  }
})
