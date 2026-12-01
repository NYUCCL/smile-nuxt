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
import GeoMapChart from '../../src/runtime/components/dev/dashboard/GeoMapChart.vue'
import ParticipantInspector from '../../src/runtime/components/dev/dashboard/ParticipantInspector.vue'
import ParticipantProgress from '../../src/runtime/components/dev/dashboard/ParticipantProgress.vue'
import DashboardOverview from '../../src/runtime/components/dev/dashboard/DashboardOverview.vue'
import {
  buildAgentDebugPrompt, copyToClipboard, deviceClassLabel, deviceClassTooltip, extractQuizRows, formatDate, formatCompactDate, formatDateInTimezone, formatUtcOffset, toMillis, formatDuration, formatBytes, isLongLogMessage, logPreview, participantStatus, singleFormEntries, statusLabel, summarizeBrowserEvents, participantDurationMs,
} from '../../src/runtime/components/dev/dashboard/dashboardFormat.js'
import { EVENT_TYPE, encodeInteractionChunk, bytesToBase64 } from '../../src/runtime/core/telemetry/codec.js'
import { createStore, mountComponent, moduleComponents } from '../components/mount'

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
    consoleErrorCount: 2,
    interactionSummary: {
      eventCount: 12, moveCount: 0, clickCount: 5, centerClickCount: 5,
      keyCount: 2, pasteCount: 1, copyCount: 1, untrustedCount: 1, blurCount: 1, hiddenMs: 1000,
    },
    telemetryFlags: [
      { code: 'untrusted_events', label: 'Untrusted events', shortLabel: 'Untrusted', severity: 'high', detail: '1 untrusted event', description: 'Synthetic input.' },
      { code: 'center_clicks', label: 'Center-clicking', shortLabel: 'Center clicks', severity: 'medium', detail: '5/5 clicks (100%)', description: 'Center clicks.' },
      { code: 'no_pointer_moves', label: 'Clicks without mouse movement', shortLabel: 'No pointer moves', severity: 'high', detail: '5 clicks with 0 moves', description: 'No pointer movement.' },
    ],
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
    education: [{ label: 'Bachelor', value: 2 }],
    income: [{ label: '50k', value: 1 }],
    race: [{ label: 'Asian', value: 1 }],
    hispanic: [{ label: 'No', value: 2 }],
    colorBlind: [{ label: 'No', value: 2 }],
  },
  device: {
    os: [{ label: 'macOS', value: 2 }],
    browser: [{ label: 'Chrome', value: 2 }],
    deviceType: [{ label: 'Desktop', value: 2 }],
    pointer: [{ label: 'Mouse', value: 2 }],
    connection: [{ label: 'Wifi', value: 2 }],
    connectionQuality: [{ label: 'Fast', value: 2 }],
    assistiveTech: [{ label: 'No', value: 2 }],
    tools: [{ label: 'No', value: 2 }],
    webdriver: [{ label: 'false', value: 2 }],
    aiSelfReport: [{ label: 'No', value: 2 }],
  },
  location: {
    countries: [{ label: 'United States', value: 2 }],
    timezones: [{ label: 'America/New_York', value: 2 }],
    languages: [{ label: 'en-US', value: 2 }],
    uniqueIps: 2,
    duplicateIps: 1,
    points: [{ lat: 40.7, lon: -74.0, label: 'America/New_York', city: 'New York', country: 'United States', countryCode: 'US', count: 2 }],
  },
  feedback: {
    difficulty: [{ label: '2 - Somewhat Easy', value: 2 }],
    enjoyment: [{ label: '5 - Fun', value: 2 }],
    quizAttempts: [{ label: '1 attempt', value: 2 }],
    withdrawReasons: [{ label: 'Too long', value: 1 }],
    feedbackTexts: [{ text: 'Clear instructions', participantId: 'rec/1' }],
    issuesTexts: [{ text: 'Small font on mobile', participantId: 'rec-2' }],
  },
  routeDurations: [
    { route: 'consent', count: 3, medianMs: 4200, data: [{ label: '0s', value: 3 }] },
    { route: 'experiment_long_route_name', count: 2, medianMs: 65000, data: [{ label: '60s', value: 2 }] },
  ],
  humanDetection: {
    tracked: 2,
    flagged: 1,
    flags: [{ label: 'Untrusted events', value: 1 }, { label: 'Center-clicking', value: 1 }],
    distributions: {
      pointerMoves: [{ label: '0', value: 1 }, { label: '150–299', value: 1 }],
      clicks: [{ label: '10–19', value: 2 }],
      centerClickPct: [{ label: '0%', value: 1 }, { label: '100%', value: 1 }],
      keystrokes: [{ label: '30–59', value: 2 }],
      blurs: [{ label: '0', value: 1 }, { label: '2', value: 1 }],
      hiddenTime: [{ label: '0s', value: 2 }],
    },
  },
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
    pageData_demograph: {
      visit_0: {
        data: [{ age: '34', gender: 'Male', extra: { nested: true } }],
        timestamps: [2500],
      },
    },
    pageData_quiz: {
      visit_0: {
        data: [{
          phase: 'instructionsQuiz',
          persist: { attempts: 1 },
          questions: [{
            id: 'pg1',
            questions: [
              { id: 'q1', question: 'What color is the sky?', correctAnswer: ['blue'], answer: 'blue' },
              { id: 'q2', question: 'Select lab members', correctAnswer: ['Pat', 'Ellen'], answer: ['Pat'] },
            ],
          }],
        }],
        timestamps: [2600],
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

async function mountDashboard(devOverrides = null) {
  const { pinia, store } = createStore((s) => {
    if (devOverrides) Object.assign(s.dev, devOverrides)
  })
  const wrapper = mountComponent(SmileDevDashboardView, { pinia })
  await flushPromises()
  wrapper.store = store
  return wrapper
}

const cards = wrapper => wrapper.findAll('.sd-project-card')
const cardNames = wrapper => cards(wrapper).map(c => `${c.find('.sd-project-name').text()}/${c.find('.sd-branch-badge').text()}`)
const pane = (wrapper, name) => wrapper.find(`.sd-${name}-pane`)
const records = wrapper => pane(wrapper, 'records').findAll('.sd-list-item')
const wsTab = (wrapper, label) => wrapper.findAll('.sd-ws-tabs .sd-tab').find(b => b.text().includes(label))
const inspTab = (wrapper, label) => wrapper.findAll('.sd-insp-tabs .sd-tab').find(b => b.text().includes(label))

async function showTab(wrapper, mode) {
  wrapper.findComponent(moduleComponents.Tabs).vm.$emit('update:modelValue', mode)
  await flushPromises()
}

async function groupBy(wrapper, view) {
  await wrapper.find(`.view-mode-seg button[data-view-mode="${view}"]`).trigger('click')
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
      geo: async () => ({
        source: 'ip',
        uniqueIps: 2,
        duplicateIps: 1,
        points: [
          { lat: 40.71, lon: -74.01, label: 'New York, New York, United States', city: 'New York', regionName: 'New York', country: 'United States', countryCode: 'US', count: 2 },
          { lat: -33.9, lon: 151.2, label: 'Sydney, Australia', city: 'Sydney', country: 'Australia', countryCode: 'AU', count: 1 },
        ],
        countries: [{ label: 'United States', value: 2 }],
        cities: [{ label: 'New York, New York, United States', value: 2 }],
      }),
      projectLogs: async () => ({
        summary: { totalBatches: 3, preConsentBatches: 1, errorCount: 2, warnCount: 1 },
        batches: [
          {
            sessionId: 'info-sess-1', participantId: 'rec/1', seq: 0, errorCount: 0, warnCount: 0,
            createdAt: '2026-02-03T10:10:00Z',
            entries: [{ time: 3500, type: 'log', message: 'Routine log', route: 'welcome' }],
          },
          {
            sessionId: 'pre-sess-1', participantId: null, seq: 0, errorCount: 1, warnCount: 0,
            createdAt: '2026-02-03T10:00:00Z',
            entries: [{ time: 1500, type: 'exception', message: 'Pre-consent boom\nLine 2 stack trace details', route: 'welcome' }],
          },
          {
            sessionId: 'post-sess-1', participantId: 'rec-2', seq: 1, errorCount: 1, warnCount: 1,
            createdAt: '2026-02-03T10:05:00Z',
            entries: [
              { time: 2400, type: 'warn', message: 'Slow asset', route: 'task' },
              { time: 2500, type: 'error', message: 'Task failed', route: 'task' },
              { time: 2600, type: 'error', message: 'Second error', route: 'task' },
            ],
          },
          {
            sessionId: 'post-sess-2', participantId: 'rec-2', seq: 2, errorCount: 1, warnCount: 1,
            createdAt: '2026-02-03T10:04:00Z',
            entries: [{ time: 2300, type: 'error', message: 'Earlier error', route: 'task' }],
          },
        ],
      }),
      participantLogs: async () => ({
        participantId: 'rec-2',
        batchCount: 1,
        errorCount: 1,
        warnCount: 1,
        entries: [
          { time: 2000, type: 'log', message: 'Started task', route: 'task', sessionId: 'post-sess-1', seq: 1 },
          { time: 2500, type: 'warn', message: 'Low fps', route: 'task', sessionId: 'post-sess-1', seq: 1 },
          { time: 3000, type: 'error', message: `Task failed\n${'x'.repeat(200)}`, route: 'task', sessionId: 'post-sess-1', seq: 1 },
        ],
      }),
      participants: async () => RECORDS,
      record: async () => FULL_RECORD,
      participantInteractions: async () => {
        const stream = bytesToBase64(encodeInteractionChunk({
          tStartWallMs: 1500,
          viewportW: 1200,
          viewportH: 800,
          events: [
            { t: 0, type: EVENT_TYPE.CLICK, x: 100, y: 100, relX: 128, relY: 128, targetW: 80, targetH: 40, target: 'button#go', isTrusted: false },
            { t: 100, type: EVENT_TYPE.PASTE, charLen: 42, target: 'textarea#ans', isTrusted: true },
            { t: 150, type: EVENT_TYPE.COPY, charLen: 18, isTrusted: true },
            { t: 200, type: EVENT_TYPE.STEP, stepPath: 'block/0', stepIndex: 0 },
            { t: 300, type: EVENT_TYPE.BLUR },
            { t: 400, type: EVENT_TYPE.VISIBILITY, visible: false },
            { t: 900, type: EVENT_TYPE.VISIBILITY, visible: true },
          ],
        }))
        return {
          participantId: 'rec-2',
          webdriver: false,
          totals: { chunkCount: 1, eventCount: 7, moveCount: 0, clickCount: 1, centerClickCount: 1, keyCount: 0, pasteCount: 1, copyCount: 1, untrustedCount: 1, blurCount: 1, hiddenMs: 500 },
          visits: [{ route: 'task', visit: 0, chunkCount: 1, eventCount: 7, hasDomReplay: true }],
          chunks: [{ route: 'task', visit: 0, seq: 0, eventCount: 7, tStart: 1500, tEnd: 2400, stream }],
        }
      },
      privateData: async () => ({ participantId: 'rec-2', data: { recruitmentInfo: { pid: 'P99' } } }),
      deleteParticipant: async () => ({ success: true, id: 'rec-2' }),
    }
    fetchMock = vi.fn(async (url, opts) => {
      if (url === '/api/db-info') return routes.dbInfo()
      if (url === '/api/projects') return routes.projects()
      if (/\/stats$/.test(url)) return routes.stats(url)
      if (/\/geo$/.test(url)) return routes.geo(url)
      if (/\/participants\/[^/]+\/console-logs$/.test(url)) return routes.participantLogs(url)
      if (/\/participants\/[^/]+\/interactions(?:\?.*)?$/.test(url)) return routes.participantInteractions(url)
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
      expect(cards(wrapper)[0].find('.sd-record-count').text()).toBe('7')
      expect(cards(wrapper)[0].find('.sd-error-dot').exists()).toBe(true)
      expect(wrapper.find('.sd-db-pill').text()).toBe('Local SQLite')
      expect(wrapper.find('.sd-db-pill.is-scope').text()).toBe('All repos')
    })

    it('counts real and testing projects and switches mode tabs', async () => {
      const wrapper = await mountDashboard()
      expect(wrapper.findAll('.sd-tab-count').map(s => s.text())).toEqual(['3', '1'])
      await showTab(wrapper, 'test')
      expect(cardNames(wrapper)).toEqual(['gamma/main'])
    })

    it('shows loading, empty and error states, and recovers on refresh', async () => {
      let finish
      routes.projects = () => new Promise((resolve) => {
        finish = () => resolve([])
      })
      const wrapper = await mountDashboard()
      expect(pane(wrapper, 'projects').find('.sd-empty').text()).toBe('Loading…')
      finish()
      await flushPromises()
      expect(pane(wrapper, 'projects').find('.sd-empty').text()).toBe('No real data yet.')

      routes.projects = async () => {
        throw new Error('Network down')
      }
      await wrapper.find('button[title="Refresh"]').trigger('click')
      await flushPromises()
      expect(pane(wrapper, 'projects').find('.sd-empty').text()).toBe('Network down')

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
      expect(wrapper.findAll('.sd-group-label').map(g => g.text())).toEqual(['dev', 'main'])
      await groupBy(wrapper, 'user')
      expect(wrapper.findAll('.sd-group-label').map(g => g.text())).toEqual(['adam', 'zoe'])
      await groupBy(wrapper, 'repo')
      expect(wrapper.findAll('.sd-group-label').map(g => g.text())).toEqual(['alpha', 'beta'])
      await groupBy(wrapper, 'updated')
      expect(wrapper.findAll('.sd-group-label')).toHaveLength(0)
    })

    it('filters projects by search term and reports no matches', async () => {
      const wrapper = await mountDashboard()
      const input = wrapper.find('input[placeholder="Search projects…"]')
      await input.setValue('ZOE')
      expect(cardNames(wrapper)).toEqual(['alpha/main'])
      await input.setValue('nope')
      expect(pane(wrapper, 'projects').find('.sd-empty').text()).toBe('No projects match “nope”.')
    })
  })

  describe('overview, errors, and export tabs', () => {
    it('renders KPI cards, compact charts, and route duration switcher on project selection', async () => {
      const wrapper = await mountDashboard()
      expect(wrapper.find('.sd-workspace-empty').exists()).toBe(true)

      await cards(wrapper)[0].trigger('click')
      await flushPromises()

      expect(wrapper.text()).toContain('Time & Duration')
      expect(wrapper.text()).toContain('Geographic Distribution')
      expect(wrapper.text()).toContain('Hemisphere')
      expect(wrapper.text()).toContain('Continent')
      expect(wrapper.text()).toContain('IP geolocation')
      expect(wrapper.text()).toContain('2 unique IPs · 1 repeated')
      expect(wrapper.text()).toContain('Participant Feedback, Quiz & Withdraw')
      expect(wrapper.text()).toContain('Clear instructions')
      expect(wrapper.text()).toContain('Small font on mobile')
      expect(wrapper.text()).toContain('Condition: arm')
      expect(wrapper.text()).toContain('Demographics')
      expect(wrapper.text()).toContain('Device & Environment')
      expect(wrapper.text()).toContain('Interaction Signals & Human Detection')
      expect(wrapper.text()).toContain('2 tracked participants')
      expect(wrapper.text()).toContain('Pointer Moves / Participant')
      expect(wrapper.text()).toContain('Clicks / Participant')
      expect(wrapper.text()).toContain('Keystrokes / Participant')
      expect(wrapper.text()).toContain('Center-Click Rate')
      expect(wrapper.text()).not.toContain('Why these flags matter')
      expect(wrapper.text()).toContain('Route Durations')

      // GeoMapChart dot hover, leave, and zoom toggle
      const geoDot = wrapper.find('.sd-geomap-dot')
      expect(geoDot.exists()).toBe(true)
      await geoDot.trigger('mouseenter')
      expect(wrapper.find('.sd-geomap-tooltip').text()).toContain('New York')
      await wrapper.find('.sd-geomap-svg').trigger('mouseleave')
      expect(wrapper.find('.sd-geomap-tooltip').exists()).toBe(false)
      await wrapper.find('.sd-geo-zoom-btn').trigger('click')
      expect(wrapper.find('.sd-geo-zoom-btn').text()).toBe('Zoom to data')

      // Failed /geo request falls back cleanly to timezone estimate
      routes.geo = async () => {
        throw new Error('offline')
      }
      await cards(wrapper)[1].trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Timezone estimate')
      await cards(wrapper)[0].trigger('click')
      await flushPromises()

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

      // Default severity sort floats exceptions/errors above newer plain log batches
      const batchTexts = () => wrapper.findAll('.sd-log-batch').map(b => b.text())
      expect(batchTexts()[0]).toContain('Pre-consent boom')
      expect(batchTexts()[1]).toContain('Task failed')
      expect(batchTexts()[2]).toContain('Earlier error')
      expect(batchTexts()[3]).toContain('Routine log')

      // Switch to newest-first sort and test level filters (warn_error, errors, warn)
      const projSort = wrapper.find('select[aria-label="Sort project logs"]')
      const projLevel = wrapper.find('select[aria-label="Filter project log level"]')
      await projSort.setValue('newest')
      expect(batchTexts()[0]).toContain('Routine log')
      await projSort.setValue('severity')

      await projLevel.setValue('warn_error')
      expect(wrapper.text()).not.toContain('Routine log')
      expect(wrapper.text()).toContain('Slow asset')
      await projLevel.setValue('errors')
      expect(wrapper.text()).not.toContain('Slow asset')
      expect(wrapper.text()).toContain('Task failed')
      await projLevel.setValue('warn')
      expect(wrapper.text()).toContain('Slow asset')
      expect(wrapper.text()).not.toContain('Task failed')
      await projLevel.setValue('all')

      // Toggle pre-consent filter
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[1].trigger('click')
      expect(wrapper.text()).toContain('Pre-consent boom')
      expect(wrapper.text()).not.toContain('Task failed')
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[0].trigger('click')

      // Copy save failures (all + single), copy console logs (all + single batch + single entry), and expand/collapse
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      await wrapper.find('.sd-push-right').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText.mock.calls[0][0]).toContain('Save Failures & Warnings (1)')

      await wrapper.find('.sd-err-row .sd-agent-btn.is-sm').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(2)
      expect(writeText.mock.calls[1][0]).toContain('single save issue (rec-2)')

      await wrapper.find('.sd-log-toolbar .sd-agent-btn').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(3)
      expect(writeText.mock.calls[2][0]).toContain('debugging a SMILE experiment run')
      expect(writeText.mock.calls[2][0]).toContain('Local SQLite')
      expect(writeText.mock.calls[2][0]).toContain('Pre-consent boom')

      await wrapper.find('.sd-log-batch .sd-agent-btn.is-sm').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(4)
      expect(writeText.mock.calls[3][0]).toContain('batch #0')

      await wrapper.find('.sd-log-copy').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(5)
      expect(writeText.mock.calls[4][0]).toContain('single log entry')

      // Long multi-line entry starts collapsed and expands/collapses on toggle
      expect(wrapper.text()).not.toContain('Line 2 stack trace details')
      await wrapper.find('.sd-log-expand').trigger('click')
      expect(wrapper.text()).toContain('Line 2 stack trace details')
      await wrapper.find('.sd-log-expand').trigger('click')
      expect(wrapper.text()).not.toContain('Line 2 stack trace details')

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

      // Switch to CSV, toggle deduplication off, check telemetry & private_data, then switch back to JSON
      await wrapper.findAll('.sd-export .sd-seg-btn')[1].trigger('click')
      const checks = wrapper.findAllComponents(moduleComponents.Checkbox)
      checks[0].vm.$emit('update:modelValue', false)
      checks[1].vm.$emit('update:modelValue', true)
      checks[2].vm.$emit('update:modelValue', true)
      await flushPromises()
      expect(wrapper.find('.sd-pii-warning').exists()).toBe(true)
      expect(links()[0]).toContain('format=csv')
      expect(links()[0]).toContain('joinLinked=0')
      expect(links()[0]).toContain('includeTelemetry=1')
      expect(links()[0]).toContain('includePrivate=1')
      await wrapper.findAll('.sd-export .sd-seg-btn')[0].trigger('click')
      expect(links()[0]).toContain('format=json')
    })
  })

  describe('participants list and 5-tab inspector', () => {
    it('filters and sorts participants, encodes IDs, and shows errors', async () => {
      const wrapper = await mountDashboard()
      await openParticipants(wrapper, 0)
      expect(records(wrapper)).toHaveLength(3)
      const rec2Tags = records(wrapper).find(r => r.text().includes('rec-2')).findAll('.sd-rec-tag').map(t => t.text())
      expect(rec2Tags).toEqual(['Oversize', '2 err', 'Bot flag (3)'])

      // Status filter: flagged only & errors only
      await wrapper.find('select[aria-label="Filter by status"]').setValue('flagged')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-2'])
      await wrapper.find('select[aria-label="Filter by status"]').setValue('errors')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-2'])

      // Reset filter and sort by size (rec-3 has 1.5 MB)
      await wrapper.find('select[aria-label="Filter by status"]').setValue('all')
      await wrapper.find('select[aria-label="Sort participants"]').setValue('size')
      expect(records(wrapper)[0].find('.sd-rec-id').text()).toBe('rec-3')

      // Search filter
      await wrapper.find('input[placeholder="Filter ID or service…"]').setValue('prolific')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec/1'])

      // Click encoded participant ID
      await records(wrapper)[0].trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec%2F1')

      // Single medium-severity flag renders singular "Bot flag" pill in warning style
      // plus device class, AI/Tools, and Assistive tech screening tags & filters
      routes.participants = async () => [
        {
          ...RECORDS[0],
          deviceClass: 'desktop',
          reportedAi: false,
          reportedTools: true,
          reportedAssistiveTech: false,
          telemetryFlags: [{ code: 'heavy_paste', shortLabel: 'Paste', severity: 'medium' }],
        },
        {
          ...RECORDS[1],
          deviceClass: 'mobile',
          webdriver: true,
          reportedAi: true,
          reportedTools: false,
          reportedAssistiveTech: true,
        },
        {
          ...RECORDS[2],
          deviceClass: 'tv',
          reportedDeviceType: 'Television',
          reportedAi: false,
          reportedTools: false,
          reportedAssistiveTech: false,
        },
      ]
      await wrapper.find('input[placeholder="Filter ID or service…"]').setValue('')
      await wrapper.find('button[title="Refresh"]').trigger('click')
      await flushPromises()
      const rec1Row = records(wrapper).find(r => r.text().includes('rec/1'))
      const rec1Tags = rec1Row.findAll('.sd-rec-tag').map(t => t.text())
      expect(rec1Tags).toContain('Bot flag')
      expect(rec1Tags).toContain('Tool use')
      expect(rec1Row.find('.sd-rec-device').text()).toBe('Desktop')
      const rec2Row = records(wrapper).find(r => r.text().includes('rec-2'))
      const rec2ScreenTags = rec2Row.findAll('.sd-rec-tag').map(t => t.text())
      expect(rec2Row.find('.sd-rec-device.is-mobile').text()).toBe('Mobile')
      expect(rec2ScreenTags).toContain('Webdriver')
      expect(rec2ScreenTags).toContain('AI use')
      expect(rec2ScreenTags).toContain('Assistive tech')
      expect(records(wrapper).find(r => r.text().includes('rec-3')).find('.sd-rec-device').text()).toBe('TV')

      const deviceSelect = wrapper.find('select[aria-label="Filter by device or screening"]')
      await deviceSelect.setValue('mobile')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-2'])
      await deviceSelect.setValue('tv_other')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-3'])
      await deviceSelect.setValue('webdriver')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-2'])
      await deviceSelect.setValue('ai_tools')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text()).sort()).toEqual(['rec-2', 'rec/1'])
      await deviceSelect.setValue('assistive')
      expect(records(wrapper).map(r => r.find('.sd-rec-id').text())).toEqual(['rec-2'])
      await deviceSelect.setValue('all')
    })

    it('displays Summary, Data tables, Logs, Activity, Raw JSON, on-demand private data, linked rows, and delete', async () => {
      const wrapper = await mountDashboard()
      await openParticipants(wrapper, 0)
      await records(wrapper)[0].trigger('click')
      await flushPromises()

      // Summary tab: status, warnings, route order, linked rows, interaction signals, on-demand private data
      await records(wrapper).find(r => r.text().includes('rec-2')).trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Record over size limit')
      expect(wrapper.text()).toContain('1 data warning')
      expect(wrapper.text()).toContain('consent')
      expect(wrapper.text()).toContain('Interaction Signals')
      expect(wrapper.find('.sd-link-chip').text()).toBe('rec-old')

      // Load private data on demand
      const loadPrivBtn = wrapper.findAll('.sd-card .sd-btn-ghost').find(b => b.text().includes('Load private data'))
      await loadPrivBtn.trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2/private')
      expect(wrapper.text()).toContain('P99')

      // Clicking "Inspect kinematics" jumps directly to the Activity tab
      const inspectBtn = wrapper.findAll('.sd-card .sd-btn-ghost').find(b => b.text().includes('Inspect kinematics'))
      await inspectBtn.trigger('click')
      await flushPromises()
      expect(inspTab(wrapper, 'Telemetry & Signals').attributes('data-state')).toBe('active')
      expect(inspTab(wrapper, 'Telemetry & Signals').find('.sd-tab-pill').text()).toBe('3')
      await inspTab(wrapper, 'Summary').trigger('click')

      // Clicking the "Bot flag" pill in the participant list jumps directly to Telemetry & Signals
      const botPill = records(wrapper).find(r => r.text().includes('rec-2')).find('.sd-rec-tag.is-clickable')
      await botPill.trigger('click')
      await flushPromises()
      expect(inspTab(wrapper, 'Telemetry & Signals').attributes('data-state')).toBe('active')
      await inspTab(wrapper, 'Summary').trigger('click')

      // Data tab: trial table, vertical key-value form (demograph), quiz Q&A table, and raw fallback (notes)
      await inspTab(wrapper, 'Data').trigger('click')
      expect(wrapper.find('.sd-data-table').exists()).toBe(true)
      expect(wrapper.text()).toContain('420')
      await wrapper.findAll('.sd-page-pill').find(p => p.text().includes('demograph')).trigger('click')
      expect(wrapper.text()).toContain('Field')
      expect(wrapper.text()).toContain('34')
      expect(wrapper.text()).toContain('"nested": true')
      await wrapper.findAll('.sd-page-pill').find(p => p.text().includes('quiz')).trigger('click')
      expect(wrapper.text()).toContain('What color is the sky?')
      expect(wrapper.text()).toContain('Correct')
      expect(wrapper.text()).toContain('Wrong')
      await wrapper.findAll('.sd-page-pill').find(p => p.text().includes('notes')).trigger('click')
      expect(wrapper.text()).toContain('free text')

      // Logs tab: severity sort puts error -> warn -> log; supports warn_error/errors/warn/log filters & chronological sort
      await inspTab(wrapper, 'Logs').trigger('click')
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p-beta/participants/rec-2/console-logs')
      const logItems = () => wrapper.findAll('.sd-log-item').map(el => el.text())
      expect(logItems()[0]).toContain('Task failed')
      expect(logItems()[1]).toContain('Low fps')
      expect(logItems()[2]).toContain('Started task')

      // Copy all + copy individual log entry + expand/collapse long log in participant Logs tab
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      const copyAgentBtn = wrapper.findAll('button').find(b => b.text().includes('Copy for my agent'))
      await copyAgentBtn.trigger('click')
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText.mock.calls[0][0]).toContain('Participant ID: `rec-2`')
      expect(writeText.mock.calls[0][0]).toContain('private_data')
      expect(writeText.mock.calls[0][0]).toContain('Task failed')

      await wrapper.find('.sd-log-copy').trigger('click')
      expect(writeText).toHaveBeenCalledTimes(2)
      expect(writeText.mock.calls[1][0]).toContain('single log entry')

      expect(wrapper.text()).not.toContain('x'.repeat(200))
      await wrapper.find('.sd-log-expand').trigger('click')
      expect(wrapper.text()).toContain('x'.repeat(200))
      await wrapper.find('.sd-log-expand').trigger('click')
      expect(wrapper.text()).not.toContain('x'.repeat(200))

      await wrapper.find('select[aria-label="Sort console logs"]').setValue('time')
      expect(logItems()[0]).toContain('Started task')
      await wrapper.find('select[aria-label="Sort console logs"]').setValue('severity')

      const levelSel = wrapper.find('select[aria-label="Filter console log level"]')
      await levelSel.setValue('warn_error')
      expect(wrapper.text()).not.toContain('Started task')
      expect(wrapper.text()).toContain('Low fps')
      await levelSel.setValue('errors')
      expect(wrapper.text()).not.toContain('Low fps')
      expect(wrapper.text()).toContain('Task failed')
      await levelSel.setValue('warn')
      expect(wrapper.text()).toContain('Low fps')
      expect(wrapper.text()).not.toContain('Task failed')
      await levelSel.setValue('log')
      expect(wrapper.text()).toContain('Started task')
      await levelSel.setValue('all')
      await wrapper.find('input[placeholder="Filter logs…"]').setValue('nomatch')
      expect(wrapper.text()).toContain('No log entries match')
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

      // Telemetry & Signals tab: kinematic metrics, flags, visit pill switcher, timeline, error & empty states
      await inspTab(wrapper, 'Telemetry & Signals').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Pointer Kinematics')
      expect(wrapper.text()).toContain('3 human-detection flags')
      expect(wrapper.text()).toContain('Pasting detected')
      expect(wrapper.text()).toContain('Copying detected')
      expect(wrapper.text()).toContain('Pasted 42 chars')
      expect(wrapper.text()).toContain('Copied 18 chars')
      expect(wrapper.text()).toContain('1200×800')
      const visitPills = wrapper.findAll('.sd-visit-pill')
      expect(visitPills).toHaveLength(2)
      await visitPills[1].trigger('click')
      expect(wrapper.text()).toContain('DOM')
      await visitPills[0].trigger('click')

      routes.participantInteractions = async () => {
        throw new Error('Telemetry offline')
      }
      await wrapper.find('button[title="Reload interaction telemetry"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Telemetry offline')

      // Clean (0 flags) interaction state in Activity tab
      routes.participantInteractions = async () => ({
        participantId: 'rec-2',
        totals: { chunkCount: 1, eventCount: 2, moveCount: 2, clickCount: 0, centerClickCount: 0, keyCount: 0, pasteCount: 0, untrustedCount: 0, blurCount: 0, hiddenMs: 0 },
        visits: [{ route: 'task', visit: 1, chunkCount: 1, eventCount: 2, hasDomReplay: false }],
        chunks: [{
          route: 'task', visit: 1, seq: 0, eventCount: 2, tStart: 1500, tEnd: 1600,
          stream: bytesToBase64(encodeInteractionChunk({
            tStartWallMs: 1500, viewportW: 1200, viewportH: 800,
            events: [
              { t: 0, type: EVENT_TYPE.POINTER_MOVE, x: 10, y: 10, pointerType: 'mouse', isTrusted: true },
              { t: 100, type: EVENT_TYPE.POINTER_MOVE, x: 40, y: 20, pointerType: 'mouse', isTrusted: true },
            ],
          })),
        }],
      })
      await wrapper.find('button[title="Reload interaction telemetry"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('No automated-behavior flags triggered')

      routes.participantInteractions = async () => ({
        participantId: 'rec-2',
        webdriver: true,
        totals: { chunkCount: 0, eventCount: 0, moveCount: 0, clickCount: 0, centerClickCount: 0, keyCount: 0, pasteCount: 0, copyCount: 0, untrustedCount: 0, blurCount: 0, hiddenMs: 0 },
        visits: [],
        chunks: [],
      })
      await wrapper.find('button[title="Reload interaction telemetry"]').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('1 human-detection flag')
      expect(wrapper.text()).toContain('Webdriver detected')
      expect(wrapper.text()).toContain('No lightweight interaction chunks recorded')

      // Switching participant while on Activity tab resets visit selection and reloads
      await records(wrapper).find(r => r.text().includes('rec-3')).trigger('click')
      await flushPromises()
      await records(wrapper).find(r => r.text().includes('rec-2')).trigger('click')
      await flushPromises()

      // Playback tab
      await inspTab(wrapper, 'Playback').trigger('click')
      expect(wrapper.text()).toContain('Session Playback')

      // Raw JSON tab (data and resume toggle)
      await inspTab(wrapper, 'Raw JSON').trigger('click')
      expect(wrapper.find('pre.sd-json-view').text()).toContain('"arm": "A"')
      await wrapper.findAll('.sd-json-bar .sd-seg-btn')[1].trigger('click')
      expect(wrapper.find('pre.sd-json-view').text()).toContain('"view": "task"')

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
      expect(pane(wrapper, 'records').find('.sd-empty').text()).toBe('Forbidden')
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
      expect(pane(wrapper, 'records').find('.sd-empty').text()).toBe('No records match the current filter.')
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
      expect(wrapper.find('.sd-workspace-empty').exists()).toBe(true)
    })

    it('renders empty states in Overview, Errors & Logs, and handles minimal flat participant records', async () => {
      routes.stats = async () => ({ ...STATS, summary: { ...STATS.summary, total: 0 }, problems: [], demographics: {}, device: {}, humanDetection: { tracked: 0, flagged: 0, flags: [] } })
      routes.projectLogs = async () => ({ summary: { totalBatches: 0, preConsentBatches: 0, errorCount: 0, warnCount: 0 }, batches: [] })
      const wrapper = await mountDashboard()
      await cards(wrapper)[0].trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('No participants recorded in this project yet')

      await wsTab(wrapper, 'Errors').trigger('click')
      expect(wrapper.text()).toContain('No save failures, oversize records, or runtime data warnings')
      expect(wrapper.text()).toContain('No console log batches captured')
      await wrapper.findAll('.sd-scope-seg .sd-seg-btn')[1].trigger('click')
      expect(wrapper.text()).toContain('No pre-consent console log batches captured')

      // Minimal participant record (no startedAt, no nested data object, empty pageData)
      routes.record = async () => ({
        id: 'rec-3',
        consented: true,
        done: false,
        withdrawn: false,
        startedAt: null,
        endedAt: null,
        hasPrivateData: false,
        previousParticipantIds: null,
      })
      routes.privateData = async () => ({ participantId: 'rec-3', data: null })
      await wsTab(wrapper, 'Participants').trigger('click')
      await records(wrapper).find(r => r.text().includes('rec-3')).trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('No private_data row stored')
      const privBtn = wrapper.findAll('.sd-card .sd-btn-ghost').find(b => b.text().includes('Load private data'))
      await privBtn.trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('No private data recorded')
      await inspTab(wrapper, 'Data').trigger('click')
      expect(wrapper.text()).toContain('No pageData_* entries recorded')
      await inspTab(wrapper, 'Logs').trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('Task failed')
    })

    it('persists and restores mode, project, workspace tab, participant, inspector tab, and data page across reloads', async () => {
      const first = await mountDashboard()
      await openParticipants(first, 0)
      await records(first).find(r => r.text().includes('rec-2')).trigger('click')
      await flushPromises()
      await inspTab(first, 'Data').trigger('click')
      await first.findAll('.sd-page-pill').find(p => p.text().includes('quiz')).trigger('click')
      await flushPromises()

      expect(first.store.dev.dashboardProject).toBe('p-beta')
      expect(first.store.dev.dashboardTab).toBe('participants')
      expect(first.store.dev.dashboardRecord).toBe('rec-2')
      expect(first.store.dev.dashboardInspectorTab).toBe('data')
      expect(first.store.dev.dashboardDataPage).toBe('quiz')

      // Simulate reload with saved dev cookie state
      const restored = await mountDashboard({ ...first.store.dev })
      expect(restored.find('.sd-insp-id').text()).toBe('rec-2')
      expect(inspTab(restored, 'Data').attributes('data-state')).toBe('active')
      expect(restored.text()).toContain('What color is the sky?')

      // Simulate reload while on testing mode + Logs tab
      const logsRestored = await mountDashboard({
        dashboardMode: 'test',
        dashboardViewMode: 'branch',
        dashboardProject: 'p/test 1',
        dashboardTab: 'participants',
        dashboardRecord: 'rec-2',
        dashboardInspectorTab: 'logs',
      })
      expect(cardNames(logsRestored)).toEqual(['gamma/main'])
      expect(inspTab(logsRestored, 'Logs').attributes('data-state')).toBe('active')
      expect(fetchMock).toHaveBeenCalledWith('/api/projects/p%2Ftest%201/participants/rec-2/console-logs')

      // Stale saved project or stale saved record clears cleanly
      const staleProj = await mountDashboard({
        dashboardMode: 'live',
        dashboardProject: 'missing-project',
        dashboardRecord: 'missing-rec',
        dashboardTab: 'invalid-tab',
        dashboardViewMode: 'invalid-view',
        dashboardInspectorTab: 'invalid-insp',
      })
      expect(staleProj.store.dev.dashboardProject).toBeNull()
      expect(staleProj.store.dev.dashboardRecord).toBeNull()
      expect(staleProj.find('.sd-workspace-empty').exists()).toBe(true)

      const staleRec = await mountDashboard({
        dashboardMode: 'live',
        dashboardProject: 'p-beta',
        dashboardTab: 'errors',
        dashboardRecord: 'missing-rec',
      })
      expect(staleRec.store.dev.dashboardProject).toBe('p-beta')
      expect(staleRec.store.dev.dashboardRecord).toBeNull()
      expect(wsTab(staleRec, 'Errors').attributes('data-state')).toBe('active')
    })
  })
})

