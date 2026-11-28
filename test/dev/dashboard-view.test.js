/**
 * @fileoverview The data dashboard: project list (real / testing, branch and
 * multi-repo grouping, search, rail collapse), Overview charts, Participants
 * filtering/sorting and 5-tab Inspector (Summary, Data, Logs, Activity, Raw JSON,
 * Private Data, Delete), Errors view, and Export options.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import SmileDevDashboardView from '../../src/runtime/components/dev/dashboard/SmileDevDashboardView.vue'
import MiniBarChart from '../../src/runtime/components/dev/dashboard/MiniBarChart.vue'
import RouteOrder from '../../src/runtime/components/dev/dashboard/RouteOrder.vue'
import {
  formatDate, toMillis, formatDuration, formatBytes, participantStatus, statusLabel, participantDurationMs,
} from '../../src/runtime/components/dev/dashboard/dashboardFormat.js'
import { mountComponent, moduleComponents } from '../components/mount'

const PROJECTS = [
  { id: 'p-alpha', owner: 'zoe', repo: 'alpha', branch: 'main', mode: 'live', recordCount: 3, errorCount: 0, lastUpdated: '2026-01-01T00:00:00Z' },
  { id: 'p-beta', owner: 'adam', repo: 'beta', branch: 'main', mode: 'live', recordCount: 7, errorCount: 1, lastUpdated: '2026-03-01T00:00:00Z' },
  { id: 'p-beta-dev', owner: 'adam', repo: 'beta', branch: 'dev', mode: 'live', recordCount: 1, errorCount: 0, lastUpdated: null },
  { id: 'p/test 1', owner: 'adam', repo: 'gamma', branch: 'main', mode: 'test', recordCount: 2, errorCount: 0, lastUpdated: 'not a date' },
]

const RECORDS = [
  {
    id: 'rec/1', createdAt: '2026-02-03T10:00:00Z', updatedAt: '2026-02-03T10:05:00Z',
    consented: true, done: true, withdrawn: false, recruitmentService: 'prolific',
    startedAt: 1000, endedAt: 121000, dataBytes: 2048, saveCount: 4, oversize: false, lastError: null,
  },
  {
    id: 'rec-2', createdAt: null, updatedAt: null,
    consented: true, done: false, withdrawn: true, recruitmentService: 'web',
    startedAt: 1000, endedAt: 31000, dataBytes: 512, saveCount: 2, oversize: true, lastError: 'Record over size limit',
  },
  {
    id: 'rec-3', createdAt: 'yesterday-ish', updatedAt: 'yesterday-ish',
    consented: true, done: false, withdrawn: false, recruitmentService: 'sona',
    startedAt: null, endedAt: null, dataBytes: 1500000, saveCount: 1, oversize: false, lastError: null,
  },
]

const STATS = {
  summary: {
    total: 3, consented: 3, done: 1, withdrawn: 1, inProgress: 1,
    withErrors: 1, oversize: 1, withWarnings: 1, medianDurationMs: 75000, totalBytes: 1502560,
  },
  dayOfWeek: [{ label: 'Mon', value: 2 }, { label: 'Tue', value: 1 }],
  hourOfDay: [{ label: '10', value: 3 }],
  duration: [{ label: '0m', value: 1 }, { label: '2m', value: 2 }],
  recruitmentService: [{ label: 'prolific', value: 2 }, { label: 'web', value: 1 }],
  conditions: { arm: [{ label: 'A', value: 2 }, { label: 'B', value: 1 }] },
  demographics: {
    age: [{ label: '25–34', value: 2 }],
    gender: [{ label: 'Female', value: 2 }],
    englishFluency: [{ label: 'Yes', value: 2 }],
    income: [{ label: '50k', value: 1 }],
    race: [{ label: 'Asian', value: 1 }],
  },
  device: {
    os: [{ label: 'macOS', value: 2 }],
    browser: [{ label: 'Chrome', value: 2 }],
    deviceType: [{ label: 'Desktop', value: 2 }],
    pointer: [{ label: 'Mouse', value: 2 }],
    webdriver: [{ label: 'false', value: 2 }],
    aiSelfReport: [{ label: 'No', value: 2 }],
  },
  routeDurations: [
    { route: 'consent', count: 3, medianMs: 4200, data: [{ label: '0s', value: 3 }] },
    { route: 'experiment_long_route_name', count: 2, medianMs: 65000, data: [{ label: '60s', value: 2 }] },
  ],
  problems: [
    { id: 'rec-2', oversize: true, lastError: 'Record over size limit', warningCount: 1, updatedAt: '2026-02-03T10:05:00Z' },
  ],
}

const FULL_RECORD = {
  id: 'rec-2',
  projectId: 'p-beta',
  rev: 5,
  consented: true,
  done: false,
  withdrawn: true,
  recruitmentService: 'web',
  startedAt: 1000,
  endedAt: 31000,
  dataBytes: 512,
  saveCount: 2,
  oversize: true,
  lastError: 'Record over size limit',
  hasPrivateData: true,
  previousParticipantIds: ['rec-old'],
  createdAt: '2026-02-03T10:00:00Z',
  updatedAt: '2026-02-03T10:05:00Z',
  resume: { view: 'task', step: 3 },
  data: {
    conditions: { arm: 'A' },
    smileWarnings: [{ path: 'x', issue: 'cleaned' }],
    routeOrder: [
      { route: 'consent', timeDelta: 4200 },
      { route: 'task', timeDelta: null },
    ],
    browserData: [
      { event_type: 'blur', timestamp: 1700000000000, route: 'task' },
      { event_type: 'focus', timestamp: 1700000005000, route: 'task' },
      { event_type: 'resize', timestamp: 1700000010000, route: 'task', width: 1200, height: 800 },
      { event_type: 'custom', timestamp: 1700000015000, route: 'task' },
    ],
    pageData_task: {
      visit_0: {
        data: [
          { trial: 1, rt: 420, correct: true, meta: { a: 1 }, note: null },
          { trial: 2, rt: 510, correct: false, meta: null, note: 'ok' },
        ],
        timestamps: [1000, 2000],
      },
    },
    pageData_notes: {
      visit_0: {
        data: ['free text'],
        timestamps: [3000],
      },
    },
  },
}

let fetchMock
let routes

async function mountDashboard() {
  const wrapper = mountComponent(SmileDevDashboardView)
  await flushPromises()
  return wrapper
}

const cards = wrapper => wrapper.findAll('.project-card')
const cardNames = wrapper => cards(wrapper).map(c => `${c.find('.project-name').text()}/${c.find('.branch-badge').text()}`)
const pane = (wrapper, name) => wrapper.find(`.${name}-pane`)
const records = wrapper => pane(wrapper, 'records').findAll('.list-item')
const wsTab = (wrapper, label) => wrapper.findAll('.ws-tabs .sd-tab').find(b => b.text().includes(label))
const inspTab = (wrapper, label) => wrapper.findAll('.sd-insp-tabs .sd-tab').find(b => b.text().includes(label))

async function showTab(wrapper, mode) {
  wrapper.findComponent(moduleComponents.Tabs).vm.$emit('update:modelValue', mode)
  await flushPromises()
}

async function groupBy(wrapper, view) {
  wrapper.findComponent(moduleComponents.ToggleGroup).vm.$emit('update:modelValue', view)
  await flushPromises()
}

async function openParticipants(wrapper, projectIndex = 0) {
  await cards(wrapper)[projectIndex].trigger('click')
  await flushPromises()
  await wsTab(wrapper, 'Participants').trigger('click')
  await flushPromises()
}

describe('SmileDevDashboardView', () => {
  beforeEach(() => {
    routes = {
      dbInfo: async () => ({ type: 'Local SQLite', url: 'file:.data/experiment.db', dashboardScope: 'all' }),
      projects: async () => PROJECTS,
      stats: async () => STATS,
      projectLogs: async () => ({
        summary: { totalBatches: 2, preConsentBatches: 1, errorCount: 2, warnCount: 1 },
        batches: [
          {
            sessionId: 'pre-sess-1', participantId: null, seq: 0, errorCount: 1, warnCount: 0,
            createdAt: '2026-02-03T10:00:00Z',
            entries: [{ time: 1500, type: 'exception', message: 'Pre-consent boom', route: 'welcome' }],
          },
          {
            sessionId: 'post-sess-1', participantId: 'rec-2', seq: 1, errorCount: 1, warnCount: 1,
            createdAt: '2026-02-03T10:05:00Z',
            entries: [{ time: 2500, type: 'error', message: 'Task failed', route: 'task' }],
          },
        ],
      }),
      participantLogs: async () => ({
        participantId: 'rec-2',
        batchCount: 1,
        errorCount: 1,
        warnCount: 1,
        entries: [
          { time: 2500, type: 'warn', message: 'Low fps', route: 'task', sessionId: 'post-sess-1', seq: 1 },
          { time: 3000, type: 'error', message: 'Task failed', route: 'task', sessionId: 'post-sess-1', seq: 1 },
        ],
      }),
      participants: async () => RECORDS,
      record: async () => FULL_RECORD,
      privateData: async () => ({ participantId: 'rec-2', data: { recruitmentInfo: { pid: 'P99' } } }),
      deleteParticipant: async () => ({ success: true, id: 'rec-2' }),
    }
    fetchMock = vi.fn(async (url, opts) => {
      if (url === '/api/db-info') return routes.dbInfo()
      if (url === '/api/projects') return routes.projects()
      if (/\/stats$/.test(url)) return routes.stats(url)
      if (/\/participants\/[^/]+\/console-logs$/.test(url)) return routes.participantLogs(url)
      if (/\/console-logs$/.test(url)) return routes.projectLogs(url)
      if (/\/participants$/.test(url)) return routes.participants(url)
      if (/\/private$/.test(url)) return routes.privateData(url)
      if (/\/participants\//.test(url) && opts?.method === 'DELETE') return routes.deleteParticipant(url)
      if (/\/participants\//.test(url)) return routes.record(url)
      throw new Error(`unexpected request: ${url}`)
    })
    vi.stubGlobal('$fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('the project list', () => {
    it('shows the real projects newest first, with db badge and counts', async () => {
      const wrapper = await mountDashboard()
      expect(cardNames(wrapper)).toEqual(['beta/main', 'alpha/main', 'beta/dev'])
      expect(cards(wrapper)[0].find('.record-count').text()).toBe('7')
      expect(cards(wrapper)[0].find('.error-dot').exists()).toBe(true)
      expect(wrapper.find('.db-pill').text()).toBe('Local SQLite')
      expect(wrapper.find('.db-pill.is-scope').text()).toBe('All repos')
    })

    it('collapses and re-opens the project rail', async () => {
      const wrapper = await mountDashboard()
      expect(pane(wrapper, 'projects').exists()).toBe(true)
      await wrapper.find('button[title="Hide projects"]').trigger('click')
      expect(pane(wrapper, 'projects').exists()).toBe(false)
      await wrapper.find('button[title="Show projects"]').trigger('click')
      expect(pane(wrapper, 'projects').exists()).toBe(true)
    })

    it('counts real and testing projects and switches mode tabs', async () => {
      const wrapper = await mountDashboard()
      expect(wrapper.findAll('.tab-count').map(s => s.text())).toEqual(['3', '1'])
      await showTab(wrapper, 'test')
      expect(cardNames(wrapper)).toEqual(['gamma/main'])
    })

    it('shows loading, empty and error states, and recovers on refresh', async () => {
      let finish
      routes.projects = () => new Promise((resolve) => {
        finish = () => resolve([])
      })
      const wrapper = await mountDashboard()
      expect(pane(wrapper, 'projects').find('.empty').text()).toBe('Loading…')
      finish()
      await flushPromises()
      expect(pane(wrapper, 'projects').find('.empty').text()).toBe('No real data yet.')

      routes.projects = async () => {
        throw new Error('Network down')
      }
      await wrapper.find('button[title="Refresh"]').trigger('click')
      await flushPromises()
      expect(pane(wrapper, 'projects').find('.empty').text()).toBe('Network down')

      routes.projects = async () => PROJECTS
      await wrapper.find('button[title="Refresh"]').trigger('click')
      await flushPromises()
      expect(cards(wrapper)).toHaveLength(3)
    })
  })

  describe('grouping and search', () => {
    it('groups by branch, user, and repo', async () => {
      const wrapper = await mountDashboard()
      await groupBy(wrapper, 'branch')
      expect(wrapper.findAll('.group-label').map(g => g.text())).toEqual(['dev', 'main'])
      await groupBy(wrapper, 'user')
      expect(wrapper.findAll('.group-label').map(g => g.text())).toEqual(['adam', 'zoe'])
      await groupBy(wrapper, 'repo')
      expect(wrapper.findAll('.group-label').map(g => g.text())).toEqual(['alpha', 'beta'])
    })

    it('filters projects by search term and reports no matches', async () => {
      const wrapper = await mountDashboard()
      const input = wrapper.find('input[placeholder="Search projects…"]')
      await input.setValue('ZOE')
      expect(cardNames(wrapper)).toEqual(['alpha/main'])
      await input.setValue('nope')
      expect(pane(wrapper, 'projects').find('.empty').text()).toBe('No projects match “nope”.')
    })
  })

  describe('overview, errors, and export tabs', () => {
    it('renders KPI cards, compact charts, and route duration switcher on project selection', async () => {
      const wrapper = await mountDashboard()
      expect(wrapper.find('.workspace-empty').exists()).toBe(true)

      await cards(wrapper)[0].trigger('click')
      await flushPromises()

      expect(wrapper.text()).toContain('Time & Duration')
      expect(wrapper.text()).toContain('Condition: arm')
      expect(wrapper.text()).toContain('Demographics')
      expect(wrapper.text()).toContain('Device & Environment')
      expect(wrapper.text()).toContain('Route Durations')

      // RouteDurationCharts pill switch
      const routePills = wrapper.findAll('.sd-route-pill')
      expect(routePills).toHaveLength(2)
      await routePills[1].trigger('click')
      expect(routePills[1].classes()).toContain('active')

      // Clicking Save issues card jumps to Errors tab (shows save problems + client console logs)
      await wrapper.find('.sd-kpi-card.is-button').trigger('click')
      expect(wrapper.text()).toContain('Save Failures & Warnings')
      expect(wrapper.text()).toContain('Record over size limit')
      expect(wrapper.text()).toContain('Pre-consent boom')
      expect(wrapper.text()).toContain('Task failed')

      // Toggle pre-consent filter
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[1].trigger('click')
      expect(wrapper.text()).toContain('Pre-consent boom')
      expect(wrapper.text()).not.toContain('Task failed')
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[0].trigger('click')

      // Clicking a participant ID in a console log batch opens straight to the Logs tab
      await wrapper.find('.sd-link-id').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2')
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2/console-logs')
      expect(wrapper.find('.sd-insp-id').text()).toBe('rec-2')
      expect(inspTab(wrapper, 'Logs').attributes('data-state')).toBe('active')

      // Jump back to Errors tab and click a save problem row -> opens Summary tab
      await wsTab(wrapper, 'Errors').trigger('click')
      await wrapper.find('.sd-err-row').trigger('click')
      await flushPromises()
      expect(wrapper.find('.sd-insp-id').text()).toBe('rec-2')
    })

    it('builds export links for JSON/CSV, linked-row deduplication, and opt-in private_data', async () => {
      const wrapper = await mountDashboard()
      await cards(wrapper)[0].trigger('click')
      await flushPromises()
      await wsTab(wrapper, 'Export').trigger('click')

      const links = () => wrapper.findAll('.sd-dl-btn').map(a => a.attributes('href'))
      expect(links()[0]).toBe('/api/projects/p-beta/export?filter=all&format=json&joinLinked=1')
      expect(links()[1]).toBe('/api/projects/p-beta/export?filter=completed&format=json&joinLinked=1')

      // Switch to CSV and check Include private_data
      await wrapper.findAll('.sd-seg-btn')[1].trigger('click')
      const checks = wrapper.findAll('input[type="checkbox"]')
      await checks[1].setValue(true)
      expect(wrapper.find('.sd-pii-warning').exists()).toBe(true)
      expect(links()[0]).toContain('format=csv')
      expect(links()[0]).toContain('includePrivate=1')
    })
  })

  describe('participants list and 5-tab inspector', () => {
    it('filters and sorts participants, encodes IDs, and shows errors', async () => {
      const wrapper = await mountDashboard()
      await openParticipants(wrapper, 0)
      expect(records(wrapper)).toHaveLength(3)

      // Status filter: errors only
      await wrapper.find('select[aria-label="Filter by status"]').setValue('errors')
      expect(records(wrapper).map(r => r.find('.rec-id').text())).toEqual(['rec-2'])

      // Reset filter and sort by size (rec-3 has 1.5 MB)
      await wrapper.find('select[aria-label="Filter by status"]').setValue('all')
      await wrapper.find('select[aria-label="Sort participants"]').setValue('size')
      expect(records(wrapper)[0].find('.rec-id').text()).toBe('rec-3')

      // Search filter
      await wrapper.find('input[placeholder="Filter ID or service…"]').setValue('prolific')
      expect(records(wrapper).map(r => r.find('.rec-id').text())).toEqual(['rec/1'])

      // Click encoded participant ID
      await records(wrapper)[0].trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec%2F1')
    })

    it('displays Summary, Data tables, Logs, Activity, Raw JSON, on-demand private data, linked rows, and delete', async () => {
      const wrapper = await mountDashboard()
      await openParticipants(wrapper, 0)
      await records(wrapper)[0].trigger('click')
      await flushPromises()

      // Summary tab: status, warnings, route order, linked rows, on-demand private data
      expect(wrapper.text()).toContain('Record over size limit')
      expect(wrapper.text()).toContain('1 data warning')
      expect(wrapper.text()).toContain('consent')
      expect(wrapper.find('.sd-link-chip').text()).toBe('rec-old')

      // Load private data on demand
      await wrapper.findAll('.sd-card .sd-btn-ghost')[0].trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2/private')
      expect(wrapper.text()).toContain('P99')

      // Data tab: trial table + switching to non-table pageData
      await inspTab(wrapper, 'Data').trigger('click')
      expect(wrapper.find('.sd-data-table').exists()).toBe(true)
      expect(wrapper.text()).toContain('420')
      await wrapper.findAll('.sd-page-pill')[1].trigger('click')
      expect(wrapper.text()).toContain('free text')

      // Logs tab: fetches live participant console logs and filters by level/search/refresh/error
      await inspTab(wrapper, 'Logs').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2/console-logs')
      expect(wrapper.text()).toContain('Low fps')
      expect(wrapper.text()).toContain('Task failed')
      const levelSel = wrapper.find('select[aria-label="Filter console log level"]')
      await levelSel.setValue('errors')
      expect(wrapper.text()).not.toContain('Low fps')
      expect(wrapper.text()).toContain('Task failed')
      await levelSel.setValue('warn')
      expect(wrapper.text()).toContain('Low fps')
      expect(wrapper.text()).not.toContain('Task failed')
      await levelSel.setValue('log')
      expect(wrapper.text()).toContain('No log entries match')
      await levelSel.setValue('all')
      await wrapper.find('input[placeholder="Filter logs…"]').setValue('fps')
      expect(wrapper.text()).toContain('Low fps')
      expect(wrapper.text()).not.toContain('Task failed')
      await wrapper.find('input[placeholder="Filter logs…"]').setValue('')

      // Refresh logs error + empty states
      routes.participantLogs = async () => {
        throw new Error('Log store unreachable')
      }
      await wrapper.find('button[title="Reload console logs"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Log store unreachable')

      routes.participantLogs = async () => ({ participantId: 'rec-2', batchCount: 0, errorCount: 0, warnCount: 0, entries: [] })
      await wrapper.find('button[title="Reload console logs"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('No console logs captured for this participant')

      // Activity tab
      await inspTab(wrapper, 'Activity').trigger('click')
      expect(wrapper.text()).toContain('1200×800')
      expect(wrapper.text()).toContain('Issue #40')

      // Raw JSON tab (data and resume toggle)
      await inspTab(wrapper, 'Raw JSON').trigger('click')
      expect(wrapper.find('pre.json-view').text()).toContain('"arm": "A"')
      await wrapper.findAll('.sd-json-bar .sd-seg-btn')[1].trigger('click')
      expect(wrapper.find('pre.json-view').text()).toContain('"view": "task"')

      // Two-step delete
      await wrapper.find('button[title="Delete participant"]').trigger('click')
      await wrapper.find('.sd-btn-danger').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2', { method: 'DELETE' })
    })

    it('handles failed participant and record requests cleanly', async () => {
      routes.participants = async () => {
        throw { statusMessage: 'Forbidden' }
      }
      routes.stats = async () => {
        throw new Error('Stats down')
      }
      const wrapper = await mountDashboard()
      await cards(wrapper)[0].trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Stats down')

      await wsTab(wrapper, 'Participants').trigger('click')
      expect(pane(wrapper, 'records').find('.empty').text()).toBe('Forbidden')
    })

    it('covers sorting, status filters, mode switching, private data errors/hide, copy, and delete cancel/error', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

      const wrapper = await mountDashboard()
      await openParticipants(wrapper, 0)

      // Sort by created and duration, filter by done / in_progress / withdrawn / not_consented
      const sortSel = wrapper.find('select[aria-label="Sort participants"]')
      const filterSel = wrapper.find('select[aria-label="Filter by status"]')
      await sortSel.setValue('created')
      await sortSel.setValue('duration')
      await filterSel.setValue('done')
      expect(records(wrapper)).toHaveLength(1)
      await filterSel.setValue('not_consented')
      expect(pane(wrapper, 'records').find('.empty').text()).toBe('No records match the current filter.')
      await filterSel.setValue('all')

      // Open record, copy ID, toggle private data error + hide, cancel delete, then fail delete
      await records(wrapper)[0].trigger('click')
      await flushPromises()
      await wrapper.find('button[title="Copy participant ID"]').trigger('click')
      expect(writeText).toHaveBeenCalledWith('rec-2')

      routes.privateData = async () => {
        throw new Error('Private denied')
      }
      const privBtn = wrapper.findAll('.sd-card .sd-btn-ghost')[0]
      await privBtn.trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Private denied')
      await privBtn.trigger('click') // hide

      // Clicking a linked previous participant ID selects that participant
      await wrapper.find('.sd-link-chip').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-old')

      // Cancel delete then fail delete
      await wrapper.find('button[title="Delete participant"]').trigger('click')
      await wrapper.findAll('.sd-insp-actions .sd-btn-ghost')[0].trigger('click')
      expect(wrapper.find('.sd-btn-danger').exists()).toBe(false)

      routes.deleteParticipant = async () => {
        throw new Error('Delete failed')
      }
      await wrapper.find('button[title="Delete participant"]').trigger('click')
      await wrapper.find('.sd-btn-danger').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Delete failed')

      // Mode switch clears selection
      await showTab(wrapper, 'test')
      expect(wrapper.find('.workspace-empty').exists()).toBe(true)
    })

    it('renders empty states in Errors & Logs when no problems or console logs exist', async () => {
      routes.stats = async () => ({ ...STATS, problems: [] })
      routes.projectLogs = async () => ({ summary: { totalBatches: 0, preConsentBatches: 0, errorCount: 0, warnCount: 0 }, batches: [] })
      const wrapper = await mountDashboard()
      await cards(wrapper)[0].trigger('click')
      await flushPromises()
      await wsTab(wrapper, 'Errors').trigger('click')
      expect(wrapper.text()).toContain('No save failures, oversize records, or runtime data warnings')
      expect(wrapper.text()).toContain('No console log batches captured')
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[1].trigger('click')
      expect(wrapper.text()).toContain('No pre-consent console log batches captured')
    })
  })
})

describe('dashboardFormat and chart helpers', () => {
  it('formats dates, durations, bytes, and statuses across all edge cases', () => {
    expect(formatDate(null)).toBe('—')
    expect(formatDate('not-a-date')).toBe('not-a-date')
    expect(toMillis(null)).toBe(0)
    expect(toMillis('bad')).toBe(0)
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(-5)).toBe('—')
    expect(formatDuration(450)).toBe('450ms')
    expect(formatDuration(12_300)).toBe('12.3s')
    expect(formatDuration(120_000)).toBe('2m')
    expect(formatDuration(135_000)).toBe('2m 15s')
    expect(formatDuration(3_600_000)).toBe('1h')
    expect(formatDuration(3_900_000)).toBe('1h 5m')
    expect(formatBytes(null)).toBe('—')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB')
    expect(participantStatus({})).toBe('not_consented')
    expect(statusLabel('done')).toBe('Completed')
    expect(statusLabel('withdrawn')).toBe('Withdrawn')
    expect(statusLabel('in_progress')).toBe('In progress')
    expect(statusLabel('not_consented')).toBe('No consent')
    expect(participantDurationMs({ startedAt: 10, endedAt: 5 })).toBeNull()
    expect(participantDurationMs({ startedAt: 10, endedAt: 60 })).toBe(50)
  })

  it('MiniBarChart handles empty, all-zero, vertical hover tooltip, and horizontal footer', async () => {
    const empty = mountComponent(MiniBarChart, { props: { data: [], title: 'Empty' } })
    expect(empty.text()).toContain('No data')

    const vertical = mountComponent(MiniBarChart, {
      props: { data: [{ label: 'A', value: 0 }, { label: 'B', value: 4 }], title: 'Vert', orientation: 'vertical' },
    })
    const groups = vertical.findAll('svg g')
    await groups[1].trigger('mouseenter')
    expect(vertical.find('.sd-minibar-tooltip').text()).toContain('B: 4')
    await vertical.find('.sd-minibar-svg-wrap').trigger('mouseleave')
    expect(vertical.find('.sd-minibar-tooltip').exists()).toBe(false)

    const horiz = mountComponent(MiniBarChart, {
      props: {
        data: [{ label: 'Active', value: 3 }],
        footer: [{ label: 'Archived', value: 10 }],
        orientation: 'horizontal',
        title: 'Horiz',
      },
    })
    expect(horiz.text()).toContain('Archived')
    expect(horiz.text()).toContain('10')
  })

  it('RouteOrder handles empty and mixed timing stops', () => {
    const empty = mountComponent(RouteOrder, { props: { routeOrder: [] } })
    expect(empty.text()).toContain('No route order recorded.')
    const withStops = mountComponent(RouteOrder, {
      props: { routeOrder: [{ route: 'a', timeDelta: 1200 }, { route: 'b', timeDelta: null }, { route: 'c', timeDelta: null }] },
    })
    expect(withStops.text()).toContain('1.2s')
    expect(withStops.text()).toContain('current')
  })
})
