<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Lock, Trash2, Terminal, Activity, Play, FileJson, Table2, Info, Link2, RefreshCw, Workflow,
  Globe, Monitor, Smartphone, Tablet, Tv, HelpCircle, ShieldAlert, MapPin, Clock, UserRound, ClipboardList, Laptop, MessageSquare, MousePointerClick, Sparkles, Accessibility,
} from 'lucide-vue-next'
import RouteOrder from './RouteOrder.vue'
import MiniBarChart from './MiniBarChart.vue'
import ParticipantActivityPanel from './ParticipantActivityPanel.vue'
import ParticipantPlaybackPanel from './ParticipantPlaybackPanel.vue'
import ParticipantProgress from './ParticipantProgress.vue'
import {
  buildAgentDebugPrompt, copyToClipboard, deviceClassLabel, deviceClassTooltip, extractQuizRows, formatDate, formatDateInTimezone, formatUtcOffset, formatDuration, formatBytes,
  isLongLogMessage, logPreview, participantStatus, singleFormEntries, statusLabel, summarizeBrowserEvents, participantDurationMs,
} from './dashboardFormat.js'
import { SURVEY_SCHEMA_IDS, extractAllSurveys, findSurveyBySchema } from '../../../shared/survey-schemas.js'

const props = defineProps({
  projectId: {
    type: String,
    required: true,
  },
  project: {
    type: Object,
    default: null,
  },
  dbInfo: {
    type: Object,
    default: null,
  },
  record: {
    type: Object,
    default: null,
  },
  interactionSummary: {
    type: Object,
    default: null,
  },
  telemetryFlags: {
    type: Array,
    default: () => [],
  },
  loading: {
    type: Boolean,
    default: false,
  },
  error: {
    type: String,
    default: null,
  },
  deleting: {
    type: Boolean,
    default: false,
  },
  initialTab: {
    type: String,
    default: '',
  },
  initialPage: {
    type: String,
    default: null,
  },
})

const emit = defineEmits(['select-participant', 'delete', 'update:tab', 'update:page'])

const normalizeTab = tab => (tab === 'activity' ? 'telemetry' : tab)
const activeTab = ref(normalizeTab(props.initialTab) || 'summary')
const activeSurveyKey = ref('')
const jsonTarget = ref('data')
const copied = ref(false)
const copiedCode = ref(false)
const confirmDelete = ref(false)
const ipMatchesOpen = ref(false)

// On-demand private_data state (never loaded until requested)
const privateOpen = ref(false)
const privateLoading = ref(false)
const privateError = ref(null)
const privateData = ref(null)

// Live participant console logs (#39), loaded on demand when Logs tab is active
const LEVEL_RANK = { exception: 3, error: 2, warn: 1, log: 0 }
const rankOf = type => LEVEL_RANK[type] || 0
const consoleLogs = ref(null)
const logsLoading = ref(false)
const logsError = ref(null)
const logLevelFilter = ref('all')
const logSort = ref('severity')
const logSearch = ref('')
const copiedLogKey = ref(null)
const expandedLogKeys = ref(new Set())

function isLogExpanded(key) {
  return expandedLogKeys.value.has(key)
}

function isLogCollapsed(key, msg) {
  return isLongLogMessage(msg) && !expandedLogKeys.value.has(key)
}

