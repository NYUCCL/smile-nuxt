<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { Activity, ArrowRight, CheckCircle2, Clock, RefreshCw, ShieldAlert } from 'lucide-vue-next'
import { EVENT_TYPE, base64ToBytes, decodeInteractionChunk } from '../../../core/telemetry/codec.js'
import { computeInteractionFeatures, evaluateHumanFlags } from '../../../core/telemetry/features.js'
import { formatDate, formatDuration } from './dashboardFormat.js'

const props = defineProps({
  projectId: {
    type: String,
    required: true,
  },
  participantId: {
    type: String,
    required: true,
  },
  startedAt: {
    type: Number,
    default: null,
  },
  browserEvents: {
    type: Array,
    default: () => [],
  },
})

const payload = ref(null)
const loading = ref(false)
const error = ref(null)
const selectedVisitKey = ref('__all__')

async function loadInteractions() {
  if (!props.projectId || !props.participantId) return
  loading.value = true
  error.value = null
  try {
    payload.value = await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/participants/${encodeURIComponent(props.participantId)}/interactions?includeStreams=1`,
    )
  }
  catch (err) {
    error.value = err?.statusMessage || err?.message || 'Failed to load interaction telemetry'
    payload.value = null
  }
  finally {
    loading.value = false
  }
}

watch(() => props.participantId, () => {
  selectedVisitKey.value = '__all__'
  payload.value = null
  loadInteractions()
})

onMounted(() => {
  loadInteractions()
})

const visits = computed(() => payload.value?.visits ?? [])

const decodedChunks = computed(() => {
  const raw = payload.value?.chunks ?? []
  const out = []
  for (const c of raw) {
    if (!c?.stream) continue
    try {
      const decoded = decodeInteractionChunk(base64ToBytes(c.stream))
      out.push({ ...decoded, route: c.route, visit: c.visit, seq: c.seq })
    }
    catch {
      // Ignore corrupt chunk
    }
  }
  return out
})

const activeChunks = computed(() => {
  if (selectedVisitKey.value === '__all__') return decodedChunks.value
  return decodedChunks.value.filter(c => `${c.route}#${c.visit}` === selectedVisitKey.value)
})

const features = computed(() => computeInteractionFeatures(activeChunks.value))

const flags = computed(() => {
  const f = features.value
  return evaluateHumanFlags({
    moveCount: f.pointer.moveCount,
    clickCount: f.clicks.count,
    centerClickCount: f.clicks.centerClickCount,
    keyCount: f.keys.count,
    zeroDwellRatio: f.keys.zeroDwellRatio,
    dwellStd: f.keys.dwellStd,
    pasteCount: f.clipboard.pasteCount,
    pasteChars: f.clipboard.pasteChars,
    copyCount: f.clipboard.copyCount,
    copyChars: f.clipboard.copyChars,
    untrustedCount: f.attention.untrustedCount,
    blurCount: f.attention.blurCount,
    hiddenMs: f.attention.hiddenMs,
    webdriver: Boolean(payload.value?.webdriver),
  })
})

/** Notable timeline events (step markers, pastes, blurs, visibility, untrusted, browserData). */
const timelineEvents = computed(() => {
  const items = []
  for (const chunk of activeChunks.value) {
    const base = chunk.tStartWallMs
    for (const ev of chunk.events) {
      const wall = base + ev.t
      if (ev.type === EVENT_TYPE.STEP) {
        items.push({ time: wall, kind: 'step', route: chunk.route, detail: `${ev.stepPath} (#${ev.stepIndex})` })
      }
      else if (ev.type === EVENT_TYPE.PASTE) {
        items.push({ time: wall, kind: 'paste', route: chunk.route, detail: `Pasted ${ev.charLen} chars${ev.target ? ` into ${ev.target}` : ''}` })
      }
      else if (ev.type === EVENT_TYPE.COPY) {
        items.push({ time: wall, kind: 'copy', route: chunk.route, detail: `Copied ${ev.charLen} chars` })
      }
      else if (ev.type === EVENT_TYPE.BLUR) {
        items.push({ time: wall, kind: 'blur', route: chunk.route, detail: 'Window lost focus' })
      }
      else if (ev.type === EVENT_TYPE.VISIBILITY) {
        items.push({ time: wall, kind: 'visibility', route: chunk.route, detail: ev.visible ? 'Tab visible' : 'Tab hidden' })
      }
      else if (ev.isTrusted === false) {
        items.push({ time: wall, kind: 'untrusted', route: chunk.route, detail: `Untrusted ${ev.name}${ev.target ? ` on ${ev.target}` : ''}` })
      }
    }
  }
  if (selectedVisitKey.value === '__all__') {
    for (const b of props.browserEvents) {
      const kind = String(b.event_type || 'browser')
      items.push({
        time: b.timestamp,
        kind,
        route: b.route || '',
        detail: b.width ? `Viewport ${b.width}×${b.height}` : kind,
      })
    }
  }
  return items.sort((a, b) => a.time - b.time).slice(0, 150)
})

