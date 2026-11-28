import { eq } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'h3'
import { participants, privateData } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'
import { computeProjectStats } from '../../../utils/dashboard-stats'

/**
 * GET /api/projects/:id/stats
 * Aggregated study overview statistics for the dashboard (counts, timing,
 * duration histograms, conditions, demographics, device/webdriver, route
 * durations, and save problems). Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const rows = await db
    .select({
      id: participants.id,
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
      createdAt: participants.createdAt,
      updatedAt: participants.updatedAt,
      data: participants.data,
      privateData: privateData.data,
    })
    .from(participants)
    .leftJoin(privateData, eq(privateData.participantId, participants.id))
    .where(eq(participants.projectId, projectId!))
    .all()

  return computeProjectStats(rows)
})
