<script setup>
import { computed } from 'vue'
import { Clock, Users, Monitor, Workflow, SlidersHorizontal, AlertTriangle } from 'lucide-vue-next'
import MiniBarChart from './MiniBarChart.vue'
import RouteDurationCharts from './RouteDurationCharts.vue'
import { formatDuration, formatBytes } from './dashboardFormat.js'

const props = defineProps({
  stats: {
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
})

const emit = defineEmits(['open-errors'])

const summary = computed(() => props.stats?.summary ?? null)

const completionRate = computed(() => {
  if (!summary.value || summary.value.consented === 0) return '—'
  return `${Math.round((summary.value.done / summary.value.consented) * 100)}%`
})

const conditionEntries = computed(() => Object.entries(props.stats?.conditions ?? {}))

const hasDemographics = computed(() => {
  const d = props.stats?.demographics
  if (!d) return false
  return ['age', 'gender', 'englishFluency', 'income', 'race'].some(k => (d[k]?.length ?? 0) > 0)
})

const hasDevice = computed(() => {
  const d = props.stats?.device
  if (!d) return false
  return ['os', 'browser', 'deviceType', 'pointer', 'webdriver', 'aiSelfReport'].some(k => (d[k]?.length ?? 0) > 0)
})
</script>

<template>
  <div class="sd-overview">
    <p
      v-if="error"
      class="sd-state-msg is-error"
    >
      {{ error }}
    </p>
    <p
      v-else-if="loading && !stats"
      class="sd-state-msg"
    >
      Loading overview…
    </p>
    <p
      v-else-if="!summary || summary.total === 0"
      class="sd-state-msg"
    >
      No participants recorded in this project yet.
    </p>

    <div
      v-else
      class="sd-overview-body"
    >
      <!-- KPI strip -->
      <div class="sd-kpi-grid">
        <div class="sd-kpi-card">
          <span class="sd-kpi-label">Total</span>
          <span class="sd-kpi-val">{{ summary.total }}</span>
          <span class="sd-kpi-sub">{{ summary.consented }} consented</span>
        </div>
        <div class="sd-kpi-card">
          <span class="sd-kpi-label">Completed</span>
          <span class="sd-kpi-val is-ok">{{ summary.done }}</span>
          <span class="sd-kpi-sub">{{ completionRate }} of consented</span>
        </div>
        <div class="sd-kpi-card">
          <span class="sd-kpi-label">In progress / Withdrawn</span>
          <span class="sd-kpi-val">{{ summary.inProgress }} / {{ summary.withdrawn }}</span>
          <span class="sd-kpi-sub">Active vs. withdrew</span>
        </div>
        <div class="sd-kpi-card">
          <span class="sd-kpi-label">Median duration</span>
          <span class="sd-kpi-val">{{ formatDuration(summary.medianDurationMs) }}</span>
          <span class="sd-kpi-sub">{{ formatBytes(summary.totalBytes) }} total data</span>
        </div>
        <button
          type="button"
          class="sd-kpi-card is-button"
          :class="{ 'is-error-card': summary.withErrors > 0 }"
          @click="emit('open-errors')"
        >
          <span class="sd-kpi-label">
            <AlertTriangle
              v-if="summary.withErrors > 0"
              class="size-3 inline mr-1"
            />
            Save issues
          </span>
          <span
            class="sd-kpi-val"
            :class="{ 'is-error': summary.withErrors > 0 }"
          >{{ summary.withErrors }}</span>
          <span class="sd-kpi-sub">{{ summary.oversize }} oversize · {{ summary.withWarnings }} warnings</span>
        </button>
      </div>

      <!-- Time & duration -->
      <section class="sd-ov-section">
        <div class="sd-ov-heading">
          <Clock class="size-3.5" />
          <h3>Time &amp; Duration</h3>
        </div>
        <div class="sd-chart-row">
          <MiniBarChart
            :data="stats.dayOfWeek"
            title="Day of Week"
            :height="96"
          />
          <MiniBarChart
            :data="stats.hourOfDay"
            title="Hour of Day"
            :height="96"
            :tick-interval="4"
          />
          <div class="sd-chart-flex">
            <MiniBarChart
              :data="stats.duration"
              title="Duration (min)"
              :height="96"
              :tick-interval="Math.max(1, Math.ceil((stats.duration?.length || 1) / 8))"
              :full-width="true"
            />
          </div>
        </div>
      </section>

      <!-- Conditions & recruitment -->
      <section
        v-if="conditionEntries.length > 0 || (stats.recruitmentService?.length ?? 0) > 0"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <SlidersHorizontal class="size-3.5" />
          <h3>Conditions &amp; Recruitment</h3>
        </div>
        <div class="sd-hchart-grid">
          <MiniBarChart
            v-if="stats.recruitmentService?.length"
            :data="stats.recruitmentService"
            title="Recruitment Service"
            orientation="horizontal"
          />
          <MiniBarChart
            v-for="[name, items] in conditionEntries"
            :key="name"
            :data="items"
            :title="`Condition: ${name}`"
            orientation="horizontal"
          />
        </div>
      </section>

      <!-- Route durations -->
      <section
        v-if="stats.routeDurations?.length"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Workflow class="size-3.5" />
          <h3>Route Durations</h3>
        </div>
        <RouteDurationCharts :route-durations="stats.routeDurations" />
      </section>

      <!-- Demographics -->
      <section
        v-if="hasDemographics"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Users class="size-3.5" />
          <h3>Demographics</h3>
        </div>
        <div class="sd-hchart-grid">
          <MiniBarChart
            v-if="stats.demographics.age?.length"
            :data="stats.demographics.age"
            title="Age"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.demographics.gender?.length"
            :data="stats.demographics.gender"
            title="Gender"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.demographics.englishFluency?.length"
            :data="stats.demographics.englishFluency"
            title="English Fluency"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.demographics.income?.length"
            :data="stats.demographics.income"
            title="Household Income"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.demographics.race?.length"
            :data="stats.demographics.race"
            title="Race / Ethnicity"
            orientation="horizontal"
          />
        </div>
      </section>

      <!-- Device & environment -->
      <section
        v-if="hasDevice"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Monitor class="size-3.5" />
          <h3>Device &amp; Environment</h3>
        </div>
        <div class="sd-hchart-grid">
          <MiniBarChart
            v-if="stats.device.os?.length"
            :data="stats.device.os"
            title="Operating System"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.device.browser?.length"
            :data="stats.device.browser"
            title="Browser"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.device.deviceType?.length"
            :data="stats.device.deviceType"
            title="Device"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.device.pointer?.length"
            :data="stats.device.pointer"
            title="Pointer"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.device.webdriver?.length"
            :data="stats.device.webdriver"
            title="Webdriver Detected"
            orientation="horizontal"
          />
          <MiniBarChart
            v-if="stats.device.aiSelfReport?.length"
            :data="stats.device.aiSelfReport"
            title="AI Self-Report"
            orientation="horizontal"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.sd-overview {
  padding: 1rem;
  overflow-y: auto;
  height: 100%;
}

.sd-state-msg {
  font-size: var(--sd-font-sm);
  color: var(--sd-text-muted);
  padding: 0.5rem 0;
}

.sd-state-msg.is-error {
  color: var(--sd-error);
}

.sd-overview-body {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  max-width: 1120px;
}

.sd-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.6rem;
}

.sd-kpi-card {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.65rem 0.8rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  text-align: left;
}

.sd-kpi-card.is-button {
  cursor: pointer;
}

.sd-kpi-card.is-button:hover {
  background: var(--sd-hover);
}

.sd-kpi-card.is-error-card {
  border-color: var(--sd-error-line);
  background: var(--sd-error-bg);
}

.sd-kpi-label {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-kpi-val {
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--sd-text);
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}

.sd-kpi-val.is-ok {
  color: var(--sd-ok);
}

.sd-kpi-val.is-error {
  color: var(--sd-error);
}

.sd-kpi-sub {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-ov-section {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.sd-ov-heading {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--sd-text-muted);
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.35rem;
}

.sd-ov-heading h3 {
  font-size: var(--sd-font-sm);
  font-weight: 600;
  color: var(--sd-text);
  margin: 0;
}

.sd-chart-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  align-items: stretch;
}

.sd-chart-flex {
  flex: 1 1 240px;
  min-width: 0;
}

.sd-hchart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: 0.6rem;
}
</style>
