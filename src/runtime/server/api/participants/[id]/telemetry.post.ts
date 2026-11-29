import { eq } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { useDB } from '../../../utils/db'
import { participants } from '../../../database/schema'
import { readBodyText, throwRefusal } from '../../../utils/read-body'
import { isJsonObject, parseJsonObject } from '../../../utils/participant-save'
import {
  MAX_CONSOLE_LOG_BODY_BYTES,
  parseConsoleLogBatch,
  parseInteractionChunk,
  storeConsoleLogBatch,
  storeInteractionChunk,
} from '../../../utils/telemetry-save'
import { NO_PARTICIPANT, REFUSED } from '../../../../shared/save-answers.js'

/**
 * POST /api/participants/:id/telemetry
 * Unified post-consent append endpoint (#39, #40). Gated by participant-auth
 * middleware. Accepts `consoleLogs` (including backfilling pre-consent rows
 * for the same sessionId) and/or `interactions` (binary v1 stream chunks with
 * server-verified aggregate counters).
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing participant id', data: { smile: REFUSED } })
  }

  const raw = await readBodyText(event)
  if (raw && Buffer.byteLength(raw, 'utf8') > MAX_CONSOLE_LOG_BODY_BYTES) {
    throw createError({
      statusCode: 413,
      statusMessage: `Telemetry payload exceeds ${MAX_CONSOLE_LOG_BODY_BYTES} bytes`,
      data: { smile: REFUSED },
    })
  }

  const parsed = parseJsonObject(raw)
  if (!parsed.ok) throwRefusal(parsed)

  const db = useDB()
  const participant = await db
    .select({ id: participants.id, projectId: participants.projectId })
    .from(participants)
    .where(eq(participants.id, id))
    .get()

  if (!participant) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Participant not found',
      data: { smile: NO_PARTICIPANT },
    })
  }

  const { consoleLogs: consoleLogsPayload, interactions: interactionsPayload } = parsed.body
  if (consoleLogsPayload === undefined && interactionsPayload === undefined) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Telemetry payload has no recognised sections',
      data: { smile: REFUSED },
    })
  }

  const response: Record<string, unknown> = { success: true }

  if (consoleLogsPayload !== undefined) {
    if (!isJsonObject(consoleLogsPayload)) {
      throw createError({
        statusCode: 400,
        statusMessage: '"consoleLogs" must be a JSON object',
        data: { smile: REFUSED },
      })
    }
    const batchResult = parseConsoleLogBatch(consoleLogsPayload)
    if (!batchResult.ok) throwRefusal(batchResult)

    const stored = await storeConsoleLogBatch(db, {
      projectId: participant.projectId,
      participantId: participant.id,
      batch: batchResult.batch,
    })
    if (!stored.ok) {
      throw createError({
        statusCode: stored.status,
        statusMessage: stored.message,
        data: { smile: REFUSED },
      })
    }
    response.consoleLogs = { seq: batchResult.batch.seq, duplicate: stored.duplicate }
  }

  if (interactionsPayload !== undefined) {
    if (!isJsonObject(interactionsPayload)) {
      throw createError({
        statusCode: 400,
        statusMessage: '"interactions" must be a JSON object',
        data: { smile: REFUSED },
      })
    }
    const chunkResult = parseInteractionChunk(interactionsPayload)
    if (!chunkResult.ok) throwRefusal(chunkResult)

    const stored = await storeInteractionChunk(db, {
      participantId: participant.id,
      chunk: chunkResult.chunk,
    })
    if (!stored.ok) {
      throw createError({
        statusCode: stored.status,
        statusMessage: stored.message,
        data: { smile: REFUSED },
      })
    }
    response.interactions = {
      route: chunkResult.chunk.route,
      visit: chunkResult.chunk.visit,
      seq: chunkResult.chunk.seq,
      eventCount: chunkResult.chunk.eventCount,
      duplicate: stored.duplicate,
    }
  }

  return response
})
