<script setup>
/**
 * @fileoverview Console & Telemetry panel for the dev console bar.
 * Displays live captured browser console entries (#39) and telemetry flush
 * status (plus interaction / DOM replay counters for #40) without storing
 * telemetry inside `participants.data`.
 */
import { computed, ref } from 'vue'
import { Check, ChevronDown, ChevronRight, Copy, Trash2 } from 'lucide-vue-next'
import useAPI from '../../../composables/useAPI'
import { buildAgentDebugPrompt, copyToClipboard, isLongLogMessage, logPreview } from '../dashboard/dashboardFormat.js'

const LEVEL_RANK = { exception: 3, error: 2, warn: 1, log: 0 }
const rankOf = type => LEVEL_RANK[type] || 0

const api = useAPI()
const levelFilter = ref('all')
const sortBy = ref('severity')
const searchText = ref('')
const copiedKey = ref(null)
const expandedKeys = ref(new Set())

function isExpanded(key) {
  return expandedKeys.value.has(key)
}

function isCollapsed(key, msg) {
  return isLongLogMessage(msg) && !expandedKeys.value.has(key)
}

function toggleExpanded(key) {
  const next = new Set(expandedKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expandedKeys.value = next
}

const telemetry = computed(() => api.store.browserEphemeral.telemetry)
const heightPx = computed(() => `${api.store.dev.consoleBarHeight - 55}px`)

const filteredEntries = computed(() => {
  const entries = telemetry.value.consoleLogs
  const q = searchText.value.trim().toLowerCase()
  const matched = entries.filter((e) => {
    if (levelFilter.value === 'errors' && e.type !== 'error' && e.type !== 'exception') return false
    if (levelFilter.value === 'warn_error' && e.type !== 'error' && e.type !== 'exception' && e.type !== 'warn') return false
    if (levelFilter.value === 'warn' && e.type !== 'warn') return false
    if (levelFilter.value === 'log' && e.type !== 'log') return false
    if (q && !String(e.message || '').toLowerCase().includes(q) && !String(e.route || '').toLowerCase().includes(q)) return false
    return true
  })
  if (sortBy.value === 'severity') {
    return [...matched].sort((a, b) => rankOf(b.type) - rankOf(a.type) || b.time - a.time)
  }
  return [...matched].sort((a, b) => b.time - a.time)
})

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('en-US', { hour12: false })
}

function clearLocalView() {
  telemetry.value.consoleLogs.splice(0, telemetry.value.consoleLogs.length)
}

function buildLivePrompt(entries, filterSummary) {
  const store = api.store
  const gh = store.config?.github || {}
  const mode = store.config?.mode === 'production' ? 'live' : 'test'
  return buildAgentDebugPrompt({
    project: {
      id: `${gh.owner || 'local'}:${gh.repoName || 'experiment'}:${gh.branch || 'main'}:${mode}`,
      owner: gh.owner,
      repo: gh.repoName,
      branch: gh.branch,
      mode,
    },
    participant: {
      id: store.cookieState?.participantId || null,
      consented: store.cookieState?.consented,
      done: store.cookieState?.done,
      withdrawn: store.cookieState?.withdrawn,
      recruitmentService: store.data?.recruitmentService,
      currentRoute: store.cookieState?.lastRoute,
      syncStatus: store.browserEphemeral?.sync?.status,
      data: store.data,
    },
    entries,
    filterSummary,
  })
}

async function copyPrompt(key, prompt) {
  if (await copyToClipboard(prompt)) {
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 1500)
  }
}

async function copyForAgent() {
  const summary = `level=${levelFilter.value}, sort=${sortBy.value}${searchText.value.trim() ? `, search="${searchText.value.trim()}"` : ''}`
  await copyPrompt('all', buildLivePrompt(filteredEntries.value, summary))
}

async function copySingleForAgent(entry, key) {
  await copyPrompt(key, buildLivePrompt([entry], 'single log entry'))
}
</script>