function toggleLogExpanded(key) {
  const next = new Set(expandedLogKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedLogKeys.value = next
}

async function copyPromptWithKey(key, prompt) {
  if (await copyToClipboard(prompt)) {
    copiedLogKey.value = key
    setTimeout(() => {
      if (copiedLogKey.value === key) copiedLogKey.value = null
    }, 1500)
  }
}

async function copyLogsForAgent() {
  const prompt = buildAgentDebugPrompt({
    project: props.project || { id: props.projectId },
    dbInfo: props.dbInfo,
    participant: props.record,
    entries: filteredLogEntries.value,
    filterSummary: `level=${logLevelFilter.value}, sort=${logSort.value}${logSearch.value.trim() ? `, search="${logSearch.value.trim()}"` : ''}`,
  })
  await copyPromptWithKey('all', prompt)
}

async function copySingleLogForAgent(entry, key) {
  const prompt = buildAgentDebugPrompt({
    project: props.project || { id: props.projectId },
    dbInfo: props.dbInfo,
    participant: props.record,
    entries: [entry],
    filterSummary: 'single log entry',
  })
  await copyPromptWithKey(key, prompt)
}

// Selected page in the Data / Trials tab
const selectedPage = ref(props.initialPage || null)

async function loadParticipantLogs() {
  if (!props.record?.id || !props.projectId) return
  logsLoading.value = true
  logsError.value = null
  try {
    consoleLogs.value = await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/participants/${encodeURIComponent(props.record.id)}/console-logs`,
    )
  }
  catch (err) {
    logsError.value = err?.statusMessage || err?.message || 'Failed to load console logs'
    consoleLogs.value = null
  }
  finally {
    logsLoading.value = false
  }
}

watch(() => props.record?.id, (newId) => {
  confirmDelete.value = false
  ipMatchesOpen.value = false
  activeSurveyKey.value = ''
  privateOpen.value = false
  privateData.value = null
  privateError.value = null
  consoleLogs.value = null
  logsError.value = null
  jsonTarget.value = 'data'
  selectedPage.value = props.initialPage || null
  if (props.initialTab) activeTab.value = normalizeTab(props.initialTab)
  if (newId && (activeTab.value === 'logs' || activeTab.value === 'playback')) loadParticipantLogs()
})

watch(() => props.initialTab, (tab) => {
  if (tab) activeTab.value = normalizeTab(tab)
})

watch(() => props.initialPage, (page) => {
  selectedPage.value = page || null
})

watch(activeTab, (tab) => {
  emit('update:tab', tab)
  if ((tab === 'logs' || tab === 'playback') && props.record?.id && consoleLogs.value === null && !logsLoading.value) {
    loadParticipantLogs()
  }
})

watch(selectedPage, (page) => {
  emit('update:page', page)
})

onMounted(() => {
  if (props.record?.id && (activeTab.value === 'logs' || activeTab.value === 'playback') && consoleLogs.value === null && !logsLoading.value) {
    loadParticipantLogs()
  }
})

const filteredLogEntries = computed(() => {
  const entries = consoleLogs.value?.entries ?? []
  const q = logSearch.value.trim().toLowerCase()
  const matched = entries.filter((e) => {
    if (logLevelFilter.value === 'errors' && e.type !== 'error' && e.type !== 'exception') return false
    if (logLevelFilter.value === 'warn_error' && e.type !== 'error' && e.type !== 'exception' && e.type !== 'warn') return false
    if (logLevelFilter.value === 'warn' && e.type !== 'warn') return false
    if (logLevelFilter.value === 'log' && e.type !== 'log') return false
    if (q && !String(e.message || '').toLowerCase().includes(q) && !String(e.route || '').toLowerCase().includes(q)) return false
    return true
  })
  if (logSort.value === 'severity') {
    return [...matched].sort((a, b) => rankOf(b.type) - rankOf(a.type) || a.time - b.time)
  }
  return matched
})

function formatLogRelTime(ts) {
  const start = props.record?.startedAt
  if (typeof start === 'number' && typeof ts === 'number' && ts >= start) {
    return `+${formatDuration(ts - start)}`
  }
  return formatDate(ts)
}

const dataObj = computed(() => {
  const r = props.record
  if (!r) return null
  if (r.data && typeof r.data === 'object') return r.data
  return r
})

const status = computed(() => (props.record ? participantStatus(props.record) : null))
const durationMs = computed(() => (props.record ? participantDurationMs(props.record) : null))
const env = computed(() => props.record?.environment ?? null)
const recruitmentService = computed(() => props.record?.recruitmentService || dataObj.value?.recruitmentService || '')
const completionCode = computed(() => dataObj.value?.completionCode || '')
const seedId = computed(() => dataObj.value?.seedID || '')
const userTimezone = computed(() => dataObj.value?.userTimezone || env.value?.geolocation?.timezone || '')
const utcOffsetLabel = computed(() => formatUtcOffset(dataObj.value?.userTimezoneOffset))
const startTimeValue = computed(() => props.record?.startedAt ?? dataObj.value?.starttime ?? null)
const endTimeValue = computed(() => props.record?.endedAt ?? dataObj.value?.endtime ?? null)

const statusFlags = computed(() => {
  const r = props.record
  const d = dataObj.value
  if (!r) return null
  const verified = d?.verifiedVisibility ?? d?.verified_visibility ?? null
  return {
    consented: r.consented ?? d?.consented ?? null,
    done: r.done ?? d?.done ?? null,
    verifiedVisibility: typeof verified === 'boolean' ? verified : null,
    withdrawn: Boolean(r.withdrawn ?? d?.withdrawn),
  }
})

const isMobileOs = computed(() => {
  const name = (env.value?.os?.name || '').toLowerCase()
  return name.includes('android') || name.includes('ios')
})

const participantSurveys = computed(() => extractAllSurveys(dataObj.value))
const activeSurvey = computed(() => {
  if (participantSurveys.value.length === 0) return null
  return participantSurveys.value.find(s => s.key === activeSurveyKey.value) ?? participantSurveys.value[0]
})

const deviceSurveyMatch = computed(() => findSurveyBySchema(dataObj.value, SURVEY_SCHEMA_IDS.DEVICE))
const deviceSurveyData = computed(() => deviceSurveyMatch.value?.latestData ?? null)

const reportedDeviceType = computed(() =>
  env.value?.reportedDeviceType || (typeof deviceSurveyData.value?.device_type === 'string' ? deviceSurveyData.value.device_type : null),
)
const inferredDeviceClass = computed(() => env.value?.inferredDeviceClass || null)

const deviceClass = computed(() => {
  if (env.value?.deviceClass) return env.value.deviceClass
  const raw = (reportedDeviceType.value || '').toLowerCase()
  if (/smartphone|phone|mobile/.test(raw)) return 'mobile'
  if (/ipad|tablet/.test(raw)) return 'tablet'
  if (/desktop|laptop/.test(raw)) return 'desktop'
  if (/television|\btv\b/.test(raw)) return 'tv'
  if (raw) return 'other'
  return null
})

const deviceClassSource = computed(() => env.value?.deviceClassSource || (deviceClass.value ? 'survey' : null))
const deviceBadgeInfo = computed(() => ({
  deviceClass: deviceClass.value,
  deviceClassSource: deviceClassSource.value,
  reportedDeviceType: reportedDeviceType.value,
  inferredDeviceClass: inferredDeviceClass.value,
}))

const isYes = val => typeof val === 'string' && val.trim().toLowerCase() === 'yes'
const reportedAi = computed(() => Boolean(env.value?.reportedAi || isYes(deviceSurveyData.value?.ai)))
const reportedTools = computed(() => Boolean(env.value?.reportedTools || isYes(deviceSurveyData.value?.tools)))
const reportedAssistiveTech = computed(() => Boolean(env.value?.reportedAssistiveTech || isYes(deviceSurveyData.value?.assistive_technology)))

const browserEventCounts = computed(() => summarizeBrowserEvents(dataObj.value))

async function copyCompletionCode() {
  if (!completionCode.value) return
  if (await copyToClipboard(completionCode.value)) {
    copiedCode.value = true
    setTimeout(() => {
      copiedCode.value = false
    }, 1500)
  }
}

const conditions = computed(() => {
  const c = dataObj.value?.conditions
  return c && typeof c === 'object' ? Object.entries(c) : []
})

const warnings = computed(() => (Array.isArray(dataObj.value?.smileWarnings) ? dataObj.value.smileWarnings : []))

const previousIds = computed(() => {
  if (Array.isArray(props.record?.previousParticipantIds)) return props.record.previousParticipantIds
  if (Array.isArray(dataObj.value?.previousParticipantIds)) return dataObj.value.previousParticipantIds
  return []
})

const pageDataEntries = computed(() => {
  if (!dataObj.value || typeof dataObj.value !== 'object') return []
  return Object.entries(dataObj.value)
    .filter(([k, v]) => k.startsWith('pageData_') && v && typeof v === 'object')
    .map(([k, v]) => {
      const name = k.slice('pageData_'.length)
      const visits = Object.entries(v)
        .filter(([vk, vv]) => /^visit_\d+$/.test(vk) && vv && typeof vv === 'object')
        .sort((a, b) => Number(a[0].slice(6)) - Number(b[0].slice(6)))
        .map(([vk, vv]) => ({
          key: vk,
          rows: Array.isArray(vv.data) ? vv.data : [],
          timestamps: Array.isArray(vv.timestamps) ? vv.timestamps : [],
        }))
      const totalRows = visits.reduce((n, vis) => n + vis.rows.length, 0)
      return { key: k, name, visits, totalRows }
    })
})

const activePageObj = computed(() => {
  if (pageDataEntries.value.length === 0) return null
  return pageDataEntries.value.find(p => p.name === selectedPage.value) ?? pageDataEntries.value[0]
})

function tableColumns(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return null
  if (!rows.every(r => r && typeof r === 'object' && !Array.isArray(r))) return null
  const keys = []
  const seen = new Set()
  for (const r of rows.slice(0, 50)) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) {
        seen.add(k)
        keys.push(k)
      }
    }
  }
  return keys.length > 0 && keys.length <= 16 ? keys : null
}

function formatCell(val) {
  if (val === null || val === undefined) return '—'
  if (typeof val === 'object') return JSON.stringify(val)
  return String(val)
}

const browserEvents = computed(() => (Array.isArray(dataObj.value?.browserData) ? dataObj.value.browserData : []))

const prettyJson = computed(() => {
  if (!props.record) return ''
  const target = jsonTarget.value === 'resume' ? props.record.resume : dataObj.value
  return target == null ? '' : JSON.stringify(target, null, 2)
})

async function copyText(text) {
  if (await copyToClipboard(text)) {
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 1500)
  }
}

async function togglePrivateData() {
  if (privateOpen.value) {
    privateOpen.value = false
    return
  }
  privateOpen.value = true
  if (privateData.value !== null || !props.record?.id) return
  privateLoading.value = true
  privateError.value = null
  try {
    const res = await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/participants/${encodeURIComponent(props.record.id)}/private`,
    )
    privateData.value = res?.data ?? null
  }
  catch (err) {
    privateError.value = err?.statusMessage || err?.message || 'Failed to load private data'
  }
  finally {
    privateLoading.value = false
  }
}
</script>

