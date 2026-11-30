// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import {
  buildExportTelemetrySummary,
  classifyParticipantDevice,
  computeProjectStats,
  findSupersededIds,
  recordsToCsv,
  isPublicIp,
  type ParticipantRowForStats,
} from '../../src/runtime/server/utils/dashboard-stats'
import { getCachedIpGeo, resolveParticipantGeolocation, resolvePublicIps } from '../../src/runtime/server/utils/ip-geo'
import { SURVEY_SCHEMA_IDS, extractAllSurveys, findSurveyBySchema, inspectBuiltInSchema } from '../../src/runtime/shared/survey-schemas.js'

const BUILTIN_META = {
  demograph: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.DEMOGRAPHICS, title: 'Demographic Survey' },
  device: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.DEVICE, title: 'Device Survey' },
  feedback: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.FEEDBACK, title: 'Feedback Survey' },
}

const baseRow = (overrides: Partial<ParticipantRowForStats> = {}): ParticipantRowForStats => ({
  id: 'p1',
  consented: true,
  done: true,
  withdrawn: false,
  recruitmentService: 'prolific',
  startedAt: 1700000000000,
  endedAt: 1700000120000,
  dataBytes: 500,
  saveCount: 3,
  oversize: false,
  lastError: null,
  createdAt: new Date(1700000000000),
  updatedAt: new Date(1700000120000),
  data: {},
  ...overrides,
})

