<script setup>
import { computed, ref } from 'vue'
import { Download, ShieldAlert } from 'lucide-vue-next'

const props = defineProps({
  projectId: {
    type: String,
    required: true,
  },
  records: {
    type: Array,
    default: () => [],
  },
})

const format = ref('json')
const includePrivate = ref(false)
const includeTelemetry = ref(false)
const joinLinked = ref(true)

const counts = computed(() => {
  const total = props.records.length
  const consented = props.records.filter(r => r.consented).length
  const completed = props.records.filter(r => r.consented && r.done && !r.withdrawn).length
  return { total, consented, completed }
})

function exportUrl(filter) {
  const params = new URLSearchParams({
    filter,
    format: format.value,
    joinLinked: joinLinked.value ? '1' : '0',
  })
  if (includeTelemetry.value) params.set('includeTelemetry', '1')
  if (includePrivate.value) params.set('includePrivate', '1')
  return `/api/projects/${encodeURIComponent(props.projectId)}/export?${params.toString()}`
}
</script>

<template>
  <div class="sd-export">
    <div class="sd-export-inner">
      <div class="sd-export-heading">
        <Download class="size-3.5" />
        <h3 class="sd-export-title">
          Export Project Data
        </h3>
      </div>
      <p class="sd-help">
        Download participant records as a JSON list matching <code>smiledata</code> (<code>[{ id, ...data }]</code>)
        or as a flat participant-level CSV.
      </p>

      <!-- Options -->
      <div class="sd-export-options">
        <div class="sd-export-format">
          <span class="sd-label">Format</span>
          <div class="sd-seg">
            <button
              type="button"
              class="sd-seg-btn"
              :class="{ active: format === 'json' }"
              @click="format = 'json'"
            >
              JSON (smiledata)
            </button>
            <button
              type="button"
              class="sd-seg-btn"
              :class="{ active: format === 'csv' }"
              @click="format = 'csv'"
            >
              CSV (summary)
            </button>
          </div>
        </div>

        <label class="sd-check-row">
          <Checkbox v-model="joinLinked" />
          <span>Deduplicate linked rows (omit earlier rows superseded by <code>previousParticipantIds</code>)</span>
        </label>

        <label class="sd-check-row">
          <Checkbox v-model="includeTelemetry" />
          <span>Include interaction telemetry summaries and human-detection flags (no PII or raw streams)</span>
        </label>

        <label class="sd-check-row">
          <Checkbox v-model="includePrivate" />
          <span>Include <code>private_data</code> (recruitment IDs, withdraw form, browser fingerprint)</span>
        </label>

        <div
          v-if="includePrivate"
          class="sd-pii-warning"
        >
          <ShieldAlert class="size-3.5 shrink-0" />
          <span>
            This export includes personally identifiable information from <code>private_data</code>.
            Do not commit it to git or share it publicly.
          </span>
        </div>
      </div>

      <!-- Download rows -->
      <div class="sd-export-rows">
        <div class="sd-export-row">
          <div>
            <div class="sd-export-row-title">
              All records
            </div>
            <div class="sd-label">
              Every participant row in this project regardless of completion status.
            </div>
          </div>
          <a
            :href="exportUrl('all')"
            class="sd-dl-btn"
            :class="{ disabled: counts.total === 0 }"
            :aria-disabled="counts.total === 0 ? 'true' : undefined"
          >
            <span class="sd-dl-left">
              <Download class="size-3.5" />
              <span>Download</span>
            </span>
            <span class="sd-dl-count">{{ counts.total }}</span>
          </a>
        </div>

        <div class="sd-export-row">
          <div>
            <div class="sd-export-row-title">
              Consented and completed
            </div>
            <div class="sd-label">
              Participants where consented and done are true and withdrawn is false.
            </div>
          </div>
          <a
            :href="exportUrl('completed')"
            class="sd-dl-btn"
            :class="{ disabled: counts.completed === 0 }"
            :aria-disabled="counts.completed === 0 ? 'true' : undefined"
          >
            <span class="sd-dl-left">
              <Download class="size-3.5" />
              <span>Download</span>
            </span>
            <span class="sd-dl-count is-ok">{{ counts.completed }}</span>
          </a>
        </div>

        <div class="sd-export-row">
          <div>
            <div class="sd-export-row-title">
              Consented
            </div>
            <div class="sd-label">
              All participants who consented, including in-progress and withdrawn.
            </div>
          </div>
          <a
            :href="exportUrl('consented')"
            class="sd-dl-btn"
            :class="{ disabled: counts.consented === 0 }"
            :aria-disabled="counts.consented === 0 ? 'true' : undefined"
          >
            <span class="sd-dl-left">
              <Download class="size-3.5" />
              <span>Download</span>
            </span>
            <span class="sd-dl-count">{{ counts.consented }}</span>
          </a>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-export {
  padding: 1rem;
  overflow-y: auto;
  height: 100%;
}

.sd-export-inner {
  max-width: 640px;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sd-export-heading {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--sd-text-muted);
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.35rem;
}

.sd-export-title {
  font-size: var(--sd-font-sm);
  font-weight: 600;
  color: var(--sd-text);
  margin: 0;
}

.sd-export-options {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.75rem;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
}

.sd-export-format {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.sd-check-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: var(--sd-font-sm);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-pii-warning {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.55rem 0.7rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-error-line);
  background: var(--sd-error-bg);
  color: var(--sd-error);
  font-size: var(--sd-font-xs);
  line-height: 1.4;
}

.sd-export-rows {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sd-export-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
}

.sd-export-row-title {
  font-size: var(--sd-font-sm);
  font-weight: 500;
  color: var(--sd-text);
}

.sd-dl-btn {
  display: inline-flex;
  align-items: stretch;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
  font-size: var(--sd-font-xs);
  text-decoration: none;
  color: var(--sd-text);
  flex: 0 0 auto;
}

.sd-dl-btn:hover {
  background: var(--sd-hover);
}

.sd-dl-btn.disabled {
  opacity: 0.45;
  pointer-events: none;
}

.sd-dl-left {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.35rem 0.65rem;
  background: var(--sd-chrome);
  border-right: 1px solid var(--sd-line);
}

.sd-dl-count {
  display: inline-flex;
  align-items: center;
  padding: 0.35rem 0.65rem;
  background: var(--sd-solid);
  color: var(--sd-solid-fg);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.sd-dl-count.is-ok {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}
</style>
