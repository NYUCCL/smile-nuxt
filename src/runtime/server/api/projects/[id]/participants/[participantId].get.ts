import { eq, and } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { participants, privateData } from '../../../../database/schema'
import { requireProjectAccess } from '../../../../utils/project'
import { isJsonObject } from '../../../../utils/participant-save'

/**
 * GET /api/projects/:id/participants/:participantId
 * Get a specific participant's full record, resume state, diagnostic columns,
 * and linked-row metadata. Requires dev auth and project scope.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const participantId = getRouterParam(event, 'participantId', { decode: true })

  if (!projectId || !participantId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing project id or participant id' })
  }

  const { db } = await requireProjectAccess(event, projectId)

  const participant = await db
    .select()
    .from(participants)
    .where(and(eq(participants.id, participantId), eq(participants.projectId, projectId)))
    .get()

  if (!participant) {
    throw createError({ statusCode: 404, statusMessage: 'Participant not found in this project' })
  }

  const priv = await db
    .select({ id: privateData.id })
    .from(privateData)
    .where(eq(privateData.participantId, participantId))
    .get()

  const dataObj = isJsonObject(participant.data) ? participant.data : {}
  const previousParticipantIds = Array.isArray(dataObj.previousParticipantIds)
    ? dataObj.previousParticipantIds.filter((v): v is string => typeof v === 'string')
    : []

  return {
    id: participant.id,
    projectId: participant.projectId,
    data: participant.data,
    resume: participant.resume ?? null,
    rev: participant.rev,
    consented: participant.consented,
    done: participant.done,
    withdrawn: participant.withdrawn,
    recruitmentService: participant.recruitmentService,
    startedAt: participant.startedAt,
    endedAt: participant.endedAt,
    dataBytes: participant.dataBytes,
    saveCount: participant.saveCount,
    oversize: participant.oversize,
    lastError: participant.lastError,
    hasPrivateData: !!priv,
    previousParticipantIds,
    createdAt: participant.createdAt,
    updatedAt: participant.updatedAt,
  }
})