function formatRelTime(ts) {
  if (typeof props.startedAt === 'number' && typeof ts === 'number' && ts >= props.startedAt) {
    return `+${formatDuration(ts - props.startedAt)}`
  }
  return formatDate(ts)
}

function fmtNum(val, digits = 1, suffix = '') {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—'
  return `${val.toFixed(digits)}${suffix}`
}

function fmtPct(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—'
  return `${Math.round(val * 100)}%`
}
</script>

<template>
  <div class="sd-activity-panel">
    <div class="sd-card">
      <div class="sd-act-head">
        <div class="sd-card-title">
          <Activity class="size-3.5 shrink-0" />
          Interaction Telemetry &amp; Human-Detection Signals
          <span
            v-if="payload?.totals"
            class="sd-muted"
          >· {{ payload.totals.eventCount }} events across {{ payload.totals.chunkCount }} {{ payload.totals.chunkCount === 1 ? 'chunk' : 'chunks' }}</span>
        </div>
        <button
          type="button"
          class="sd-icon-btn"
          title="Reload interaction telemetry"
          :disabled="loading"
          @click="loadInteractions"
        >
          <RefreshCw
            class="size-3.5"
            :class="{ 'animate-spin': loading }"
          />
        </button>
      </div>

      <p
        v-if="error"
        class="sd-help is-error"
      >
        {{ error }}
      </p>
      <p
        v-else-if="loading && !payload"
        class="sd-help"
      >
        Loading interaction telemetry…
      </p>
      <template v-else>
        <!-- Route + visit selector (All visits separate from chronological sequence with arrows) -->
        <div
          v-if="visits.length > 0"
          class="sd-visit-pills"
        >
          <button
            type="button"
            class="sd-visit-pill"
            :class="{ active: selectedVisitKey === '__all__' }"
            @click="selectedVisitKey = '__all__'"
          >
            <span>All visits</span>
            <span class="sd-pill-count">{{ payload.totals.eventCount }}</span>
          </button>
          <span
            class="sd-seq-divider"
            aria-hidden="true"
          />
          <template
            v-for="(v, idx) in visits"
            :key="`${v.route}#${v.visit}`"
          >
            <ArrowRight
              v-if="idx > 0"
              class="size-3 sd-seq-arrow"
              aria-hidden="true"
            />
            <button
              type="button"
              class="sd-visit-pill"
              :class="{ active: selectedVisitKey === `${v.route}#${v.visit}` }"
              @click="selectedVisitKey = `${v.route}#${v.visit}`"
            >
              <span class="sd-seq-num">{{ idx + 1 }}</span>
              <span>{{ v.route }}</span>
              <span
                v-if="v.visit > 0"
                class="sd-pill-sub"
              >#{{ v.visit }}</span>
              <span class="sd-pill-count">{{ v.eventCount }}</span>
              <span
                v-if="v.hasDomReplay"
                class="sd-dom-tag"
              >DOM</span>
            </button>
          </template>
        </div>

        <!-- Flags callout -->
        <div
          v-if="flags.length > 0"
          class="sd-flags-box is-flagged"
        >
          <div class="sd-flags-title">
            <ShieldAlert class="size-3.5" />
            <span>{{ flags.length }} human-detection {{ flags.length === 1 ? 'flag' : 'flags' }}</span>
          </div>
          <ul class="sd-flags-list">
            <li
              v-for="flag in flags"
              :key="flag.code"
              class="sd-flag-row"
            >
              <div class="sd-flag-head">
                <span
                  class="sd-sev-pill"
                  :class="`is-${flag.severity}`"
                >{{ flag.shortLabel }}</span>
                <span class="sd-flag-label">{{ flag.label }}</span>
                <span class="sd-flag-detail">{{ flag.detail }}</span>
              </div>
              <div class="sd-flag-desc">
                {{ flag.description }}
              </div>
            </li>
          </ul>
        </div>
        <div
          v-else-if="visits.length > 0"
          class="sd-flags-box is-clean"
        >
          <CheckCircle2 class="size-3.5" />
          <span>No automated-behavior flags triggered for the selected view.</span>
        </div>

        <p
          v-if="!payload || visits.length === 0"
          class="sd-help"
        >
          No lightweight interaction chunks recorded for this participant yet. Post-consent pointer,
          click, keystroke timing, scroll, paste, and focus/visibility streams appear here automatically.
        </p>

        <!-- 4-modality kinematic & behavioral metrics -->
        <div
          v-else
          class="sd-metrics-grid"
        >
          <div class="sd-metric-card">
            <div class="sd-metric-title">
              Pointer Kinematics
            </div>
            <dl class="sd-dl">
              <dt>Moves</dt><dd>{{ features.pointer.moveCount }}</dd>
              <dt>Speed (mean / p95)</dt><dd>{{ fmtNum(features.pointer.speedMean, 0) }} / {{ fmtNum(features.pointer.speedP95, 0, ' px/s') }}</dd>
              <dt>Accel / Jerk</dt><dd>{{ fmtNum(features.pointer.accMean, 0) }} / {{ fmtNum(features.pointer.jerkMean, 0) }}</dd>
              <dt>Turn rate</dt><dd>{{ fmtNum(features.pointer.turnRateMean, 2, ' rad/s') }}</dd>
              <dt>Speed FFT ratio</dt><dd>{{ fmtNum(features.pointer.speedFftRatio, 2) }}</dd>
              <dt>Pause (&lt;20 px/s)</dt><dd>{{ fmtPct(features.pointer.pauseRatio) }}</dd>
              <dt>Teleport clicks</dt><dd>{{ features.pointer.teleportClickCount }}</dd>
            </dl>
          </div>

          <div class="sd-metric-card">
            <div class="sd-metric-title">
              Click Geometry &amp; Timing
            </div>
            <dl class="sd-dl">
              <dt>Clicks</dt><dd>{{ features.clicks.count }}</dd>
              <dt>Center clicks</dt><dd>{{ features.clicks.centerClickCount }} ({{ fmtPct(features.clicks.centerClickRatio) }})</dd>
              <dt>Clicks / min</dt><dd>{{ fmtNum(features.clicks.clicksPerMin, 1) }}</dd>
              <dt>ICI (mean / CV)</dt><dd>{{ fmtNum(features.clicks.iciMean, 0, ' ms') }} / {{ fmtNum(features.clicks.iciCv, 2) }}</dd>
              <dt>Double-click rate</dt><dd>{{ fmtPct(features.clicks.dblClickRate) }}</dd>
            </dl>
          </div>

          <div class="sd-metric-card">
            <div class="sd-metric-title">
              Keystroke Dynamics
            </div>
            <dl class="sd-dl">
              <dt>Keystrokes</dt><dd>{{ features.keys.count }}</dd>
              <dt>Hold dwell (mean / SD)</dt><dd>{{ fmtNum(features.keys.dwellMean, 1) }} / {{ fmtNum(features.keys.dwellStd, 1, ' ms') }}</dd>
              <dt>0 ms dwell</dt><dd>{{ fmtPct(features.keys.zeroDwellRatio) }}</dd>
              <dt>IKI (mean / CV)</dt><dd>{{ fmtNum(features.keys.ikiMean, 0, ' ms') }} / {{ fmtNum(features.keys.ikiCv, 2) }}</dd>
            </dl>
          </div>

          <div class="sd-metric-card">
            <div class="sd-metric-title">
              Scroll, Clipboard &amp; Attention
            </div>
            <dl class="sd-dl">
              <dt>Scrolls (mean / p95)</dt><dd>{{ features.scroll.count }} ({{ fmtNum(features.scroll.velocityMean, 0) }} / {{ fmtNum(features.scroll.velocityP95, 0) }})</dd>
              <dt>Pastes / chars</dt><dd>{{ features.clipboard.pasteCount }} / {{ features.clipboard.pasteChars }}</dd>
              <dt>Copies / chars</dt><dd>{{ features.clipboard.copyCount }} / {{ features.clipboard.copyChars }}</dd>
              <dt>Blurs / Hidden</dt><dd>{{ features.attention.blurCount }} / {{ formatDuration(features.attention.hiddenMs) }}</dd>
              <dt>Untrusted events</dt><dd>{{ features.attention.untrustedCount }}</dd>
              <dt>Webdriver</dt>
              <dd :class="{ 'sd-val-err': payload?.webdriver }">
                {{ payload?.webdriver ? 'Yes (automated)' : 'No' }}
              </dd>
            </dl>
          </div>
        </div>
      </template>
    </div>

    <!-- Synced session activity timeline -->
    <div class="sd-card">
      <div class="sd-card-title">
        <Clock class="size-3.5 shrink-0" />
        Session Activity Timeline
        <span class="sd-muted">· {{ timelineEvents.length }} notable {{ timelineEvents.length === 1 ? 'event' : 'events' }}</span>
      </div>
      <p
        v-if="timelineEvents.length === 0"
        class="sd-help"
      >
        No step markers, pastes, focus/visibility switches, or untrusted events recorded.
      </p>
      <div
        v-else
        class="sd-table-scroll"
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
              v-for="(ev, i) in timelineEvents"
              :key="i"
            >
              <td class="sd-mono">
                {{ formatRelTime(ev.time) }}
              </td>
              <td>
                <span
                  class="sd-ev-pill"
                  :class="`is-${ev.kind}`"
                >{{ ev.kind }}</span>
              </td>
              <td class="sd-mono">
                {{ ev.route || '—' }}
              </td>
              <td class="sd-mono">
                {{ ev.detail }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-activity-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}

