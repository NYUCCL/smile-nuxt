import type { JsonObject } from './participant-save'
import { isJsonObject } from './participant-save'
import { evaluateHumanFlags } from '../../core/telemetry/features.js'
import { SURVEY_SCHEMA_IDS, findSurveyBySchema, getSurveyVisits } from '../../shared/survey-schemas.js'

export interface BarItem {
  label: string
  value: number
}

export interface GeoPoint {
  lat: number
  lon: number
  label: string
  count: number
  country?: string
  countryCode?: string
  regionName?: string
  city?: string
}

export interface RouteDurationStat {
  route: string
  count: number
  medianMs: number
  data: BarItem[]
}

export interface InteractionAggregateRow {
  eventCount: number
  moveCount: number
  clickCount: number
  centerClickCount: number
  keyCount: number
  pasteCount: number
  copyCount?: number
  untrustedCount: number
  blurCount: number
  hiddenMs: number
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
  interactions?: InteractionAggregateRow | null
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
    education: BarItem[]
    income: BarItem[]
    race: BarItem[]
    hispanic: BarItem[]
    colorBlind: BarItem[]
  }
  device: {
    os: BarItem[]
    browser: BarItem[]
    deviceType: BarItem[]
    pointer: BarItem[]
    connection: BarItem[]
    connectionQuality: BarItem[]
    assistiveTech: BarItem[]
    tools: BarItem[]
    webdriver: BarItem[]
    aiSelfReport: BarItem[]
  }
  location: {
    countries: BarItem[]
    timezones: BarItem[]
    languages: BarItem[]
    uniqueIps: number
    duplicateIps: number
    points: GeoPoint[]
  }
  feedback: {
    difficulty: BarItem[]
    enjoyment: BarItem[]
    quizAttempts: BarItem[]
    withdrawReasons: BarItem[]
    feedbackTexts: Array<{ text: string, participantId: string }>
    issuesTexts: Array<{ text: string, participantId: string }>
  }
  routeDurations: RouteDurationStat[]
  humanDetection: {
    tracked: number
    flagged: number
    flags: BarItem[]
    distributions: {
      pointerMoves: BarItem[]
      clicks: BarItem[]
      centerClickPct: BarItem[]
      keystrokes: BarItem[]
      blurs: BarItem[]
      hiddenTime: BarItem[]
    }
  }
  problems: Array<{
    id: string
    oversize: boolean
    lastError: string | null
    warningCount: number
    updatedAt: string
  }>
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Approximate coordinates and country info for common IANA timezones (fallback when IP geolocation is unavailable). */
export const TIMEZONE_COORDS: Record<string, [number, number, string, string]> = {
  'America/New_York': [40.7, -74.0, 'United States', 'US'],
  'America/Detroit': [42.3, -83.0, 'United States', 'US'],
  'America/Toronto': [43.7, -79.4, 'Canada', 'CA'],
  'America/Chicago': [41.9, -87.6, 'United States', 'US'],
  'America/Denver': [39.7, -105.0, 'United States', 'US'],
  'America/Phoenix': [33.4, -112.1, 'United States', 'US'],
  'America/Los_Angeles': [34.1, -118.2, 'United States', 'US'],
  'America/Vancouver': [49.3, -123.1, 'Canada', 'CA'],
  'America/Anchorage': [61.2, -149.9, 'United States', 'US'],
  'Pacific/Honolulu': [21.3, -157.8, 'United States', 'US'],
  'America/Mexico_City': [19.4, -99.1, 'Mexico', 'MX'],
  'America/Bogota': [4.7, -74.1, 'Colombia', 'CO'],
  'America/Lima': [-12.0, -77.0, 'Peru', 'PE'],
  'America/Sao_Paulo': [-23.6, -46.6, 'Brazil', 'BR'],
  'America/Argentina/Buenos_Aires': [-34.6, -58.4, 'Argentina', 'AR'],
  'America/Santiago': [-33.4, -70.7, 'Chile', 'CL'],
  'Europe/London': [51.5, -0.1, 'United Kingdom', 'GB'],
  'Europe/Dublin': [53.3, -6.3, 'Ireland', 'IE'],
  'Europe/Lisbon': [38.7, -9.1, 'Portugal', 'PT'],
  'Europe/Paris': [48.9, 2.4, 'France', 'FR'],
  'Europe/Berlin': [52.5, 13.4, 'Germany', 'DE'],
  'Europe/Amsterdam': [52.4, 4.9, 'Netherlands', 'NL'],
  'Europe/Madrid': [40.4, -3.7, 'Spain', 'ES'],
  'Europe/Rome': [41.9, 12.5, 'Italy', 'IT'],
  'Europe/Zurich': [47.4, 8.5, 'Switzerland', 'CH'],
  'Europe/Stockholm': [59.3, 18.1, 'Sweden', 'SE'],
  'Europe/Warsaw': [52.2, 21.0, 'Poland', 'PL'],
  'Europe/Athens': [38.0, 23.7, 'Greece', 'GR'],
  'Europe/Istanbul': [41.0, 29.0, 'Turkey', 'TR'],
  'Africa/Cairo': [30.0, 31.2, 'Egypt', 'EG'],
  'Africa/Johannesburg': [-26.2, 28.0, 'South Africa', 'ZA'],
  'Africa/Lagos': [6.5, 3.4, 'Nigeria', 'NG'],
  'Asia/Jerusalem': [31.8, 35.2, 'Israel', 'IL'],
  'Asia/Dubai': [25.2, 55.3, 'United Arab Emirates', 'AE'],
  'Asia/Kolkata': [22.6, 88.4, 'India', 'IN'],
  'Asia/Calcutta': [22.6, 88.4, 'India', 'IN'],
  'Asia/Bangkok': [13.8, 100.5, 'Thailand', 'TH'],
  'Asia/Singapore': [1.4, 103.8, 'Singapore', 'SG'],
  'Asia/Hong_Kong': [22.3, 114.2, 'Hong Kong', 'HK'],
  'Asia/Shanghai': [31.2, 121.5, 'China', 'CN'],
  'Asia/Taipei': [25.0, 121.5, 'Taiwan', 'TW'],
  'Asia/Seoul': [37.6, 127.0, 'South Korea', 'KR'],
  'Asia/Tokyo': [35.7, 139.7, 'Japan', 'JP'],
  'Australia/Sydney': [-33.9, 151.2, 'Australia', 'AU'],
  'Australia/Melbourne': [-37.8, 145.0, 'Australia', 'AU'],
  'Pacific/Auckland': [-36.8, 174.8, 'New Zealand', 'NZ'],
}

