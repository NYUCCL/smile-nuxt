<script setup>
import { computed, ref } from 'vue'
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, Terminal } from 'lucide-vue-next'
import { buildAgentDebugPrompt, copyToClipboard, formatDate, isLongLogMessage, logPreview, toMillis } from './dashboardFormat.js'

const LEVEL_RANK = { exception: 3, error: 2, warn: 1, log: 0 }
const rankOf = type => LEVEL_RANK[type] || 0

const props = defineProps({
  project: {
    type: Object,
    default: null,
  },
  dbInfo: {
    type: Object,
    default: null,
  },
  problems: {
    type: Array,
    default: () => [],
  },
  consoleLogs: {
    type: Object,
    default: null,
  },
  loading: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['select-participant'])

const logScope = ref('all')
const logLevel = ref('all')
const logSort = ref('severity')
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

async function copyPrompt(key, prompt) {
  if (await copyToClipboard(prompt)) {
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null
    }, 1500)
  }
}

async function copyForAgent() {
  const prompt = buildAgentDebugPrompt({
    project: props.project,
    dbInfo: props.dbInfo,
    problems: props.problems,
    batches: filteredBatches.value,
    filterSummary: `scope=${logScope.value}, level=${logLevel.value}, sort=${logSort.value}`,
  })
  await copyPrompt('all', prompt)
}

async function copyProblemsForAgent() {
  const prompt = buildAgentDebugPrompt({
    project: props.project,
    dbInfo: props.dbInfo,
    problems: props.problems,
    entries: [],
    filterSummary: 'save failures & warnings',
  })
  await copyPrompt('problems', prompt)
}

async function copyProblemForAgent(item) {
  const key = `problem:${item.id}`
  const prompt = buildAgentDebugPrompt({
    project: props.project,
    dbInfo: props.dbInfo,
    problems: [item],
    entries: [],
    filterSummary: `single save issue (${item.id})`,
  })
  await copyPrompt(key, prompt)
}

async function copyBatchForAgent(batch) {
  const key = `batch:${batch.sessionId}:${batch.seq}`
  const prompt = buildAgentDebugPrompt({
    project: props.project,
    dbInfo: props.dbInfo,
    batches: [batch],
    filterSummary: `batch #${batch.seq}`,
  })
  await copyPrompt(key, prompt)
}

async function copyEntryForAgent(batch, entry, idx) {
  const key = `entry:${batch.sessionId}:${batch.seq}:${idx}`
  const prompt = buildAgentDebugPrompt({
    project: props.project,
    dbInfo: props.dbInfo,
    batches: [{ ...batch, entries: [entry] }],
    filterSummary: 'single log entry',
  })
  await copyPrompt(key, prompt)
}

function matchesLevel(type, filter) {
  if (filter === 'errors') return type === 'error' || type === 'exception'
  if (filter === 'warn_error') return type === 'error' || type === 'exception' || type === 'warn'
  if (filter === 'warn') return type === 'warn'
  return true
}

const filteredBatches = computed(() => {
  const batches = props.consoleLogs?.batches ?? []
  const scoped = logScope.value === 'preconsent' ? batches.filter(b => !b.participantId) : batches

  const out = []
  for (const batch of scoped) {
    const rawEntries = batch.entries || []
    const matching = logLevel.value === 'all'
      ? rawEntries
      : rawEntries.filter(e => matchesLevel(e.type, logLevel.value))
    if (logLevel.value !== 'all' && matching.length === 0) continue

    const entries = logSort.value === 'severity'
      ? [...matching].sort((a, b) => rankOf(b.type) - rankOf(a.type) || a.time - b.time)
      : matching

    const maxRank = entries.reduce((m, e) => Math.max(m, rankOf(e.type)), 0)
    out.push({ ...batch, entries, _maxRank: maxRank })
  }

  if (logSort.value === 'severity') {
    out.sort((a, b) =>
      b._maxRank - a._maxRank
      || b.errorCount - a.errorCount
      || b.warnCount - a.warnCount
      || toMillis(b.createdAt) - toMillis(a.createdAt),
    )
  }
  else {
    out.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt))
  }
  return out
})

const preConsentCount = computed(() =>
  (props.consoleLogs?.batches ?? []).filter(b => !b.participantId).length,
)
</script>