describe('dashboard-stats utilities', () => {
  it('handles empty participant lists', () => {
    const stats = computeProjectStats([])
    expect(stats.summary).toEqual({
      total: 0, consented: 0, done: 0, withdrawn: 0, inProgress: 0,
      withErrors: 0, oversize: 0, withWarnings: 0, medianDurationMs: null, totalBytes: 0,
    })
    expect(stats.duration).toEqual([])
    expect(stats.routeDurations).toEqual([])
    expect(stats.problems).toEqual([])
  })

  it('detects built-in, modified, custom, and renamed surveys via pageMeta without legacy route guessing', () => {
    const fullDevice = {
      device_type: 'Desktop Computer',
      connection: 'Wifi',
      connection_quality: 'Fast',
      browser: 'Chrome',
      pointer: 'Mouse',
      assistive_technology: 'No',
      tools: 'No',
      ai: 'No',
    }
    const data = {
      routeOrder: [{ route: 'tech_check' }, { route: 'strategy' }],
      pageMeta: {
        tech_check: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.DEVICE, title: 'Device Survey' },
        strategy: { kind: 'survey', source: 'custom', title: 'Strategy Survey' },
        empty_survey: { kind: 'survey', source: 'custom', title: 'Empty' },
      },
      pageData_tech_check: {
        visit_0: { data: [{ ...fullDevice, device_type: 'Laptop Computer' }] },
        visit_1: { data: [{}, fullDevice] },
      },
      pageData_strategy: {
        visit_0: { data: [{ approach: 'Fast', tags: ['a', 'b'], nested: { k: 1 }, blank: '' }] },
      },
      pageData_empty_survey: { visit_0: { data: [] } },
      // Untagged pageData_device must NOT be misclassified as built-in device survey
      pageData_device: { visit_0: { data: [{ device_type: 'Smartphone', ai: 'Yes' }] } },
    }

    const found = findSurveyBySchema(data, SURVEY_SCHEMA_IDS.DEVICE)
    expect(found?.pageName).toBe('tech_check')
    expect(found?.origin).toBe('builtin')
    expect(found?.latestData.device_type).toBe('Desktop Computer')

    const surveys = extractAllSurveys(data)
    expect(surveys.map(s => [s.pageName, s.origin])).toEqual([
      ['tech_check', 'builtin'],
      ['strategy', 'custom'],
    ])
    expect(surveys[1]?.visits[0]?.fields.map(f => [f.label, f.value])).toEqual([
      ['Approach', 'Fast'],
      ['Tags', 'a, b'],
      ['Nested', '{"k":1}'],
    ])

    // Modified built-in detection (added + omitted keys)
    const mod = inspectBuiltInSchema({ device_type: 'Desktop Computer', extra_q: 'Yes' }, SURVEY_SCHEMA_IDS.DEVICE)
    expect(mod.origin).toBe('modified')
    expect(mod.addedKeys).toEqual(['extra_q'])
    expect(mod.missingKeys).toContain('ai')
    expect(mod.detail).toContain('Added: extra_q')
    expect(mod.detail).toContain('Omitted:')

    expect(inspectBuiltInSchema({}, 'unknown:schema').origin).toBe('modified')
    expect(findSurveyBySchema(null, SURVEY_SCHEMA_IDS.DEVICE)).toBeNull()
    expect(findSurveyBySchema({
      pageMeta: {
        missing_page: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.DEVICE },
        empty_page: { kind: 'survey', source: 'builtin', schema: SURVEY_SCHEMA_IDS.DEVICE },
      },
      pageData_empty_page: { visit_0: { data: null } },
    }, SURVEY_SCHEMA_IDS.DEVICE)).toBeNull()
    expect(extractAllSurveys(null)).toEqual([])
    const fallbackSurveys = extractAllSurveys({
      pageMeta: {
        not_a_survey: { kind: 'task' },
        missing_data: { kind: 'survey', source: 'custom' },
        z_custom_form: { kind: 'survey', source: 'custom' },
        a_custom_form: { kind: 'survey', source: 'custom', schema: 'unknown:v1' },
      },
      pageData_z_custom_form: { visit_0: { data: [{ note: 'long\nline' }] } },
      pageData_a_custom_form: { visit_0: { data: [{ q: 1 }] } },
    })
    expect(fallbackSurveys.map(s => [s.pageName, s.title])).toEqual([
      ['a_custom_form', 'A Custom Form'],
      ['z_custom_form', 'Z Custom Form'],
    ])
  })

  it('buckets ages across all ranges, DOB strings, and non-numeric strings, and handles odd/even medians and histogram overflow', () => {
    const ages = [16, 21, 30, 40, 50, 60, 70, '1990-05-12', 'prefer not to say', '']
    const rows = ages.map((age, i) => baseRow({
      id: `p-${i}`,
      consented: i !== 9,
      done: i % 2 === 0,
      withdrawn: i === 1,
      startedAt: 1700000000000,
      endedAt: 1700000000000 + (i === 8 ? 900 * 60_000 : i === 7 ? 72 * 60_000 : (i + 1) * 60_000), // covers <60m, 60-85m, and 90+ brackets
      data: {
        pageMeta: {
          demograph: BUILTIN_META.demograph,
          device: BUILTIN_META.device,
        },
        pageData_demograph: { visit_0: { data: [{ age, gender: i % 2 === 0 ? 'F' : 'M' }] } },
        pageData_device: { visit_0: { data: [{ browser: 'Firefox' }] } },
        routeOrder: [
          { route: 'task', timeDelta: i === 8 ? 35 * 60_000 : i === 7 ? 90_000 : (i + 1) * 1000 },
          { route: 'task', timeDelta: 1000 }, // summed per participant
          { route: ' ', timeDelta: 500 },
          { route: 'end', timeDelta: 0 },
          'bad',
        ],
      },
      privateData: { browserFingerprint: { os: 'Linux', browser: 'Ignored', webdriver: i === 0 } },
      interactions: i < 2
        ? {
            eventCount: 250,
            moveCount: i === 0 ? 0 : 2500,
            clickCount: i === 0 ? 10 : 0,
            centerClickCount: i === 0 ? 10 : 0,
            keyCount: i === 0 ? 45 : 0,
            pasteCount: 0,
            untrustedCount: 0,
            blurCount: i === 0 ? 2 : 0,
            hiddenMs: i === 0 ? 12_000 : 0,
          }
        : null,
    }))
    // Also a row with non-object data and no startedAt/endedAt
    rows.push(baseRow({
      id: 'p-odd',
      startedAt: null,
      endedAt: null,
      dataBytes: null,
      consented: null,
      done: null,
      withdrawn: null,
      recruitmentService: null,
      data: 'not-an-object',
      privateData: null,
    }))

    const stats = computeProjectStats(rows)
    expect(stats.summary.total).toBe(11)
    expect(stats.summary.medianDurationMs).toBeGreaterThan(0)
    expect(stats.demographics.age.map(b => b.label)).toEqual([
      '<18', '18–24', '25–34', '35–44', '45–54', '55–64', '65+', 'prefer not to say',
    ])
    expect(stats.duration).toHaveLength(37)
    expect(stats.duration.find(b => b.label === '70')?.value).toBe(1)
    expect(stats.duration.find(b => b.label === '90+')?.value).toBe(1)
    expect(stats.device.webdriver).toEqual([{ label: 'false', value: 9 }, { label: 'true', value: 1 }])
    expect(stats.routeDurations).toHaveLength(1)
    expect(stats.routeDurations[0]?.data).toHaveLength(43)
    expect(stats.routeDurations[0]?.data.find(b => b.label === '0-5s')?.value).toBeGreaterThan(0)
    expect(stats.routeDurations[0]?.data.find(b => b.label === '1m')?.value).toBe(1)
    expect(stats.routeDurations[0]?.data.find(b => b.label === '30m+')?.value).toBe(1)
    expect(stats.humanDetection.tracked).toBe(2)
    expect(stats.humanDetection.distributions.pointerMoves.find(b => b.label === '0')?.value).toBe(1)
    expect(stats.humanDetection.distributions.pointerMoves.find(b => b.label === '2k+')?.value).toBe(1)
    expect(stats.humanDetection.distributions.clicks.find(b => b.label === '10–19')?.value).toBe(1)
    expect(stats.humanDetection.distributions.centerClickPct.find(b => b.label === '100%')?.value).toBe(1)
    expect(stats.humanDetection.distributions.keystrokes.find(b => b.label === '30–59')?.value).toBe(1)
    expect(stats.humanDetection.distributions.blurs.find(b => b.label === '2')?.value).toBe(1)
    expect(stats.humanDetection.distributions.hiddenTime.find(b => b.label === '5–14s')?.value).toBe(1)
  })

  it('extracts location, IP counts, UA fallback, extended survey fields, feedback, quiz, and withdraw reasons', () => {
    expect(isPublicIp('8.8.8.8')).toBe(true)
    expect(isPublicIp('2001:4860:4860::8888')).toBe(true)
    expect(isPublicIp('127.0.0.1')).toBe(false)
    expect(isPublicIp('10.0.0.1')).toBe(false)
    expect(isPublicIp('192.168.1.1')).toBe(false)
    expect(isPublicIp('172.16.0.1')).toBe(false)
    expect(isPublicIp('169.254.0.1')).toBe(false)
    expect(isPublicIp('::1')).toBe(false)
    expect(isPublicIp('unknown')).toBe(false)
    expect(isPublicIp('not-an-ip')).toBe(false)
    expect(isPublicIp(null)).toBe(false)

    const uas = [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0 Safari/537.36',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120.0',
      'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 OPR/79.0',
      'Mozilla/5.0 (X11; CrOS x86_64) AppleWebKit/537.36',
    ]
    const stats = computeProjectStats(uas.map((ua, i) => baseRow({
      id: `ua-${i}`,
      data: {
        userTimezone: i < 2 ? 'America/New_York' : 'Europe/London',
        pageMeta: BUILTIN_META,
        pageData_demograph: {
          visit_0: {
            data: [{
              fluent_english: 'Yes',
              education_level: 'Bachelor',
              hispanic: 'No',
              color_blind: 'No',
              country: 'United States',
            }],
          },
        },
        pageData_device: {
          visit_0: {
            data: [{
              device_type: 'Desktop Computer',
              connection: 'Wifi',
              connection_quality: 'Fast',
              assistive_technology: 'No',
              tools: 'No',
            }],
          },
        },
        pageData_feedback: {
          visit_0: { data: [{ difficulty_rating: '2 - Somewhat Easy', enjoyment_rating: '5 - Fun', feedback: 'Great task', issues: 'None' }] },
        },
        pageData_quiz: {
          visit_0: { data: [{ phase: 'instructionsQuiz', persist: { attempts: i === 0 ? 1 : i === 1 ? 2 : 4 } }] },
        },
      },
      privateData: {
        browserFingerprint: {
          ip: i < 2 ? '8.8.8.8' : '1.1.1.1',
          userAgent: ua,
          language: 'en-US',
          webdriver: false,
        },
        withdrawData: i === 0 ? { reasons: ['Too long', 'Confusing'] } : {},
      },
    })))

    expect(stats.demographics.englishFluency).toEqual([{ label: 'Yes', value: 6 }])
    expect(stats.demographics.education).toEqual([{ label: 'Bachelor', value: 6 }])
    expect(stats.device.deviceType).toEqual([{ label: 'Desktop Computer', value: 6 }])
    expect(stats.device.os.map(b => b.label).sort()).toEqual(['Android', 'ChromeOS', 'iOS', 'Linux', 'macOS', 'Windows'].sort())
    expect(stats.device.browser.map(b => b.label).sort()).toEqual(['Chrome', 'Edge', 'Firefox', 'Opera', 'Safari'].sort())
    expect(stats.device.connection).toEqual([{ label: 'Wifi', value: 6 }])
    expect(stats.location.countries).toEqual([{ label: 'United States', value: 6 }])
    expect(stats.location.timezones).toHaveLength(2)
    expect(stats.location.uniqueIps).toBe(2)
    expect(stats.location.duplicateIps).toBe(2)
    expect(stats.location.points).toHaveLength(2)
    expect(stats.feedback.difficulty).toEqual([{ label: '2 - Somewhat Easy', value: 6 }])
    expect(stats.feedback.enjoyment).toEqual([{ label: '5 - Fun', value: 6 }])
    expect(stats.feedback.quizAttempts.map(b => b.label)).toEqual(['3+ attempts', '1 attempt', '2 attempts'])
    expect(stats.feedback.withdrawReasons).toEqual([{ label: 'Confusing', value: 1 }, { label: 'Too long', value: 1 }])
  })

  it('finds superseded IDs while ignoring self-references and malformed rows', () => {
    const sup = findSupersededIds([
      { id: 'a', data: null },
      { id: 'b', data: { previousParticipantIds: ['a', 'b', 42, ''] } },
    ])
    expect([...sup]).toEqual(['a'])
  })

  it('formats CSV with quoting, nested values, missing fields, and optional private column', () => {
    const csv = recordsToCsv([
      {
        id: 'p"1',
        consented: true,
        done: true,
        withdrawn: false,
        recruitmentService: 'a,b',
        starttime: 1000,
        endtime: 4000,
        completionCode: 'ABC',
        seedID: 's1',
        conditions: { arm: 'fast' },
        private: { pid: 'P1' },
      },
      {
        id: 'p2',
        consented: false,
        done: false,
        withdrawn: false,
        recruitmentService: null,
      },
    ], true)
    expect(csv).toContain('"p""1"')
    expect(csv).toContain('"a,b"')
    expect(csv).toContain('3000')
    expect(csv).toContain('"{""pid"":""P1""}"')
    expect(csv).toContain('p2,false,false,false,')
  })

  it('builds telemetry export summaries and flat CSV telemetry columns', () => {
    const tracked = buildExportTelemetrySummary({
      eventCount: 42,
      moveCount: 25,
      clickCount: 6,
      centerClickCount: 4,
      keyCount: 10,
      pasteCount: 2,
      copyCount: 1,
      untrustedCount: 0,
      blurCount: 1,
      hiddenMs: 3000,
    }, true, true)
    expect(tracked).toMatchObject({
      tracked: true,
      eventCount: 42,
      moveCount: 25,
      clickCount: 6,
      centerClickCount: 4,
      centerClickPct: 66.7,
      keyCount: 10,
      pasteCount: 2,
      copyCount: 1,
      webdriver: true,
      hasDomReplay: true,
    })
    expect(tracked.flags).toEqual(expect.arrayContaining(['webdriver', 'center_clicks', 'heavy_paste', 'copy_detected']))
    expect(tracked.flagCount).toBe(tracked.flags.length)

    const untracked = buildExportTelemetrySummary(null, false, false)
    expect(untracked).toMatchObject({
      tracked: false,
      eventCount: 0,
      centerClickPct: null,
      webdriver: false,
      hasDomReplay: false,
      flagCount: 0,
      flags: [],
    })

    const csv = recordsToCsv([
      { id: 'p1', consented: true, done: true, withdrawn: false, telemetry: tracked },
      { id: 'p2', consented: true, done: false, withdrawn: false },
    ], false, true)
    expect(csv).toContain('telemetry_tracked,telemetry_events,telemetry_moves,telemetry_clicks,telemetry_center_click_pct')
    expect(csv).toContain('telemetry_flag_count,telemetry_flags')
    expect(csv).toContain('true,42,25,6,66.7,10,2,1,0,1,3000,true,true,')
    expect(csv).toContain('center_clicks')
    expect(csv).toContain('p2,true,false,false,,,,,,,false,0,0,0,,0,0,0,0,0,0,false,false,0,')
  })

  it('classifies mobile/tablet/desktop/tv/other devices and AI/tools/assistive self-reports from schema-tagged survey or userAgent', () => {
    const devMeta = { device: BUILTIN_META.device }
    expect(classifyParticipantDevice({
      pageMeta: devMeta,
      pageData_device: {
        visit_0: { data: [{ device_type: 'Smartphone', ai: 'Yes', tools: 'Yes', assistive_technology: 'Yes' }] },
      },
    })).toEqual({
      deviceClass: 'mobile',
      deviceClassSource: 'survey',
      deviceSurveyOrigin: 'modified',
      reportedDeviceType: 'Smartphone',
      inferredDeviceClass: null,
      reportedAi: true,
      reportedTools: true,
      reportedAssistiveTech: true,
    })
    expect(classifyParticipantDevice({
      pageMeta: { custom_dev_route: BUILTIN_META.device },
      pageData_custom_dev_route: { visit_0: { data: [{ device_type: 'iPad/Tablet', tools: 'yes' }] } },
    })).toMatchObject({
      deviceClass: 'tablet',
      deviceClassSource: 'survey',
      reportedDeviceType: 'iPad/Tablet',
      reportedAi: false,
      reportedTools: true,
      reportedAssistiveTech: false,
    })
    expect(classifyParticipantDevice({
      pageMeta: devMeta,
      pageData_device: { visit_0: { data: [{ device_type: 'Television' }] } },
    }, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toMatchObject({
      deviceClass: 'tv',
      deviceClassSource: 'survey',
      reportedDeviceType: 'Television',
      inferredDeviceClass: 'desktop',
    })
    expect(classifyParticipantDevice({
      pageMeta: devMeta,
      pageData_device: { visit_0: { data: [{ device_type: 'Other' }] } },
    })).toMatchObject({
      deviceClass: 'other',
      deviceClassSource: 'survey',
      reportedDeviceType: 'Other',
    })
    expect(classifyParticipantDevice({
      pageMeta: devMeta,
      pageData_device: { visit_0: { data: [{ device_type: 'I\'m not sure' }] } },
    }, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toMatchObject({
      deviceClass: 'desktop',
      deviceClassSource: 'inferred',
      reportedDeviceType: 'I\'m not sure',
      inferredDeviceClass: 'desktop',
    })
    expect(classifyParticipantDevice({
      pageMeta: devMeta,
      pageData_device: { visit_0: { data: [{ device_type: 'I\'d rather not say' }] } },
    })).toMatchObject({
      deviceClass: 'other',
      deviceClassSource: 'survey',
      reportedDeviceType: 'I\'d rather not say',
      inferredDeviceClass: null,
    })
    // Untagged pageData_device is ignored (no false device survey classification)
    expect(classifyParticipantDevice({
      pageData_device: { visit_0: { data: [{ device_type: 'Smartphone', ai: 'Yes' }] } },
    }).reportedAi).toBe(false)
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0)').deviceClass).toBe('tv')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)').deviceClass).toBe('tablet')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile').deviceClass).toBe('mobile')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Linux; Android 14; Tab S9)').deviceClass).toBe('tablet')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)').deviceClass).toBe('desktop')
    expect(classifyParticipantDevice(null, '')).toEqual({
      deviceClass: null,
      deviceClassSource: null,
      deviceSurveyOrigin: null,
      reportedDeviceType: null,
      inferredDeviceClass: null,
      reportedAi: false,
      reportedTools: false,
      reportedAssistiveTech: false,
    })
  })

  it('handles ip-geo lookup failures, non-OK responses, network errors, and timezone fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      // Non-OK response leaves IP uncached
      fetchSpy.mockResolvedValueOnce({ ok: false } as Response)
      await resolvePublicIps(['203.0.113.10'])
      expect(getCachedIpGeo('203.0.113.10')).toBeUndefined()

      // Network error leaves IP uncached
      fetchSpy.mockRejectedValueOnce(new Error('offline'))
      await resolvePublicIps(['203.0.113.10'])
      expect(getCachedIpGeo('203.0.113.10')).toBeUndefined()

      // Non-array JSON body ignored
      fetchSpy.mockResolvedValueOnce({ ok: true, json: async () => ({ bad: true }) } as Response)
      await resolvePublicIps(['203.0.113.10'])
      expect(getCachedIpGeo('203.0.113.10')).toBeUndefined()

      // Mixed batch: failed lookup, malformed item, and minimal success item
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { query: 123 },
          { status: 'fail', query: '203.0.113.11' },
          { status: 'success', query: '203.0.113.12', lat: 10, lon: 20 },
        ],
      } as Response)
      await resolvePublicIps(['203.0.113.11', '203.0.113.12'])
      expect(getCachedIpGeo('203.0.113.11')).toBeNull()
      expect(await resolveParticipantGeolocation('203.0.113.11', 'America/New_York')).toMatchObject({
        source: 'timezone',
        countryCode: 'US',
      })
      expect(await resolveParticipantGeolocation('203.0.113.12', null)).toMatchObject({
        source: 'ip',
        lat: 10,
        lon: 20,
      })
      expect(await resolveParticipantGeolocation('127.0.0.1', 'Unknown/Zone')).toBeNull()
    }
    finally {
      fetchSpy.mockRestore()
    }
  })
})