/** Whether a string looks like a routable public IPv4 or IPv6 address. */
export function isPublicIp(raw: unknown): boolean {
  if (typeof raw !== 'string') return false
  const ip = raw.trim()
  if (!ip || ip === 'unknown') return false
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    if (a === 10 || a === 127 || a === 0) return false
    if (a === 192 && b === 168) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 169 && b === 254) return false
    return a <= 255 && b <= 255 && Number(v4[3]) <= 255 && Number(v4[4]) <= 255
  }
  if (ip.includes(':')) {
    const lower = ip.toLowerCase()
    return lower !== '::1' && !lower.startsWith('fe80:') && !lower.startsWith('fc') && !lower.startsWith('fd')
  }
  return false
}

export type DeviceClass = 'desktop' | 'tablet' | 'mobile' | 'tv' | 'other'

export interface ParticipantDeviceFlags {
  deviceClass: DeviceClass | null
  deviceClassSource: 'survey' | 'inferred' | null
  deviceSurveyOrigin: 'builtin' | 'modified' | null
  reportedDeviceType: string | null
  inferredDeviceClass: 'desktop' | 'tablet' | 'mobile' | 'tv' | null
  reportedAi: boolean
  reportedTools: boolean
  reportedAssistiveTech: boolean
}

function isYesValue(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'yes'
}

