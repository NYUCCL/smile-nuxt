import { eq } from 'drizzle-orm'
import { defineEventHandler, getQuery, getRouterParam, setHeader } from 'h3'
import { participants, privateData } from '../../../database/schema'
import { requireProjectAccess } from '../../../utils/project'
import { isJsonObject } from '../../../utils/participant-save'
import { findSupersededIds, recordsToCsv } from '../../../utils/dashboard-stats'

/**
 * GET /api/projects/:id/export
 * Export a project's participant records as `smiledata`-compatible JSON
 * (`[{ id, ...data }]`) or flat CSV. Excludes `private_data` unless
 * `includePrivate=1` is passed explicitly (#52).
 *
 * Query params:
 * - filter: 'all' (default) | 'completed' | 'consented'
 * - format: 'json' (default) | 'csv'
 * - includePrivate: '1' | 'true' (default false)
 * - joinLinked: '0' | 'false' to keep superseded rows (default true)
 */
export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id', { decode: true })
  const { db, project } = await requireProjectAccess(event, projectId)

  const query = getQuery(event)
  const filter = String(query.filter || 'all').toLowerCase()
  const format = String(query.format || 'json').toLowerCase() === 'csv' ? 'csv' : 'json'
  const includePrivate = query.includePrivate === '1' || query.includePrivate === 'true'
  const joinLinked = query.joinLinked !== '0' && query.joinLinked !== 'false'

  const rows = includePrivate
    ? await db
        .select({
          id: participants.id,
          consented: participants.consented,
          done: participants.done,
          withdrawn: participants.withdrawn,
          data: participants.data,
          privateData: privateData.data,
        })
        .from(participants)
        .leftJoin(privateData, eq(privateData.participantId, participants.id))
        .where(eq(participants.projectId, projectId!))
        .all()
    : await db
        .select({
          id: participants.id,
          consented: participants.consented,
          done: participants.done,
          withdrawn: participants.withdrawn,
          data: participants.data,
        })
        .from(participants)
        .where(eq(participants.projectId, projectId!))
        .all()

  const superseded = joinLinked ? findSupersededIds(rows) : new Set<string>()

  const records: Array<Record<string, unknown>> = []
  for (const row of rows) {
    if (superseded.has(row.id)) continue
    const dataObj = isJsonObject(row.data) ? row.data : {}
    const isConsented = row.consented === true || dataObj.consented === true
    const isDone = row.done === true || dataObj.done === true
    const isWithdrawn = row.withdrawn === true || dataObj.withdrawn === true

    if (filter === 'completed' && !(isConsented && isDone && !isWithdrawn)) continue
    if (filter === 'consented' && !isConsented) continue

    const record: Record<string, unknown> = { ...dataObj, id: row.id }
    if (includePrivate && 'privateData' in row && row.privateData !== undefined) {
      record.private = row.privateData
    }
    records.push(record)
  }

  const safeSlug = `${project.repo}-${project.branch}-${project.mode}-${filter}`
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')

  if (format === 'csv') {
    setHeader(event, 'Content-Type', 'text/csv; charset=utf-8')
    setHeader(event, 'Content-Disposition', `attachment; filename="${safeSlug}.csv"`)
    return recordsToCsv(records, includePrivate)
  }

  setHeader(event, 'Content-Type', 'application/json; charset=utf-8')
  setHeader(event, 'Content-Disposition', `attachment; filename="${safeSlug}.json"`)
  return JSON.stringify(records, null, 2)
})
