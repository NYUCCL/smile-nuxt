import { gunzipSync, gzipSync } from 'node:zlib'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { useDB } from './db'
import { consoleLogs, domReplayChunks, interactionChunks, participants, projects } from '../database/schema'
import { isJsonObject, type JsonObject, type Refusal } from './participant-save'
import { buildProjectId, getCurrentProjectInfo } from './project'
import { decodeInteractionChunk, computeChunkAggregates } from '../../core/telemetry/codec.js'
import type { InteractionAggregateRow } from './dashboard-stats'

type DB = ReturnType<typeof useDB>

/** Max request bytes for a pre-consent console-log batch (wire or unzipped). */
export const MAX_CONSOLE_LOG_BODY_BYTES = 150_000

/** Max request bytes for a post-consent telemetry batch (supports gzipped rrweb snapshots). */
export const MAX_TELEMETRY_BODY_BYTES = 750_000

/** Max decoded JSON bytes for one rrweb DOM replay chunk. */
export const MAX_DOM_REPLAY_STREAM_BYTES = 4_000_000

/** Max stored DOM replay chunks per participant (runaway guard). */
export const MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT = 300

/** Max stored console-log batches per client sessionId (runaway loop guard). */
export const MAX_LOG_BATCHES_PER_SESSION = 200

/** Max unlinked pre-consent console-log batches kept per project (FIFO rolling cap). */
export const MAX_PRECONSENT_LOG_BATCHES_PER_PROJECT = 500

/** Max entries accepted in a single batch. */
export const MAX_LOG_ENTRIES_PER_BATCH = 200

/** Max characters kept per log message. */
export const MAX_LOG_MESSAGE_CHARS = 2048

/** Max decoded binary bytes for one interaction chunk. */
export const MAX_INTERACTION_STREAM_BYTES = 200_000

/** Max stored interaction chunks per participant (runaway guard). */
export const MAX_INTERACTION_CHUNKS_PER_PARTICIPANT = 500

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
  else if (!existing) {
    // Bound unauthenticated pre-consent storage per project with FIFO pruning
    const preCountRow = await db
      .select({ n: sql<number>`count(*)` })
      .from(consoleLogs)
      .where(and(eq(consoleLogs.projectId, projectId), isNull(consoleLogs.participantId)))
      .get()
    const excess = (Number(preCountRow?.n) || 0) - MAX_PRECONSENT_LOG_BATCHES_PER_PROJECT
    if (excess > 0) {
      const oldest = await db
        .select({ id: consoleLogs.id })
        .from(consoleLogs)
        .where(and(eq(consoleLogs.projectId, projectId), isNull(consoleLogs.participantId)))
        .orderBy(asc(consoleLogs.id))
        .limit(excess)
        .all()
      if (oldest.length > 0) {
        await db.delete(consoleLogs).where(inArray(consoleLogs.id, oldest.map(r => r.id)))
      }
    }
  }

  return { ok: true, duplicate: !!existing }
}

export interface ParsedInteractionChunk {
  route: string
  visit: number
  seq: number
  gzippedStream: Buffer
  eventCount: number
  moveCount: number
  clickCount: number
  centerClickCount: number
  keyCount: number
  pasteCount: number
  copyCount: number
  untrustedCount: number
  blurCount: number
  hiddenMs: number
  tStart: number
  tEnd: number
}

/**
 * Validates and decodes an interaction telemetry chunk payload:
 * `{ route, visit, seq, stream (base64), encoding?: 'raw' | 'gzip' }`.
 * Decodes the v1 binary stream server-side to guarantee integrity between the
 * stored gzipped BLOB and the 8 additive SQL aggregate columns.
 */
