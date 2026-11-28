import type { JsonObject } from './participant-save'
import { isJsonObject } from './participant-save'

export interface BarItem {
  label: string
  value: number
}

export interface RouteDurationStat {
  route: string
  count: number
  medianMs: number
  data: BarItem[]
}

export interface ParticipantRowForStats {
  id: string
  consented: boolean | null
  done: boolean | null
  withdrawn: boolean | null
  recruitmentService: string | null
  startedAt: number | null
  endedAt: number | null
  dataBytes: number | null
  saveCount: number
  oversize: boolean
  lastError: string | null
  createdAt: Date
  updatedAt: Date
  data: unknown
  privateData?: unknown
}

export interface ProjectStats {
  summary: {
    total: number
    consented: number
    done: number
    withdrawn: number
    inProgress: number
    withErrors: number
    oversize: number
    withWarnings: number
    medianDurationMs: number | null
    totalBytes: number
  }
  dayOfWeek: BarItem[]
  hourOfDay: BarItem[]
  duration: BarItem[]
  recruitmentService: BarItem[]
  conditions: Record<string, BarItem[]>
  demographics: {
    age: BarItem[]
    gender: BarItem[]
    englishFluency: BarItem[]
    income: BarItem[]
    race: BarItem[]
  }
  device: {
    os: BarItem[]
    browser: BarItem[]
    deviceType: BarItem[]
    pointer: BarItem[]
    webdriver: BarItem[]
    aiSelfReport: BarItem[]
  }
  routeDurations: RouteDurationStat[]
  problems: Array<{
    id: string
    oversize: boolean
    lastError: string | null
    warningCount: number
    updatedAt: string
  }>
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2) : sorted[mid]!
}

function countMapToBars(counts: Map<string, number>, maxItems = 12): BarItem[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxItems)
    .map(([label, value]) => ({ label, value }))
}

function bump(map: Map<string, number>, key: unknown) {
  if (key === undefined || key === null) return
  const str = String(key).trim()
  if (!str) return
  map.set(str, (map.get(str) || 0) + 1)
}

/**
 * Extract the most recent form object recorded on a page (supports both
 * current `pageData_<name>.visit_N.data[...]` and legacy `<name>Form`).
 */
export function getLatestForm(data: JsonObject, pageNames: string[], legacyKey?: string): JsonObject | null {
  for (const name of pageNames) {
    const page = data[`pageData_${name}`]
    if (!isJsonObject(page)) continue
    const visits = Object.keys(page)
      .filter(k => /^visit_\d+$/.test(k))
      .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))
    for (let i = visits.length - 1; i >= 0; i -= 1) {
      const visit = page[visits[i]!]
      if (!isJsonObject(visit) || !Array.isArray(visit.data)) continue
      for (let j = visit.data.length - 1; j >= 0; j -= 1) {
        const entry = visit.data[j]
        if (isJsonObject(entry) && Object.keys(entry).length > 0) return entry
      }
    }
  }
  if (legacyKey && isJsonObject(data[legacyKey]) && Object.keys(data[legacyKey] as JsonObject).length > 0) {
    return data[legacyKey] as JsonObject
  }
  return null
}

/**
 * Build a compact histogram of positive numeric values.
 */
function buildHistogram(values: number[], unit: 'min' | 'sec', maxBins = 16): BarItem[] {
  if (values.length === 0) return []
  const sorted = [...values].sort((a, b) => a - b)
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!
  const hi = Math.max(p95, sorted[0]!, 1)
  const rawStep = hi / Math.min(maxBins, Math.max(4, Math.ceil(Math.sqrt(values.length) * 2)))
  const niceSteps = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300]
  const step = niceSteps.find(s => s >= rawStep) ?? Math.ceil(rawStep / 60) * 60
  const binCount = Math.min(maxBins, Math.max(1, Math.ceil(hi / step)))
  const counts = Array.from({ length: binCount + 1 }, () => 0)

  for (const v of values) {
    const idx = Math.floor(v / step)
    if (idx >= binCount) counts[binCount] = (counts[binCount] || 0) + 1
    else counts[Math.max(0, idx)] = (counts[Math.max(0, idx)] || 0) + 1
  }

  const suffix = unit === 'min' ? 'm' : 's'
  const items: BarItem[] = []
  for (let i = 0; i < binCount; i += 1) {
    items.push({ label: `${i * step}${suffix}`, value: counts[i]! })
  }
  if (counts[binCount]! > 0) {
    items.push({ label: `${binCount * step}${suffix}+`, value: counts[binCount]! })
  }
  return items
}

function ageBucket(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null
  const str = String(raw).trim()
  let age = Number(str)
  if (!Number.isFinite(age)) {
    // Handle YYYY-MM-DD DOB strings
    const m = /^(\d{4})-\d{2}-\d{2}/.exec(str)
    if (m) {
      const birthYear = Number(m[1])
      age = new Date().getFullYear() - birthYear
    }
    else {
      return str
    }
  }
  if (age < 18) return '<18'
  if (age < 25) return '18–24'
  if (age < 35) return '25–34'
  if (age < 45) return '35–44'
  if (age < 55) return '45–54'
  if (age < 65) return '55–64'
  return '65+'
}

