import { and, desc, eq, isNotNull, sql } from 'drizzle-orm'
import { defineEventHandler, getRouterParam } from 'h3'
import { consoleLogs, participants, privateData } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'
import { queryProjectInteractionTotals } from '../../../utils/telemetry-save'
import { classifyParticipantDevice } from '../../../utils/dashboard-stats'
import { evaluateHumanFlags } from '../../../../core/telemetry/features.js'

function parseJsonColumn(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  }
  catch {
    return null
  }
}

/**
 * GET /api/projects/:id/participants
 * List participants for a specific project using indexed status and diagnostic
 * columns plus SQL-aggregated console log, interaction telemetry, and schema-tagged
 * built-in device survey fields (`_meta.schema = 'smile:device@1'`, under any
 * route name) without parsing full participant JSON or BLOBs.
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db } = await requireProjectAccess(event, projectId)

  const [rows, logCounts, interactionsByParticipant, fingerprintRows] = await Promise.all([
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
        verifiedVisibility: sql<number | null>`json_extract(${participants.data}, '$.verifiedVisibility')`,
        deviceSurvey: sql<unknown>`(
          SELECT json_object(
            'pageName', m.key,
            'meta', json(m.value),
            'pageData', json(json_extract(${participants.data}, '$.pageData_' || m.key))
          )
          FROM json_each(
            CASE
              WHEN json_valid(${participants.data}) AND json_type(${participants.data}, '$.pageMeta') = 'object'
              THEN json_extract(${participants.data}, '$.pageMeta')
              ELSE '{}'
            END
          ) AS m
          WHERE json_extract(m.value, '$.kind') = 'survey'
            AND json_extract(m.value, '$.schema') = 'smile:device@1'
          LIMIT 1
        )`,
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
    queryProjectInteractionTotals(db, projectId!),
    db
      .select({
        participantId: privateData.participantId,
        webdriver: sql<number | null>`json_extract(${privateData.data}, '$.browserFingerprint.webdriver')`,
        userAgent: sql<string | null>`json_extract(${privateData.data}, '$.browserFingerprint.userAgent')`,
      })
      .from(privateData)
      .innerJoin(participants, eq(privateData.participantId, participants.id))
      .where(eq(participants.projectId, projectId!))
      .all(),
  ])

  const logByParticipant = new Map<string, { errorCount: number, warnCount: number }>()
  for (const row of logCounts) {
    if (row.participantId) {
      logByParticipant.set(row.participantId, {
        errorCount: Number(row.errorCount),
        warnCount: Number(row.warnCount),
      })
    }
  }
  const fpByParticipant = new Map<string, { webdriver: boolean, userAgent: string | null }>()
  for (const r of fingerprintRows) {
    fpByParticipant.set(r.participantId, {
      webdriver: r.webdriver === 1,
      userAgent: typeof r.userAgent === 'string' ? r.userAgent : null,
    })
  }

  return rows.map(({ deviceSurvey, verifiedVisibility, ...row }) => {
    const counts = logByParticipant.get(row.id)
    const interactionSummary = interactionsByParticipant.get(row.id) ?? null
    const fp = fpByParticipant.get(row.id)
    const webdriver = fp?.webdriver === true
    const telemetryFlags = (interactionSummary || webdriver)
      ? evaluateHumanFlags({ ...(interactionSummary ?? {}), webdriver })
      : []
    const parsedSurvey = parseJsonColumn(deviceSurvey) as { pageName?: string, meta?: unknown, pageData?: unknown } | null
    const deviceInfo = classifyParticipantDevice(
      parsedSurvey?.pageName && parsedSurvey.pageData
        ? {
            pageMeta: { [parsedSurvey.pageName]: parsedSurvey.meta },
            [`pageData_${parsedSurvey.pageName}`]: parsedSurvey.pageData,
          }
        : {},
      fp?.userAgent,
    )
    return {
      ...row,
      verifiedVisibility: verifiedVisibility === 1 || verifiedVisibility === true as unknown as number,
      consoleErrorCount: counts?.errorCount ?? 0,
      consoleWarnCount: counts?.warnCount ?? 0,
      interactionSummary,
      telemetryFlags,
      webdriver,
      ...deviceInfo,
    }
  })
})
