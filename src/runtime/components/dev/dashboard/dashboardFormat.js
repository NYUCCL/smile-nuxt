/**
 * Shared formatting and status helpers for the dev data dashboard.
 */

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
