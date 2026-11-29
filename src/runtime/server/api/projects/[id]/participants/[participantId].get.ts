import { eq, and, ne, sql } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { participants, privateData } from '../../../../database/schema'
import { requireProjectAccess } from '../../../../utils/project'
import { isJsonObject } from '../../../../utils/participant-save'
import { classifyParticipantDevice, parseUserAgent } from '../../../../utils/dashboard-stats'
import { hashIp, resolveParticipantGeolocation } from '../../../../utils/ip-geo'

/**
 * GET /api/projects/:id/participants/:participantId
 * Get a specific participant's full record, resume state, diagnostic columns,
 * linked-row metadata, and non-PII environment/geolocation summary derived
 * server-side from private_data. Requires dev auth and project scope.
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
    .select({ id: privateData.id, data: privateData.data })
    .from(privateData)
    .where(eq(privateData.participantId, participantId))
    .get()

  const dataObj = isJsonObject(participant.data) ? participant.data : {}
  const previousParticipantIds = Array.isArray(dataObj.previousParticipantIds)
    ? dataObj.previousParticipantIds.filter((v): v is string => typeof v === 'string')
    : []

  const privObj = priv && isJsonObject(priv.data) ? priv.data : null
  const fp = privObj && isJsonObject(privObj.browserFingerprint) ? privObj.browserFingerprint : null

  const rawIp = typeof fp?.ip === 'string' && fp.ip.trim() && fp.ip.trim() !== 'unknown'
    ? fp.ip.trim()
    : null
  const ipHash = rawIp ? hashIp(rawIp) : null

  let ipMatches: Array<{ id: string, done: boolean }> = []
  if (rawIp) {
    const matchRows = await db
      .select({
        id: participants.id,
        done: participants.done,
      })
      .from(privateData)
      .innerJoin(participants, eq(privateData.participantId, participants.id))
      .where(and(
        eq(participants.projectId, projectId),
        ne(participants.id, participantId),
        sql`json_extract(${privateData.data}, '$.browserFingerprint.ip') = ${rawIp}`,
      ))
      .limit(25)
      .all()
    ipMatches = matchRows.map(r => ({ id: r.id, done: !!r.done }))
  }

  const parsedUa = parseUserAgent(fp?.userAgent)
  const deviceInfo = classifyParticipantDevice(dataObj, fp?.userAgent)
  const browserName = (typeof fp?.browser === 'string' && fp.browser) || parsedUa.browser || null
  const osName = (typeof fp?.os === 'string' && fp.os)
    || (typeof fp?.platform === 'string' && fp.platform)
    || parsedUa.os
    || null
  const geolocation = await resolveParticipantGeolocation(rawIp, dataObj.userTimezone)

  const environment = {
    ipHash,
    ipMatchCount: ipHash ? ipMatches.length + 1 : 0,
    ipMatches,
    browser: browserName ? { name: browserName, version: parsedUa.browserVersion || null } : null,
    os: osName ? { name: osName, version: parsedUa.osVersion || null } : null,
    language: typeof fp?.language === 'string' && fp.language ? fp.language : null,
    webdriver: fp?.webdriver === true,
    ...deviceInfo,
    geolocation,
  }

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
    environment,
    createdAt: participant.createdAt,
    updatedAt: participant.updatedAt,
  }
})