export function parseInteractionChunk(body: JsonObject): { ok: true, chunk: ParsedInteractionChunk } | Refusal {
  const { route, visit, seq, stream, encoding } = body
  if (typeof route !== 'string' || route.trim().length === 0 || route.length > 120) {
    return refuse(400, '"route" must be a non-empty string (max 120 chars)')
  }
  if (typeof visit !== 'number' || !Number.isSafeInteger(visit) || visit < 0) {
    return refuse(400, '"visit" must be a non-negative integer')
  }
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return refuse(400, '"seq" must be a non-negative integer')
  }
  if (typeof stream !== 'string' || stream.length === 0) {
    return refuse(400, '"stream" must be a non-empty base64 string')
  }
  if (encoding !== undefined && encoding !== 'raw' && encoding !== 'gzip') {
    return refuse(400, '"encoding" must be "raw" or "gzip"')
  }

  let wire: Buffer
  try {
    wire = Buffer.from(stream, 'base64')
  }
  catch {
    return refuse(400, '"stream" is not valid base64')
  }
  if (wire.length === 0) {
    return refuse(400, '"stream" decoded to empty buffer')
  }

  const isGzip = encoding === 'gzip' || (wire.length >= 2 && wire[0] === 0x1F && wire[1] === 0x8B)
  let rawBytes: Buffer
  let gzippedStream: Buffer
  if (isGzip) {
    try {
      rawBytes = gunzipSync(wire, { maxOutputLength: MAX_INTERACTION_STREAM_BYTES })
    }
    catch {
      return refuse(400, 'Could not decompress gzipped interaction stream')
    }
    gzippedStream = wire
  }
  else {
    if (wire.length > MAX_INTERACTION_STREAM_BYTES) {
      return refuse(413, `Interaction stream exceeds ${MAX_INTERACTION_STREAM_BYTES} bytes`)
    }
    rawBytes = wire
    gzippedStream = gzipSync(rawBytes)
  }

  let decoded
  try {
    decoded = decodeInteractionChunk(new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength))
  }
  catch (err) {
    return refuse(400, `Invalid interaction stream: ${err instanceof Error ? err.message : String(err)}`)
  }

  const agg = computeChunkAggregates(decoded)
  return {
    ok: true,
    chunk: {
      route: route.trim(),
      visit,
      seq,
      gzippedStream,
      ...agg,
    },
  }
}

/**
 * Stores one interaction chunk idempotently on `(participant_id, route, visit, seq)`.
 * Enforces the per-participant chunk cap (429 when exceeded).
 */
export async function storeInteractionChunk(
  db: DB,
  params: { participantId: string, chunk: ParsedInteractionChunk },
): Promise<{ ok: true, duplicate: boolean } | Refusal> {
  const { participantId, chunk } = params
  const existing = await db
    .select({ id: interactionChunks.id })
    .from(interactionChunks)
    .where(and(
      eq(interactionChunks.participantId, participantId),
      eq(interactionChunks.route, chunk.route),
      eq(interactionChunks.visit, chunk.visit),
      eq(interactionChunks.seq, chunk.seq),
    ))
    .get()

  if (existing) {
    return { ok: true, duplicate: true }
  }

  const countRow = await db
    .select({ n: sql<number>`count(*)` })
    .from(interactionChunks)
    .where(eq(interactionChunks.participantId, participantId))
    .get()
  if ((Number(countRow?.n) || 0) >= MAX_INTERACTION_CHUNKS_PER_PARTICIPANT) {
    return refuse(429, `Interaction chunk limit reached (${MAX_INTERACTION_CHUNKS_PER_PARTICIPANT} chunks per participant)`)
  }

  await db
    .insert(interactionChunks)
    .values({
      participantId,
      route: chunk.route,
      visit: chunk.visit,
      seq: chunk.seq,
      stream: chunk.gzippedStream,
      eventCount: chunk.eventCount,
      moveCount: chunk.moveCount,
      clickCount: chunk.clickCount,
      centerClickCount: chunk.centerClickCount,
      keyCount: chunk.keyCount,
      pasteCount: chunk.pasteCount,
      copyCount: chunk.copyCount,
      untrustedCount: chunk.untrustedCount,
      blurCount: chunk.blurCount,
      hiddenMs: chunk.hiddenMs,
      tStart: chunk.tStart,
      tEnd: chunk.tEnd,
      createdAt: new Date(),
    })
    .onConflictDoNothing({
      target: [interactionChunks.participantId, interactionChunks.route, interactionChunks.visit, interactionChunks.seq],
    })

  return { ok: true, duplicate: false }
}

