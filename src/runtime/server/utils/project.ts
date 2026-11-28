import { eq } from 'drizzle-orm'
import { createError, type H3Event } from 'h3'
import { useRuntimeConfig } from 'nitropack/runtime'
import { projects } from '../database/schema'
import { useDB } from './db'
import { requireDevAuth } from './dev-auth'

export type DashboardScope = 'repo' | 'all'

/**
 * Build a deterministic project ID from its components.
 * Format: owner:repo:branch:mode
 */
export function buildProjectId(owner: string, repo: string, branch: string, mode: string): string {
  return `${owner}:${repo}:${branch}:${mode}`
}

/**
 * Get the current project's owner and repo from runtime config.
 * Used to scope API queries so deployments can only read their own data.
 */
export function getCurrentProjectScope(): { owner: string, repo: string } {
  const config = useRuntimeConfig()
  return {
    owner: config.public.smile?.owner || 'local',
    repo: config.public.smile?.repo || 'experiment',
  }
}

/**
 * Get the current project's full identity from runtime config.
 */
export function getCurrentProjectInfo(): { owner: string, repo: string, branch: string, mode: string } {
  const config = useRuntimeConfig()
  return {
    owner: config.public.smile?.owner || 'local',
    repo: config.public.smile?.repo || 'experiment',
    branch: config.public.smile?.branch || 'main',
    mode: import.meta.dev ? 'test' : 'live',
  }
}

/**
 * Read the dashboard's project scope at runtime from SMILE_DASHBOARD_SCOPE.
 * - 'repo' (default): only projects matching this deployment's owner/repo.
 * - 'all': every project in the linked database (opt-in lab-wide view).
 */
export function getDashboardScope(): DashboardScope {
  const raw = (process.env.SMILE_DASHBOARD_SCOPE || '').trim().toLowerCase()
  return raw === 'all' || raw === 'database' ? 'all' : 'repo'
}

/**
 * Whether a project row is within the active dashboard scope.
 */
export function isProjectInScope(project: { owner: string, repo: string }): boolean {
  if (getDashboardScope() === 'all') return true
  const scope = getCurrentProjectScope()
  return project.owner === scope.owner && project.repo === scope.repo
}

/**
 * Shared guard for project-scoped dev endpoints: checks dev auth, loads the
 * project row (404 if absent), and verifies it belongs to the active scope
 * (403 otherwise).
 */
export async function requireProjectAccess(event: H3Event, projectId: string | undefined) {
  await requireDevAuth(event)

  if (!projectId) {
    throw createError({ statusCode: 400, statusMessage: 'Missing project id' })
  }

  const db = useDB()
  const project = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()

  if (!project) {
    throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  }

  if (!isProjectInScope(project)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden: project belongs to a different owner/repo' })
  }

  return { db, project }
}
