import { defineEventHandler, createError } from 'h3'
import { useDB } from '../../utils/db'
import { readBodyText, throwRefusal } from '../../utils/read-body'
import { parseJsonObject } from '../../utils/participant-save'
import {
  MAX_CONSOLE_LOG_BODY_BYTES,
  ensureCurrentProject,
  parseConsoleLogBatch,
  storeConsoleLogBatch,
} from '../../utils/telemetry-save'
import { REFUSED } from '../../../shared/save-answers.js'

/**
 * POST /api/console-logs
 * Pre-consent console log capture endpoint (#39). Does not require participant
 * auth so errors before consent (or when auth fails) are still captured.
 * Project identity is derived server-side from runtime config.
 */
export default defineEventHandler(async (event) => {
  const raw = await readBodyText(event)
  if (raw && Buffer.byteLength(raw, 'utf8') > MAX_CONSOLE_LOG_BODY_BYTES) {
    throw createError({
      statusCode: 413,
      statusMessage: `Console log payload exceeds ${MAX_CONSOLE_LOG_BODY_BYTES} bytes`,
      data: { smile: REFUSED },
    })
  }

  const parsed = parseJsonObject(raw)
  if (!parsed.ok) throwRefusal(parsed)

  const batchResult = parseConsoleLogBatch(parsed.body)
  if (!batchResult.ok) throwRefusal(batchResult)

  const db = useDB()
  const projectId = await ensureCurrentProject(db)
  const stored = await storeConsoleLogBatch(db, {
    projectId,
    participantId: null,
    batch: batchResult.batch,
  })
  if (!stored.ok) {
    throw createError({
      statusCode: stored.status,
      statusMessage: stored.message,
      data: { smile: REFUSED },
    })
  }

  return { success: true, seq: batchResult.batch.seq, duplicate: stored.duplicate }
})
