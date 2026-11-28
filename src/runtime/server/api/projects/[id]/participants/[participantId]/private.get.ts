import { eq, and } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { participants, privateData } from '../../../../../database/schema'
import { requireProjectAccess } from '../../../../../utils/project'

/**
 * GET /api/projects/:id/participants/:participantId/private
 * Read a participant's private_data row (recruitment IDs, withdraw form,
 * browser fingerprint). Requires dev auth and project scope (#52).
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

  const row = await db
    .select({
      data: privateData.data,
      createdAt: privateData.createdAt,
      updatedAt: privateData.updatedAt,
    })
    .from(privateData)
    .where(eq(privateData.participantId, participantId))
    .get()

  return {
    participantId,
    data: row?.data ?? null,
    createdAt: row?.createdAt ?? null,
    updatedAt: row?.updatedAt ?? null,
  }
})
