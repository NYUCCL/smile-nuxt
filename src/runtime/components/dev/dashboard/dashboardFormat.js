/**
 * Shared formatting and status helpers for the dev data dashboard.
 */
import { copyText } from '../../../utils/clipboard.js'

export { copyText as copyToClipboard }

/**
 * Format an ISO string or epoch timestamp for display.
 * @param {string | number | null | undefined} value - Raw timestamp
 * @returns {string} Formatted local date/time or an em dash
 */
export function formatDate(value) {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString()
}

/**
 * Format a timestamp compactly in the viewer's local timezone for dense list
 * rows: relative age within 24 hours ("just now", "12m ago", "3h ago"), short
 * month/day/time within the current year, or short month/day/year for older rows.
 * @param {string | number | null | undefined} value - Raw timestamp
 * @param {number} [nowMs] - Optional current epoch ms (for deterministic tests)
 * @returns {string} Compact local timestamp or an em dash
 */
export function formatCompactDate(value, nowMs = Date.now()) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const diffMs = nowMs - d.getTime()
  if (diffMs >= 0 && diffMs < 86_400_000) {
    const mins = Math.floor(diffMs / 60_000)
    if (mins < 1) return 'just now'
    if (mins < 60) return `${mins}m ago`
    return `${Math.floor(diffMs / 3_600_000)}h ago`
  }
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear()
  return new Intl.DateTimeFormat('en-US', sameYear
    ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric' }).format(d)
}

/**
 * Format a timestamp in a specific IANA timezone, falling back to local locale
 * formatting if no valid timezone is provided.
 * @param {string | number | null | undefined} value - Raw timestamp
 * @param {string | null | undefined} timezone - IANA timezone string
 * @returns {string} Formatted date/time or an em dash
 */
export function formatDateInTimezone(value, timezone) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  if (timezone) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: timezone,
      }).format(d)
    }
    catch {
      // Invalid timezone string — fall back to local formatting
    }
  }
  return d.toLocaleString()
}

/**
 * Format a JS Date.getTimezoneOffset() value (minutes west of UTC) as e.g. "UTC-5" or "UTC+5:30".
 * @param {number | null | undefined} offsetMinutes - Offset in minutes
 * @returns {string} Formatted UTC offset or empty string
 */
export function formatUtcOffset(offsetMinutes) {
  if (typeof offsetMinutes !== 'number' || !Number.isFinite(offsetMinutes)) return ''
  const sign = offsetMinutes <= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hrs = Math.floor(abs / 60)
  const mins = abs % 60
  return mins > 0 ? `UTC${sign}${hrs}:${String(mins).padStart(2, '0')}` : `UTC${sign}${hrs}`
}

/**
 * Parse a timestamp to epoch milliseconds (0 if empty/invalid).
 * @param {string | number | null | undefined} value - Raw timestamp
 * @returns {number} Epoch milliseconds
 */
export function toMillis(value) {
  if (!value) return 0
  const t = new Date(value).getTime()
  return Number.isNaN(t) ? 0 : t
}

/**
 * Format a duration in milliseconds compactly (e.g. "450ms", "12.4s", "4m 18s").
 * @param {number | null | undefined} ms - Duration in milliseconds
 * @returns {string} Human-readable duration or an em dash
 */