function inferDeviceFromUserAgent(userAgent: unknown): 'desktop' | 'tablet' | 'mobile' | 'tv' | null {
  if (typeof userAgent !== 'string' || !userAgent) return null
  if (/SmartTV|SMART-TV|AppleTV|CrKey|Roku|Tizen|Web0S|PlayStation|Xbox/i.test(userAgent)) return 'tv'
  if (/iPad|Tablet|PlayBook|Silk/i.test(userAgent) || (/Android/i.test(userAgent) && !/Mobile/i.test(userAgent))) {
    return 'tablet'
  }
  if (/iPhone|iPod|Mobile|Android/i.test(userAgent)) return 'mobile'
  if (/Macintosh|Mac OS X|Windows|Linux|CrOS/i.test(userAgent)) return 'desktop'
  return null
}

/**
 * Classifies a participant's device form factor (`desktop`, `tablet`, `mobile`,
 * `tv`, or `other`) from their self-reported device survey while also computing
 * an independent browser-inferred class from `userAgent`. Uninformative answers
 * (`I'm not sure`, `I'd rather not say`) preserve `reportedDeviceType` while
 * falling back to `inferredDeviceClass` for display/filtering.
 */
export function classifyParticipantDevice(
  data: unknown,
  userAgent?: unknown,
): ParticipantDeviceFlags {
  const dataObj = isJsonObject(data) ? data : {}
  const match = findSurveyBySchema(dataObj, SURVEY_SCHEMA_IDS.DEVICE)
  const dev = match?.latestData ?? null

  const rawType = typeof dev?.device_type === 'string' ? dev.device_type.trim() : ''
  const reportedDeviceType = rawType || null
  const inferredDeviceClass = inferDeviceFromUserAgent(userAgent)

  let surveyClass: DeviceClass | null = null
  if (rawType) {
    if (/smartphone|phone|mobile/i.test(rawType)) surveyClass = 'mobile'
    else if (/ipad|tablet/i.test(rawType)) surveyClass = 'tablet'
    else if (/desktop|laptop/i.test(rawType)) surveyClass = 'desktop'
    else if (/television|\btv\b/i.test(rawType)) surveyClass = 'tv'
    else if (/^other$/i.test(rawType)) surveyClass = 'other'
  }

  let deviceClass: DeviceClass | null = null
  let deviceClassSource: 'survey' | 'inferred' | null = null
  if (surveyClass) {
    deviceClass = surveyClass
    deviceClassSource = 'survey'
  }
  else if (inferredDeviceClass) {
    deviceClass = inferredDeviceClass
    deviceClassSource = 'inferred'
  }
  else if (reportedDeviceType) {
    deviceClass = 'other'
    deviceClassSource = 'survey'
  }

  return {
    deviceClass,
    deviceClassSource,
    deviceSurveyOrigin: match?.origin ?? null,
    reportedDeviceType,
    inferredDeviceClass,
    reportedAi: isYesValue(dev?.ai),
    reportedTools: isYesValue(dev?.tools),
    reportedAssistiveTech: isYesValue(dev?.assistive_technology),
  }
}

