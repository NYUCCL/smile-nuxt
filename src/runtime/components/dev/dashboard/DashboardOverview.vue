<script setup>
import { computed, ref, watch } from 'vue'
import { Clock, Users, Monitor, Workflow, SlidersHorizontal, AlertTriangle, ShieldAlert, Globe, MessageSquare } from 'lucide-vue-next'
import MiniBarChart from './MiniBarChart.vue'
import RouteDurationCharts from './RouteDurationCharts.vue'
import GeoMapChart from './GeoMapChart.vue'
import { formatDuration, formatBytes } from './dashboardFormat.js'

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

const interactionDistributions = computed(() => {
  const dist = props.stats?.humanDetection?.distributions
  if (!dist) return []
  return filterCharts([
    { title: 'Pointer Moves / Participant', data: dist.pointerMoves, tickInterval: 2 },
    { title: 'Clicks / Participant', data: dist.clicks, tickInterval: 2 },
    { title: 'Keystrokes / Participant', data: dist.keystrokes, tickInterval: 2 },
    { title: 'Center-Click Rate', data: dist.centerClickPct, tickInterval: 2 },
    { title: 'Window Blurs', data: dist.blurs, tickInterval: 2 },
    { title: 'Tab Hidden Time', data: dist.hiddenTime, tickInterval: 2 },
  ])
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
              class="size-3 shrink-0"
            />
            <span>Save issues</span>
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
        <div class="sd-vchart-grid">
          <MiniBarChart
            :data="stats.dayOfWeek"
            title="Day of Week"
            :height="88"
            :width="180"
            full-width
          />
          <MiniBarChart
            :data="stats.hourOfDay"
            title="Hour of Day"
            :height="88"
            :width="240"
            :tick-interval="4"
            full-width
          />
          <MiniBarChart
            v-if="stats.duration?.length"
            :data="stats.duration"
            title="Duration (min)"
            :height="88"
            :tick-interval="5"
            full-width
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

      <!-- Human detection & interaction signals (#40) -->
      <section
        v-if="hasHumanDetection"
        class="sd-ov-section"
      >
        <div class="sd-ov-heading">
          <ShieldAlert class="size-3.5" />
          <h3>Interaction Signals &amp; Human Detection</h3>
          <span class="sd-ov-meta">
            {{ stats.humanDetection.tracked }} tracked {{ stats.humanDetection.tracked === 1 ? 'participant' : 'participants' }}
            · {{ stats.humanDetection.flagged }} flagged
          </span>
        </div>
        <div
          v-if="interactionDistributions.length > 0"
          class="sd-hchart-grid"
        >
          <MiniBarChart
            v-for="c in interactionDistributions"
            :key="c.title"
            :data="c.data"
            :title="c.title"
            :height="84"
            :tick-interval="c.tickInterval"
            full-width
          />
        </div>
        <div
          v-if="stats.humanDetection.flags?.length"
          class="sd-hchart-grid"
        >
          <MiniBarChart
            :data="stats.humanDetection.flags"
            title="Triggered Flags"
            orientation="horizontal"
          />
        </div>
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

      <!-- Geographic distribution -->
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
          :extra-charts="locationCharts"
        />
        <div
          v-else-if="locationCharts.length > 0"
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
  gap: 1.15rem;
  width: 100%;
  max-width: 1080px;
}

.sd-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.6rem;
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
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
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
  gap: 0.6rem;
  width: 100%;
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

.sd-ov-meta {
  margin-left: auto;
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
}

.sd-vchart-grid {
  display: grid;
  grid-template-columns: minmax(150px, 0.75fr) minmax(220px, 1.15fr) minmax(280px, 1.6fr);
  gap: 0.6rem;
  align-items: stretch;
  width: 100%;
}

@media (max-width: 780px) {
  .sd-vchart-grid {
    grid-template-columns: 1fr;
  }
}

.sd-hchart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 0.6rem;
  align-items: stretch;
  width: 100%;
}

.sd-fb-texts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 0.6rem;
  align-items: stretch;
  width: 100%;
}

.sd-fb-text-card {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  padding: 0.5rem 0.65rem;
  height: 180px;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.sd-fb-text-title {
  flex: 0 0 auto;
  font-size: var(--sd-font-xs);
  font-weight: 500;
  color: var(--sd-text-muted);
}

.sd-fb-text-list {
  flex: 1 1 0;
  min-height: 0;
  list-style: none;
  margin: 0;
  padding: 0;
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
</style>