<template>
  <div class="sd-errors-view">
    <div class="sd-errors-inner">
      <section class="sd-err-section">
        <div class="sd-err-heading">
          <AlertTriangle class="size-3.5" />
          <h3>Save Failures &amp; Warnings</h3>
          <span class="sd-err-count">{{ problems.length }}</span>
          <button
            type="button"
            class="sd-agent-btn sd-push-right"
            :disabled="problems.length === 0"
            title="Copy a debugging prompt with all save failures and data warnings"
            @click="copyProblemsForAgent"
          >
            <Check
              v-if="copiedKey === 'problems'"
              class="size-3"
            />
            <Copy
              v-else
              class="size-3"
            />
            <span>{{ copiedKey === 'problems' ? 'Copied' : 'Copy for my agent' }}</span>
          </button>
        </div>

        <p
          v-if="loading && problems.length === 0"
          class="sd-help"
        >
          Loading…
        </p>
        <p
          v-else-if="problems.length === 0"
          class="sd-help"
        >
          No save failures, oversize records, or runtime data warnings recorded for this project.
        </p>
        <div
          v-else
          class="sd-err-list"
        >
          <div
            v-for="item in problems"
            :key="item.id"
            role="button"
            tabindex="0"
            class="sd-err-row"
            @click="emit('select-participant', item.id)"
            @keydown.enter="emit('select-participant', item.id)"
          >
            <div class="sd-err-row-top">
              <span class="sd-mono">{{ item.id }}</span>
              <div class="sd-err-badges">
                <span
                  v-if="item.oversize"
                  class="sd-badge is-error"
                >oversize</span>
                <span
                  v-if="item.warningCount > 0"
                  class="sd-badge is-warn"
                >{{ item.warningCount }} {{ item.warningCount === 1 ? 'warning' : 'warnings' }}</span>
              </div>
              <span class="sd-label">{{ formatDate(item.updatedAt) }}</span>
              <button
                type="button"
                class="sd-agent-btn is-sm"
                title="Copy this save issue for my agent"
                @click.stop="copyProblemForAgent(item)"
              >
                <Check
                  v-if="copiedKey === `problem:${item.id}`"
                  class="size-3"
                />
                <Copy
                  v-else
                  class="size-3"
                />
                <span>{{ copiedKey === `problem:${item.id}` ? 'Copied' : 'Copy for agent' }}</span>
              </button>
            </div>
            <div
              v-if="item.lastError"
              class="sd-err-msg"
            >
              {{ item.lastError }}
            </div>
          </div>
        </div>
      </section>

      <section class="sd-err-section">
        <div class="sd-err-heading">
          <Terminal class="size-3.5" />
          <h3>Client Console Logs &amp; Pre-Consent Crashes</h3>
          <span class="sd-err-count">{{ filteredBatches.length }}</span>
        </div>

        <div class="sd-log-toolbar">
          <div class="sd-log-filters">
            <select
              v-model="logLevel"
              aria-label="Filter project log level"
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
                Warnings only
              </option>
            </select>
            <select
              v-model="logSort"
              aria-label="Sort project logs"
              class="sd-log-select"
            >
              <option value="severity">
                Errors &amp; warnings first
              </option>
              <option value="newest">
                Newest first
              </option>
            </select>
            <div class="sd-scope-seg">
              <button
                type="button"
                class="sd-seg-btn"
                :class="{ active: logScope === 'all' }"
                @click="logScope = 'all'"
              >
                All
              </button>
              <button
                type="button"
                class="sd-seg-btn"
                :class="{ active: logScope === 'preconsent' }"
                @click="logScope = 'preconsent'"
              >
                Pre-consent ({{ preConsentCount }})
              </button>
            </div>
          </div>
          <button
            type="button"
            class="sd-agent-btn"
            title="Copy a debugging prompt with project context, save issues, and all visible console logs matching the current filter"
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
        </div>

        <p
          v-if="loading && !consoleLogs"
          class="sd-help"
        >
          Loading console logs…
        </p>
        <p
          v-else-if="filteredBatches.length === 0"
          class="sd-help"
        >
          No {{ logScope === 'preconsent' ? 'pre-consent ' : '' }}console log batches captured for this project yet.
          Console output and uncaught exceptions are captured automatically unless <code>VITE_CAPTURE_CONSOLE_LOGS=false</code>.
        </p>
        <div
          v-else
          class="sd-err-list"
        >
          <div
            v-for="batch in filteredBatches"
            :key="`${batch.sessionId}-${batch.seq}`"
            class="sd-log-batch"
          >
            <div class="sd-err-row-top">
              <button
                v-if="batch.participantId"
                type="button"
                class="sd-link-id"
                @click="emit('select-participant', batch.participantId, 'logs')"
              >
                {{ batch.participantId }}
              </button>
              <span
                v-else
                class="sd-badge is-info"
              >Pre-consent</span>
              <span class="sd-label sd-mono">session {{ batch.sessionId.slice(0, 8) }} · #{{ batch.seq }}</span>
              <div class="sd-err-badges">
                <span
                  v-if="batch.errorCount > 0"
                  class="sd-badge is-error"
                >{{ batch.errorCount }} err</span>
                <span
                  v-if="batch.warnCount > 0"
                  class="sd-badge is-warn"
                >{{ batch.warnCount }} warn</span>
              </div>
              <span class="sd-label">{{ formatDate(batch.createdAt) }}</span>
              <button
                type="button"
                class="sd-agent-btn is-sm"
                title="Copy this batch for my agent"
                @click="copyBatchForAgent(batch)"
              >
                <Check
                  v-if="copiedKey === `batch:${batch.sessionId}:${batch.seq}`"
                  class="size-3"
                />
                <Copy
                  v-else
                  class="size-3"
                />
                <span>{{ copiedKey === `batch:${batch.sessionId}:${batch.seq}` ? 'Copied' : 'Copy for agent' }}</span>
              </button>
            </div>

            <div class="sd-batch-entries">
              <div
                v-for="(entry, idx) in (batch.entries || [])"
                :key="idx"
                class="sd-log-line"
                :class="`is-${entry.type}`"
              >
                <button
                  v-if="isLongLogMessage(entry.message)"
                  type="button"
                  class="sd-log-expand"
                  :aria-label="isExpanded(`${batch.sessionId}:${batch.seq}:${idx}`) ? 'Collapse log message' : 'Expand log message'"
                  @click="toggleExpanded(`${batch.sessionId}:${batch.seq}:${idx}`)"
                >
                  <ChevronDown
                    v-if="isExpanded(`${batch.sessionId}:${batch.seq}:${idx}`)"
                    class="size-3"
                  />
                  <ChevronRight
                    v-else
                    class="size-3"
                  />
                </button>
                <span class="sd-log-level">{{ entry.type }}</span>
                <span
                  v-if="entry.route"
                  class="sd-log-route"
                >{{ entry.route }}</span>
                <span
                  class="sd-log-text"
                  :class="{ 'is-collapsed': isCollapsed(`${batch.sessionId}:${batch.seq}:${idx}`, entry.message) }"
                >{{ isCollapsed(`${batch.sessionId}:${batch.seq}:${idx}`, entry.message) ? logPreview(entry.message) : entry.message }}</span>
                <button
                  type="button"
                  class="sd-log-copy"
                  title="Copy this log entry for my agent"
                  aria-label="Copy this log entry for my agent"
                  @click="copyEntryForAgent(batch, entry, idx)"
                >
                  <Check
                    v-if="copiedKey === `entry:${batch.sessionId}:${batch.seq}:${idx}`"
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
      </section>
    </div>
  </div>