.sd-card {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  padding: 0.65rem 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-width: 0;
}

.sd-act-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.sd-card-title {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: var(--sd-font-xs);
  font-weight: 600;
  color: var(--sd-text);
}

.sd-muted {
  font-weight: 400;
  color: var(--sd-text-muted);
}

.sd-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--sd-control-h);
  height: var(--sd-control-h);
  border-radius: var(--sd-radius);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-icon-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-help.is-error {
  color: var(--sd-error);
}

.sd-visit-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
}

.sd-seq-divider {
  width: 1px;
  height: 16px;
  margin: 0 0.2rem;
  background: var(--sd-line);
  flex: 0 0 auto;
}

.sd-seq-arrow {
  flex: 0 0 auto;
  color: var(--sd-text-muted);
  opacity: 0.65;
}

.sd-seq-num {
  font-size: 9.5px;
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text-muted);
  opacity: 0.8;
}

.sd-visit-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.22rem 0.5rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  cursor: pointer;
}

.sd-visit-pill:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-visit-pill.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
}

.sd-pill-count,
.sd-pill-sub {
  font-size: 10px;
  opacity: 0.8;
  font-variant-numeric: tabular-nums;
}

.sd-dom-tag {
  font-size: 9px;
  padding: 0 0.25rem;
  border-radius: 3px;
  background: var(--sd-info-bg);
  color: var(--sd-info);
  font-weight: 600;
}

