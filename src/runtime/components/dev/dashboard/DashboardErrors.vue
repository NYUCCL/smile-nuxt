<script setup>
import { AlertTriangle, Terminal } from 'lucide-vue-next'
import { formatDate } from './dashboardFormat.js'

defineProps({
  problems: {
    type: Array,
    default: () => [],
  },
  loading: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['select-participant'])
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
          <h3>Client Console Errors &amp; Pre-Consent Crashes</h3>
        </div>
        <div class="sd-placeholder-box">
          <p class="sd-help">
            Captured client console warnings, errors, uncaught exceptions, and pre-consent failures
            (issue <code>#39</code>) will appear here once console log capture is enabled.
          </p>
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
  max-width: 820px;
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

.sd-err-list {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.sd-err-row {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  width: 100%;
  text-align: left;
  padding: 0.6rem 0.75rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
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

.sd-err-msg {
  font-size: var(--sd-font-xs);
  color: var(--sd-error);
  font-family: var(--font-mono), ui-monospace, monospace;
}

.sd-placeholder-box {
  padding: 0.85rem;
  border: 1px dashed var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
}
</style>