/**
 * Compute project-level overview statistics and compact chart series from
 * participant rows. Never throws on unexpected or partial JSON records.
 */
export function computeProjectStats(rows: ParticipantRowForStats[]): ProjectStats {
  let consented = 0
  let done = 0
  let withdrawn = 0
  let inProgress = 0
  let withErrors = 0
  let oversize = 0
  let withWarnings = 0
  let totalBytes = 0

  const durationsMs: number[] = []
  const dayCounts = Array.from({ length: 7 }, () => 0)
  const hourCounts = Array.from({ length: 24 }, () => 0)
  const recruitmentCounts = new Map<string, number>()
  const conditionMaps = new Map<string, Map<string, number>>()

  const ageCounts = new Map<string, number>()
  const genderCounts = new Map<string, number>()
  const englishCounts = new Map<string, number>()
  const incomeCounts = new Map<string, number>()
  const raceCounts = new Map<string, number>()

  const osCounts = new Map<string, number>()
  const browserCounts = new Map<string, number>()
  const deviceTypeCounts = new Map<string, number>()
  const pointerCounts = new Map<string, number>()
  const webdriverCounts = new Map<string, number>()
  const aiSelfReportCounts = new Map<string, number>()

  const routeDeltaMap = new Map<string, number[]>()
  const problems: ProjectStats['problems'] = []

  for (const row of rows) {
    const data: JsonObject = isJsonObject(row.data) ? row.data : {}
    const priv: JsonObject = isJsonObject(row.privateData) ? row.privateData : {}

    const isConsented = row.consented === true || data.consented === true
    const isDone = row.done === true || data.done === true
    const isWithdrawn = row.withdrawn === true || data.withdrawn === true

    if (isConsented) consented += 1
    if (isDone) done += 1
    if (isWithdrawn) withdrawn += 1
    if (isConsented && !isDone && !isWithdrawn) inProgress += 1

    const warnings = Array.isArray(data.smileWarnings) ? data.smileWarnings : []
    if (warnings.length > 0) withWarnings += 1
    if (row.oversize) oversize += 1
    const hasError = row.oversize || !!row.lastError
    if (hasError) withErrors += 1
    if (hasError || warnings.length > 0) {
      problems.push({
        id: row.id,
        oversize: row.oversize,
        lastError: row.lastError,
        warningCount: warnings.length,
        updatedAt: row.updatedAt.toISOString(),
      })
    }

    totalBytes += row.dataBytes ?? 0

    const startTs = row.startedAt ?? (typeof data.starttime === 'number' ? data.starttime : row.createdAt.getTime())
    const startDate = new Date(startTs)
    if (!Number.isNaN(startDate.getTime())) {
      dayCounts[startDate.getDay()] = (dayCounts[startDate.getDay()] || 0) + 1
      hourCounts[startDate.getHours()] = (hourCounts[startDate.getHours()] || 0) + 1
    }

    const endTs = row.endedAt ?? (typeof data.endtime === 'number' ? data.endtime : null)
    if (typeof row.startedAt === 'number' && typeof endTs === 'number' && endTs >= row.startedAt) {
      durationsMs.push(endTs - row.startedAt)
    }

    bump(recruitmentCounts, row.recruitmentService ?? data.recruitmentService)

    if (isJsonObject(data.conditions)) {
      for (const [condName, condVal] of Object.entries(data.conditions)) {
        let map = conditionMaps.get(condName)
        if (!map) {
          map = new Map<string, number>()
          conditionMaps.set(condName, map)
        }
        bump(map, condVal)
      }
    }

    // Demographics (supports built-in DemographicSurveyView field names)
    const demo = getLatestForm(data, ['demograph', 'demographics', 'demographic_survey'], 'demographicForm')
    if (demo) {
      bump(ageCounts, ageBucket(demo.age ?? demo.dob))
      bump(genderCounts, demo.gender)
      bump(englishCounts, demo.fluency ?? demo.english_fluency ?? demo.englishFluency)
      bump(incomeCounts, demo.income ?? demo.household_income)
      bump(raceCounts, demo.race)
    }

    // Device / environment
    const dev = getLatestForm(data, ['device', 'device_survey'], 'deviceForm')
    if (dev) {
      bump(deviceTypeCounts, dev.device ?? dev.deviceType)
      bump(pointerCounts, dev.pointer ?? dev.inputDevice)
      bump(aiSelfReportCounts, dev.ai ?? dev.aiUsage ?? dev.aiSelfReport)
      bump(osCounts, dev.os)
      bump(browserCounts, dev.browser)
    }

    const fp = isJsonObject(priv.browserFingerprint) ? priv.browserFingerprint : null
    if (fp) {
      if (!dev?.os) bump(osCounts, fp.os ?? fp.platform)
      if (!dev?.browser) bump(browserCounts, fp.browser)
      if (typeof fp.webdriver === 'boolean') {
        bump(webdriverCounts, fp.webdriver ? 'true' : 'false')
      }
    }

    // Route durations from routeOrder
    if (Array.isArray(data.routeOrder)) {
      for (const step of data.routeOrder) {
        if (!isJsonObject(step) || typeof step.route !== 'string') continue
        const delta = typeof step.timeDelta === 'number' && Number.isFinite(step.timeDelta) && step.timeDelta > 0
          ? step.timeDelta
          : null
        if (delta !== null) {
          let list = routeDeltaMap.get(step.route)
          if (!list) {
            list = []
            routeDeltaMap.set(step.route, list)
          }
          list.push(delta)
        }
      }
    }
  }

  const conditions: Record<string, BarItem[]> = {}
  for (const [name, map] of conditionMaps.entries()) {
    conditions[name] = countMapToBars(map, 20)
  }

  const routeDurations: RouteDurationStat[] = [...routeDeltaMap.entries()].map(([route, deltas]) => ({
    route,
    count: deltas.length,
    medianMs: median(deltas) ?? 0,
    data: buildHistogram(deltas.map(ms => ms / 1000), 'sec', 16),
  }))

  const ageOrder = ['<18', '18–24', '25–34', '35–44', '45–54', '55–64', '65+']
  const orderedAge: BarItem[] = []
  for (const k of ageOrder) {
    if (ageCounts.has(k)) orderedAge.push({ label: k, value: ageCounts.get(k)! })
  }
  for (const [k, v] of ageCounts.entries()) {
    if (!ageOrder.includes(k)) orderedAge.push({ label: k, value: v })
  }

  return {
    summary: {
      total: rows.length,
      consented,
      done,
      withdrawn,
      inProgress,
      withErrors,
      oversize,
      withWarnings,
      medianDurationMs: median(durationsMs),
      totalBytes,
    },
    dayOfWeek: DAYS.map((label, i) => ({ label, value: dayCounts[i]! })),
    hourOfDay: Array.from({ length: 24 }, (_, h) => ({ label: String(h), value: hourCounts[h]! })),
    duration: buildHistogram(durationsMs.map(ms => ms / 60_000), 'min', 18),
    recruitmentService: countMapToBars(recruitmentCounts),
    conditions,
    demographics: {
      age: orderedAge,
      gender: countMapToBars(genderCounts),
      englishFluency: countMapToBars(englishCounts),
      income: countMapToBars(incomeCounts),
      race: countMapToBars(raceCounts),
    },
    device: {
      os: countMapToBars(osCounts),
      browser: countMapToBars(browserCounts),
      deviceType: countMapToBars(deviceTypeCounts),
      pointer: countMapToBars(pointerCounts),
      webdriver: countMapToBars(webdriverCounts),
      aiSelfReport: countMapToBars(aiSelfReportCounts),
    },
    routeDurations,
    problems: problems.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  }
}