export function parseUserAgent(ua: unknown): {
  os?: string
  osVersion?: string
  browser?: string
  browserVersion?: string
} {
  if (typeof ua !== 'string' || !ua) return {}
  let os: string | undefined
  let osVersion: string | undefined
  if (/iPhone|iPad|iPod/i.test(ua)) {
    os = 'iOS'
    const m = /OS (\d+[._]\d+)/i.exec(ua)
    if (m) osVersion = m[1]!.replace(/_/g, '.')
  }
  else if (/Android/i.test(ua)) {
    os = 'Android'
    const m = /Android (\d+(?:\.\d+)?)/i.exec(ua)
    if (m) osVersion = m[1]
  }
  else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS'
    const m = /Mac OS X (\d+[._]\d+(?:[._]\d+)?)/i.exec(ua)
    if (m) osVersion = m[1]!.replace(/_/g, '.')
  }
  else if (/Windows/i.test(ua)) {
    os = 'Windows'
    const m = /Windows NT (\d+\.\d+)/i.exec(ua)
    if (m) osVersion = m[1] === '10.0' ? '10/11' : m[1]
  }
  else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS'
  }
  else if (/Linux/i.test(ua)) {
    os = 'Linux'
  }

  let browser: string | undefined
  let browserVersion: string | undefined
  const matchBrowser = (re: RegExp, name: string) => {
    const m = re.exec(ua)
    if (!m) return false
    browser = name
    browserVersion = m[1]
    return true
  }
  if (!matchBrowser(/Edg\/(\d+(?:\.\d+)?)/i, 'Edge')
    && !matchBrowser(/(?:OPR|Opera)\/(\d+(?:\.\d+)?)/i, 'Opera')
    && !matchBrowser(/Firefox\/(\d+(?:\.\d+)?)/i, 'Firefox')
    && !matchBrowser(/Chrome\/(\d+(?:\.\d+)?)/i, 'Chrome')
    && /Safari\//i.test(ua)) {
    browser = 'Safari'
    const m = /Version\/(\d+(?:\.\d+)?)/i.exec(ua)
    if (m) browserVersion = m[1]
  }
  return { os, osVersion, browser, browserVersion }
}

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
 * Finds the latest InstructionsQuiz submission across any `pageData_*` route
 * by matching `phase === 'instructionsQuiz'`.
 */
function findInstructionsQuiz(data: JsonObject): JsonObject | null {
  for (const [key, pageObj] of Object.entries(data)) {
    if (!key.startsWith('pageData_') || !isJsonObject(pageObj)) continue
    const visits = getSurveyVisits(pageObj)
    for (let i = visits.length - 1; i >= 0; i -= 1) {
      const entry = visits[i]!.data
      if (entry.phase === 'instructionsQuiz') return entry
    }
  }
  return null
}

/**
 * Intake-style study duration brackets (in minutes):
 * 2-minute intervals from 0 to 58, 5-minute intervals from 60 to 85, then 90+.
 */
const DURATION_BRACKETS = [
  ...Array.from({ length: 30 }, (_, i) => String(i * 2)),
  '60', '65', '70', '75', '80', '85', '90+',
]

function durationBracket(durationMs: number): string {
  const mins = Math.floor(Math.max(0, durationMs) / 60_000)
  if (mins < 60) return String(Math.floor(mins / 2) * 2)
  if (mins < 90) return String(Math.floor(mins / 5) * 5)
  return '90+'
}

function buildDurationHistogram(durationsMs: number[]): BarItem[] {
  if (durationsMs.length === 0) return []
  const counts = new Map<string, number>()
  for (const ms of durationsMs) {
    const b = durationBracket(ms)
    counts.set(b, (counts.get(b) || 0) + 1)
  }
  return DURATION_BRACKETS.map(label => ({ label, value: counts.get(label) || 0 }))
}

/**
 * Intake-style route duration brackets:
 * 5-second intervals from 0-5s to 55-60s, 1-minute intervals from 1m to 30m, then 30m+.
 */
const ROUTE_DURATION_BRACKETS = [
  ...Array.from({ length: 12 }, (_, i) => `${i * 5}-${(i + 1) * 5}s`),
  ...Array.from({ length: 30 }, (_, i) => `${i + 1}m`),
  '30m+',
]

