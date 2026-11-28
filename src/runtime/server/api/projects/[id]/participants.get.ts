import { and, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'h3'
import { consoleLogs, participants } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'

/**
 * GET /api/projects/:id/participants
 * List participants for a specific project using indexed status and diagnostic
 * columns plus SQL-aggregated console log counts (without parsing JSON blobs).
 * Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const [rows, logCounts] = await Promise.all([
    db
      .select({
        id: participants.id,
        projectId: participants.projectId,
        createdAt: participants.createdAt,
        updatedAt: participants.updatedAt,
        rev: participants.rev,
        consented: participants.consented,
        done: participants.done,
        withdrawn: participants.withdrawn,
        recruitmentService: participants.recruitmentService,
        startedAt: participants.startedAt,
        endedAt: participants.endedAt,
        dataBytes: participants.dataBytes,
        saveCount: participants.saveCount,
        oversize: participants.oversize,
        lastError: participants.lastError,
      })
      .from(participants)
      .where(eq(participants.projectId, projectId!))
      .orderBy(desc(participants.updatedAt))
      .all(),
    db
      .select({
        participantId: consoleLogs.participantId,
        errorCount: sql<number>`coalesce(sum(${consoleLogs.errorCount}), 0)`,
        warnCount: sql<number>`coalesce(sum(${consoleLogs.warnCount}), 0)`,
      })
      .from(consoleLogs)
      .where(and(eq(consoleLogs.projectId, projectId!), isNotNull(consoleLogs.participantId)))
      .groupBy(consoleLogs.participantId)
      .all(),
  ])

  const logByParticipant = new Map<string, { errorCount: number, warnCount: number }>()
  for (const row of logCounts) {
    if (row.participantId) {
      logByParticipant.set(row.participantId, {
        errorCount: Number(row.errorCount) || 0,
        warnCount: Number(row.warnCount) || 0,
      })
    }
  }

  return rows.map((row) => {
    const counts = logByParticipant.get(row.id)
    return {
      ...row,
      consoleErrorCount: counts?.errorCount ?? 0,
      consoleWarnCount: counts?.warnCount ?? 0,
    }
  })
})
