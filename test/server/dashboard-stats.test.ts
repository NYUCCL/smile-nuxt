// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  computeProjectStats,
  getLatestForm,
  findSupersededIds,
  recordsToCsv,
  type ParticipantRowForStats,
} from '../../src/runtime/server/utils/dashboard-stats'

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
})