<template>
  <div class="sd-inspector">
    <p
      v-if="error"
      class="sd-empty is-error"
    >
      {{ error }}
    </p>
    <p
      v-else-if="loading"
      class="sd-empty"
    >
      Loading…
    </p>
    <p
      v-else-if="!record"
      class="sd-empty"
    >
      Select a participant.
    </p>

    <template v-else>
      <!-- Participant header -->
      <div class="sd-insp-header">
        <div class="sd-insp-head-left">
          <div class="sd-insp-id-row">
            <span
              class="sd-mono sd-insp-id"
              :title="record.id"
            >{{ record.id }}</span>
            <button
              type="button"
              class="sd-icon-sm"
              title="Copy participant ID"
              @click="copyText(record.id)"
            >
              <Check
                v-if="copied"
                class="size-3.5"
              />
              <Copy
                v-else
                class="size-3.5"
              />
            </button>
            <span
              v-if="record.oversize || record.lastError"
              class="sd-status-pill is-error"
            >Save error</span>
          </div>

          <div class="sd-insp-badge-row">
            <span
              v-if="recruitmentService"
              class="sd-recruit-pill"
            >{{ recruitmentService }}</span>

            <span
              v-if="deviceClass"
              class="sd-screen-pill"
              :class="deviceClass === 'mobile' ? 'is-info' : 'is-neutral'"
              :title="deviceClassTooltip(deviceBadgeInfo)"
            >
              <Smartphone
                v-if="deviceClass === 'mobile'"
                class="size-3"
              />
              <Tablet
                v-else-if="deviceClass === 'tablet'"
                class="size-3"
              />
              <Tv
                v-else-if="deviceClass === 'tv'"
                class="size-3"
              />
              <HelpCircle
                v-else-if="deviceClass === 'other'"
                class="size-3"
              />
              <Monitor
                v-else
                class="size-3"
              />
              <span>{{ deviceClassLabel(deviceClass, reportedDeviceType) }}<template v-if="deviceClassSource === 'inferred'"> (inferred)</template></span>
            </span>

            <button
              v-if="env?.webdriver"
              type="button"
              class="sd-screen-pill is-err is-clickable"
              title="navigator.webdriver is true — click to inspect Telemetry & Signals"
              @click="activeTab = 'telemetry'"
            >
              <ShieldAlert class="size-3" />
              <span>Webdriver</span>
            </button>

            <span
              v-if="reportedAi"
              class="sd-screen-pill is-err"
              title="Participant self-reported as AI in device survey"
            >
              <Sparkles class="size-3" />
              <span>AI use</span>
            </span>

            <span
              v-if="reportedTools"
              class="sd-screen-pill is-warn"
              title="Participant reported using AI or external tools in device survey"
            >
              <Sparkles class="size-3" />
              <span>Tool use</span>
            </span>

            <span
              v-if="reportedAssistiveTech"
              class="sd-screen-pill is-info"
              title="Participant reported using assistive technology in device survey"
            >
              <Accessibility class="size-3" />
              <span>Assistive tech</span>
            </span>

            <ParticipantProgress
              v-if="statusFlags"
              size="full"
              :consented="Boolean(statusFlags.consented)"
              :verified="Boolean(statusFlags.verifiedVisibility)"
              :done="Boolean(statusFlags.done)"
              :withdrawn="Boolean(statusFlags.withdrawn)"
            />
            <span
              v-else-if="status"
              class="sd-status-pill"
              :class="`is-${status}`"
            >{{ statusLabel(status) }}</span>
          </div>
        </div>

        <div class="sd-insp-actions">
          <template v-if="!confirmDelete">
            <button
              type="button"
              class="sd-btn-ghost is-danger"
              title="Delete participant"
              @click="confirmDelete = true"
            >
              <Trash2 class="size-3.5" />
              <span>Delete</span>
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="sd-btn-danger"
              :disabled="deleting"
              @click="emit('delete', record.id)"
            >
              {{ deleting ? 'Deleting…' : 'Confirm delete' }}
            </button>
            <button
              type="button"
              class="sd-btn-ghost"
              :disabled="deleting"
              @click="confirmDelete = false"
            >
              Cancel
            </button>
          </template>
        </div>
      </div>

      <!-- Inspector tabs -->
      <div
        class="sd-tabs sd-insp-tabs"
        role="tablist"
        aria-label="Participant inspector sections"
      >
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'summary'"
          :data-state="activeTab === 'summary' ? 'active' : 'inactive'"
          @click="activeTab = 'summary'"
        >
          <Info />
          <span>Summary</span>
        </button>
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'data'"
          :data-state="activeTab === 'data' ? 'active' : 'inactive'"
          @click="activeTab = 'data'"
        >
          <Table2 />
          <span>Data ({{ pageDataEntries.length }})</span>
        </button>
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'logs'"
          :data-state="activeTab === 'logs' ? 'active' : 'inactive'"
          @click="activeTab = 'logs'"
        >
          <Terminal />
          <span>Logs</span>
        </button>
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'telemetry'"
          :data-state="activeTab === 'telemetry' ? 'active' : 'inactive'"
          @click="activeTab = 'telemetry'"
        >
          <Activity />
          <span>Telemetry &amp; Signals</span>
          <span
            v-if="telemetryFlags.length > 0"
            class="sd-tab-pill"
            :class="telemetryFlags.some(f => f.severity === 'high') ? 'is-error' : 'is-warn'"
          >{{ telemetryFlags.length }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'playback'"
          :data-state="activeTab === 'playback' ? 'active' : 'inactive'"
          @click="activeTab = 'playback'"
        >
          <Play />
          <span>Playback</span>
        </button>
        <button
          type="button"
          role="tab"
          class="sd-tab"
          :aria-selected="activeTab === 'json'"
          :data-state="activeTab === 'json' ? 'active' : 'inactive'"
          @click="activeTab = 'json'"
        >
          <FileJson />
          <span>Raw JSON</span>
        </button>
      </div>

      <!-- Tab content -->
      <div class="sd-insp-body">
        <!-- Summary tab -->
        <div
          v-if="activeTab === 'summary'"
          class="sd-insp-panel sd-insp-summary"
        >
          <!-- Save error / warning callout -->
          <div
            v-if="record.oversize || record.lastError"
            class="sd-callout is-error"
          >
            <AlertTriangle class="size-4 shrink-0" />
            <div>
              <div class="sd-callout-title">
                {{ record.oversize ? 'Record over size limit' : 'Save error' }}
              </div>
              <div
                v-if="record.lastError"
                class="sd-mono"
              >
                {{ record.lastError }}
              </div>
            </div>
          </div>

          <div
            v-if="warnings.length > 0"
            class="sd-callout is-warn"
          >
            <AlertTriangle class="size-4 shrink-0" />
            <div>
              <div class="sd-callout-title">
                {{ warnings.length }} data {{ warnings.length === 1 ? 'warning' : 'warnings' }}
              </div>
              <ul class="sd-warn-list">
                <li
                  v-for="(w, i) in warnings"
                  :key="i"
                  class="sd-mono"
                >
                  {{ w.path ? `${w.path}: ` : '' }}{{ w.issue || JSON.stringify(w) }}
                </li>
              </ul>
            </div>
          </div>

          <!-- Details at the left, the route order in a narrow column at the right -->
          <div class="sd-summary-cols">
            <div class="sd-summary-main">
              <!-- Intake-style stacked overview sheet -->
              <div class="sd-ov-sheet">
                <div class="sd-card-title sd-ov-sheet-title">
                  <Info class="size-3.5 shrink-0" />
                  Participant Overview
                </div>

                <!-- Identity, IP hash, completion code, record stats, conditions, linked rows -->
                <div class="sd-ov-row">
                  <UserRound class="sd-ov-icon" />
                  <div class="sd-ov-body">
                    <div
                      v-if="env?.ipHash"
                      class="sd-ov-inline"
                    >
                      <span>IP: <span class="sd-mono">{{ env.ipHash.slice(0, 16) }}…</span></span>
                      <button
                        v-if="env.ipMatches?.length > 0"
                        type="button"
                        class="sd-match-pill"
                        @click="ipMatchesOpen = !ipMatchesOpen"
                      >
                        <span>{{ env.ipMatchCount }} records</span>
                        <ChevronDown class="size-3" />
                      </button>
                      <span
                        v-else-if="env.ipMatchCount > 0"
                        class="sd-match-pill is-static"
                      >1 record</span>
                    </div>
                    <div
                      v-else
                      class="sd-ov-muted"
                    >
                      IP: Not available
                    </div>

                    <div
                      v-if="ipMatchesOpen && env?.ipMatches?.length > 0"
                      class="sd-match-list"
                    >
                      <div class="sd-match-item is-current">
                        <span class="sd-mono">{{ record.id }}</span>
                        <span class="sd-ov-muted">(this)</span>
                      </div>
                      <button
                        v-for="m in env.ipMatches"
                        :key="m.id"
                        type="button"
                        class="sd-match-item is-link"
                        @click="emit('select-participant', m.id)"
                      >
                        <span class="sd-mono">{{ m.id }}</span>
                        <Check
                          v-if="m.done"
                          class="size-3 sd-ok-icon"
                        />
                      </button>
                    </div>

                    <div
                      v-if="completionCode"
                      class="sd-ov-inline"
                    >
                      <span>Completion Code:</span>
                      <span class="sd-mono sd-ov-strong">{{ completionCode }}</span>
                      <button
                        type="button"
                        class="sd-icon-xs"
                        title="Copy completion code"
                        @click="copyCompletionCode"
                      >
                        <Check
                          v-if="copiedCode"
                          class="size-3"
                        />
                        <Copy
                          v-else
                          class="size-3"
                        />
                      </button>
                    </div>

                    <div
                      v-if="seedId"
                      class="sd-ov-inline sd-ov-muted"
                    >
                      <span>Seed:</span>
                      <span class="sd-mono">{{ seedId }}</span>
                    </div>

                    <div class="sd-ov-inline sd-ov-muted">
                      <span>Saves / Rev: <span class="sd-mono">{{ record.saveCount ?? '—' }} / r{{ record.rev ?? 0 }}</span></span>
                      <span>·</span>
                      <span>Size: <span class="sd-mono">{{ formatBytes(record.dataBytes) }}</span></span>
                    </div>

                    <div
                      v-if="conditions.length > 0"
                      class="sd-chip-row sd-ov-chips"
                    >
                      <span
                        v-for="[k, v] in conditions"
                        :key="k"
                        class="sd-chip"
                      ><span class="sd-label">{{ k }}:</span> <span class="sd-mono">{{ v }}</span></span>
                    </div>

                    <div
                      v-if="previousIds.length > 0"
                      class="sd-ov-linked"
                    >
                      <span class="sd-ov-inline sd-ov-muted">
                        <Link2 class="size-3" />
                        <span>Linked previous rows:</span>
                      </span>
                      <div class="sd-chip-row">
                        <button
                          v-for="pid in previousIds"
                          :key="pid"
                          type="button"
                          class="sd-link-chip"
                          @click="emit('select-participant', pid)"
                        >
                          {{ pid }}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Browser, OS, language, webdriver -->
                <div class="sd-ov-row">
                  <Globe class="sd-ov-icon" />
                  <div class="sd-ov-body">
                    <div class="sd-ov-env-line">
                      <span
                        v-if="env?.browser?.name"
                        class="sd-ov-inline"
                      >
                        <span>{{ env.browser.name }}</span>
                        <span
                          v-if="env.browser.version"
                          class="sd-ov-muted"
                        >{{ env.browser.version }}</span>
                      </span>
                      <span
                        v-else
                        class="sd-ov-muted"
                      >Unknown browser</span>

                      <span class="sd-ov-inline">
                        <Smartphone
                          v-if="isMobileOs"
                          class="size-3.5"
                        />
                        <Monitor
                          v-else
                          class="size-3.5"
                        />
                        <template v-if="env?.os?.name">
                          <span>{{ env.os.name }}</span>
                          <span
                            v-if="env.os.version"
                            class="sd-ov-muted"
                          >{{ env.os.version }}</span>
                        </template>
                        <span
                          v-else
                          class="sd-ov-muted"
                        >Unknown OS</span>
                      </span>

                      <span
                        v-if="inferredDeviceClass"
                        class="sd-ov-muted"
                      >Inferred: {{ deviceClassLabel(inferredDeviceClass) }}</span>

                      <span
                        v-if="env?.language"
                        class="sd-ov-muted"
                      >{{ env.language }}</span>

                      <span
                        v-if="env?.webdriver"
                        class="sd-screen-pill is-err"
                      >
                        <ShieldAlert class="size-3" />
                        <span>Webdriver detected</span>
                      </span>
                    </div>
                  </div>
                </div>

                <!-- Geographic Location -->
                <div class="sd-ov-row">
                  <MapPin class="sd-ov-icon" />
                  <div
                    v-if="env?.geolocation"
                    class="sd-ov-body"
                  >
                    <div class="sd-ov-inline">
                      <span class="sd-ov-strong">
                        {{ env.geolocation.country }}
                        <span
                          v-if="env.geolocation.countryCode"
                          class="sd-ov-muted"
                        >({{ env.geolocation.countryCode }})</span>
                      </span>
                      <span class="sd-geo-src">{{ env.geolocation.source === 'ip' ? 'IP geolocation' : 'Timezone estimate' }}</span>
                    </div>
                    <div v-if="env.geolocation.city">
                      {{ env.geolocation.city }}<span v-if="env.geolocation.regionName">, {{ env.geolocation.regionName }}</span>
                    </div>
                    <div
                      v-if="Number.isFinite(env.geolocation.lat) && Number.isFinite(env.geolocation.lon)"
                      class="sd-ov-muted sd-mono"
                    >
                      {{ env.geolocation.lat.toFixed(4) }}, {{ env.geolocation.lon.toFixed(4) }}
                    </div>
                    <div
                      v-if="env.geolocation.timezone"
                      class="sd-ov-muted"
                    >
                      {{ env.geolocation.timezone }}
                    </div>
                    <div
                      v-if="env.geolocation.isp"
                      class="sd-ov-muted"
                    >
                      {{ env.geolocation.isp }}
                    </div>
                    <div
                      v-if="env.geolocation.org && env.geolocation.org !== env.geolocation.isp"
                      class="sd-ov-muted"
                    >
                      {{ env.geolocation.org }}
                    </div>
                  </div>
                  <div
                    v-else
                    class="sd-ov-body sd-ov-muted"
                  >
                    Location: Not available
                  </div>
                </div>

                <!-- Timestamps, Duration & Timezone -->
                <div class="sd-ov-row">
                  <Clock class="sd-ov-icon" />
                  <div class="sd-ov-body">
                    <div v-if="startTimeValue">
                      Start: {{ formatDateInTimezone(startTimeValue, userTimezone) }}
                      <span
                        v-if="userTimezone"
                        class="sd-ov-muted"
                      >{{ userTimezone }}</span>
                    </div>
                    <div
                      v-else
                      class="sd-ov-muted"
                    >
                      Start: Not available
                    </div>

                    <div v-if="endTimeValue">
                      End: {{ formatDateInTimezone(endTimeValue, userTimezone) }}
                      <span
                        v-if="userTimezone"
                        class="sd-ov-muted"
                      >{{ userTimezone }}</span>
                    </div>
                    <div
                      v-else
                      class="sd-ov-muted"
                    >
                      End: Not available
                    </div>

                    <div
                      v-if="durationMs !== null"
                      class="sd-ov-strong"
                    >
                      Duration: {{ formatDuration(durationMs) }}
                    </div>

                    <div
                      v-if="userTimezone"
                      class="sd-ov-muted"
                    >
                      Timezone: {{ userTimezone }}<span v-if="utcOffsetLabel"> ({{ utcOffsetLabel }})</span>
                    </div>

                    <div class="sd-ov-muted">
                      Created: {{ formatDate(record.createdAt) }} · Updated: {{ formatDate(record.updatedAt) }}
                    </div>
                  </div>
                </div>

                <!-- Browser Events MiniBarChart -->
                <div
                  v-if="browserEventCounts.length > 0"
                  class="sd-ov-row"
                >
                  <MousePointerClick class="sd-ov-icon" />
                  <div class="sd-ov-body">
                    <div class="sd-ov-subhead">
                      Browser Events
                    </div>
                    <MiniBarChart
                      :data="browserEventCounts"
                      orientation="horizontal"
                    />
                  </div>
                </div>
              </div>

              <!-- Auto-detected tabbed Surveys panel (built-in, modified, and custom surveys) -->
              <div
                v-if="participantSurveys.length > 0"
                class="sd-card sd-surveys-card"
              >
                <div class="sd-card-title">
                  <ClipboardList class="size-3.5 shrink-0" />
                  Surveys ({{ participantSurveys.length }})
                </div>

                <div
                  class="sd-survey-tabs"
                  role="tablist"
                  aria-label="Participant surveys"
                >
                  <button
                    v-for="s in participantSurveys"
                    :key="s.key"
                    type="button"
                    role="tab"
                    class="sd-survey-tab"
                    :class="{ active: activeSurvey?.key === s.key }"
                    :aria-selected="activeSurvey?.key === s.key"
                    @click="activeSurveyKey = s.key"
                  >
                    <Laptop
                      v-if="s.schema === SURVEY_SCHEMA_IDS.DEVICE"
                      class="size-3"
                    />
                    <MessageSquare
                      v-else-if="s.schema === SURVEY_SCHEMA_IDS.FEEDBACK"
                      class="size-3"
                    />
                    <ClipboardList
                      v-else
                      class="size-3"
                    />
                    <span>{{ s.shortTitle }}</span>
                  </button>
                </div>

                <div
                  v-if="activeSurvey"
                  class="sd-survey-pane"
                >
                  <div class="sd-survey-head">
                    <span class="sd-ov-strong">{{ activeSurvey.title }}</span>
                    <span class="sd-survey-route sd-mono">{{ activeSurvey.pageName }}</span>
                    <span
                      class="sd-origin-pill"
                      :class="`is-${activeSurvey.origin}`"
                      :title="activeSurvey.originDetail || (activeSurvey.origin === 'builtin' ? 'Standard SMILE built-in survey schema' : 'Custom researcher survey')"
                    >{{ activeSurvey.origin === 'builtin' ? 'Built-in' : activeSurvey.origin === 'modified' ? 'Modified' : 'Custom' }}</span>
                    <template v-if="activeSurvey.schema === SURVEY_SCHEMA_IDS.DEVICE">
                      <span
                        v-if="reportedAi"
                        class="sd-screen-pill is-err"
                      >
                        <Sparkles class="size-2.5" />
                        <span>AI use</span>
                      </span>
                      <span
                        v-if="reportedTools"
                        class="sd-screen-pill is-warn"
                      >
                        <Sparkles class="size-2.5" />
                        <span>Tool use</span>
                      </span>
                      <span
                        v-if="reportedAssistiveTech"
                        class="sd-screen-pill is-info"
                      >
                        <Accessibility class="size-2.5" />
                        <span>Assistive tech</span>
                      </span>
                    </template>
                  </div>

                  <p
                    v-if="activeSurvey.origin === 'modified' && activeSurvey.originDetail"
                    class="sd-help"
                  >
                    {{ activeSurvey.originDetail }}
                  </p>

                  <div
                    v-for="vis in activeSurvey.visits"
                    :key="vis.key"
                    class="sd-survey-visit"
                  >
                    <div
                      v-if="activeSurvey.visits.length > 1"
                      class="sd-survey-visit-label sd-mono"
                    >
                      {{ vis.key }}
                    </div>
                    <div class="sd-ov-kv-grid">
                      <template
                        v-for="field in vis.fields"
                        :key="field.key"
                      >
                        <span class="sd-ov-kv-label">{{ field.label }}:</span>
                        <span
                          class="sd-ov-kv-val"
                          :class="{ 'is-wrap': field.isLong }"
                        >{{ field.value }}</span>
                      </template>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Interaction signals summary (#40) -->
              <div
                v-if="interactionSummary || telemetryFlags.length > 0"
                class="sd-card"
              >
                <div class="sd-card-head">
                  <span class="sd-card-title">
                    <Activity class="size-3.5 shrink-0" />
                    Interaction Signals
                  </span>
                  <button
                    type="button"
                    class="sd-btn-ghost"
                    @click="activeTab = 'telemetry'"
                  >
                    Inspect kinematics
                  </button>
                </div>
                <ul
                  v-if="telemetryFlags.length > 0"
                  class="sd-flag-summary-list"
                >
                  <li
                    v-for="flag in telemetryFlags"
                    :key="flag.code"
                    class="sd-flag-summary-item"
                  >
                    <div class="sd-flag-summary-head">
                      <span
                        class="sd-status-pill"
                        :class="flag.severity === 'high' ? 'is-error' : 'is-withdrawn'"
                      >{{ flag.shortLabel }}</span>
                      <span
                        v-if="flag.detail"
                        class="sd-mono sd-flag-summary-detail"
                      >{{ flag.detail }}</span>
                    </div>
                    <p
                      v-if="flag.description"
                      class="sd-help"
                    >
                      {{ flag.description }}
                    </p>
                  </li>
                </ul>
                <div
                  v-if="interactionSummary"
                  class="sd-chip-row"
                >
                  <span class="sd-chip"><span class="sd-label">Moves:</span> <span class="sd-mono">{{ interactionSummary.moveCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Clicks:</span> <span class="sd-mono">{{ interactionSummary.clickCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Center clicks:</span> <span class="sd-mono">{{ interactionSummary.centerClickCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Keys:</span> <span class="sd-mono">{{ interactionSummary.keyCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Pastes:</span> <span class="sd-mono">{{ interactionSummary.pasteCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Copies:</span> <span class="sd-mono">{{ interactionSummary.copyCount ?? 0 }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Blurs:</span> <span class="sd-mono">{{ interactionSummary.blurCount }}</span></span>
                  <span class="sd-chip"><span class="sd-label">Hidden:</span> <span class="sd-mono">{{ formatDuration(interactionSummary.hiddenMs) }}</span></span>
                  <span
                    v-if="interactionSummary.untrustedCount > 0"
                    class="sd-chip"
                  ><span class="sd-label">Untrusted:</span> <span class="sd-mono">{{ interactionSummary.untrustedCount }}</span></span>
                </div>
              </div>

              <!-- On-demand Private Data -->
              <div class="sd-card">
                <div class="sd-card-head">
                  <span class="sd-card-title">
                    <Lock class="size-3.5 shrink-0" />
                    Private Data
                  </span>
                  <button
                    type="button"
                    class="sd-btn-ghost"
                    @click="togglePrivateData"
                  >
                    {{ privateOpen ? 'Hide' : 'Load private data' }}
                  </button>
                </div>
                <p
                  v-if="!privateOpen"
                  class="sd-help"
                >
                  {{ record.hasPrivateData ? 'Contains recruitment info, withdraw form, or browser fingerprint (excluded from default exports).' : 'No private_data row stored for this participant.' }}
                </p>
                <template v-else>
                  <p
                    v-if="privateLoading"
                    class="sd-help"
                  >
                    Loading private data…
                  </p>
                  <p
                    v-else-if="privateError"
                    class="sd-help is-error"
                  >
                    {{ privateError }}
                  </p>
                  <p
                    v-else-if="!privateData"
                    class="sd-help"
                  >
                    No private data recorded.
                  </p>
                  <pre
                    v-else
                    class="sd-json-inline"
                  >{{ JSON.stringify(privateData, null, 2) }}</pre>
                </template>
              </div>
            </div>

            <!-- Route Order -->
            <div class="sd-card sd-summary-side">
              <div class="sd-card-title">
                <Workflow class="size-3.5 shrink-0" />
                Route Order
              </div>
              <RouteOrder :route-order="dataObj?.routeOrder" />
            </div>
          </div>
        </div>

        <!-- Data / Trials tab -->
        <div
          v-else-if="activeTab === 'data'"
          class="sd-insp-panel"
        >
          <p
            v-if="pageDataEntries.length === 0"
            class="sd-help"
          >
            No <code>pageData_*</code> entries recorded for this participant.
          </p>
          <template v-else>
            <div class="sd-page-pills">
              <button
                v-for="p in pageDataEntries"
                :key="p.name"
                type="button"
                class="sd-page-pill"
                :class="{ active: activePageObj?.name === p.name }"
                @click="selectedPage = p.name"
              >
                <span>{{ p.name }}</span>
                <span class="sd-pill-count">{{ p.totalRows }}</span>
              </button>
            </div>

            <div
              v-if="activePageObj"
              class="sd-visits"
            >
              <div
                v-for="visit in activePageObj.visits"
                :key="visit.key"
                class="sd-card"
              >
                <div class="sd-card-title">
                  <Table2 class="size-3.5 shrink-0" />
                  {{ activePageObj.name }} · {{ visit.key }} ({{ visit.rows.length }})
                </div>
                <p
                  v-if="visit.rows.length === 0"
                  class="sd-help"
                >
                  Empty visit.
                </p>
                <div
                  v-else-if="extractQuizRows(visit.rows)"
                  class="sd-table-scroll"
                >
                  <table class="sd-data-table sd-kv-table">
                    <thead>
                      <tr>
                        <th>Page</th>
                        <th>Question</th>
                        <th>Answer</th>
                        <th>Expected</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="(q, qIdx) in extractQuizRows(visit.rows)"
                        :key="qIdx"
                      >
                        <td class="sd-mono sd-kv-key">
                          {{ q.page || `#${q.attempt}` }}
                        </td>
                        <td class="sd-kv-wrap">
                          {{ q.question }}
                        </td>
                        <td class="sd-mono sd-kv-wrap">
                          {{ q.answer }}
                        </td>
                        <td class="sd-mono sd-kv-wrap">
                          {{ q.correct }}
                        </td>
                        <td>
                          <span
                            class="sd-status-pill"
                            :class="q.isCorrect ? 'is-done' : 'is-error'"
                          >{{ q.isCorrect ? 'Correct' : 'Wrong' }}</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div
                  v-else-if="singleFormEntries(visit.rows)"
                  class="sd-table-scroll"
                >
                  <table class="sd-data-table sd-kv-table">
                    <thead>
                      <tr>
                        <th>Field</th>
                        <th>Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="item in singleFormEntries(visit.rows)"
                        :key="item.key"
                      >
                        <td class="sd-mono sd-kv-key">
                          {{ item.key }}
                        </td>
                        <td class="sd-kv-wrap">
                          <pre
                            v-if="item.isNested"
                            class="sd-kv-pre"
                          >{{ JSON.stringify(item.value, null, 2) }}</pre>
                          <span
                            v-else
                            class="sd-mono"
                          >{{ formatCell(item.value) }}</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div
                  v-else-if="tableColumns(visit.rows)"
                  class="sd-table-scroll"
                >
                  <table class="sd-data-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th
                          v-for="col in tableColumns(visit.rows)"
                          :key="col"
                        >
                          {{ col }}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr
                        v-for="(row, rIdx) in visit.rows"
                        :key="rIdx"
                      >
                        <td class="sd-mono">
                          {{ rIdx + 1 }}
                        </td>
                        <td
                          v-for="col in tableColumns(visit.rows)"
                          :key="col"
                          class="sd-mono"
                        >
                          {{ formatCell(row[col]) }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <pre
                  v-else
                  class="sd-json-inline"
                >{{ JSON.stringify(visit.rows, null, 2) }}</pre>
              </div>
            </div>
          </template>
        </div>

        <!-- Console Logs tab (#39) -->
        <div
          v-else-if="activeTab === 'logs'"
          class="sd-insp-panel sd-insp-logs"
        >
          <div
            v-if="record.lastError || warnings.length > 0"
            class="sd-card"
          >
            <div class="sd-card-title">
              <AlertTriangle class="size-3.5 shrink-0" />
              Recorded Save &amp; Data Issues
            </div>
            <p
              v-if="record.lastError"
              class="sd-mono sd-text-err"
            >
              {{ record.lastError }}
            </p>
            <ul
              v-if="warnings.length > 0"
              class="sd-warn-list"
            >
              <li
                v-for="(w, i) in warnings"
                :key="i"
                class="sd-mono"
              >
                {{ w.path ? `${w.path}: ` : '' }}{{ w.issue || JSON.stringify(w) }}
              </li>
            </ul>
          </div>

          <div class="sd-card">
            <div class="sd-card-head">
              <span class="sd-card-title">
                <Terminal class="size-3.5 shrink-0" />
                Client Console Logs
                <span
                  v-if="consoleLogs"
                  class="sd-label"
                >({{ filteredLogEntries.length }} / {{ consoleLogs.entries.length }})</span>
              </span>
              <div class="sd-log-actions">
                <button
                  type="button"
                  class="sd-btn-ghost sd-agent-fixed"
                  title="Copy a debugging prompt with subject context and all visible console logs matching the current filter"
                  @click="copyLogsForAgent"
                >
                  <Check
                    v-if="copiedLogKey === 'all'"
                    class="size-3"
                  />
                  <Copy
                    v-else
                    class="size-3"
                  />
                  <span>{{ copiedLogKey === 'all' ? 'Copied' : 'Copy for my agent' }}</span>
                </button>
                <button
                  type="button"
                  class="sd-btn-ghost"
                  :disabled="logsLoading"
                  title="Reload console logs"
                  @click="loadParticipantLogs"
                >
                  <RefreshCw
                    class="size-3"
                    :class="{ 'animate-spin': logsLoading }"
                  />
                </button>
              </div>
            </div>

            <div class="sd-log-controls">
              <input
                v-model="logSearch"
                type="text"
                placeholder="Filter logs…"
                class="sd-log-input"
              >
              <select
                v-model="logLevelFilter"
                aria-label="Filter console log level"
                class="sd-log-select"
              >
                <option value="all">
                  All levels
                </option>
                <option value="warn_error">
                  Warnings &amp; errors
                </option>
                <option value="errors">
                  Errors &amp; exceptions
                </option>
                <option value="warn">
                  Warnings
                </option>
                <option value="log">
                  Logs
                </option>
              </select>
              <select
                v-model="logSort"
                aria-label="Sort console logs"
                class="sd-log-select"
              >
                <option value="severity">
                  Errors &amp; warnings first
                </option>
                <option value="time">
                  Chronological
                </option>
              </select>
            </div>

            <p
              v-if="logsError"
              class="sd-help is-error"
            >
              {{ logsError }}
            </p>
            <p
              v-else-if="logsLoading && !consoleLogs"
              class="sd-help"
            >
              Loading console logs…
            </p>
            <p
              v-else-if="(consoleLogs?.entries?.length ?? 0) === 0"
              class="sd-help"
            >
              No console logs captured for this participant yet. Console output and uncaught exceptions appear here automatically.
            </p>
            <p
              v-else-if="filteredLogEntries.length === 0"
              class="sd-help"
            >
              No log entries match the current filter.
            </p>
            <div
              v-else
              class="sd-log-entries"
            >
              <div
                v-for="(entry, i) in filteredLogEntries"
                :key="`${entry.sessionId}-${entry.seq}-${i}`"
                class="sd-log-item"
                :class="`is-${entry.type}`"
              >
                <button
                  v-if="isLongLogMessage(entry.message)"
                  type="button"
                  class="sd-tel-icon-btn sd-log-expand"
                  :aria-label="isLogExpanded(`${entry.sessionId}-${entry.seq}-${i}`) ? 'Collapse log message' : 'Expand log message'"
                  @click="toggleLogExpanded(`${entry.sessionId}-${entry.seq}-${i}`)"
                >
                  <ChevronDown
                    v-if="isLogExpanded(`${entry.sessionId}-${entry.seq}-${i}`)"
                    class="size-3"
                  />
                  <ChevronRight
                    v-else
                    class="size-3"
                  />
                </button>
                <span class="sd-log-time">{{ formatLogRelTime(entry.time) }}</span>
                <span class="sd-log-level">{{ entry.type }}</span>
                <span
                  v-if="entry.route"
                  class="sd-log-route"
                >{{ entry.route }}</span>
                <span
                  class="sd-log-msg"
                  :class="{ 'is-collapsed': isLogCollapsed(`${entry.sessionId}-${entry.seq}-${i}`, entry.message) }"
                >{{ isLogCollapsed(`${entry.sessionId}-${entry.seq}-${i}`, entry.message) ? logPreview(entry.message) : entry.message }}</span>
                <button
                  type="button"
                  class="sd-tel-icon-btn sd-log-copy"
                  title="Copy this log entry for my agent"
                  aria-label="Copy this log entry for my agent"
                  @click="copySingleLogForAgent(entry, `${entry.sessionId}-${entry.seq}-${i}`)"
                >
                  <Check
                    v-if="copiedLogKey === `${entry.sessionId}-${entry.seq}-${i}`"
                    class="size-3"
                  />
                  <Copy
                    v-else
                    class="size-3"
                  />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Telemetry & Human-Detection Signals tab (#40) -->
        <div
          v-else-if="activeTab === 'telemetry'"
          class="sd-insp-panel sd-insp-bounded"
        >
          <ParticipantActivityPanel
            :project-id="projectId"
            :participant-id="record.id"
            :started-at="record.startedAt"
            :browser-events="browserEvents"
          />
        </div>

        <!-- Session Playback tab (#40) -->
        <div
          v-else-if="activeTab === 'playback'"
          class="sd-insp-panel sd-insp-bounded"
        >
          <ParticipantPlaybackPanel
            :project-id="projectId"
            :participant-id="record.id"
            :route-order="dataObj?.routeOrder || []"
            :console-entries="consoleLogs?.entries || []"
          />
        </div>

        <!-- Raw JSON tab -->
        <div
          v-else
          class="sd-insp-json"
        >
          <div class="sd-controlbar sd-json-bar">
            <span class="sd-card-title">
              <FileJson class="size-3.5 shrink-0" />
              Raw JSON
            </span>
            <div class="sd-seg">
              <button
                type="button"
                class="sd-seg-btn"
                :class="{ active: jsonTarget === 'data' }"
                @click="jsonTarget = 'data'"
              >
                data
              </button>
              <button
                type="button"
                class="sd-seg-btn"
                :class="{ active: jsonTarget === 'resume' }"
                @click="jsonTarget = 'resume'"
              >
                resume
              </button>
            </div>
            <button
              type="button"
              class="sd-btn-ghost"
              @click="copyText(prettyJson)"
            >
              <Copy class="size-3.5" />
              <span>Copy JSON</span>
            </button>
          </div>
          <pre class="sd-json-view">{{ prettyJson }}</pre>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.sd-inspector {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--sd-bg);
}

.sd-empty {
  padding: 0.9rem;
  font-size: var(--sd-font-sm);
  color: var(--sd-text-muted);
}

.sd-empty.is-error,
.is-error {
  color: var(--sd-error);
}

.sd-insp-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
  flex: 0 0 auto;
  flex-wrap: wrap;
}

.sd-insp-head-left {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
  flex: 1 1 auto;
}

.sd-insp-id-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.sd-insp-badge-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.sd-recruit-pill {
  font-size: 10px;
  font-weight: 500;
  text-transform: capitalize;
  padding: 0.08rem 0.4rem;
  border-radius: 4px;
  border: 1px solid var(--sd-line);
  background: var(--sd-panel-2);
  color: var(--sd-text);
}

.sd-screen-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.22rem;
  font-size: 10px;
  font-weight: 500;
  padding: 0.08rem 0.4rem;
  border-radius: 4px;
  border: 1px solid var(--sd-line);
}

.sd-screen-pill.is-neutral {
  background: var(--sd-panel-2);
  color: var(--sd-text);
}

.sd-screen-pill.is-info {
  background: var(--sd-info-bg);
  color: var(--sd-info);
  border-color: var(--sd-info-line, var(--sd-line));
}

.sd-screen-pill.is-warn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
  border-color: var(--sd-warn-line, var(--sd-line));
}

.sd-screen-pill.is-err {
  background: var(--sd-error-bg);
  color: var(--sd-error);
  border-color: var(--sd-error-line, var(--sd-line));
}

.sd-screen-pill.is-clickable {
  cursor: pointer;
}

.sd-screen-pill.is-clickable:hover {
  text-decoration: underline;
}

.sd-insp-id {
  font-size: 0.95rem;
  line-height: 1.3;
  font-weight: 600;
  color: var(--sd-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-icon-sm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.2rem;
  border-radius: var(--sd-radius);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-icon-sm:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-status-pill {
  font-size: 10px;
  padding: 0.08rem 0.4rem;
  border-radius: 4px;
  font-weight: 500;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
}

.sd-status-pill.is-done {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-status-pill.is-in_progress {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-status-pill.is-withdrawn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-status-pill.is-error {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-insp-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.sd-btn-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  height: var(--sd-control-h);
  padding: 0 0.5rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-btn-ghost:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-btn-ghost.is-danger:hover {
  color: var(--sd-error);
  border-color: var(--sd-error-line);
}

.sd-btn-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  height: var(--sd-control-h);
  padding: 0 0.55rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-error-line);
  background: var(--sd-error-bg);
  color: var(--sd-error);
  font-weight: 500;
  cursor: pointer;
}

.sd-insp-tabs {
  flex: 0 0 auto;
  overflow-x: auto;
}

.sd-insp-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
}

.sd-insp-panel {
  padding: 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
  max-width: 100%;
}

/* Summary: the route order can be long, so it has its own narrow column at
   the right and the other cards stay in view at the left. In a narrow
   inspector it goes below them. */
.sd-insp-summary {
  container-type: inline-size;
  width: 100%;
  max-width: 960px;
}

.sd-insp-logs {
  width: 100%;
  max-width: 860px;
}

.sd-insp-bounded {
  width: 100%;
  max-width: 960px;
}

.sd-summary-cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 0.75rem;
  min-width: 0;
}

.sd-summary-main {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

@container (min-width: 420px) {
  .sd-summary-cols {
    grid-template-columns: minmax(0, 1fr) clamp(150px, 30cqi, 230px);
  }
}

.sd-ov-sheet {
  display: flex;
  flex-direction: column;
  background: var(--sd-panel);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  padding: 0.65rem 0.75rem;
  font-size: var(--sd-font-xs);
  color: var(--sd-text);
  min-width: 0;
}

.sd-ov-sheet-title {
  padding-bottom: 0.45rem;
  border-bottom: 1px solid var(--sd-line);
  margin-bottom: 0.15rem;
}

.sd-ov-subhead {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--sd-text-muted);
  margin-bottom: 0.1rem;
}

.sd-ov-row {
  display: flex;
  align-items: flex-start;
  gap: 0.55rem;
  padding: 0.5rem 0;
  min-width: 0;
}

.sd-ov-row:last-child {
  padding-bottom: 0.1rem;
}

.sd-ov-row + .sd-ov-row {
  border-top: 1px solid var(--sd-line);
}

.sd-ov-icon {
  width: 0.95rem;
  height: 0.95rem;
  flex-shrink: 0;
  margin-top: 0.1rem;
  color: var(--sd-text-muted);
}

.sd-ov-body {
  display: flex;
  flex-direction: column;
  gap: 0.22rem;
  flex: 1 1 auto;
  min-width: 0;
}

.sd-ov-inline {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.sd-ov-env-line {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.sd-ov-muted {
  color: var(--sd-text-muted);
}

.sd-ov-strong {
  font-weight: 500;
  color: var(--sd-text);
}

.sd-ov-warn {
  color: var(--sd-warn);
  font-weight: 500;
}

.sd-geo-src {
  font-size: 10px;
  padding: 0.05rem 0.35rem;
  border-radius: var(--sd-radius);
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
}

.sd-icon-xs {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.12rem;
  border-radius: var(--sd-radius);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-icon-xs:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-match-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
  padding: 0.05rem 0.38rem;
  font-size: 10px;
  font-weight: 500;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel-2);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-match-pill.is-static {
  cursor: default;
  color: var(--sd-text-muted);
}

.sd-match-pill:not(.is-static):hover {
  background: var(--sd-hover);
}

.sd-match-list {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.3rem 0.4rem;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  max-height: 9rem;
  overflow-y: auto;
}

.sd-match-item {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 11px;
  color: var(--sd-text-muted);
  text-align: left;
  padding: 0.12rem 0.25rem;
  border-radius: var(--sd-radius);
}

.sd-match-item.is-link {
  cursor: pointer;
  color: var(--sd-text);
}

.sd-match-item.is-link:hover {
  background: var(--sd-hover);
}

.sd-ok-icon {
  color: var(--sd-ok);
  flex-shrink: 0;
}

.sd-ov-chips {
  margin-top: 0.15rem;
}

.sd-ov-linked {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin-top: 0.15rem;
}

.sd-ov-kv-grid {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0.2rem 0.75rem;
  align-items: baseline;
}

.sd-ov-kv-label {
  color: var(--sd-text-muted);
  white-space: nowrap;
}

.sd-ov-kv-val {
  color: var(--sd-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-ov-kv-val.is-wrap {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.sd-surveys-card {
  gap: 0.5rem;
}

.sd-survey-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.45rem;
}

.sd-survey-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.2rem 0.5rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-survey-tab:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-survey-tab.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
  font-weight: 500;
}

.sd-survey-pane {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  font-size: var(--sd-font-xs);
}

.sd-survey-head {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.sd-survey-route {
  font-size: 10px;
  padding: 0.05rem 0.35rem;
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  border: 1px solid var(--sd-line);
  color: var(--sd-text-muted);
}

.sd-origin-pill {
  font-size: 10px;
  font-weight: 500;
  padding: 0.05rem 0.4rem;
  border-radius: var(--sd-radius);
}

.sd-origin-pill.is-builtin {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-origin-pill.is-modified {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-origin-pill.is-custom {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-survey-visit {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.sd-survey-visit + .sd-survey-visit {
  border-top: 1px solid var(--sd-line);
  padding-top: 0.4rem;
}

.sd-survey-visit-label {
  font-size: 10px;
  color: var(--sd-text-muted);
}

.sd-callout {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  font-size: var(--sd-font-xs);
}

.sd-callout.is-error {
  border-color: var(--sd-error-line);
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-callout.is-warn {
  border-color: var(--sd-warn);
  background: var(--sd-warn-bg);
  color: var(--sd-text);
}

.sd-callout-title {
  font-weight: 600;
  margin-bottom: 0.15rem;
}

.sd-warn-list {
  margin: 0.25rem 0 0;
  padding-left: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

/* Record and Conditions side by side; one above the other when there is no room */
.sd-summary-pair {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 0.75rem;
  min-width: 0;
}

/* Record is as wide as its table; Conditions takes the rest */
.sd-summary-pair > .sd-card {
  flex: 1 1 auto;
}

.sd-summary-pair > .sd-card + .sd-card {
  flex: 1 1 150px;
}

/* The record's facts: a table, one row per field */
.sd-meta-grid {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: baseline;
  gap: 0.2rem 1rem;
}

.sd-meta-item {
  display: contents;
}

.sd-meta-val {
  font-size: var(--sd-font-sm);
  color: var(--sd-text);
  overflow-wrap: anywhere;
}

.sd-card {
  padding: 0.7rem 0.8rem;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  min-width: 0;
  max-width: 100%;
}

.sd-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
  min-width: 0;
}

.sd-log-actions {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex: 0 0 auto;
}

.sd-card-title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: var(--sd-font-xs);
  font-weight: 600;
  color: var(--sd-text);
}

.sd-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.sd-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.15rem 0.45rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
}

.sd-link-chip {
  padding: 0.15rem 0.5rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-link);
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  cursor: pointer;
}

.sd-link-chip:hover {
  background: var(--sd-hover);
}

.sd-page-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.sd-page-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: var(--sd-control-h);
  padding: 0 0.55rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  cursor: pointer;
}

.sd-page-pill:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-page-pill.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
}

.sd-pill-count {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 10px;
  opacity: 0.85;
}

.sd-visits {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  min-width: 0;
  max-width: 100%;
}

.sd-table-scroll {
  overflow-x: auto;
  min-width: 0;
  max-width: 100%;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
}

.sd-mt {
  margin-top: 0.35rem;
}

.sd-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--sd-font-xs);
}

.sd-data-table th,
.sd-data-table td {
  padding: 0.35rem 0.55rem;
  text-align: left;
  border-bottom: 1px solid var(--sd-line);
  white-space: nowrap;
}

.sd-kv-table th,
.sd-kv-table td {
  vertical-align: top;
}

.sd-kv-key {
  color: var(--sd-text-muted);
  white-space: nowrap;
  width: 1%;
}

.sd-kv-wrap {
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.sd-kv-pre {
  margin: 0;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  white-space: pre-wrap;
  word-break: break-word;
}

.sd-data-table th {
  background: var(--sd-chrome);
  color: var(--sd-text-muted);
  font-weight: 600;
}

.sd-text-err {
  color: var(--sd-error);
}

.sd-placeholder-box {
  padding: 0.85rem;
  border: 1px dashed var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sd-insp-json {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.sd-json-bar {
  justify-content: space-between;
}

.sd-json-inline,
.sd-json-view {
  margin: 0;
  padding: 0.6rem 0.75rem;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--sd-text);
  background: var(--sd-bg);
}

.sd-json-inline {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  max-height: 320px;
  overflow: auto;
}

.sd-log-controls {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.sd-log-input,
.sd-log-select {
  height: var(--sd-control-h);
  padding: 0 0.4rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text);
}

.sd-log-input {
  width: 130px;
}

.sd-log-entries {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  max-height: 420px;
  overflow-y: auto;
  overflow-x: hidden;
  min-width: 0;
  width: 100%;
}

.sd-log-item {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  padding: 0.3rem 0.5rem;
  border-bottom: 1px solid var(--sd-line);
  border-left: 2px solid transparent;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  line-height: 1.4;
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}

.sd-log-item:last-child {
  border-bottom: none;
}

.sd-log-item.is-error,
.sd-log-item.is-exception {
  background: var(--sd-log-error-bg);
  border-left-color: var(--sd-log-error);
}

.sd-log-item.is-warn {
  background: var(--sd-log-warn-bg);
  border-left-color: var(--sd-log-warn);
}

.sd-log-time {
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-log-level {
  text-transform: uppercase;
  font-size: 9.5px;
  font-weight: 600;
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-log-item.is-error .sd-log-level,
.sd-log-item.is-exception .sd-log-level {
  color: var(--sd-log-error);
}

.sd-log-item.is-warn .sd-log-level {
  color: var(--sd-log-warn);
}

.sd-log-route {
  font-size: 10px;
  padding: 0 0.3rem;
  border-radius: 3px;
  background: var(--sd-panel);
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-log-msg {
  color: var(--sd-text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  flex: 1 1 0;
  min-width: 0;
}

.sd-log-msg.is-collapsed {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sd-agent-fixed {
  min-width: 8.75rem;
  justify-content: center;
  white-space: nowrap;
}

.sd-flag-summary-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.sd-flag-summary-item {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.35rem 0.5rem;
  border-radius: var(--sd-radius);
  background: var(--sd-warn-bg);
  border: 1px solid var(--sd-warn-line);
}

.sd-flag-summary-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.sd-flag-summary-detail {
  font-size: var(--sd-font-xs);
  color: var(--sd-text);
}

.sd-tab-pill {
  font-size: 10px;
  line-height: 1.25;
  padding: 0 0.35rem;
  border-radius: 999px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.sd-tab-pill.is-error {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-tab-pill.is-warn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}
</style>