export interface ParsedDomReplayChunk {
  route: string
  visit: number
  seq: number
  gzippedStream: Buffer
  eventCount: number
  tStart: number
  tEnd: number
}

/**
 * Validates and normalizes an opt-in rrweb DOM replay chunk payload:
 * `{ route, visit, seq, stream (base64 raw or gzip JSON array), encoding?: 'raw' | 'gzip' }`.
 */
export function parseDomReplayChunk(body: JsonObject): { ok: true, chunk: ParsedDomReplayChunk } | Refusal {
  const { route, visit, seq, stream, encoding } = body
  if (typeof route !== 'string' || route.trim().length === 0 || route.length > 120) {
    return refuse(400, '"route" must be a non-empty string (max 120 chars)')
  }
  if (typeof visit !== 'number' || !Number.isSafeInteger(visit) || visit < 0) {
    return refuse(400, '"visit" must be a non-negative integer')
  }
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return refuse(400, '"seq" must be a non-negative integer')
  }
  if (typeof stream !== 'string' || stream.length === 0) {
    return refuse(400, '"stream" must be a non-empty base64 string')
  }
  if (encoding !== undefined && encoding !== 'raw' && encoding !== 'gzip') {
    return refuse(400, '"encoding" must be "raw" or "gzip"')
  }

  let wire: Buffer
  try {
    wire = Buffer.from(stream, 'base64')
  }
  catch {
    return refuse(400, '"stream" is not valid base64')
  }
  if (wire.length === 0) {
    return refuse(400, '"stream" decoded to empty buffer')
  }

  const isGzip = encoding === 'gzip' || (wire.length >= 2 && wire[0] === 0x1F && wire[1] === 0x8B)
  let rawBytes: Buffer
  let gzippedStream: Buffer
  if (isGzip) {
    try {
      rawBytes = gunzipSync(wire, { maxOutputLength: MAX_DOM_REPLAY_STREAM_BYTES })
    }
    catch {
      return refuse(400, 'Could not decompress gzipped DOM replay stream')
    }
    gzippedStream = wire
  }
  else {
    if (wire.length > MAX_DOM_REPLAY_STREAM_BYTES) {
      return refuse(413, `DOM replay stream exceeds ${MAX_DOM_REPLAY_STREAM_BYTES} bytes`)
    }
    rawBytes = wire
    gzippedStream = gzipSync(rawBytes)
  }

  let events: unknown
  try {
    events = JSON.parse(rawBytes.toString('utf8'))
  }
  catch {
    return refuse(400, 'Invalid JSON in DOM replay stream')
  }

  if (!Array.isArray(events) || events.length === 0) {
    return refuse(400, 'DOM replay stream must be a non-empty JSON array of events')
  }

  let tStart = Infinity
  let tEnd = -Infinity
  for (const ev of events) {
    if (!isJsonObject(ev) || typeof ev.type !== 'number' || typeof ev.timestamp !== 'number' || !Number.isFinite(ev.timestamp)) {
      return refuse(400, 'Each DOM replay event must be an object with numeric "type" and "timestamp"')
    }
    const ts = Math.round(ev.timestamp)
    if (ts < tStart) tStart = ts
    if (ts > tEnd) tEnd = ts
  }

  return {
    ok: true,
    chunk: {
      route: route.trim(),
      visit,
      seq,
      gzippedStream,
      eventCount: events.length,
      tStart: Number.isFinite(tStart) ? tStart : 0,
      tEnd: Number.isFinite(tEnd) ? tEnd : 0,
    },
  }
}

