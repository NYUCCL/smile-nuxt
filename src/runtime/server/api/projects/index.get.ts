import { eq, and, sql } from 'drizzle-orm'
import { defineEventHandler } from 'h3'
import { useDB } from '../../utils/db'
import { projects, participants } from '../../database/schema'
import { requireDevAuth } from '../../utils/dev-auth'
import { getCurrentProjectScope, getDashboardScope } from '../../utils/project'

/**
 * GET /api/projects
 * List projects within the active dashboard scope (`repo` = current owner/repo,
 * `all` = every project in the database), with participant counts and most
 * recent update per project. Requires dev auth.
 */
export default defineEventHandler(async (event) => {
  await requireDevAuth(event)

  const dashboardScope = getDashboardScope()
  const scope = getCurrentProjectScope()
  const db = useDB()

  const baseQuery = db
    .select({
      id: projects.id,
      owner: projects.owner,
      repo: projects.repo,
      branch: projects.branch,
      mode: projects.mode,
      createdAt: projects.createdAt,
      // Aggregates over the joined participants. `updatedAt` is stored as
      // unix seconds (drizzle timestamp mode), so max() returns raw seconds.
      recordCount: sql<number>`count(${participants.id})`,
      consentedCount: sql<number>`coalesce(sum(case when ${participants.consented} = 1 then 1 else 0 end), 0)`,
      doneCount: sql<number>`coalesce(sum(case when ${participants.done} = 1 then 1 else 0 end), 0)`,
      withdrawnCount: sql<number>`coalesce(sum(case when ${participants.withdrawn} = 1 then 1 else 0 end), 0)`,
      errorCount: sql<number>`coalesce(sum(case when ${participants.oversize} = 1 or ${participants.lastError} is not null then 1 else 0 end), 0)`,
      lastUpdatedSec: sql<number | null>`max(${participants.updatedAt})`,
    })
    .from(projects)
    .leftJoin(participants, eq(participants.projectId, projects.id))

  const rows = await (dashboardScope === 'all'
    ? baseQuery.groupBy(projects.id)
    : baseQuery.where(and(eq(projects.owner, scope.owner), eq(projects.repo, scope.repo))).groupBy(projects.id)
  ).all()

  return rows.map(row => ({
    id: row.id,
    owner: row.owner,
    repo: row.repo,
    branch: row.branch,
    mode: row.mode,
    createdAt: row.createdAt,
    recordCount: Number(row.recordCount) || 0,
    consentedCount: Number(row.consentedCount) || 0,
    doneCount: Number(row.doneCount) || 0,
    withdrawnCount: Number(row.withdrawnCount) || 0,
    errorCount: Number(row.errorCount) || 0,
    lastUpdated: row.lastUpdatedSec
      ? new Date(Number(row.lastUpdatedSec) * 1000).toISOString()
      : null,
  }))
})
