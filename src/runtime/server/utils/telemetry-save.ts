import { and, eq, isNull, sql } from 'drizzle-orm'
import type { useDB } from './db'
import { consoleLogs, projects } from '../database/schema'
import { isJsonObject, type JsonObject, type Refusal } from './participant-save'
import { buildProjectId, getCurrentProjectInfo } from './project'

type DB = ReturnType<typeof useDB>

/** Max request bytes for a console-log telemetry batch (wire or unzipped). */
export const MAX_CONSOLE_LOG_BODY_BYTES = 150_000

/** Max stored console-log batches per client sessionId (runaway loop guard). */
export const MAX_LOG_BATCHES_PER_SESSION = 200

/** Max entries accepted in a single batch. */
export const MAX_LOG_ENTRIES_PER_BATCH = 200

/** Max characters kept per log message. */
export const MAX_LOG_MESSAGE_CHARS = 2048

export type ConsoleLogLevel = 'log' | 'warn' | 'error' | 'exception'

export interface ConsoleLogEntry {
  time: number
  type: ConsoleLogLevel
  message: string
  route?: string
}

export interface ParsedConsoleLogBatch {
  sessionId: string
  seq: number
  entries: ConsoleLogEntry[]
  errorCount: number
  warnCount: number
}

const ALLOWED_LEVELS = new Set<ConsoleLogLevel>(['log', 'warn', 'error', 'exception'])

function refuse(status: number, message: string): Refusal {
  return { ok: false, status, message }
}

/**
 * Validates and normalizes a console log batch payload:
 * `{ sessionId, seq, entries: [{ time, type, message, route? }] }`.
 */
export function parseConsoleLogBatch(body: JsonObject): { ok: true, batch: ParsedConsoleLogBatch } | Refusal {
  const { sessionId, seq, entries } = body
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0 || sessionId.length > 100) {
    return refuse(400, '"sessionId" must be a non-empty string (max 100 chars)')
  }
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return refuse(400, '"seq" must be a non-negative integer')
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    return refuse(400, '"entries" must be a non-empty array')
  }
  if (entries.length > MAX_LOG_ENTRIES_PER_BATCH) {
    return refuse(413, `Too many entries in one batch (max ${MAX_LOG_ENTRIES_PER_BATCH})`)
  }

  const normalized: ConsoleLogEntry[] = []
  let errorCount = 0
  let warnCount = 0

  for (const raw of entries) {
    if (!isJsonObject(raw)) return refuse(400, 'Each console log entry must be an object')
    const type = typeof raw.type === 'string' ? raw.type.toLowerCase() as ConsoleLogLevel : null
    if (!type || !ALLOWED_LEVELS.has(type)) {
      return refuse(400, 'Entry "type" must be one of log, warn, error, exception')
    }
    const time = typeof raw.time === 'number' && Number.isFinite(raw.time) ? Math.trunc(raw.time) : Date.now()
    const msg = typeof raw.message === 'string'
      ? raw.message.slice(0, MAX_LOG_MESSAGE_CHARS)
      : String(raw.message ?? '').slice(0, MAX_LOG_MESSAGE_CHARS)
    const entry: ConsoleLogEntry = { time, type, message: msg }
    if (typeof raw.route === 'string' && raw.route.length > 0) {
      entry.route = raw.route.slice(0, 120)
    }
    if (type === 'error' || type === 'exception') errorCount += 1
    else if (type === 'warn') warnCount += 1
    normalized.push(entry)
  }

  return {
    ok: true,
    batch: {
      sessionId: sessionId.trim(),
      seq,
      entries: normalized,
      errorCount,
      warnCount,
    },
  }
}

/**
 * Ensures the current deployment's project row exists and returns its ID.
 */
export async function ensureCurrentProject(db: DB): Promise<string> {
  const info = getCurrentProjectInfo()
  const projectId = buildProjectId(info.owner, info.repo, info.branch, info.mode)
  await db
    .insert(projects)
    .values({
      id: projectId,
      owner: info.owner,
      repo: info.repo,
      branch: info.branch,
      mode: info.mode,
      createdAt: new Date(),
    })
    .onConflictDoNothing()
  return projectId
}

/**
 * Stores one console log batch idempotently on `(session_id, seq)`.
 * Enforces the per-session batch cap (429 when exceeded). When `participantId`
 * is present, backfills earlier pre-consent batches from the same `sessionId`.
 */
export async function storeConsoleLogBatch(
  db: DB,
  params: {
    projectId: string
    participantId: string | null
    batch: ParsedConsoleLogBatch
  },
): Promise<{ ok: true, duplicate: boolean } | Refusal> {
  const { projectId, participantId, batch } = params

  // Check if this exact (session_id, seq) already exists (idempotent retry)
  const existing = await db
    .select({ id: consoleLogs.id })
    .from(consoleLogs)
    .where(and(eq(consoleLogs.sessionId, batch.sessionId), eq(consoleLogs.seq, batch.seq)))
    .get()

  if (!existing) {
    const countRow = await db
      .select({ n: sql<number>`count(*)` })
      .from(consoleLogs)
      .where(eq(consoleLogs.sessionId, batch.sessionId))
      .get()
    if ((Number(countRow?.n) || 0) >= MAX_LOG_BATCHES_PER_SESSION) {
      return refuse(429, `Console log limit reached (${MAX_LOG_BATCHES_PER_SESSION} batches per session)`)
    }

    await db
      .insert(consoleLogs)
      .values({
        projectId,
        sessionId: batch.sessionId,
        participantId,
        seq: batch.seq,
        entries: batch.entries,
        errorCount: batch.errorCount,
        warnCount: batch.warnCount,
        createdAt: new Date(),
      })
      .onConflictDoNothing({ target: [consoleLogs.sessionId, consoleLogs.seq] })
  }

  // Backfill any earlier pre-consent rows from the same session
  if (participantId) {
    await db
      .update(consoleLogs)
      .set({ participantId })
      .where(and(
        eq(consoleLogs.sessionId, batch.sessionId),
        eq(consoleLogs.projectId, projectId),
        isNull(consoleLogs.participantId),
      ))
  }

  return { ok: true, duplicate: !!existing }
}
