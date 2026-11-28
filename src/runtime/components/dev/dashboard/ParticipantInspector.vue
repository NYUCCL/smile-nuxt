<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import {
  AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Lock, Trash2, Terminal, Activity, FileJson, Table2, Info, Link2, RefreshCw,
} from 'lucide-vue-next'
import RouteOrder from './RouteOrder.vue'
import {
  buildAgentDebugPrompt, copyToClipboard, extractQuizRows, formatDate, formatDuration, formatBytes,
  isLongLogMessage, logPreview, participantStatus, singleFormEntries, statusLabel, participantDurationMs,
} from './dashboardFormat.js'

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

const activeTab = ref(props.initialTab || 'summary')
const jsonTarget = ref('data')
const copied = ref(false)
const confirmDelete = ref(false)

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
  privateOpen.value = false
  privateData.value = null
  privateError.value = null
  consoleLogs.value = null
  logsError.value = null
  jsonTarget.value = 'data'
  selectedPage.value = props.initialPage || null
  if (props.initialTab) activeTab.value = props.initialTab
  if (newId && activeTab.value === 'logs') loadParticipantLogs()
})

watch(() => props.initialTab, (tab) => {
  if (tab) activeTab.value = tab
})

watch(() => props.initialPage, (page) => {
  selectedPage.value = page || null
})

watch(activeTab, (tab) => {
  emit('update:tab', tab)
  if (tab === 'logs' && props.record?.id && consoleLogs.value === null && !logsLoading.value) {
    loadParticipantLogs()
  }
})

watch(selectedPage, (page) => {
  emit('update:page', page)
})

