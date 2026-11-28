import { desc, eq } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'h3'
import { participants } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'

/**
 * GET /api/projects/:id/participants
 * List participants for a specific project using indexed status and diagnostic
 * columns (without reading full JSON data blobs). Requires dev auth and scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const rows = await db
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
    .all()

  return rows
})
