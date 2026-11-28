import { eq, and } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { participants } from '../../../../database/schema'
import { requireProjectAccess } from '../../../../utils/project'
import { deleteParticipant } from '../../../../utils/participant-save'

/**
 * DELETE /api/projects/:id/participants/:participantId
 * Permanently deletes a participant and all linked rows (private_data,
 * console_logs, interaction_chunks). Requires dev auth and project scope.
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

  await deleteParticipant(db, participantId)
  return { success: true, id: participantId }
})