onMounted(() => {
  if (props.record?.id && activeTab.value === 'logs' && consoleLogs.value === null && !logsLoading.value) {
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

const browserEventCounts = computed(() => {
  const counts = { blur: 0, focus: 0, resize: 0, other: 0 }
  for (const ev of browserEvents.value) {
    const t = String(ev?.event_type ?? ev?.type ?? '').toLowerCase()
    if (t.includes('blur')) counts.blur += 1
    else if (t.includes('focus')) counts.focus += 1
    else if (t.includes('resize')) counts.resize += 1
    else counts.other += 1
  }
  return counts
})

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
            v-if="status"
            class="sd-status-pill"
            :class="`is-${status}`"
          >{{ statusLabel(status) }}</span>
          <span
            v-if="record.oversize || record.lastError"
            class="sd-status-pill is-error"
          >Save error</span>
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
      <div class="sd-tabs sd-insp-tabs">
        <button
          type="button"
          class="sd-tab"
          :data-state="activeTab === 'summary' ? 'active' : 'inactive'"
          @click="activeTab = 'summary'"
        >
          <Info />
          <span>Summary</span>
        </button>
        <button
          type="button"
          class="sd-tab"
          :data-state="activeTab === 'data' ? 'active' : 'inactive'"
          @click="activeTab = 'data'"
        >
          <Table2 />
          <span>Data ({{ pageDataEntries.length }})</span>
        </button>
        <button
          type="button"
          class="sd-tab"
          :data-state="activeTab === 'logs' ? 'active' : 'inactive'"
          @click="activeTab = 'logs'"
        >
          <Terminal />
          <span>Logs</span>
        </button>
        <button
          type="button"
          class="sd-tab"
          :data-state="activeTab === 'activity' ? 'active' : 'inactive'"
          @click="activeTab = 'activity'"
        >
          <Activity />
          <span>Activity &amp; Playback</span>
        </button>
        <button
          type="button"
          class="sd-tab"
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
          class="sd-insp-panel"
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

          <!-- Metadata grid -->
          <div class="sd-meta-grid">
            <div class="sd-meta-item">
              <span class="sd-label">Service</span>
              <span class="sd-meta-val">{{ record.recruitmentService || dataObj?.recruitmentService || '—' }}</span>
            </div>
            <div class="sd-meta-item">
              <span class="sd-label">Duration</span>
              <span class="sd-meta-val">{{ formatDuration(durationMs) }}</span>
            </div>
            <div class="sd-meta-item">
              <span class="sd-label">Saves / Rev</span>
              <span class="sd-meta-val sd-mono">{{ record.saveCount ?? '—' }} / r{{ record.rev ?? 0 }}</span>
            </div>
            <div class="sd-meta-item">
              <span class="sd-label">Record size</span>
              <span class="sd-meta-val sd-mono">{{ formatBytes(record.dataBytes) }}</span>
            </div>
            <div class="sd-meta-item">
              <span class="sd-label">Created</span>
              <span class="sd-meta-val">{{ formatDate(record.createdAt) }}</span>
            </div>
            <div class="sd-meta-item">
              <span class="sd-label">Updated</span>
              <span class="sd-meta-val">{{ formatDate(record.updatedAt) }}</span>
            </div>
          </div>

          <!-- Conditions -->
          <div
            v-if="conditions.length > 0"
            class="sd-card"
          >
            <div class="sd-card-title">
              Conditions
            </div>
            <div class="sd-chip-row">
              <span
                v-for="[k, v] in conditions"
                :key="k"
                class="sd-chip"
              >
                <span class="sd-label">{{ k }}:</span>
                <span class="sd-mono">{{ v }}</span>
              </span>
            </div>
          </div>

          <!-- Linked rows -->
          <div
            v-if="previousIds.length > 0"
            class="sd-card"
          >
            <div class="sd-card-title">
              <Link2 class="size-3.5 inline mr-1" />
              Linked previous rows
            </div>
            <p class="sd-help">
              This participant continued from an earlier row after a token refusal.
            </p>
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

          <!-- Route Order -->
          <div class="sd-card">
            <div class="sd-card-title">
              Route Order
            </div>
            <RouteOrder :route-order="dataObj?.routeOrder" />
          </div>

          <!-- On-demand Private Data -->
          <div class="sd-card">
            <div class="sd-card-head">
              <span class="sd-card-title">
                <Lock class="size-3.5 inline mr-1" />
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
          class="sd-insp-panel"
        >
          <div
            v-if="record.lastError || warnings.length > 0"
            class="sd-card"
          >
            <div class="sd-card-title">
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
                  class="sd-log-expand"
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
                  class="sd-log-copy"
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

        <!-- Activity & Playback tab (#40 slot) -->
        <div
          v-else-if="activeTab === 'activity'"
          class="sd-insp-panel"
        >
          <div class="sd-card">
            <div class="sd-card-title">
              Browser Focus &amp; Resize Events (<code>browserData</code>)
            </div>
            <div class="sd-chip-row">
              <span class="sd-chip"><span class="sd-label">Blur:</span> <span class="sd-mono">{{ browserEventCounts.blur }}</span></span>
              <span class="sd-chip"><span class="sd-label">Focus:</span> <span class="sd-mono">{{ browserEventCounts.focus }}</span></span>
              <span class="sd-chip"><span class="sd-label">Resize:</span> <span class="sd-mono">{{ browserEventCounts.resize }}</span></span>
              <span class="sd-chip"><span class="sd-label">Total:</span> <span class="sd-mono">{{ browserEvents.length }}</span></span>
            </div>
            <div
              v-if="browserEvents.length > 0"
              class="sd-table-scroll sd-mt"
            >
              <table class="sd-data-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Event</th>
                    <th>Route</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(ev, i) in browserEvents.slice(0, 100)"
                    :key="i"
                  >
                    <td class="sd-mono">
                      {{ formatDate(ev.timestamp) }}
                    </td>
                    <td class="sd-mono">
                      {{ ev.event_type || ev.type || '—' }}
                    </td>
                    <td class="sd-mono">
                      {{ ev.route || '—' }}
                    </td>
                    <td class="sd-mono">
                      {{ ev.width ? `${ev.width}×${ev.height}` : '—' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div class="sd-placeholder-box">
            <div class="sd-card-title">
              Interaction Telemetry, Human Detection &amp; Session Playback (Issue #40)
            </div>
            <p class="sd-help">
              High-frequency pointer kinematics, click center-offset metrics, keystroke dwell/IKI,
              paste detection, and per-route session playback (wireframe canvas or opt-in
              <code>rrweb</code> DOM replay) will render here once interaction telemetry is enabled.
            </p>
          </div>
        </div>

        <!-- Raw JSON tab -->
        <div
          v-else
          class="sd-insp-json"
        >
          <div class="sd-controlbar sd-json-bar">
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
          <pre class="json-view">{{ prettyJson }}</pre>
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
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.45rem 0.75rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
  flex: 0 0 auto;
  flex-wrap: wrap;
}

.sd-insp-id-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}

.sd-insp-id {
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
  padding: 0.1rem 0.45rem;
  border-radius: 999px;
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
  gap: 0.3rem;
  padding: 0.2rem 0.5rem;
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
  gap: 0.3rem;
  padding: 0.2rem 0.55rem;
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

.sd-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 0.5rem;
}

.sd-meta-item {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.5rem 0.65rem;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
}

.sd-meta-val {
  font-size: var(--sd-font-sm);
  color: var(--sd-text);
  font-weight: 500;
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
  padding: 0.2rem 0.55rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  cursor: pointer;
}

.sd-page-pill.active {
  background: var(--sd-solid);
  color: var(--sd-solid-fg);
  border-color: var(--sd-solid);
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

.sd-seg {
  display: inline-flex;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
}

.sd-seg-btn {
  padding: 0.15rem 0.55rem;
  font-size: var(--sd-font-xs);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-seg-btn.active {
  background: var(--sd-solid);
  color: var(--sd-solid-fg);
}

.sd-json-inline,
.json-view {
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
  height: 22px;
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

.sd-log-expand,
.sd-log-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.1rem;
  border-radius: 3px;
  color: var(--sd-text-muted);
  cursor: pointer;
  flex: 0 0 auto;
}

.sd-log-expand:hover,
.sd-log-copy:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-agent-fixed {
  min-width: 8.75rem;
  justify-content: center;
  white-space: nowrap;
}
</style>