.sd-flags-box {
  border-radius: var(--sd-radius);
  padding: 0.5rem 0.65rem;
  font-size: var(--sd-font-xs);
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sd-flags-box.is-flagged {
  background: var(--sd-warn-bg);
  border: 1px solid var(--sd-warn-line);
  color: var(--sd-text);
}

.sd-flags-box.is-clean {
  flex-direction: row;
  align-items: center;
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-flags-title {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  font-weight: 600;
  color: var(--sd-warn);
}

.sd-flags-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.sd-flag-row {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.sd-flag-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.sd-flag-label {
  font-weight: 600;
  color: var(--sd-text);
}

.sd-sev-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 0.05rem 0.4rem;
  border-radius: 4px;
}

.sd-sev-pill.is-high {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-sev-pill.is-medium,
.sd-sev-pill.is-low {
  background: var(--sd-panel-2);
  color: var(--sd-warn);
}

.sd-flag-detail {
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text);
}

.sd-flag-desc {
  color: var(--sd-text-muted);
}

.sd-metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 0.5rem;
}

.sd-metric-card {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background: var(--sd-bg);
  padding: 0.5rem 0.65rem;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sd-metric-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--sd-text);
  border-bottom: 1px solid var(--sd-line);
  padding-bottom: 0.25rem;
}

.sd-dl {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 0.18rem 0.5rem;
  margin: 0;
  font-size: 11px;
}

.sd-dl dt {
  color: var(--sd-text-muted);
}

.sd-dl dd {
  margin: 0;
  text-align: right;
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text);
  font-variant-numeric: tabular-nums;
}

.sd-dl dd.sd-val-err {
  color: var(--sd-error);
  font-weight: 600;
}

.sd-table-scroll {
  overflow-x: auto;
  max-height: 260px;
  overflow-y: auto;
  min-width: 0;
  width: 100%;
}

.sd-data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}

.sd-data-table th,
.sd-data-table td {
  padding: 0.28rem 0.45rem;
  border-bottom: 1px solid var(--sd-line);
  text-align: left;
  white-space: nowrap;
}

.sd-data-table th {
  font-weight: 600;
  color: var(--sd-text-muted);
  background: var(--sd-chrome);
  position: sticky;
  top: 0;
}

.sd-mono {
  font-family: var(--font-mono), ui-monospace, monospace;
}

.sd-ev-pill {
  font-size: 10px;
  padding: 0.05rem 0.35rem;
  border-radius: 4px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  font-family: var(--font-mono), ui-monospace, monospace;
}

.sd-ev-pill.is-untrusted {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-ev-pill.is-paste,
.sd-ev-pill.is-copy,
.sd-ev-pill.is-blur {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-ev-pill.is-step {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-note {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.65rem;
  border: 1px dashed var(--sd-line);
  border-radius: var(--sd-radius);
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}
</style>