/**
 * Identify participant rows superseded by a later row after a token refusal
 * (`data.previousParticipantIds`). Because `continueAsNewRow()` carries the
 * participant's full record forward into the new row, dropping superseded IDs
 * prevents double-counting in exports while preserving the lineage.
 */
export function findSupersededIds(rows: Array<{ id: string, data: unknown }>): Set<string> {
  const superseded = new Set<string>()
  for (const row of rows) {
    if (!isJsonObject(row.data)) continue
    const prev = row.data.previousParticipantIds
    if (Array.isArray(prev)) {
      for (const id of prev) {
        if (typeof id === 'string' && id && id !== row.id) superseded.add(id)
      }
    }
  }
  return superseded
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value)
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`
  return str
}

/**
 * Convert participant export records to a flat participant-level CSV string.
 */
export function recordsToCsv(records: Array<Record<string, unknown>>, includePrivate = false): string {
  const conditionKeys = new Set<string>()
  for (const rec of records) {
    if (isJsonObject(rec.conditions)) {
      for (const k of Object.keys(rec.conditions)) conditionKeys.add(k)
    }
  }
  const sortedCondKeys = [...conditionKeys].sort()

  const headers = [
    'id',
    'consented',
    'done',
    'withdrawn',
    'recruitmentService',
    'starttime',
    'endtime',
    'durationMs',
    'completionCode',
    'seedID',
    ...sortedCondKeys.map(k => `condition_${k}`),
    ...(includePrivate ? ['private'] : []),
  ]

  const lines = [headers.map(csvCell).join(',')]
  for (const rec of records) {
    const start = typeof rec.starttime === 'number' ? rec.starttime : null
    const end = typeof rec.endtime === 'number' ? rec.endtime : null
    const durationMs = start !== null && end !== null && end >= start ? end - start : ''
    const conds = isJsonObject(rec.conditions) ? rec.conditions : {}
    const row = [
      rec.id,
      rec.consented,
      rec.done,
      rec.withdrawn,
      rec.recruitmentService,
      start ?? '',
      end ?? '',
      durationMs,
      rec.completionCode ?? '',
      rec.seedID ?? '',
      ...sortedCondKeys.map(k => conds[k] ?? ''),
      ...(includePrivate ? [rec.private ?? ''] : []),
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return lines.join('\n')
}