export function formatDuration(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const totalSec = ms / 1000
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`
  const mins = Math.floor(totalSec / 60)
  const remSec = Math.round(totalSec % 60)
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`
  const hrs = Math.floor(mins / 60)
  const remMin = mins % 60
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`
}

/**
 * Format a byte count compactly (e.g. "820 B", "14.2 KB", "1.8 MB").
 * @param {number | null | undefined} bytes - Size in bytes
 * @returns {string} Human-readable byte size or an em dash
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * Derive a participant's display status from its indexed boolean columns.
 * @param {{ consented?: boolean|null, done?: boolean|null, withdrawn?: boolean|null }} row - Participant row
 * @returns {'done' | 'withdrawn' | 'in_progress' | 'not_consented'} Status key
 */
export function participantStatus(row) {
  if (row?.withdrawn) return 'withdrawn'
  if (row?.done) return 'done'
  if (row?.consented) return 'in_progress'
  return 'not_consented'
}

/**
 * Human-readable label for a participant status code.
 * @param {'done' | 'withdrawn' | 'in_progress' | 'not_consented'} status - Status key
 * @returns {string} Display label
 */
export function statusLabel(status) {
  switch (status) {
    case 'done': return 'Completed'
    case 'withdrawn': return 'Withdrawn'
    case 'in_progress': return 'In progress'
    default: return 'No consent'
  }
}

/**
 * Compute duration in ms for a participant row when start and end exist.
 * @param {{ startedAt?: number|null, endedAt?: number|null }} row - Participant row
 * @returns {number | null} Duration in ms, or null if incomplete
 */
export function participantDurationMs(row) {
  if (typeof row?.startedAt === 'number' && typeof row?.endedAt === 'number' && row.endedAt >= row.startedAt) {
    return row.endedAt - row.startedAt
  }
  return null
}

const LOG_PREVIEW_CHARS = 160

/**
 * Whether a console log message is long enough to start collapsed.
 * @param {string | null | undefined} msg - Log message text
 * @returns {boolean} True when message exceeds preview length or has multiple lines
 */
export function isLongLogMessage(msg) {
  return typeof msg === 'string' && (msg.length > LOG_PREVIEW_CHARS || msg.includes('\n'))
}

/**
 * First-line truncated preview for a collapsed log message.
 * @param {string} msg - Log message text
 * @returns {string} Compact preview text
 */
export function logPreview(msg) {
  const firstLine = msg.split('\n')[0] || ''
  if (firstLine.length > LOG_PREVIEW_CHARS) return `${firstLine.slice(0, LOG_PREVIEW_CHARS - 1)}…`
  return firstLine.length < msg.length ? `${firstLine}…` : firstLine
}

function normalizeQuizAnswer(val) {
  const list = Array.isArray(val) ? val : val == null || val === '' ? [] : [val]
  return list.map(v => String(v)).sort()
}

/**
 * Flattens SMILE `InstructionsQuiz` records into readable question-by-question
 * rows. Returns `null` when `rows` is not quiz data.
 * @param {Array<unknown>} rows - `visit_N.data` entries
 * @returns {Array<{ attempt: number, page: string, question: string, answer: string, correct: string, isCorrect: boolean }> | null} Flattened quiz rows or null
 */
export function extractQuizRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  if (!rows.every(r => r && typeof r === 'object' && r.phase === 'instructionsQuiz' && Array.isArray(r.questions))) {
    return null
  }
  const out = []
  for (let i = 0; i < rows.length; i += 1) {
    const rec = rows[i]
    const attempt = typeof rec.persist?.attempts === 'number' ? rec.persist.attempts : i + 1
    for (const page of rec.questions) {
      if (!Array.isArray(page?.questions)) continue
      for (const q of page.questions) {
        const ans = normalizeQuizAnswer(q.answer)
        const exp = normalizeQuizAnswer(q.correctAnswer)
        const isCorrect = exp.length > 0 && ans.length === exp.length && ans.every((v, idx) => v === exp[idx])
        out.push({
          attempt,
          page: String(page.id || ''),
          question: String(q.question || q.id || ''),
          answer: ans.length > 0 ? ans.join(', ') : '—',
          correct: exp.length > 0 ? exp.join(', ') : '—',
          isCorrect,
        })
      }
    }
  }
  return out.length > 0 ? out : null
}

/**
 * Extracts vertical Field / Value pairs for a single-record form visit (such as
 * `demograph`, `device`, or `feedback`) so forms render as a readable key-value
 * table instead of a wide 1-row spreadsheet.
 * @param {Array<unknown>} rows - `visit_N.data` entries
 * @returns {Array<{ key: string, value: unknown, isNested: boolean }> | null} Field entries or null
 */
export function singleFormEntries(rows) {
  if (!Array.isArray(rows) || rows.length !== 1) return null
  const item = rows[0]
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null
  const entries = Object.entries(item)
  if (entries.length === 0) return null
  return entries.map(([key, value]) => ({
    key,
    value,
    isNested: value !== null && typeof value === 'object',
  }))
}

function formatLogClock(ts) {
  return typeof ts === 'number' && Number.isFinite(ts) ? new Date(ts).toISOString() : '—'
}

function formatLogLine(entry, prefix = '') {
  const routeTag = entry.route ? ` [route=${entry.route}]` : ''
  return `[${formatLogClock(entry.time)}] [${String(entry.type).toUpperCase()}]${prefix}${routeTag} ${entry.message}`
}

/**
 * Builds a structured Markdown debugging prompt for an AI coding agent with
 * SMILE run context (real/testing mode, repo/branch, database location,
 * participant summary without private_data, save issues, and captured console
 * logs).
 * @param {object} [ctx] - Debugging context
 * @param {object | null} [ctx.project] - Project metadata (`id`, `owner`, `repo`, `branch`, `mode`)
 * @param {object | null} [ctx.dbInfo] - Database info (`type`, `url`)
 * @param {object | null} [ctx.participant] - Participant record or live store summary
 * @param {Array<object>} [ctx.problems] - Project-level save/warning issues
 * @param {Array<object> | null} [ctx.batches] - Console log batches (project view)
 * @param {Array<object> | null} [ctx.entries] - Flat console log entries (participant or dev console view)
 * @param {string} [ctx.filterSummary] - Description of active filter/sort
 * @param {number} [ctx.maxEntries] - Maximum log lines to include
 * @returns {string} Ready-to-paste debugging prompt
 */
export function buildAgentDebugPrompt(ctx = {}) {
  const {
    project = null,
    dbInfo = null,
    participant = null,
    problems = [],
    batches = null,
    entries = null,
    filterSummary = '',
    maxEntries = 150,
  } = ctx

  const lines = [
    'I am debugging a SMILE experiment run. Use the context and captured browser console logs below to help diagnose what happened.',
    '',
    '## Run Context',
  ]

  if (project) {
    const repo = project.owner && project.repo ? ` (${project.owner}/${project.repo}, branch \`${project.branch}\`)` : ''
    lines.push(`- Project: \`${project.id}\`${repo}`)
    const modeLabel = project.mode === 'live' ? 'Real (`live`)' : 'Testing (`test`)'
    lines.push(`- Mode: ${modeLabel}`)
  }

  if (dbInfo) {
    lines.push(`- Database: ${dbInfo.type}${dbInfo.url ? ` (\`${dbInfo.url}\`)` : ''}`)
  }

  const dataObj = participant?.data || participant
  const cfg = dataObj?.smileConfig
  if (cfg?.smileVersion) {
    const hash = cfg.github?.lastCommitHash ? ` (commit \`${cfg.github.lastCommitHash}\`)` : ''
    lines.push(`- SMILE version: \`${cfg.smileVersion}\`${hash}`)
  }

  if (participant) {
    lines.push('', '## Subject / Participant')
    if (participant.id) lines.push(`- Participant ID: \`${participant.id}\``)
    const st = participantStatus(participant)
    lines.push(`- Status: ${statusLabel(st)} (\`${st}\`)`)
    if (participant.recruitmentService) lines.push(`- Recruitment service: \`${participant.recruitmentService}\``)
    const dur = participantDurationMs(participant)
    if (dur !== null) lines.push(`- Duration: ${formatDuration(dur)}`)
    if (participant.saveCount != null) {
      const extra = [formatBytes(participant.dataBytes), participant.oversize ? 'oversize' : ''].filter(Boolean)
      lines.push(`- Storage: ${participant.saveCount} saves${extra.length ? `, ${extra.join(', ')}` : ''}`)
    }
    if (participant.currentRoute) lines.push(`- Current route: \`${participant.currentRoute}\``)
    if (participant.syncStatus) lines.push(`- Sync status: \`${participant.syncStatus}\``)
    if (dataObj?.conditions && Object.keys(dataObj.conditions).length > 0) {
      lines.push(`- Conditions: \`${JSON.stringify(dataObj.conditions)}\``)
    }
    if (Array.isArray(dataObj?.routeOrder) && dataObj.routeOrder.length > 0) {
      lines.push(`- Route order: \`${dataObj.routeOrder.map(r => r.route).join(' -> ')}\``)
    }
    if (participant.lastError) lines.push(`- Last save error: \`${participant.lastError}\``)
    if (Array.isArray(dataObj?.smileWarnings) && dataObj.smileWarnings.length > 0) {
      lines.push(`- Data warnings (${dataObj.smileWarnings.length}): ${dataObj.smileWarnings.slice(0, 5).map(w => w.issue).join('; ')}`)
    }
    lines.push('- Note: `private_data` is omitted.')
  }

  if (problems.length > 0) {
    lines.push('', `## Save Failures & Warnings (${problems.length})`)
    for (const p of problems.slice(0, 20)) {
      const flags = [
        p.oversize ? 'oversize' : '',
        p.warningCount > 0 ? `${p.warningCount} warnings` : '',
        p.lastError || '',
      ].filter(Boolean)
      lines.push(`- \`${p.id}\`: ${flags.join(' · ')}`)
    }
  }

  const logLines = Array.isArray(entries)
    ? entries.map(e => formatLogLine(e))
    : (batches || []).flatMap((b) => {
        const prefix = b.participantId ? ` [participant=${b.participantId}]` : ' [pre-consent]'
        return (b.entries || []).map(e => formatLogLine(e, prefix))
      })

  const shown = logLines.slice(0, maxEntries)
  const countLabel = `${shown.length}${logLines.length > shown.length ? ` of ${logLines.length}` : ''} entries`
  lines.push('', `## Captured Console Logs (${countLabel}${filterSummary ? `; ${filterSummary}` : ''})`)
  if (shown.length === 0) {
    lines.push('(No console log entries in the current view.)')
  }
  else {
    lines.push('```text', ...shown, '```')
  }

  lines.push(
    '',
    'Inspect the relevant view components, `design.js`, and SMILE runtime code for the routes and messages above to identify the cause.',
  )
  return lines.join('\n')
}

/**
 * Compact display label for a participant's device classification, surfacing
 * TV / Other / Unsure / Declined answers when present.
 * @param {string | null | undefined} deviceClass - Classified device form factor
 * @param {string | null | undefined} [reportedDeviceType] - Raw device survey answer
 * @returns {string} Short display label
 */
export function deviceClassLabel(deviceClass, reportedDeviceType = null) {
  if (deviceClass === 'mobile') return 'Mobile'
  if (deviceClass === 'tablet') return 'Tablet'
  if (deviceClass === 'desktop') return 'Desktop'
  if (deviceClass === 'tv') return 'TV'
  if (deviceClass === 'other') {
    const raw = (reportedDeviceType || '').toLowerCase()
    if (raw.includes('not sure')) return 'Not sure'
    if (raw.includes('rather not')) return 'Declined'
    return 'Other'
  }
  return ''
}

/**
 * Tooltip describing both the self-reported device survey answer and the
 * browser-inferred device class when available.
 * @param {{ deviceClass?: string|null, deviceClassSource?: string|null, reportedDeviceType?: string|null, inferredDeviceClass?: string|null } | null | undefined} info - Device info
 * @returns {string} Explanatory tooltip
 */
export function deviceClassTooltip(info) {
  if (!info?.deviceClass) return ''
  const parts = []
  if (info.reportedDeviceType) parts.push(`Self-reported: ${info.reportedDeviceType}`)
  if (info.inferredDeviceClass) {
    parts.push(`Inferred from browser: ${deviceClassLabel(info.inferredDeviceClass)}`)
  }
  else if (info.deviceClassSource === 'inferred') {
    parts.push(`Inferred from browser: ${deviceClassLabel(info.deviceClass)}`)
  }
  return parts.length > 0 ? parts.join(' · ') : `Device: ${deviceClassLabel(info.deviceClass)}`
}

/**
 * Aggregates `browserData` event types into sorted `{ label, value }` bars
 * for `MiniBarChart`.
 * @param {Record<string, unknown> | null | undefined} dataObj - Participant data object
 * @returns {Array<{ label: string, value: number }>} Sorted event counts
 */
export function summarizeBrowserEvents(dataObj) {
  const list = dataObj?.browserData || dataObj?.browser_data
  if (!Array.isArray(list) || list.length === 0) return []
  const counts = new Map()
  for (const ev of list) {
    const type = ev?.event_type || ev?.eventType || 'unknown'
    counts.set(type, (counts.get(type) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
}
