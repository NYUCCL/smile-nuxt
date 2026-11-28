import { and, desc, eq, isNull } from 'drizzle-orm'
import { defineEventHandler, getQuery, getRouterParam } from 'h3'
import { consoleLogs } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'

/**
 * GET /api/projects/:id/console-logs
 * Project-wide and pre-consent (`participantId IS NULL`) console log viewer
 * for the dashboard (#39). Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const query = getQuery(event)
  const scope = String(query.scope || 'all').toLowerCase()

  const where = scope === 'preconsent'
    ? and(eq(consoleLogs.projectId, projectId!), isNull(consoleLogs.participantId))
    : eq(consoleLogs.projectId, projectId!)

  const rows = await db
    .select({
      id: consoleLogs.id,
      sessionId: consoleLogs.sessionId,
      participantId: consoleLogs.participantId,
      seq: consoleLogs.seq,
      entries: consoleLogs.entries,
      errorCount: consoleLogs.errorCount,
      warnCount: consoleLogs.warnCount,
      createdAt: consoleLogs.createdAt,
    })
    .from(consoleLogs)
    .where(where)
    .orderBy(desc(consoleLogs.createdAt), desc(consoleLogs.seq))
    .limit(200)
    .all()

  let errorCount = 0
  let warnCount = 0
  let preConsentBatches = 0
  for (const r of rows) {
    errorCount += r.errorCount
    warnCount += r.warnCount
    if (!r.participantId) preConsentBatches += 1
  }

  return {
    summary: {
      totalBatches: rows.length,
      preConsentBatches,
      errorCount,
      warnCount,
    },
    batches: rows,
  }
})