function routeDurationBracket(durationMs: number): string {
  const seconds = Math.floor(Math.max(0, durationMs) / 1000)
  if (seconds < 60) {
    const lo = Math.floor(seconds / 5) * 5
    return `${lo}-${lo + 5}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes <= 30) return `${minutes}m`
  return '30m+'
}

function buildRouteDurationHistogram(deltasMs: number[]): BarItem[] {
  const counts = new Map<string, number>()
  for (const ms of deltasMs) {
    const b = routeDurationBracket(ms)
    counts.set(b, (counts.get(b) || 0) + 1)
  }
  return ROUTE_DURATION_BRACKETS.map(label => ({ label, value: counts.get(label) || 0 }))
}

function buildBracketHistogram(values: number[], upperEdges: number[], labels: string[]): BarItem[] {
  if (values.length === 0) return []
  const counts = Array.from({ length: labels.length }, () => 0)
  for (const v of values) {
    const idx = upperEdges.findIndex(edge => v < edge)
    const bin = idx === -1 ? labels.length - 1 : idx
    counts[bin] = (counts[bin] || 0) + 1
  }
  return labels.map((label, i) => ({ label, value: counts[i]! }))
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
  const educationCounts = new Map<string, number>()
  const incomeCounts = new Map<string, number>()
  const raceCounts = new Map<string, number>()
  const hispanicCounts = new Map<string, number>()
  const colorBlindCounts = new Map<string, number>()

  const osCounts = new Map<string, number>()
  const browserCounts = new Map<string, number>()
  const deviceTypeCounts = new Map<string, number>()
  const pointerCounts = new Map<string, number>()
  const connectionCounts = new Map<string, number>()
  const connectionQualityCounts = new Map<string, number>()
  const assistiveTechCounts = new Map<string, number>()
  const toolsCounts = new Map<string, number>()
  const webdriverCounts = new Map<string, number>()
  const aiSelfReportCounts = new Map<string, number>()

  const countryCounts = new Map<string, number>()
  const timezoneCounts = new Map<string, number>()
  const languageCounts = new Map<string, number>()
  const ipCounts = new Map<string, number>()

  const difficultyCounts = new Map<string, number>()
  const enjoymentCounts = new Map<string, number>()
  const quizAttemptCounts = new Map<string, number>()
  const withdrawReasonCounts = new Map<string, number>()
  const feedbackTexts: Array<{ text: string, participantId: string }> = []
  const issuesTexts: Array<{ text: string, participantId: string }> = []

  const routeDeltaMap = new Map<string, number[]>()
  const flagCounts = new Map<string, number>()
  const pointerMoveCounts: number[] = []
  const clickCounts: number[] = []
  const centerClickPcts: number[] = []
  const keystrokeCounts: number[] = []
  const blurCounts: number[] = []
  const hiddenSecs: number[] = []
  let trackedParticipants = 0
  let flaggedParticipants = 0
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

    // Demographics (matched strictly by built-in schema `_meta.schema = 'smile:demographics@1'`)
    const demo = findSurveyBySchema(data, SURVEY_SCHEMA_IDS.DEMOGRAPHICS)?.latestData ?? null
    if (demo) {
      bump(ageCounts, ageBucket(demo.age ?? demo.dob))
      bump(genderCounts, demo.gender)
      bump(englishCounts, demo.fluent_english)
      bump(educationCounts, demo.education_level)
      bump(incomeCounts, demo.household_income)
      bump(raceCounts, demo.race)
      bump(hispanicCounts, demo.hispanic)
      bump(colorBlindCounts, demo.color_blind)
      bump(countryCounts, demo.country)
    }

    // Location & timezone
    bump(timezoneCounts, data.userTimezone)

    // Device survey (matched strictly by built-in schema `_meta.schema = 'smile:device@1'`)
    const dev = findSurveyBySchema(data, SURVEY_SCHEMA_IDS.DEVICE)?.latestData ?? null
    if (dev) {
      bump(deviceTypeCounts, dev.device_type)
      bump(pointerCounts, dev.pointer)
      bump(connectionCounts, dev.connection)
      bump(connectionQualityCounts, dev.connection_quality)
      bump(assistiveTechCounts, dev.assistive_technology)
      bump(toolsCounts, dev.tools)
      bump(aiSelfReportCounts, dev.ai)
      bump(browserCounts, dev.browser)
    }

    const fp = isJsonObject(priv.browserFingerprint) ? priv.browserFingerprint : null
    if (fp) {
      const parsedUa = parseUserAgent(fp.userAgent)
      bump(osCounts, fp.os ?? fp.platform ?? parsedUa.os)
      if (!dev?.browser) bump(browserCounts, fp.browser ?? parsedUa.browser)
      bump(languageCounts, fp.language)
      if (isPublicIp(fp.ip)) {
        const ip = String(fp.ip).trim()
        ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1)
      }
      if (typeof fp.webdriver === 'boolean') {
        bump(webdriverCounts, fp.webdriver ? 'true' : 'false')
      }
    }

    // Task feedback (matched strictly by built-in schema `_meta.schema = 'smile:feedback@1'`)
    const fb = findSurveyBySchema(data, SURVEY_SCHEMA_IDS.FEEDBACK)?.latestData ?? null
    if (fb) {
      bump(difficultyCounts, fb.difficulty_rating)
      bump(enjoymentCounts, fb.enjoyment_rating)
      if (typeof fb.feedback === 'string' && fb.feedback.trim()) {
        feedbackTexts.push({ text: fb.feedback.trim(), participantId: row.id })
      }
      if (typeof fb.issues === 'string' && fb.issues.trim()) {
        issuesTexts.push({ text: fb.issues.trim(), participantId: row.id })
      }
    }

    // Instructions quiz attempts (matched by `phase === 'instructionsQuiz'` across any route)
    const quiz = findInstructionsQuiz(data)
    if (quiz && isJsonObject(quiz.persist) && typeof quiz.persist.attempts === 'number' && quiz.persist.attempts > 0) {
      const a = quiz.persist.attempts
      bump(quizAttemptCounts, a >= 3 ? '3+ attempts' : `${a} ${a === 1 ? 'attempt' : 'attempts'}`)
    }

    // Withdraw reasons (WithdrawView -> privateData.withdrawData)
    if (isJsonObject(priv.withdrawData) && Array.isArray(priv.withdrawData.reasons)) {
      for (const reason of priv.withdrawData.reasons) bump(withdrawReasonCounts, reason)
    }

    // Human-detection flags & interaction distributions from interaction aggregates + webdriver
    const inter = row.interactions ?? null
    const webdriver = fp?.webdriver === true
    if (inter) {
      trackedParticipants += 1
      pointerMoveCounts.push(Math.max(0, inter.moveCount || 0))
      clickCounts.push(Math.max(0, inter.clickCount || 0))
      if ((inter.clickCount || 0) > 0) {
        centerClickPcts.push(((inter.centerClickCount || 0) / inter.clickCount) * 100)
      }
      keystrokeCounts.push(Math.max(0, inter.keyCount || 0))
      blurCounts.push(Math.max(0, inter.blurCount || 0))
      hiddenSecs.push(Math.max(0, (inter.hiddenMs || 0) / 1000))
    }
    if (inter || webdriver) {
      const triggered = evaluateHumanFlags({
        ...(inter || {}),
        webdriver,
      })
      if (triggered.length > 0) {
        flaggedParticipants += 1
        for (const f of triggered) bump(flagCounts, f.label)
      }
    }

    // Route durations from routeOrder (summed per route per participant, matching Intake)
    if (Array.isArray(data.routeOrder)) {
      const routeTotals = new Map<string, number>()
      for (const step of data.routeOrder) {
        if (!isJsonObject(step) || typeof step.route !== 'string') continue
        const route = step.route.trim()
        if (!route) continue
        const delta = typeof step.timeDelta === 'number' && Number.isFinite(step.timeDelta) && step.timeDelta > 0
          ? step.timeDelta
          : null
        if (delta !== null) {
          routeTotals.set(route, (routeTotals.get(route) || 0) + delta)
        }
      }
      for (const [route, totalMs] of routeTotals.entries()) {
        let list = routeDeltaMap.get(route)
        if (!list) {
          list = []
          routeDeltaMap.set(route, list)
        }
        list.push(totalMs)
      }
    }
  }

  const conditions: Record<string, BarItem[]> = {}
  for (const [name, map] of conditionMaps.entries()) {
    conditions[name] = countMapToBars(map, 20)
  }

  const routeDurations: RouteDurationStat[] = [...routeDeltaMap.entries()]
    .map(([route, deltas]) => ({
      route,
      count: deltas.length,
      medianMs: median(deltas) ?? 0,
      data: buildRouteDurationHistogram(deltas),
    }))
    .sort((a, b) => b.count - a.count)

  let duplicateIps = 0
  for (const n of ipCounts.values()) {
    if (n > 1) duplicateIps += 1
  }
  const timezonePoints: GeoPoint[] = []
  for (const [tz, count] of timezoneCounts.entries()) {
    const coords = TIMEZONE_COORDS[tz]
    if (coords) {
      timezonePoints.push({
        lat: coords[0],
        lon: coords[1],
        label: tz,
        city: tz.split('/').pop()?.replace(/_/g, ' '),
        country: coords[2],
        countryCode: coords[3],
        count,
      })
    }
  }
  timezonePoints.sort((a, b) => b.count - a.count)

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
    duration: buildDurationHistogram(durationsMs),
    recruitmentService: countMapToBars(recruitmentCounts),
    conditions,
    demographics: {
      age: orderedAge,
      gender: countMapToBars(genderCounts),
      englishFluency: countMapToBars(englishCounts),
      education: countMapToBars(educationCounts),
      income: countMapToBars(incomeCounts),
      race: countMapToBars(raceCounts),
      hispanic: countMapToBars(hispanicCounts),
      colorBlind: countMapToBars(colorBlindCounts),
    },
    device: {
      os: countMapToBars(osCounts),
      browser: countMapToBars(browserCounts),
      deviceType: countMapToBars(deviceTypeCounts),
      pointer: countMapToBars(pointerCounts),
      connection: countMapToBars(connectionCounts),
      connectionQuality: countMapToBars(connectionQualityCounts),
      assistiveTech: countMapToBars(assistiveTechCounts),
      tools: countMapToBars(toolsCounts),
      webdriver: countMapToBars(webdriverCounts),
      aiSelfReport: countMapToBars(aiSelfReportCounts),
    },
    location: {
      countries: countMapToBars(countryCounts),
      timezones: countMapToBars(timezoneCounts),
      languages: countMapToBars(languageCounts),
      uniqueIps: ipCounts.size,
      duplicateIps,
      points: timezonePoints,
    },
    feedback: {
      difficulty: countMapToBars(difficultyCounts),
      enjoyment: countMapToBars(enjoymentCounts),
      quizAttempts: countMapToBars(quizAttemptCounts),
      withdrawReasons: countMapToBars(withdrawReasonCounts),
      feedbackTexts: feedbackTexts.slice(0, 50),
      issuesTexts: issuesTexts.slice(0, 50),
    },
    routeDurations,
    humanDetection: {
      tracked: trackedParticipants,
      flagged: flaggedParticipants,
      flags: countMapToBars(flagCounts),
      distributions: {
        pointerMoves: buildBracketHistogram(
          pointerMoveCounts,
          [1, 25, 75, 150, 300, 500, 800, 1200, 2000],
          ['0', '1–24', '25–74', '75–149', '150–299', '300–499', '500–799', '800–1.2k', '1.2k–2k', '2k+'],
        ),
        clicks: buildBracketHistogram(
          clickCounts,
          [1, 5, 10, 20, 35, 50, 75, 100, 150],
          ['0', '1–4', '5–9', '10–19', '20–34', '35–49', '50–74', '75–99', '100–149', '150+'],
        ),
        centerClickPct: buildBracketHistogram(
          centerClickPcts,
          [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
          ['0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'],
        ),
        keystrokes: buildBracketHistogram(
          keystrokeCounts,
          [1, 5, 15, 30, 60, 100, 150, 250, 500],
          ['0', '1–4', '5–14', '15–29', '30–59', '60–99', '100–149', '150–249', '250–499', '500+'],
        ),
        blurs: buildBracketHistogram(
          blurCounts,
          [1, 2, 3, 4, 5, 6, 10, 20],
          ['0', '1', '2', '3', '4', '5', '6–9', '10–19', '20+'],
        ),
        hiddenTime: buildBracketHistogram(
          hiddenSecs,
          [1, 5, 15, 30, 60, 180, 300],
          ['0s', '1–4s', '5–14s', '15–29s', '30–59s', '1–3m', '3–5m', '5m+'],
        ),
      },
    },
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

export interface ExportTelemetrySummary {
  tracked: boolean
  eventCount: number
  moveCount: number
  clickCount: number
  centerClickCount: number
  centerClickPct: number | null
  keyCount: number
  pasteCount: number
  copyCount: number
  untrustedCount: number
  blurCount: number
  hiddenMs: number
  webdriver: boolean
  hasDomReplay: boolean
  flagCount: number
  flags: string[]
}

/**
 * Build a compact, non-PII interaction telemetry and human-detection flag
 * summary for project JSON/CSV exports (#40).
 */
export function buildExportTelemetrySummary(
  inter: InteractionAggregateRow | null,
  webdriver = false,
  hasDomReplay = false,
): ExportTelemetrySummary {
  const moveCount = inter?.moveCount ?? 0
  const clickCount = inter?.clickCount ?? 0
  const centerClickCount = inter?.centerClickCount ?? 0
  const flags = (inter || webdriver)
    ? evaluateHumanFlags({ ...(inter || {}), webdriver }).map(f => f.code)
    : []
  return {
    tracked: Boolean(inter),
    eventCount: inter?.eventCount ?? 0,
    moveCount,
    clickCount,
    centerClickCount,
    centerClickPct: clickCount > 0 ? Math.round((centerClickCount / clickCount) * 1000) / 10 : null,
    keyCount: inter?.keyCount ?? 0,
    pasteCount: inter?.pasteCount ?? 0,
    copyCount: inter?.copyCount ?? 0,
    untrustedCount: inter?.untrustedCount ?? 0,
    blurCount: inter?.blurCount ?? 0,
    hiddenMs: inter?.hiddenMs ?? 0,
    webdriver,
    hasDomReplay,
    flagCount: flags.length,
    flags,
  }
}

const TELEMETRY_CSV_HEADERS = [
  'telemetry_tracked',
  'telemetry_events',
  'telemetry_moves',
  'telemetry_clicks',
  'telemetry_center_click_pct',
  'telemetry_keys',
  'telemetry_pastes',
  'telemetry_copies',
  'telemetry_untrusted',
  'telemetry_blurs',
  'telemetry_hidden_ms',
  'telemetry_webdriver',
  'telemetry_dom_replay',
  'telemetry_flag_count',
  'telemetry_flags',
]

/**
 * Convert participant export records to a flat participant-level CSV string.
 */
export function recordsToCsv(
  records: Array<Record<string, unknown>>,
  includePrivate = false,
  includeTelemetry = false,
): string {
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
    ...(includeTelemetry ? TELEMETRY_CSV_HEADERS : []),
    ...(includePrivate ? ['private'] : []),
  ]

  const lines = [headers.map(csvCell).join(',')]
  for (const rec of records) {
    const start = typeof rec.starttime === 'number' ? rec.starttime : null
    const end = typeof rec.endtime === 'number' ? rec.endtime : null
    const durationMs = start !== null && end !== null && end >= start ? end - start : ''
    const conds = isJsonObject(rec.conditions) ? rec.conditions : {}
    const tel = isJsonObject(rec.telemetry) ? rec.telemetry : {}
    const telCols = includeTelemetry
      ? [
          tel.tracked ?? false,
          tel.eventCount ?? 0,
          tel.moveCount ?? 0,
          tel.clickCount ?? 0,
          tel.centerClickPct ?? '',
          tel.keyCount ?? 0,
          tel.pasteCount ?? 0,
          tel.copyCount ?? 0,
          tel.untrustedCount ?? 0,
          tel.blurCount ?? 0,
          tel.hiddenMs ?? 0,
          tel.webdriver ?? false,
          tel.hasDomReplay ?? false,
          tel.flagCount ?? 0,
          Array.isArray(tel.flags) ? tel.flags.join(';') : '',
        ]
      : []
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
      ...telCols,
      ...(includePrivate ? [rec.private ?? ''] : []),
    ]
    lines.push(row.map(csvCell).join(','))
  }
  return lines.join('\n')
}
