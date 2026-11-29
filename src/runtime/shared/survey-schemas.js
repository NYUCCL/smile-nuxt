/**
 * @module survey-schemas
 * @description Canonical definitions and detection helpers for SMILE surveys.
 *
 * Built-in survey views stamp metadata into `data.pageMeta[routeName]` via
 * `api.recordPageData(data, { survey: true, source: 'builtin', schema, title })`.
 * Custom researcher surveys opt in via route `meta: { survey: true | 'Title' }`
 * or `api.recordPageData(data, { survey: true, title })`.
 *
 * All dashboard overview charts, screening tags, and the participant Surveys
 * panel read `data.pageMeta` directly — never guessing by route name.
 */

export const SURVEY_SCHEMA_IDS = Object.freeze({
  DEMOGRAPHICS: 'smile:demographics@1',
  DEVICE: 'smile:device@1',
  FEEDBACK: 'smile:feedback@1',
})

/** @type {Record<string, { id: string, title: string, shortTitle: string, expectedKeys: string[], labels: Record<string, string>, longKeys?: string[] }>} */
export const SURVEY_SCHEMAS = Object.freeze({
  [SURVEY_SCHEMA_IDS.DEMOGRAPHICS]: {
    id: SURVEY_SCHEMA_IDS.DEMOGRAPHICS,
    title: 'Demographic Survey',
    shortTitle: 'Demographics',
    expectedKeys: [
      'dob',
      'age',
      'gender',
      'race',
      'hispanic',
      'fluent_english',
      'normal_vision',
      'color_blind',
      'learning_disability',
      'neurodevelopmental_disorder',
      'psychiatric_disorder',
      'country',
      'zipcode',
      'education_level',
      'household_income',
    ],
    labels: {
      gender: 'Gender',
      dob: 'Date of Birth',
      age: 'Age',
      country: 'Country',
      zipcode: 'ZIP Code',
      race: 'Race/Ethnicity',
      hispanic: 'Hispanic/Latino',
      education_level: 'Education',
      household_income: 'Household Income',
      fluent_english: 'Fluent in English',
      normal_vision: 'Normal Vision',
      color_blind: 'Color Blind',
      learning_disability: 'Learning Disability',
      neurodevelopmental_disorder: 'Neurodevelopmental Disorder',
      psychiatric_disorder: 'Psychiatric Disorder',
    },
  },
  [SURVEY_SCHEMA_IDS.DEVICE]: {
    id: SURVEY_SCHEMA_IDS.DEVICE,
    title: 'Device Survey',
    shortTitle: 'Device',
    expectedKeys: [
      'device_type',
      'connection',
      'connection_quality',
      'browser',
      'pointer',
      'assistive_technology',
      'tools',
      'ai',
    ],
    labels: {
      device_type: 'Device',
      browser: 'Browser',
      pointer: 'Pointer',
      connection: 'Connection',
      connection_quality: 'Connection Quality',
      assistive_technology: 'Assistive Technology',
      tools: 'Tools',
      ai: 'AI Self-Report',
    },
  },
  [SURVEY_SCHEMA_IDS.FEEDBACK]: {
    id: SURVEY_SCHEMA_IDS.FEEDBACK,
    title: 'Feedback Survey',
    shortTitle: 'Feedback',
    expectedKeys: [
      'difficulty_rating',
      'enjoyment_rating',
      'feedback',
      'issues',
    ],
    labels: {
      difficulty_rating: 'Difficulty',
      enjoyment_rating: 'Enjoyment',
      feedback: 'Feedback',
      issues: 'Issues',
    },
    longKeys: ['feedback', 'issues'],
  },
})

function isPlainObj(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val)
}

function titleizeKey(key) {
  return String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
}

function formatFieldValue(val) {
  if (Array.isArray(val)) return val.join(', ')
  if (isPlainObj(val)) return JSON.stringify(val)
  return String(val)
}

/**
 * Extracts all ordered `{ key, entry }` visits from a `pageData_*` object
 * (ignoring sibling `_meta`).
 * @param {Record<string, unknown>} pageObj - A `pageData_<name>` container
 * @returns {Array<{ key: string, data: Record<string, unknown> }>} Latest object entry per visit
 */
export function getSurveyVisits(pageObj) {
  if (!isPlainObj(pageObj)) return []
  const visitKeys = Object.keys(pageObj)
    .filter(k => /^visit_\d+$/.test(k))
    .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))
  const out = []
  for (const vk of visitKeys) {
    const visit = pageObj[vk]
    if (!isPlainObj(visit) || !Array.isArray(visit.data)) continue
    for (let i = visit.data.length - 1; i >= 0; i -= 1) {
      const entry = visit.data[i]
      if (isPlainObj(entry) && Object.keys(entry).length > 0) {
        out.push({ key: vk, data: entry })
        break
      }
    }
  }
  return out
}

/**
 * Compares a recorded survey entry against a built-in schema to classify it as
 * `'builtin'` (exact expected keys) or `'modified'` (keys added or omitted).
 * @param {Record<string, unknown>} entry - Recorded survey object
 * @param {string} schemaId - Built-in schema identifier
 * @returns {{ origin: 'builtin' | 'modified', addedKeys: string[], missingKeys: string[], detail: string }} Schema diff result
 */