</template>

<style scoped>
.sd-errors-view {
  padding: 1rem;
  overflow-y: auto;
  height: 100%;
}

.sd-errors-inner {
  max-width: 860px;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sd-err-section {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.sd-err-heading {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--sd-text-muted);
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.35rem;
}

.sd-err-heading h3 {
  font-size: var(--sd-font-sm);
  font-weight: 600;
  color: var(--sd-text);
  margin: 0;
}

.sd-err-count {
  font-size: var(--sd-font-xs);
  padding: 0 0.4rem;
  border-radius: 999px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
}

.sd-push-right {
  margin-left: auto;
}

.sd-log-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.sd-log-filters {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.sd-log-select {
  height: 1.6rem;
  padding: 0 0.4rem;
  font-size: var(--sd-font-xs);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  color: var(--sd-text);
}

.sd-agent-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  height: 1.6rem;
  min-width: 8.75rem;
  padding: 0 0.55rem;
  font-size: var(--sd-font-xs);
  white-space: nowrap;
  flex: 0 0 auto;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-agent-btn:hover:not(:disabled) {
  background: var(--sd-hover);
}

.sd-agent-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.sd-agent-btn.is-sm {
  height: 1.35rem;
  min-width: 7rem;
  padding: 0 0.45rem;
  font-size: 10.5px;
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

.sd-log-text.is-collapsed {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sd-scope-seg {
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

.sd-err-list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sd-err-row,
.sd-log-batch {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  width: 100%;
  text-align: left;
  padding: 0.6rem 0.75rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
}

.sd-err-row {
  cursor: pointer;
}

.sd-err-row:hover {
  background: var(--sd-hover);
}

.sd-err-row-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.sd-link-id {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  color: var(--sd-link);
  cursor: pointer;
  padding: 0;
}

.sd-link-id:hover {
  text-decoration: underline;
}

.sd-err-badges {
  display: inline-flex;
  gap: 0.35rem;
  margin-right: auto;
}

.sd-badge {
  font-size: 10px;
  padding: 0.05rem 0.4rem;
  border-radius: 999px;
  font-weight: 500;
}

.sd-badge.is-error {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-badge.is-warn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-badge.is-info {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-err-msg {
  font-size: var(--sd-font-xs);
  color: var(--sd-error);
  font-family: var(--font-mono), ui-monospace, monospace;
}

.sd-batch-entries {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
  background: var(--sd-bg);
  min-width: 0;
  width: 100%;
}

.sd-log-line {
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

.sd-log-line:last-child {
  border-bottom: none;
}

.sd-log-line.is-error,
.sd-log-line.is-exception {
  background: var(--sd-log-error-bg);
  border-left-color: var(--sd-log-error);
}

.sd-log-line.is-warn {
  background: var(--sd-log-warn-bg);
  border-left-color: var(--sd-log-warn);
}

.sd-log-level {
  text-transform: uppercase;
  font-size: 9.5px;
  font-weight: 600;
  color: var(--sd-text-muted);
  flex: 0 0 auto;
}

.sd-log-line.is-error .sd-log-level,
.sd-log-line.is-exception .sd-log-level {
  color: var(--sd-log-error);
}

.sd-log-line.is-warn .sd-log-level {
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

.sd-log-text {
  color: var(--sd-text);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  flex: 1 1 0;
  min-width: 0;
}
</style>
