// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import {
  classifyParticipantDevice,
  computeProjectStats,
  getLatestForm,
  findSupersededIds,
  recordsToCsv,
  isPublicIp,
  type ParticipantRowForStats,
} from '../../src/runtime/server/utils/dashboard-stats'
import { getCachedIpGeo, resolveParticipantGeolocation, resolvePublicIps } from '../../src/runtime/server/utils/ip-geo'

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

  it('extracts forms from multi-visit pageData and falls back to legacy keys', () => {
    expect(getLatestForm({
      pageData_demograph: {
        visit_0: { data: [{ age: 20 }] },
        visit_1: { data: [{}, { age: 30 }] },
      },
    }, ['demograph'])).toEqual({ age: 30 })

    expect(getLatestForm({
      pageData_demograph: { visit_0: { data: [] } },
      demographicForm: { age: 42 },
    }, ['demograph'], 'demographicForm')).toEqual({ age: 42 })

    expect(getLatestForm({}, ['demograph'], 'demographicForm')).toBeNull()
  })

  it('buckets ages across all ranges, DOB strings, and non-numeric strings, and handles odd/even medians and histogram overflow', () => {
    const ages = [16, 21, 30, 40, 50, 60, 70, '1990-05-12', 'prefer not to say', '']
    const rows = ages.map((age, i) => baseRow({
      id: `p-${i}`,
      consented: i !== 9,
      done: i % 2 === 0,
      withdrawn: i === 1,
      startedAt: 1700000000000,
      endedAt: 1700000000000 + (i === 8 ? 900 * 60_000 : (i + 1) * 60_000), // outlier triggers overflow bin
      data: {
        demographicForm: { age, gender: i % 2 === 0 ? 'F' : 'M' },
        deviceForm: { os: 'Linux', browser: 'Firefox' },
        routeOrder: [{ route: 'task', timeDelta: (i + 1) * 1000 }, { route: 'end', timeDelta: 0 }, 'bad'],
      },
      privateData: { browserFingerprint: { os: 'IgnoredWhenDevSet', browser: 'Ignored', webdriver: i === 0 } },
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
    expect(stats.duration.some(b => b.label.endsWith('+'))).toBe(true)
    expect(stats.device.webdriver).toEqual([{ label: 'false', value: 9 }, { label: 'true', value: 1 }])
    expect(stats.routeDurations).toHaveLength(1)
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
          visit_0: { data: [{ persist: { attempts: i === 0 ? 1 : i === 1 ? 2 : 4 } }] },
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

  it('classifies mobile/tablet/desktop devices and AI/tools/assistive self-reports from survey or userAgent', () => {
    expect(classifyParticipantDevice({
      pageData_device: {
        visit_0: { data: [{ device_type: 'Smartphone', ai: 'Yes', tools: 'Yes', assistive_technology: 'Yes' }] },
      },
    })).toEqual({
      deviceClass: 'mobile',
      reportedAi: true,
      reportedTools: true,
      reportedAssistiveTech: true,
    })
    expect(classifyParticipantDevice({ deviceForm: { device: 'iPad/Tablet', tools: 'yes' } })).toEqual({
      deviceClass: 'tablet',
      reportedAi: false,
      reportedTools: true,
      reportedAssistiveTech: false,
    })
    expect(classifyParticipantDevice({ deviceForm: { deviceType: 'Laptop Computer' } })).toEqual({
      deviceClass: 'desktop',
      reportedAi: false,
      reportedTools: false,
      reportedAssistiveTech: false,
    })
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)').deviceClass).toBe('tablet')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile').deviceClass).toBe('mobile')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Linux; Android 14; Tab S9)').deviceClass).toBe('tablet')
    expect(classifyParticipantDevice({}, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)').deviceClass).toBe('desktop')
    expect(classifyParticipantDevice(null, '')).toEqual({
      deviceClass: null,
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