<template>
  <div class="h-full p-0 m-0 overflow-hidden">
    <div class="sd-controlbar sd-tel-bar">
      <div class="sd-tel-status">
        <span
          class="sd-tel-dot"
          :class="telemetry.consoleActive ? 'is-active' : 'is-off'"
        />
        <span class="sd-tel-stat">
          Console: <strong>{{ telemetry.consoleActive ? 'Capturing' : 'Off' }}</strong>
        </span>
        <span class="sd-tel-chip">
          {{ telemetry.consoleLogs.length }} entries · {{ telemetry.consoleBatchesSent }} {{ telemetry.consoleBatchesSent === 1 ? 'batch' : 'batches' }} saved
        </span>
        <span
          v-if="telemetry.consolePending > 0"
          class="sd-tel-chip is-warn"
        >
          {{ telemetry.consolePending }} pending
        </span>
        <span
          v-if="telemetry.interactionChunksSent > 0 || telemetry.interactionEvents > 0"
          class="sd-tel-chip"
        >
          Interactions: {{ telemetry.interactionEvents }} ({{ telemetry.interactionChunksSent }} chunks)
        </span>
      </div>

      <div class="sd-tel-controls">
        <input
          v-model="searchText"
          type="text"
          placeholder="Filter console…"
          aria-label="Filter telemetry console logs"
          class="sd-tel-input"
        >
        <select
          v-model="levelFilter"
          aria-label="Filter telemetry log level"
          class="sd-tel-select"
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
          v-model="sortBy"
          aria-label="Sort telemetry console logs"
          class="sd-tel-select"
        >
          <option value="severity">
            Errors &amp; warnings first
          </option>
          <option value="newest">
            Newest first
          </option>
        </select>
        <button
          type="button"
          class="sd-tel-clear sd-tel-agent"
          title="Copy a debugging prompt with subject context and all visible console logs matching the current filter"
          @click="copyForAgent"
        >
          <Check
            v-if="copiedKey === 'all'"
            class="size-3"
          />
          <Copy
            v-else
            class="size-3"
          />
          <span>{{ copiedKey === 'all' ? 'Copied' : 'Copy for my agent' }}</span>
        </button>
        <button
          type="button"
          class="sd-tel-clear"
          title="Clear local view (does not delete saved logs)"
          @click="clearLocalView"
        >
          <Trash2 class="size-3" />
          <span>Clear</span>
        </button>
      </div>
    </div>

    <div
      class="sd-tel-scroll"
      :style="{ height: heightPx }"
    >
      <p
        v-if="telemetry.consoleLogs.length === 0"
        class="sd-tel-empty"
      >
        <template v-if="telemetry.consoleActive">
          No browser console logs captured in this tab yet. Console output and uncaught exceptions are saved to the
          <code>console_logs</code> table and appear here as they happen.
        </template>
        <template v-else>
          Console capture is disabled (<code>VITE_CAPTURE_CONSOLE_LOGS=false</code>).
        </template>
      </p>
      <p
        v-else-if="filteredEntries.length === 0"
        class="sd-tel-empty"
      >
        No captured console entries match the current filter.
      </p>
      <ul
        v-else
        class="sd-tel-list"
      >
        <li
          v-for="(entry, idx) in filteredEntries"
          :key="`${entry.time}-${idx}`"
          class="sd-tel-row"
          :class="`is-${entry.type}`"
        >
          <button
            v-if="isLongLogMessage(entry.message)"
            type="button"
            class="sd-tel-icon-btn"
            :aria-label="isExpanded(`${entry.time}-${idx}`) ? 'Collapse log message' : 'Expand log message'"
            @click="toggleExpanded(`${entry.time}-${idx}`)"
          >
            <ChevronDown
              v-if="isExpanded(`${entry.time}-${idx}`)"
              class="size-3"
            />
            <ChevronRight
              v-else
              class="size-3"
            />
          </button>
          <span class="sd-tel-time">{{ formatTime(entry.time) }}</span>
          <span class="sd-tel-level">{{ entry.type }}</span>
          <span
            v-if="entry.route"
            class="sd-tel-route"
          >{{ entry.route }}</span>
          <span
            class="sd-tel-msg"
            :class="{ 'is-collapsed': isCollapsed(`${entry.time}-${idx}`, entry.message) }"
          >{{ isCollapsed(`${entry.time}-${idx}`, entry.message) ? logPreview(entry.message) : entry.message }}</span>
          <button
            type="button"
            class="sd-tel-icon-btn"
            title="Copy this log entry for my agent"
            aria-label="Copy this log entry for my agent"
            @click="copySingleForAgent(entry, `${entry.time}-${idx}`)"
          >
            <Check
              v-if="copiedKey === `${entry.time}-${idx}`"
              class="size-3"
            />
            <Copy
              v-else
              class="size-3"
            />
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.sd-tel-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.sd-tel-status,
.sd-tel-controls {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.sd-tel-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: 0 0 auto;
}

.sd-tel-dot.is-active {
  background: var(--sd-ok);
}

.sd-tel-dot.is-off {
  background: var(--sd-text-muted);
}

.sd-tel-stat {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-tel-stat strong {
  color: var(--sd-text);
  font-weight: 600;
}

.sd-tel-chip {
  font-size: 10.5px;
  padding: 0.05rem 0.4rem;
  border-radius: 999px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
}

.sd-tel-chip.is-warn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-tel-input,
.sd-tel-select,
.sd-tel-clear {
  height: 1.5rem;
  padding: 0 0.45rem;
  font-size: var(--sd-font-xs);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  color: var(--sd-text);
}

.sd-tel-input {
  width: 9rem;
}

.sd-tel-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  white-space: nowrap;
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-tel-agent {
  min-width: 8.75rem;
}

.sd-tel-clear:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-tel-scroll {
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  background: var(--sd-bg);
}

.sd-tel-empty {
  padding: 0.85rem 1rem;
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  margin: 0;
}

.sd-tel-list {
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sd-tel-row {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  padding: 4px 12px 4px 10px;
  border-bottom: 1px solid var(--sd-line);
  border-left: 2px solid transparent;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  line-height: 1.45;
  color: var(--sd-text);
  min-width: 0;
  width: 100%;
  box-sizing: border-box;
}

.sd-tel-row.is-error,
.sd-tel-row.is-exception {
  background: var(--sd-log-error-bg);
  border-left-color: var(--sd-log-error);
}

.sd-tel-row.is-warn {
  background: var(--sd-log-warn-bg);
  border-left-color: var(--sd-log-warn);
}

.sd-tel-time {
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}

.sd-tel-level {
  text-transform: uppercase;
  font-size: 9.5px;
  font-weight: 600;
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-tel-row.is-error .sd-tel-level,
.sd-tel-row.is-exception .sd-tel-level {
  color: var(--sd-log-error);
}

.sd-tel-row.is-warn .sd-tel-level {
  color: var(--sd-log-warn);
}

.sd-tel-route {
  font-size: 10px;
  padding: 0 0.3rem;
  border-radius: 3px;
  background: var(--sd-panel);
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-tel-msg {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  flex: 1 1 0;
  min-width: 0;
}

.sd-tel-msg.is-collapsed {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sd-tel-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.1rem;
  border-radius: 3px;
  color: var(--sd-text-muted);
  cursor: pointer;
  flex: 0 0 auto;
}

.sd-tel-icon-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}
</style>
