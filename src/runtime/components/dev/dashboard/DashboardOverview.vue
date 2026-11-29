<script setup>
import { computed, ref, watch } from 'vue'
import { Clock, Users, Monitor, Workflow, SlidersHorizontal, AlertTriangle, ShieldAlert, Globe, MessageSquare } from 'lucide-vue-next'
import MiniBarChart from './MiniBarChart.vue'
import RouteDurationCharts from './RouteDurationCharts.vue'
import GeoMapChart from './GeoMapChart.vue'
import { formatDuration, formatBytes } from './dashboardFormat.js'
import { FLAG_DEFINITIONS } from '../../../core/telemetry/features.js'

const props = defineProps({
  projectId: {
    type: String,
    default: '',
  },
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

// Optional IP geolocation upgrade (only requested when public IPs exist)
const ipGeo = ref(null)

async function loadIpGeo(projectId, uniqueIps) {
  if (!projectId || !uniqueIps) {
    ipGeo.value = null
    return
  }
  try {
    const res = await $fetch(`/api/projects/${encodeURIComponent(projectId)}/geo`)
    ipGeo.value = res?.source === 'ip' ? res : null
  }
  catch {
    ipGeo.value = null
  }
}

watch(
  () => [props.projectId, props.stats?.location?.uniqueIps ?? 0],
  ([pid, uniqueIps]) => {
    loadIpGeo(pid, uniqueIps)
  },
  { immediate: true },
)

const summary = computed(() => props.stats?.summary ?? null)

const completionRate = computed(() => {
  if (!summary.value || summary.value.consented === 0) return '—'
  return `${Math.round((summary.value.done / summary.value.consented) * 100)}%`
})

const conditionEntries = computed(() => Object.entries(props.stats?.conditions ?? {}))

const geoPoints = computed(() => (ipGeo.value?.points?.length ? ipGeo.value.points : (props.stats?.location?.points ?? [])))
const geoSource = computed(() => (ipGeo.value?.points?.length ? 'ip' : 'timezone'))
const ipSummary = computed(() => {
  const unique = ipGeo.value?.uniqueIps ?? props.stats?.location?.uniqueIps ?? 0
  const dup = ipGeo.value?.duplicateIps ?? props.stats?.location?.duplicateIps ?? 0
  if (unique === 0) return ''
  return `${unique} unique ${unique === 1 ? 'IP' : 'IPs'}${dup > 0 ? ` · ${dup} repeated` : ''}`
})

function filterCharts(list) {
  return list.filter(c => Array.isArray(c.data) && c.data.length > 0)
}

const locationCharts = computed(() => {
  const loc = props.stats?.location
  return filterCharts([
    { title: 'City / Region (IP)', data: ipGeo.value?.cities },
    { title: 'Timezone', data: loc?.timezones },
    { title: 'Browser Language', data: loc?.languages },
  ])
})

const feedbackTexts = computed(() => props.stats?.feedback?.feedbackTexts ?? [])
const issuesTexts = computed(() => props.stats?.feedback?.issuesTexts ?? [])

const demoCharts = computed(() => {
  const d = props.stats?.demographics
  return filterCharts([
    { title: 'Age', data: d?.age },
    { title: 'Gender', data: d?.gender },
    { title: 'English Fluency', data: d?.englishFluency },
    { title: 'Education', data: d?.education },
    { title: 'Household Income', data: d?.income },
    { title: 'Race / Ethnicity', data: d?.race },
    { title: 'Hispanic / Latino', data: d?.hispanic },
    { title: 'Color Blindness', data: d?.colorBlind },
  ])
})

const deviceCharts = computed(() => {
  const d = props.stats?.device
  return filterCharts([
    { title: 'Operating System', data: d?.os },
    { title: 'Browser', data: d?.browser },
    { title: 'Device', data: d?.deviceType },
    { title: 'Pointer', data: d?.pointer },
    { title: 'Connection', data: d?.connection },
    { title: 'Connection Quality', data: d?.connectionQuality },
    { title: 'Assistive Tech', data: d?.assistiveTech },
    { title: 'External Tools', data: d?.tools },
    { title: 'Webdriver Detected', data: d?.webdriver },
    { title: 'AI Self-Report', data: d?.aiSelfReport },
  ])
})

const feedbackCharts = computed(() => {
  const fb = props.stats?.feedback
  return filterCharts([
    { title: 'Task Difficulty', data: fb?.difficulty },
    { title: 'Task Enjoyment', data: fb?.enjoyment },
    { title: 'Quiz Attempts', data: fb?.quizAttempts },
    { title: 'Withdraw Reasons', data: fb?.withdrawReasons },
  ])
})

const hasHumanDetection = computed(() => {
  const hd = props.stats?.humanDetection
  return Boolean(hd && (hd.tracked > 0 || hd.flagged > 0))
})

const triggeredFlagNotes = computed(() => {
  const items = props.stats?.humanDetection?.flags ?? []
  const byLabel = new Map(Object.values(FLAG_DEFINITIONS).map(d => [d.label, d]))
  return items
    .map(item => byLabel.get(item.label))
    .filter(Boolean)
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
            :height="76"
            :width="140"
          />
          <MiniBarChart
            :data="stats.hourOfDay"
            title="Hour of Day"
            :height="76"
            :width="250"
            :tick-interval="4"
          />
          <MiniBarChart
            v-if="stats.duration?.length"
            :data="stats.duration"
            title="Duration (min)"
            :height="76"
            :width="220"
            :tick-interval="Math.max(1, Math.ceil(stats.duration.length / 5))"
          />
        </div>
      </section>

      <!-- Geographic location (adapted from intake GeoLocationMap) -->
      <section
        v-if="geoPoints.length > 0 || locationCharts.length > 0"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Globe class="size-3.5" />
          <h3>Geographic Distribution</h3>
        </div>
        <GeoMapChart
          v-if="geoPoints.length > 0"
          :points="geoPoints"
          :total-records="summary.total"
          :source="geoSource"
          :ip-summary="ipSummary"
        />
        <div
          v-if="locationCharts.length > 0"
          class="sd-hchart-grid"
        >
          <MiniBarChart
            v-for="c in locationCharts"
            :key="c.title"
            :data="c.data"
            :title="c.title"
            orientation="horizontal"
          />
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

      <!-- Feedback, Quiz & Withdraw -->
      <section
        v-if="feedbackCharts.length > 0 || feedbackTexts.length > 0 || issuesTexts.length > 0"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <MessageSquare class="size-3.5" />
          <h3>Participant Feedback, Quiz &amp; Withdraw</h3>
        </div>
        <div
          v-if="feedbackCharts.length > 0"
          class="sd-hchart-grid"
        >
          <MiniBarChart
            v-for="c in feedbackCharts"
            :key="c.title"
            :data="c.data"
            :title="c.title"
            orientation="horizontal"
          />
        </div>
        <div
          v-if="feedbackTexts.length > 0 || issuesTexts.length > 0"
          class="sd-fb-texts-grid"
        >
          <div
            v-if="feedbackTexts.length > 0"
            class="sd-fb-text-card"
          >
            <div class="sd-fb-text-title">
              Feedback Comments ({{ feedbackTexts.length }})
            </div>
            <ul class="sd-fb-text-list">
              <li
                v-for="(item, idx) in feedbackTexts"
                :key="idx"
              >
                {{ item.text }}
              </li>
            </ul>
          </div>
          <div
            v-if="issuesTexts.length > 0"
            class="sd-fb-text-card"
          >
            <div class="sd-fb-text-title">
              Issues Reported ({{ issuesTexts.length }})
            </div>
            <ul class="sd-fb-text-list">
              <li
                v-for="(item, idx) in issuesTexts"
                :key="idx"
              >
                {{ item.text }}
              </li>
            </ul>
          </div>
        </div>
      </section>

      <!-- Demographics -->
      <section
        v-if="demoCharts.length > 0"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Users class="size-3.5" />
          <h3>Demographics</h3>
        </div>
        <div class="sd-hchart-grid">
          <MiniBarChart
            v-for="c in demoCharts"
            :key="c.title"
            :data="c.data"
            :title="c.title"
            orientation="horizontal"
          />
        </div>
      </section>

      <!-- Device & environment -->
      <section
        v-if="deviceCharts.length > 0"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <Monitor class="size-3.5" />
          <h3>Device &amp; Environment</h3>
        </div>
        <div class="sd-hchart-grid">
          <MiniBarChart
            v-for="c in deviceCharts"
            :key="c.title"
            :data="c.data"
            :title="c.title"
            orientation="horizontal"
          />
        </div>
      </section>

      <!-- Human detection & interaction signals (#40) -->
      <section
        v-if="hasHumanDetection"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <ShieldAlert class="size-3.5" />
          <h3>Interaction Signals &amp; Human Detection</h3>
        </div>
        <p class="sd-hd-meta">
          {{ stats.humanDetection.tracked }} tracked {{ stats.humanDetection.tracked === 1 ? 'participant' : 'participants' }}
          · {{ stats.humanDetection.flagged }} flagged
        </p>
        <div
          v-if="stats.humanDetection.flags?.length"
          class="sd-hd-row"
        >
          <div class="sd-hd-chart">
            <MiniBarChart
              :data="stats.humanDetection.flags"
              title="Triggered Flags"
              orientation="horizontal"
            />
          </div>
          <div
            v-if="triggeredFlagNotes.length"
            class="sd-hd-legend"
          >
            <div class="sd-hd-legend-title">
              Why these flags matter
            </div>
            <ul class="sd-hd-legend-list">
              <li
                v-for="def in triggeredFlagNotes"
                :key="def.code"
              >
                <strong>{{ def.label }}:</strong> {{ def.description }}
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.sd-overview {
  padding: 0.85rem 1rem;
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
  gap: 0.85rem;
  max-width: 1180px;
}

.sd-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
  gap: 0.45rem;
}

.sd-kpi-card {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.55rem 0.7rem;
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
  font-size: 1.15rem;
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
  gap: 0.5rem;
}

.sd-ov-heading {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--sd-text-muted);
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.3rem;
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
  gap: 0.5rem;
  align-items: flex-start;
}

.sd-geo-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: flex-start;
}

.sd-geo-bars {
  flex: 1 1 260px;
}

.sd-hchart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, 232px);
  gap: 0.5rem;
  align-items: start;
}

.sd-fb-texts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 380px));
  gap: 0.5rem;
}

.sd-fb-text-card {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  padding: 0.48rem 0.65rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.sd-fb-text-title {
  font-size: var(--sd-font-xs);
  font-weight: 500;
  color: var(--sd-text-muted);
}

.sd-fb-text-list {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 160px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.sd-fb-text-list li {
  font-size: var(--sd-font-xs);
  color: var(--sd-text);
  padding: 0.25rem 0;
  border-bottom: 1px solid var(--sd-line);
  line-height: 1.4;
}

.sd-fb-text-list li:last-child {
  border-bottom: none;
}

.sd-hd-meta {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  margin: 0;
}

.sd-hd-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: flex-start;
}

.sd-hd-chart {
  flex: 0 0 232px;
}

.sd-hd-legend {
  flex: 1 1 320px;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  padding: 0.55rem 0.7rem;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.sd-hd-legend-title {
  font-size: var(--sd-font-xs);
  font-weight: 600;
  color: var(--sd-text);
}

.sd-hd-legend-list {
  margin: 0;
  padding-left: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  line-height: 1.4;
}

.sd-hd-legend-list strong {
  color: var(--sd-text);
}
</style>
