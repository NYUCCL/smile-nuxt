<script setup>
import { computed, ref } from 'vue'
import { AlertTriangle, Terminal } from 'lucide-vue-next'
import { formatDate } from './dashboardFormat.js'

const props = defineProps({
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

const filteredBatches = computed(() => {
  const batches = props.consoleLogs?.batches ?? []
  if (logScope.value === 'preconsent') return batches.filter(b => !b.participantId)
  return batches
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
          <button
            v-for="item in problems"
            :key="item.id"
            type="button"
            class="sd-err-row"
            @click="emit('select-participant', item.id)"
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
            </div>
            <div
              v-if="item.lastError"
              class="sd-err-msg"
            >
              {{ item.lastError }}
            </div>
          </button>
        </div>
      </section>

      <section class="sd-err-section">
        <div class="sd-err-heading">
          <Terminal class="size-3.5" />
          <h3>Client Console Logs &amp; Pre-Consent Crashes</h3>
          <span class="sd-err-count">{{ consoleLogs?.summary?.totalBatches ?? 0 }}</span>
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
          Enable <code>VITE_CAPTURE_CONSOLE_LOGS=true</code> (or <code>api.setRuntimeConfig('captureConsoleLogs', true)</code>) to capture client logs.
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
            </div>

            <div class="sd-batch-entries">
              <div
                v-for="(entry, idx) in (batch.entries || [])"
                :key="idx"
                class="sd-log-line"
                :class="`is-${entry.type}`"
              >
                <span class="sd-log-level">{{ entry.type }}</span>
                <span
                  v-if="entry.route"
                  class="sd-log-route"
                >{{ entry.route }}</span>
                <span class="sd-log-text">{{ entry.message }}</span>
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

.sd-scope-seg {
  margin-left: auto;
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
  word-break: break-word;
  flex: 1;
  min-width: 0;
}
</style>