export function inspectBuiltInSchema(entry, schemaId) {
  const schema = SURVEY_SCHEMAS[schemaId]
  if (!schema || !isPlainObj(entry)) {
    return { origin: 'modified', addedKeys: [], missingKeys: [], detail: '' }
  }
  const expectedSet = new Set(schema.expectedKeys)
  const actualKeys = Object.keys(entry)
  const actualSet = new Set(actualKeys)
  const addedKeys = actualKeys.filter(k => !expectedSet.has(k))
  const missingKeys = schema.expectedKeys.filter(k => !actualSet.has(k))
  if (addedKeys.length === 0 && missingKeys.length === 0) {
    return { origin: 'builtin', addedKeys: [], missingKeys: [], detail: '' }
  }
  const parts = []
  if (addedKeys.length > 0) parts.push(`Added: ${addedKeys.join(', ')}`)
  if (missingKeys.length > 0) parts.push(`Omitted: ${missingKeys.join(', ')}`)
  return { origin: 'modified', addedKeys, missingKeys, detail: parts.join(' · ') }
}

/**
 * Finds a survey in `participant.data` strictly by `data.pageMeta[pageName].schema`
 * regardless of which route name the researcher mounted it under.
 * @param {Record<string, unknown> | null | undefined} dataObj - Participant `data` object
 * @param {string} schemaId - Built-in schema ID (e.g. `'smile:device@1'`)
 * @returns {{ key: string, pageName: string, meta: Record<string, unknown>, latestData: Record<string, unknown>, origin: 'builtin' | 'modified', originDetail: string } | null} Matched survey or null
 */
export function findSurveyBySchema(dataObj, schemaId) {
  if (!isPlainObj(dataObj) || !schemaId || !isPlainObj(dataObj.pageMeta)) return null
  for (const [pageName, meta] of Object.entries(dataObj.pageMeta)) {
    if (!isPlainObj(meta) || meta.kind !== 'survey' || meta.schema !== schemaId) continue
    const key = `pageData_${pageName}`
    const pageObj = dataObj[key]
    if (!isPlainObj(pageObj)) continue
    const visits = getSurveyVisits(pageObj)
    if (visits.length === 0) continue
    const latestData = visits[visits.length - 1].data
    const check = inspectBuiltInSchema(latestData, schemaId)
    return {
      key,
      pageName,
      meta,
      latestData,
      origin: check.origin,
      originDetail: check.detail,
    }
  }
  return null
}

function buildOrderedFields(entry, schema) {
  const order = schema?.expectedKeys ?? []
  const labels = schema?.labels ?? {}
  const longSet = new Set(schema?.longKeys ?? [])
  const seen = new Set()
  const fields = []
  const pushKey = (key) => {
    const raw = entry[key]
    if (raw === undefined || raw === null || raw === '') return
    seen.add(key)
    const value = formatFieldValue(raw)
    fields.push({
      key,
      label: labels[key] || titleizeKey(key),
      value,
      isLong: longSet.has(key) || value.length > 60 || value.includes('\n'),
    })
  }
  for (const key of order) {
    if (Object.prototype.hasOwnProperty.call(entry, key)) pushKey(key)
  }
  for (const key of Object.keys(entry)) {
    if (!seen.has(key)) pushKey(key)
  }
  return fields
}

/**
 * Extracts all recorded surveys (`data.pageMeta[pageName].kind === 'survey'`)
 * from a participant's data object, ordered by `routeOrder` appearance.
 * @param {Record<string, unknown> | null | undefined} dataObj - Participant `data` object
 * @returns {Array<{ key: string, pageName: string, title: string, shortTitle: string, schema: string | null, origin: 'builtin' | 'modified' | 'custom', originDetail: string, visits: Array<{ key: string, fields: Array<{ key: string, label: string, value: string, isLong: boolean }> }>, latestData: Record<string, unknown> }>} Ordered survey list
 */
export function extractAllSurveys(dataObj) {
  if (!isPlainObj(dataObj) || !isPlainObj(dataObj.pageMeta)) return []
  const routeIndex = new Map()
  if (Array.isArray(dataObj.routeOrder)) {
    for (let i = 0; i < dataObj.routeOrder.length; i += 1) {
      const r = dataObj.routeOrder[i]?.route
      if (typeof r === 'string' && !routeIndex.has(r)) routeIndex.set(r, i)
    }
  }

  const surveys = []
  for (const [pageName, meta] of Object.entries(dataObj.pageMeta)) {
    if (!isPlainObj(meta) || meta.kind !== 'survey') continue
    const key = `pageData_${pageName}`
    const pageObj = dataObj[key]
    if (!isPlainObj(pageObj)) continue
    const visitsRaw = getSurveyVisits(pageObj)
    if (visitsRaw.length === 0) continue

    const schemaId = typeof meta.schema === 'string' ? meta.schema : null
    const schema = schemaId ? SURVEY_SCHEMAS[schemaId] || null : null
    const latestData = visitsRaw[visitsRaw.length - 1].data

    let origin = 'custom'
    let originDetail = ''
    if (schema && meta.source === 'builtin') {
      const check = inspectBuiltInSchema(latestData, schema.id)
      origin = check.origin
      originDetail = check.detail
    }

    const title = (typeof meta.title === 'string' && meta.title.trim())
      || schema?.title
      || titleizeKey(pageName)
    const shortTitle = (typeof meta.title === 'string' && meta.title.trim() && !schema)
      ? meta.title.trim()
      : (schema?.shortTitle || title)

    surveys.push({
      key,
      pageName,
      title,
      shortTitle,
      schema: schemaId,
      origin,
      originDetail,
      visits: visitsRaw.map(v => ({
        key: v.key,
        fields: buildOrderedFields(v.data, schema),
      })),
      latestData,
    })
  }

  return surveys.sort((a, b) => {
    const ai = routeIndex.has(a.pageName) ? routeIndex.get(a.pageName) : Number.MAX_SAFE_INTEGER
    const bi = routeIndex.has(b.pageName) ? routeIndex.get(b.pageName) : Number.MAX_SAFE_INTEGER
    return ai - bi || a.pageName.localeCompare(b.pageName)
  })
}
