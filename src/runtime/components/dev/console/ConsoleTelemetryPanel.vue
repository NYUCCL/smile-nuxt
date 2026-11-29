<script setup>
/**
 * @fileoverview Interaction Telemetry panel for the dev console bar (#40).
 * Displays live post-consent interaction capture status, active route/visit,
 * per-modality counters (pointer moves, clicks, center clicks, keys, pastes,
 * scrolls, blurs, untrusted), DOM replay status, and a live feed of notable
 * interaction events.
 */
import { computed, ref } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import useAPI from '../../../composables/useAPI'

const api = useAPI()
const kindFilter = ref('all')

const EMPTY_COUNTS = {
  moves: 0,
  clicks: 0,
  centerClicks: 0,
  keys: 0,
  pastes: 0,
  copies: 0,
  scrolls: 0,
  blurs: 0,
  untrusted: 0,
}

const telemetry = computed(() => api.store.browserEphemeral.telemetry)
const counts = computed(() => telemetry.value.interactionCounts ?? EMPTY_COUNTS)
const isConsented = computed(() => Boolean(api.store.cookieState.consented && api.store.cookieState.participantId))
const heightPx = computed(() => `${api.store.dev.consoleBarHeight - 55}px`)

const recentEvents = computed(() => {
  const list = telemetry.value.interactionRecent || []
  const filtered = kindFilter.value === 'all'
    ? list
    : list.filter(ev => ev.kind === kindFilter.value)
  return [...filtered].reverse()
})

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('en-US', { hour12: false })
}

function clearRecent() {
  telemetry.value.interactionRecent.splice(0, telemetry.value.interactionRecent.length)
}
</script>