describe('dashboardFormat and chart helpers', () => {
  it('formats dates, durations, bytes, and statuses across all edge cases', async () => {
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

    const fullPrompt = buildAgentDebugPrompt({
      project: { id: 'nyuccl:stroop:main:live', owner: 'nyuccl', repo: 'stroop', branch: 'main', mode: 'live' },
      dbInfo: { type: 'Turso', url: 'libsql://db.turso.io' },
      participant: {
        ...FULL_RECORD,
        currentRoute: 'task',
        syncStatus: 'error',
        data: { ...FULL_RECORD.data, smileConfig: { smileVersion: '0.2.0', github: { lastCommitHash: 'abc1234' } } },
      },
      problems: STATS.problems,
      entries: [
        { time: 1700000000000, type: 'error', route: 'task', message: 'boom' },
        { time: 'bad', type: 'warn', message: 'no route' },
      ],
      filterSummary: 'level=all',
      maxEntries: 1,
    })
    expect(fullPrompt).toContain('Real (`live`)')
    expect(fullPrompt).toContain('libsql://db.turso.io')
    expect(fullPrompt).toContain('0.2.0')
    expect(fullPrompt).toContain('1 of 2 entries')
    expect(fullPrompt).toContain('consent -> task')

    const emptyPrompt = buildAgentDebugPrompt({
      project: { id: 'p-1', mode: 'test' },
      dbInfo: { type: 'Local SQLite' },
      participant: { id: 'p-flat', saveCount: 0, dataBytes: null, oversize: false, smileConfig: { smileVersion: '0.2.0' } },
      problems: [{ id: 'p-flat', oversize: false, warningCount: 0, lastError: '' }],
      batches: [{ participantId: 'p-flat' }],
    })
    expect(emptyPrompt).toContain('Testing (`test`)')
    expect(emptyPrompt).toContain('No console log entries')
    expect(buildAgentDebugPrompt()).toContain('No console log entries')
    expect(isLongLogMessage('short')).toBe(false)
    expect(isLongLogMessage('line1\nline2')).toBe(true)
    expect(logPreview('line1\nline2')).toBe('line1…')
    expect(logPreview('a'.repeat(200))).toHaveLength(160)
    expect(logPreview('short')).toBe('short')
    expect(await copyToClipboard('hi')).toBeTypeOf('boolean')

    // extractQuizRows & singleFormEntries edge cases
    expect(extractQuizRows(null)).toBeNull()
    expect(extractQuizRows([])).toBeNull()
    expect(extractQuizRows([{ phase: 'other' }])).toBeNull()
    expect(extractQuizRows([{ phase: 'instructionsQuiz', questions: [null, { id: 'p1', questions: null }] }])).toBeNull()
    expect(extractQuizRows([{
      phase: 'instructionsQuiz',
      questions: [{ id: '', questions: [{ id: 'q1', answer: '', correctAnswer: null }] }],
    }])).toEqual([{ attempt: 1, page: '', question: 'q1', answer: '—', correct: '—', isCorrect: false }])

    expect(singleFormEntries(null)).toBeNull()
    expect(singleFormEntries([{ a: 1 }, { b: 2 }])).toBeNull()
    expect(singleFormEntries([123])).toBeNull()
    expect(singleFormEntries([[1]])).toBeNull()
    expect(singleFormEntries([{}])).toBeNull()
    expect(singleFormEntries([{ a: null, b: { c: 1 } }])).toEqual([
      { key: 'a', value: null, isNested: false },
      { key: 'b', value: { c: 1 }, isNested: true },
    ])

    // Timezone & form-extraction helpers
    expect(formatCompactDate(null)).toBe('—')
    expect(formatCompactDate('bad-date')).toBe('bad-date')
    const nowRef = Date.UTC(2026, 10, 29, 15, 0, 0)
    expect(formatCompactDate(nowRef - 20_000, nowRef)).toBe('just now')
    expect(formatCompactDate(nowRef - 12 * 60_000, nowRef)).toBe('12m ago')
    expect(formatCompactDate(nowRef - 3 * 3_600_000, nowRef)).toBe('3h ago')
    expect(formatCompactDate(Date.UTC(2026, 9, 15, 14, 0, 0), nowRef)).toContain('Oct')
    expect(formatCompactDate(Date.UTC(2025, 1, 3, 14, 0, 0), nowRef)).toContain('2025')
    expect(formatDateInTimezone(null, 'America/New_York')).toBe('—')
    expect(formatDateInTimezone('not-a-date', 'America/New_York')).toBe('not-a-date')
    expect(formatDateInTimezone(1700000000000, 'America/New_York')).toContain('2023')
    expect(formatDateInTimezone(1700000000000, 'Invalid/Zone')).toBeTruthy()
    expect(formatUtcOffset(null)).toBe('')
    expect(formatUtcOffset(300)).toBe('UTC-5')
    expect(formatUtcOffset(-330)).toBe('UTC+5:30')
    expect(summarizeBrowserEvents(null)).toEqual([])
    expect(summarizeBrowserEvents({ browserData: [{ event_type: 'blur' }, { eventType: 'blur' }, { event_type: 'resize' }, {}] })).toEqual([
      { label: 'blur', value: 2 },
      { label: 'resize', value: 1 },
      { label: 'unknown', value: 1 },
    ])
    expect(deviceClassLabel('tv')).toBe('TV')
    expect(deviceClassLabel('other', 'I\'m not sure')).toBe('Not sure')
    expect(deviceClassLabel('other', 'I\'d rather not say')).toBe('Declined')
    expect(deviceClassLabel('other', 'Other')).toBe('Other')
    expect(deviceClassLabel(null)).toBe('')
    expect(deviceClassTooltip(null)).toBe('')
    expect(deviceClassTooltip({ deviceClass: 'desktop', deviceClassSource: 'inferred', reportedDeviceType: 'I\'m not sure', inferredDeviceClass: 'desktop' }))
      .toContain('Self-reported: I\'m not sure · Inferred from browser: Desktop')
    expect(deviceClassTooltip({ deviceClass: 'mobile', deviceClassSource: 'inferred' })).toContain('Inferred from browser: Mobile')
    expect(deviceClassTooltip({ deviceClass: 'tv' })).toBe('Device: TV')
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

  it('GeoMapChart handles empty points and single Southern Hemisphere unknown-country point', async () => {
    const empty = mountComponent(GeoMapChart, { props: { points: [], totalRecords: 0 } })
    expect(empty.text()).toContain('Showing 0 locations')
    expect(empty.find('.sd-geo-bars-row').exists()).toBe(false)

    const single = mountComponent(GeoMapChart, {
      props: {
        points: [{ lat: -33.86, lon: 151.2, count: 1, label: 'Sydney', countryCode: '', country: '' }],
        totalRecords: 1,
        source: 'timezone',
      },
    })
    expect(single.text()).toContain('Showing 1 location')
    expect(single.text()).toContain('from 1 record')
    expect(single.text()).toContain('Southern')
    expect(single.text()).toContain('Unknown')
    await single.find('.sd-geomap-dot').trigger('mouseenter')
    expect(single.find('.sd-geomap-tooltip').text()).toContain('Sydney')
  })

  it('ParticipantInspector maps legacy activity tab to telemetry and styles medium-only flag pill', () => {
    const wrapper = mountComponent(ParticipantInspector, {
      props: {
        projectId: 'p-beta',
        initialTab: 'activity',
        record: FULL_RECORD,
        telemetryFlags: [
          { code: 'heavy_paste', label: 'Pasting detected', shortLabel: 'Paste', severity: 'medium', detail: '1 paste', description: 'Pasted text.' },
        ],
      },
      global: {
        stubs: { ParticipantActivityPanel: true },
      },
    })
    const tab = wrapper.findAll('.sd-insp-tabs .sd-tab').find(t => t.text().includes('Telemetry & Signals'))
    expect(tab.attributes('data-state')).toBe('active')
    expect(tab.find('.sd-tab-pill.is-warn').text()).toBe('1')
  })

  it('ParticipantInspector Summary renders Intake-style environment, geolocation, IP matches, and survey forms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const wrapper = mountComponent(ParticipantInspector, {
      props: {
        projectId: 'p-beta',
        record: {
          ...FULL_RECORD,
          consented: true,
          done: true,
          withdrawn: false,
          recruitmentService: 'prolific',
          environment: {
            ipHash: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
            ipMatchCount: 2,
            ipMatches: [{ id: 'rec-peer', done: true }],
            browser: { name: 'Safari', version: '17.0' },
            os: { name: 'iOS', version: '17.0' },
            language: 'en-US',
            webdriver: true,
            geolocation: {
              source: 'ip',
              country: 'United States',
              countryCode: 'US',
              city: 'New York',
              regionName: 'New York',
              lat: 40.7128,
              lon: -74.006,
              timezone: 'America/New_York',
              isp: 'NYU Net',
              org: 'New York University',
            },
          },
          data: {
            ...FULL_RECORD.data,
            verifiedVisibility: true,
            completionCode: 'COMP-12345-oo',
            seedID: 'seed-xyz',
            userTimezone: 'America/New_York',
            userTimezoneOffset: 300,
            browserData: [{ event_type: 'blur' }, { event_type: 'resize' }],
            routeOrder: [{ route: 'demograph' }, { route: 'device' }, { route: 'feedback' }, { route: 'strategy' }],
            pageMeta: {
              demograph: { kind: 'survey', source: 'builtin', schema: 'smile:demographics@1', title: 'Demographic Survey' },
              device: { kind: 'survey', source: 'builtin', schema: 'smile:device@1', title: 'Device Survey' },
              feedback: { kind: 'survey', source: 'builtin', schema: 'smile:feedback@1', title: 'Feedback Survey' },
              strategy: { kind: 'survey', source: 'custom', title: 'Strategy Survey' },
            },
            pageData_demograph: {
              visit_0: {
                data: [{ gender: 'Female', country: 'United States', education_level: 'Bachelor', fluent_english: 'Yes' }],
              },
            },
            pageData_device: {
              visit_0: {
                data: [{ device_type: 'Smartphone', pointer: 'Touchscreen/Finger', connection: 'Wifi', ai: 'Yes', tools: 'Yes', assistive_technology: 'Yes' }],
              },
            },
            pageData_feedback: {
              visit_0: {
                data: [{ difficulty_rating: '2 - Easy', enjoyment_rating: '5 - Fun', feedback: 'Clear instructions', issues: 'None' }],
              },
            },
            pageData_strategy: {
              visit_0: { data: [{ approach: 'Trial 1 guess' }] },
              visit_1: { data: [{ approach: 'Used mental math' }] },
            },
          },
        },
      },
      global: { stubs: { ParticipantActivityPanel: true } },
    })

    expect(wrapper.find('.sd-recruit-pill').text()).toBe('prolific')
    expect(wrapper.find('.sd-prog.is-full').text()).toContain('Consent')
    expect(wrapper.find('.sd-prog.is-full').text()).toContain('Visible')
    expect(wrapper.find('.sd-prog.is-full').text()).toContain('Done')
    expect(wrapper.text()).toContain('Participant Overview')
    expect(wrapper.text()).toContain('abcdef0123456789…')
    expect(wrapper.text()).toContain('COMP-12345-oo')
    expect(wrapper.text()).toContain('seed-xyz')
    expect(wrapper.text()).toContain('Safari')
    expect(wrapper.text()).toContain('17.0')
    expect(wrapper.text()).toContain('iOS')
    expect(wrapper.text()).toContain('Webdriver detected')
    expect(wrapper.text()).toContain('United States')
    expect(wrapper.text()).toContain('New York, New York')
    expect(wrapper.text()).toContain('NYU Net')
    expect(wrapper.text()).toContain('New York University')
    expect(wrapper.text()).toContain('UTC-5')
    expect(wrapper.find('.sd-insp-badge-row').text()).toContain('Mobile')
    expect(wrapper.find('.sd-insp-badge-row').text()).toContain('Webdriver')
    expect(wrapper.find('.sd-insp-badge-row').text()).toContain('AI use')
    expect(wrapper.find('.sd-insp-badge-row').text()).toContain('Tool use')
    expect(wrapper.find('.sd-insp-badge-row').text()).toContain('Assistive tech')

    // Tabbed Surveys card: Demographics (first tab), Device, Feedback (Built-in), Strategy (Custom, multi-visit)
    const surveyTabs = wrapper.findAll('.sd-survey-tab')
    expect(surveyTabs.map(t => t.text())).toEqual(['Demographics', 'Device', 'Feedback', 'Strategy Survey'])
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Demographic Survey')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Female')
    expect(wrapper.find('.sd-origin-pill.is-modified').text()).toBe('Modified')

    await surveyTabs[1].trigger('click')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Device Survey')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Smartphone')

    await surveyTabs[2].trigger('click')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Feedback Survey')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Clear instructions')
    expect(wrapper.find('.sd-origin-pill.is-builtin').text()).toBe('Built-in')

    await surveyTabs[3].trigger('click')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Strategy Survey')
    expect(wrapper.find('.sd-survey-pane').text()).toContain('Used mental math')
    expect(wrapper.find('.sd-origin-pill.is-custom').text()).toBe('Custom')
    expect(wrapper.findAll('.sd-survey-visit-label').map(v => v.text())).toEqual(['visit_0', 'visit_1'])

    // Copy completion code
    await wrapper.find('button[title="Copy completion code"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith('COMP-12345-oo')

    // Toggle shared IP matches and jump to peer participant
    await wrapper.find('.sd-match-pill').trigger('click')
    expect(wrapper.find('.sd-match-list').text()).toContain('rec-peer')
    await wrapper.find('.sd-match-item.is-link').trigger('click')
    expect(wrapper.emitted('select-participant')?.[0]).toEqual(['rec-peer'])

    // Single-record IP + timezone-estimate geolocation + unconsented/unverified flags
    const single = mountComponent(ParticipantInspector, {
      props: {
        projectId: 'p-beta',
        record: {
          ...FULL_RECORD,
          consented: false,
          done: false,
          withdrawn: false,
          environment: {
            ipHash: '1111222233334444',
            ipMatchCount: 1,
            ipMatches: [],
            browser: null,
            os: null,
            language: null,
            webdriver: false,
            deviceClass: 'tablet',
            reportedAi: false,
            reportedTools: true,
            reportedAssistiveTech: false,
            geolocation: { source: 'timezone', country: 'United Kingdom', countryCode: 'GB', lat: 51.5, lon: -0.1, timezone: 'Europe/London' },
          },
          data: { ...FULL_RECORD.data, verifiedVisibility: false, pageData_device: { visit_0: { data: [{ device_type: 'iPad/Tablet', tools: 'Yes' }] } } },
        },
      },
      global: { stubs: { ParticipantActivityPanel: true } },
    })
    expect(single.find('.sd-match-pill.is-static').text()).toBe('1 record')
    expect(single.text()).toContain('Timezone estimate')
    expect(single.findAll('.sd-prog.is-full .sd-prog-seg.is-pending')).toHaveLength(2)
    expect(single.find('.sd-insp-badge-row').text()).toContain('Tablet')
    expect(single.find('.sd-insp-badge-row').text()).toContain('Tool use')

    // TV and inferred-desktop device badges + clicking Webdriver badge jumps to telemetry tab
    const tvWrapper = mountComponent(ParticipantInspector, {
      props: {
        projectId: 'p-beta',
        record: {
          ...FULL_RECORD,
          environment: { deviceClass: 'tv', deviceClassSource: 'inferred', inferredDeviceClass: 'tv', webdriver: true },
        },
      },
      global: { stubs: { ParticipantActivityPanel: true } },
    })
    expect(tvWrapper.find('.sd-insp-badge-row').text()).toContain('TV (inferred)')
    await tvWrapper.find('button.sd-screen-pill.is-err').trigger('click')
    expect(tvWrapper.findAll('.sd-insp-tabs .sd-tab').find(t => t.text().includes('Telemetry')).attributes('data-state')).toBe('active')

    const otherWrapper = mountComponent(ParticipantInspector, {
      props: {
        projectId: 'p-beta',
        record: {
          ...FULL_RECORD,
          environment: { deviceClass: 'other', deviceClassSource: 'survey', reportedDeviceType: 'I\'m not sure' },
        },
      },
      global: { stubs: { ParticipantActivityPanel: true } },
    })
    expect(otherWrapper.find('.sd-insp-badge-row').text()).toContain('Not sure')
  })

  it('ParticipantProgress renders compact and full chevron sequences, omitting Visible unless verified', () => {
    const inProg = mountComponent(ParticipantProgress, {
      props: { size: 'compact', consented: true, verified: false, done: false, withdrawn: false },
    })
    expect(inProg.findAll('.sd-prog-seg.is-ok')).toHaveLength(1)
    expect(inProg.findAll('.sd-prog-seg.is-active')).toHaveLength(1)
    expect(inProg.text()).toBe('CIn progress')
    expect(inProg.attributes('title')).toContain('Consent ✓ → In progress ●')

    const doneCompact = mountComponent(ParticipantProgress, {
      props: { size: 'compact', consented: true, verified: true, done: true, withdrawn: false },
    })
    expect(doneCompact.text()).toBe('CVDone')

    const withdrawnCompact = mountComponent(ParticipantProgress, {
      props: { size: 'compact', consented: true, verified: true, done: false, withdrawn: true },
    })
    expect(withdrawnCompact.text()).toBe('CVWithdrawn')
    expect(withdrawnCompact.findAll('.sd-prog-seg.is-err')).toHaveLength(1)

    const withdrawnFull = mountComponent(ParticipantProgress, {
      props: { size: 'full', consented: true, verified: true, done: false, withdrawn: true },
    })
    expect(withdrawnFull.text()).toContain('Withdrawn')
    expect(withdrawnFull.findAll('.sd-prog-seg.is-err')).toHaveLength(1)
  })

  it('DashboardOverview handles singular IP and tracked counts without feedback texts', () => {
    const wrapper = mountComponent(DashboardOverview, {
      props: {
        projectId: 'p-beta',
        stats: {
          ...STATS,
          location: {
            ...STATS.location,
            uniqueIps: 1,
            duplicateIps: 0,
          },
          feedback: {
            difficulty: [{ label: '3', value: 1 }],
            enjoyment: [],
            quizAttempts: [],
            withdrawReasons: [],
            feedbackTexts: [],
            issuesTexts: [],
          },
          humanDetection: {
            tracked: 1,
            flagged: 0,
            flags: [],
          },
        },
      },
    })
    expect(wrapper.text()).toContain('1 unique IP')
    expect(wrapper.text()).not.toContain('repeated')
    expect(wrapper.text()).toContain('1 tracked participant')
    expect(wrapper.find('.sd-fb-texts-grid').exists()).toBe(false)
  })
})
