import { eq } from 'drizzle-orm'
import { defineEventHandler, createError, getRouterParam } from 'h3'
import { useDB } from '../../utils/db'
import { participants, projects } from '../../database/schema'
import { requireDevAuth } from '../../utils/dev-auth'
import { isProjectInScope } from '../../utils/project'
import { NO_PARTICIPANT } from '../../../shared/save-answers.js'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Missing participant id' })
  }

  // When accessed via a dev session (not a participant cookie), enforce the
  // same dev-auth policy and project scope as the dashboard endpoints (#52).
  const isDevSession = event.context.smileAuth === 'dev'
  if (isDevSession) {
    await requireDevAuth(event)
  }

  const db = useDB()
  const row = await db
    .select({
      projectId: participants.projectId,
      data: participants.data,
      rev: participants.rev,
      resume: participants.resume,
    })
    .from(participants)
    .where(eq(participants.id, id))
    .get()

  if (!row) {
    throw createError({ statusCode: 404, statusMessage: 'Participant not found', data: { smile: NO_PARTICIPANT } })
  }

  if (isDevSession) {
    const project = await db.select({ owner: projects.owner, repo: projects.repo }).from(projects).where(eq(projects.id, row.projectId)).get()
    if (project && !isProjectInScope(project)) {
      throw createError({ statusCode: 403, statusMessage: 'Forbidden: project belongs to a different owner/repo' })
    }
  }

  return { data: row.data, rev: row.rev, resume: row.resume ?? null }
})