<template>
  <div class="h-full p-0 m-0 overflow-hidden">
    <div class="sd-controlbar sd-tel-bar">
      <div class="sd-tel-status">
        <span
          class="sd-tel-dot"
          :class="telemetry.interactionActive ? 'is-active' : 'is-off'"
        />
        <span class="sd-tel-stat">
          Telemetry: <strong>{{ telemetry.interactionActive ? 'Recording' : 'Idle' }}</strong>
        </span>
        <span
          v-if="telemetry.interactionActive && telemetry.interactionRoute"
          class="sd-tel-chip"
        >
          {{ telemetry.interactionRoute }}<template v-if="telemetry.interactionVisit > 0"> #{{ telemetry.interactionVisit }}</template>
        </span>
        <span class="sd-tel-chip">
          {{ telemetry.interactionEvents }} events · {{ telemetry.interactionChunksSent }} {{ telemetry.interactionChunksSent === 1 ? 'chunk' : 'chunks' }} saved
        </span>
        <span
          v-if="telemetry.interactionPending > 0"
          class="sd-tel-chip is-warn"
        >
          {{ telemetry.interactionPending }} pending
        </span>
        <span
          v-if="telemetry.domReplayActive || telemetry.domReplayChunksSent > 0"
          class="sd-tel-chip is-info"
        >
          DOM replay: {{ telemetry.domReplayChunksSent }} chunks
        </span>
      </div>

      <div class="sd-tel-controls">
        <select
          v-model="kindFilter"
          aria-label="Filter telemetry event kind"
          class="sd-tel-select"
        >
          <option value="all">
            All events
          </option>
          <option value="click">
            Clicks
          </option>
          <option value="paste">
            Pastes
          </option>
          <option value="copy">
            Copies
          </option>
          <option value="step">
            Step markers
          </option>
          <option value="blur">
            Blurs
          </option>
          <option value="visibility">
            Visibility
          </option>
          <option value="layout">
            Layout snapshots
          </option>
        </select>
        <button
          type="button"
          class="sd-tel-clear"
          title="Clear live event feed (does not delete saved telemetry)"
          @click="clearRecent"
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
      <div class="sd-tel-counters">
        <span class="sd-counter">Moves: <strong>{{ counts.moves }}</strong></span>
        <span class="sd-counter">Clicks: <strong>{{ counts.clicks }}</strong></span>
        <span class="sd-counter">Center clicks: <strong>{{ counts.centerClicks }}</strong></span>
        <span class="sd-counter">Keys: <strong>{{ counts.keys }}</strong></span>
        <span class="sd-counter">Scrolls: <strong>{{ counts.scrolls }}</strong></span>
        <span class="sd-counter">Pastes: <strong>{{ counts.pastes }}</strong></span>
        <span class="sd-counter">Copies: <strong>{{ counts.copies ?? 0 }}</strong></span>
        <span class="sd-counter">Blurs: <strong>{{ counts.blurs }}</strong></span>
        <span
          class="sd-counter"
          :class="{ 'is-error': counts.untrusted > 0 }"
        >Untrusted: <strong>{{ counts.untrusted }}</strong></span>
      </div>

      <p
        v-if="recentEvents.length === 0"
        class="sd-tel-empty"
      >
        <template v-if="telemetry.interactionActive">
          No notable interaction events recorded yet. High-frequency pointer moves are counted above; clicks, pastes,
          step markers, focus/visibility switches, and wireframe snapshots appear here.
        </template>
        <template v-else-if="api.store.config?.captureInteractions === false">
          Interaction telemetry is disabled (<code>VITE_CAPTURE_INTERACTIONS=false</code>).
        </template>
        <template v-else-if="!isConsented">
          Waiting for participant consent. Lightweight interaction telemetry starts automatically once consented.
        </template>
        <template v-else-if="api.store.browserEphemeral.otherTab">
          Paused because another tab took over this participant session.
        </template>
        <template v-else>
          Idle on this view. Capture pauses on views with <code>meta.captureInteractions: false</code> (or if the dev server needs a restart to load the tracker plugin).
        </template>
      </p>

      <ul
        v-else
        class="sd-tel-list"
      >
        <li
          v-for="(ev, idx) in recentEvents"
          :key="`${ev.time}-${idx}`"
          class="sd-tel-row"
          :class="{ 'is-untrusted': !ev.trusted, [`is-${ev.kind}`]: true }"
        >
          <span class="sd-tel-time">{{ formatTime(ev.time) }}</span>
          <span class="sd-tel-kind">{{ ev.kind }}</span>
          <span
            v-if="ev.route"
            class="sd-tel-route"
          >{{ ev.route }}</span>
          <span class="sd-tel-msg">{{ ev.detail }}</span>
          <span
            v-if="!ev.trusted"
            class="sd-untrusted-tag"
          >untrusted</span>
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

.sd-tel-chip.is-info {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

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

.sd-tel-clear {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--sd-text-muted);
  cursor: pointer;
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

.sd-tel-counters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 0.8rem;
  padding: 0.4rem 0.75rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-panel);
  font-size: 11px;
  color: var(--sd-text-muted);
}

.sd-counter strong {
  color: var(--sd-text);
  font-family: var(--font-mono), ui-monospace, monospace;
  font-variant-numeric: tabular-nums;
}

.sd-counter.is-error strong {
  color: var(--sd-error);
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

.sd-tel-row.is-untrusted {
  background: var(--sd-log-error-bg);
  border-left-color: var(--sd-log-error);
}

.sd-tel-row.is-paste,
.sd-tel-row.is-copy,
.sd-tel-row.is-blur {
  background: var(--sd-log-warn-bg);
  border-left-color: var(--sd-log-warn);
}

.sd-tel-time {
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}

.sd-tel-kind {
  text-transform: uppercase;
  font-size: 9.5px;
  font-weight: 600;
  color: var(--sd-text-muted);
  flex: 0 0 auto;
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
  flex: 1 1 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

.sd-untrusted-tag {
  font-size: 9.5px;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--sd-error-bg);
  color: var(--sd-error);
  font-weight: 600;
  flex: 0 0 auto;
}
</style>