/**
 * Stores one rrweb DOM replay chunk idempotently on `(participant_id, route, visit, seq)`.
 * Enforces the per-participant chunk cap (429 when exceeded).
 */
export async function storeDomReplayChunk(
  db: DB,
  params: { participantId: string, chunk: ParsedDomReplayChunk },
): Promise<{ ok: true, duplicate: boolean } | Refusal> {
  const { participantId, chunk } = params
  const existing = await db
    .select({ id: domReplayChunks.id })
    .from(domReplayChunks)
    .where(and(
      eq(domReplayChunks.participantId, participantId),
      eq(domReplayChunks.route, chunk.route),
      eq(domReplayChunks.visit, chunk.visit),
      eq(domReplayChunks.seq, chunk.seq),
    ))
    .get()

  if (existing) {
    return { ok: true, duplicate: true }
  }

  const countRow = await db
    .select({ n: sql<number>`count(*)` })
    .from(domReplayChunks)
    .where(eq(domReplayChunks.participantId, participantId))
    .get()
  if ((Number(countRow?.n) || 0) >= MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT) {
    return refuse(429, `DOM replay chunk limit reached (${MAX_DOM_REPLAY_CHUNKS_PER_PARTICIPANT} chunks per participant)`)
  }

  await db
    .insert(domReplayChunks)
    .values({
      participantId,
      route: chunk.route,
      visit: chunk.visit,
      seq: chunk.seq,
      stream: chunk.gzippedStream,
      eventCount: chunk.eventCount,
      tStart: chunk.tStart,
      tEnd: chunk.tEnd,
      createdAt: new Date(),
    })
    .onConflictDoNothing({
      target: [domReplayChunks.participantId, domReplayChunks.route, domReplayChunks.visit, domReplayChunks.seq],
    })

  return { ok: true, duplicate: false }
}

/**
 * SQL-aggregates per-participant interaction counters for a project without
 * decompressing binary streams.
 */
export async function queryProjectInteractionTotals(
  db: DB,
  projectId: string,
): Promise<Map<string, InteractionAggregateRow>> {
  const rows = await db
    .select({
      participantId: interactionChunks.participantId,
      eventCount: sql<number>`coalesce(sum(${interactionChunks.eventCount}), 0)`,
      moveCount: sql<number>`coalesce(sum(${interactionChunks.moveCount}), 0)`,
      clickCount: sql<number>`coalesce(sum(${interactionChunks.clickCount}), 0)`,
      centerClickCount: sql<number>`coalesce(sum(${interactionChunks.centerClickCount}), 0)`,
      keyCount: sql<number>`coalesce(sum(${interactionChunks.keyCount}), 0)`,
      pasteCount: sql<number>`coalesce(sum(${interactionChunks.pasteCount}), 0)`,
      copyCount: sql<number>`coalesce(sum(${interactionChunks.copyCount}), 0)`,
      untrustedCount: sql<number>`coalesce(sum(${interactionChunks.untrustedCount}), 0)`,
      blurCount: sql<number>`coalesce(sum(${interactionChunks.blurCount}), 0)`,
      hiddenMs: sql<number>`coalesce(sum(${interactionChunks.hiddenMs}), 0)`,
    })
    .from(interactionChunks)
    .innerJoin(participants, eq(interactionChunks.participantId, participants.id))
    .where(eq(participants.projectId, projectId))
    .groupBy(interactionChunks.participantId)
    .all()

  const map = new Map<string, InteractionAggregateRow>()
  for (const row of rows) {
    map.set(row.participantId, {
      eventCount: Number(row.eventCount),
      moveCount: Number(row.moveCount),
      clickCount: Number(row.clickCount),
      centerClickCount: Number(row.centerClickCount),
      keyCount: Number(row.keyCount),
      pasteCount: Number(row.pasteCount),
      copyCount: Number(row.copyCount),
      untrustedCount: Number(row.untrustedCount),
      blurCount: Number(row.blurCount),
      hiddenMs: Number(row.hiddenMs),
    })
  }
  return map
}
