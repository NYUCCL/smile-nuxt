<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowRight, ChevronLeft, ChevronRight, FastForward, Film, ListVideo, Pause, Play, RefreshCw, RotateCcw,
} from 'lucide-vue-next'
import 'rrweb/dist/style.css'
import { base64ToBytes, decodeInteractionChunk } from '../../../core/telemetry/codec.js'
import {
  buildReplayAnnotations,
  computeStageScale,
  extractDomKeyEvents,
  extractDomMeta,
  findActiveFeedIndex,
  getActiveDomKeys,
} from '../../../core/telemetry/playback.js'
import { formatDuration } from './dashboardFormat.js'
import RouteOrder from './RouteOrder.vue'

const props = defineProps({
  projectId: {
    type: String,
    required: true,
  },
  participantId: {
    type: String,
    required: true,
  },
  routeOrder: {
    type: Array,
    default: () => [],
  },
  consoleEntries: {
    type: Array,
    default: () => [],
  },
})

const SPEEDS = [0.5, 1, 2, 4, 8]
const STAGE_MAX_HEIGHT = 460

const payload = ref(null)
const loading = ref(false)
const error = ref(null)
const selectedVisitKey = ref('')

const domLoading = ref(false)
const domError = ref(null)
const domEvents = ref([])
const domCorruptChunks = ref(0)
const domCache = new Map()

const stageCanvasRef = ref(null)
const replayerMountRef = ref(null)
const containerSize = ref({ w: 800, h: STAGE_MAX_HEIGHT })
const viewportSize = ref({ w: 1280, h: 720 })
const cropRect = ref(null)

const playheadMs = ref(0)
const playing = ref(false)
const fullSession = ref(false)
const skippingIdle = ref(false)
const speed = ref(1)
const skipIdle = ref(true)

let replayer = null
let rafId = null
let cropTimer = null
let advanceTimer = null
let resizeObserver = null
let rrwebPromise = null
let mountToken = 0

function clearAdvanceTimer() {
  if (advanceTimer) {
    clearTimeout(advanceTimer)
    advanceTimer = null
  }
}

function stopClockLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

function destroyReplayer() {
  mountToken += 1
  stopClockLoop()
  clearAdvanceTimer()
  if (cropTimer) {
    clearTimeout(cropTimer)
    cropTimer = null
  }
  cropRect.value = null
  playing.value = false
  skippingIdle.value = false
  if (replayer) {
    replayer.destroy()
    replayer = null
  }
  if (replayerMountRef.value) {
    replayerMountRef.value.innerHTML = ''
  }
}

/**
 * When a recording was captured inside `/dev`, crops the replay stage to the
 * experiment container (`.device-container` or `.fullscreen-container`) without
 * altering DOM layout inside the iframe, keeping cursor and fixed-position
 * dropdown portals aligned.
 */
function detectExperimentCrop() {
  const doc = replayer?.iframe?.contentDocument
  if (!doc) return
  const target = doc.querySelector('.sd-device-container, .sd-fullscreen-container, .device-container, .fullscreen-container')
  if (!target) {
    cropRect.value = null
    return
  }
  const rect = target.getBoundingClientRect()
  const vw = viewportSize.value.w
  const vh = viewportSize.value.h
  if (rect.width >= 100 && rect.height >= 100 && (rect.width < vw - 2 || rect.height < vh - 2 || rect.left > 2 || rect.top > 2)) {
    cropRect.value = {
      x: Math.max(0, Math.round(rect.left)),
      y: Math.max(0, Math.round(rect.top)),
      w: Math.min(vw, Math.round(rect.width)),
      h: Math.min(vh, Math.round(rect.height)),
    }
  }
  else {
    cropRect.value = null
  }
}

function measureStage() {
  const el = stageCanvasRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width > 0) {
    containerSize.value = {
      w: Math.max(200, Math.floor(rect.width) - 16),
      h: STAGE_MAX_HEIGHT - 16,
    }
  }
}

function startClockLoop() {
  stopClockLoop()
  const tick = () => {
    if (!replayer || !playing.value) return
    const cur = replayer.getCurrentTime()
    playheadMs.value = Math.max(0, Math.min(domMeta.value.durationMs, Math.round(cur)))
    rafId = requestAnimationFrame(tick)
  }
  rafId = requestAnimationFrame(tick)
}

const visits = computed(() => payload.value?.visits ?? [])

const recordedVisitCount = computed(() => visits.value.filter(v => v.hasDomReplay).length)

const recordedPosition = computed(() => {
  const rec = visits.value.filter(v => v.hasDomReplay)
  const idx = rec.findIndex(v => `${v.route}#${v.visit}` === selectedVisitKey.value)
  return { current: idx + 1, total: rec.length }
})

function findNextRecordedVisitIndex(fromIdx) {
  for (let i = fromIdx + 1; i < visits.value.length; i += 1) {
    if (visits.value[i].hasDomReplay) return i
  }
  return -1
}

const selectedVisitIndex = computed(() =>
  visits.value.findIndex(v => `${v.route}#${v.visit}` === selectedVisitKey.value),
)

const selectedVisit = computed(() =>
  selectedVisitIndex.value >= 0 ? visits.value[selectedVisitIndex.value] : null,
)

const decodedChunksByVisit = computed(() => {
  const raw = payload.value?.chunks ?? []
  const map = new Map()
  for (const c of raw) {
    if (!c?.stream) continue
    try {
      const decoded = decodeInteractionChunk(base64ToBytes(c.stream))
      const key = `${c.route}#${c.visit}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push({ ...decoded, route: c.route, visit: c.visit, seq: c.seq })
    }
    catch {
      // Ignore corrupt chunk
    }
  }
  return map
})

const domMeta = computed(() => extractDomMeta(domEvents.value))

const hasFullSnapshot = computed(() => domEvents.value.some(ev => ev?.type === 2))

const domKeyEvents = computed(() => extractDomKeyEvents(domEvents.value, domMeta.value.tStartWallMs))

const activeDomKeys = computed(() => getActiveDomKeys(domKeyEvents.value, playheadMs.value))

const annotations = computed(() => {
  if (!selectedVisit.value) return { markers: [], inactiveBands: [], feedEvents: [] }
  const chunks = decodedChunksByVisit.value.get(selectedVisitKey.value) ?? []
  return buildReplayAnnotations(chunks, {
    tStartWallMs: domMeta.value.tStartWallMs,
    durationMs: domMeta.value.durationMs,
    consoleEntries: props.consoleEntries,
    route: selectedVisit.value.route,
    domKeyEvents: domKeyEvents.value,
  })
})

const activeFeedIndex = computed(() => findActiveFeedIndex(annotations.value.feedEvents, playheadMs.value))

const displayViewport = computed(() =>
  cropRect.value ? { w: cropRect.value.w, h: cropRect.value.h } : viewportSize.value,
)

const stageScale = computed(() =>
  computeStageScale(
    containerSize.value.w,
    containerSize.value.h,
    displayViewport.value.w,
    displayViewport.value.h,
  ),
)

const mountStyle = computed(() => {
  const x = cropRect.value?.x ?? 0
  const y = cropRect.value?.y ?? 0
  return {
    width: `${viewportSize.value.w}px`,
    height: `${viewportSize.value.h}px`,
    transform: `scale(${stageScale.value.scale}) translate(${-x}px, ${-y}px)`,
  }
})

const progressPct = computed(() => {
  if (domMeta.value.durationMs <= 0) return 0
  return Math.min(100, Math.max(0, (playheadMs.value / domMeta.value.durationMs) * 100))
})

function pctOf(ms) {
  if (domMeta.value.durationMs <= 0) return 0
  return Math.min(100, Math.max(0, (ms / domMeta.value.durationMs) * 100))
}

function bandStyle(band) {
  const left = pctOf(band.startMs)
  const right = pctOf(band.endMs)
  return {
    left: `${left}%`,
    width: `${Math.max(0.6, right - left)}%`,
  }
}

function formatClock(ms) {
  const totalSec = Math.max(0, ms) / 1000
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`
}

async function mountReplayer(events, autoPlay = false) {
  destroyReplayer()
  if (!Array.isArray(events) || events.length === 0 || !events.some(ev => ev?.type === 2)) return

  const token = ++mountToken
  const meta = extractDomMeta(events)
  viewportSize.value = meta.viewport
  playheadMs.value = 0

  await nextTick()
  if (token !== mountToken || !replayerMountRef.value) return
  measureStage()

  rrwebPromise ||= import('rrweb')
  const rrweb = await rrwebPromise
  if (token !== mountToken || !replayerMountRef.value) return

  // rrweb Replayer requires at least 2 events to initialize cleanly
  const replayEvents = events.length === 1
    ? [events[0], { ...events[0], timestamp: events[0].timestamp + 1 }]
    : events

  replayer = new rrweb.Replayer(replayEvents, {
    root: replayerMountRef.value,
    speed: speed.value,
    skipInactive: skipIdle.value,
    inactivePeriodThreshold: 2000,
    showWarning: false,
    showDebug: false,
    triggerFocus: false,
    mouseTail: true,
    insertStyleRules: [
      '.rr-block { background: transparent !important; border: none !important; }',
    ],
  })

  replayer.on('resize', (dim) => {
    if (dim?.width > 0 && dim?.height > 0) {
      viewportSize.value = { w: Math.round(dim.width), h: Math.round(dim.height) }
      detectExperimentCrop()
    }
  })
  replayer.on('start', () => {
    playing.value = true
    startClockLoop()
  })
  replayer.on('pause', () => {
    playing.value = false
    skippingIdle.value = false
    stopClockLoop()
  })
  replayer.on('finish', () => {
    playing.value = false
    skippingIdle.value = false
    stopClockLoop()
    playheadMs.value = domMeta.value.durationMs
    if (fullSession.value) {
      const nextIdx = findNextRecordedVisitIndex(selectedVisitIndex.value)
      if (nextIdx >= 0) {
        const nextVisit = visits.value[nextIdx]
        advanceTimer = setTimeout(() => {
          advanceTimer = null
          if (fullSession.value) {
            selectVisit(`${nextVisit.route}#${nextVisit.visit}`, { autoPlay: true, keepFullSession: true })
          }
        }, 350)
      }
    }
  })
  replayer.on('skip-start', () => {
    skippingIdle.value = true
  })
  replayer.on('skip-end', () => {
    skippingIdle.value = false
  })

  // Render initial frame paused at t = 0 and detect dev-mode experiment crop once styles settle
  replayer.pause(0)
  detectExperimentCrop()
  cropTimer = setTimeout(() => {
    cropTimer = null
    if (token === mountToken) detectExperimentCrop()
  }, 150)
  if (autoPlay) {
    replayer.play(0)
  }
}

async function loadSelectedVisitDom(autoPlay = false) {
  destroyReplayer()
  domError.value = null
  domEvents.value = []
  domCorruptChunks.value = 0

  const v = selectedVisit.value
  if (!v || !v.hasDomReplay) return

  const key = `${v.route}#${v.visit}`
  if (domCache.has(key)) {
    const cached = domCache.get(key)
    domEvents.value = cached.events
    domCorruptChunks.value = cached.corruptChunkCount
    await mountReplayer(cached.events, autoPlay)
    return
  }

  domLoading.value = true
  try {
    const res = await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/participants/${encodeURIComponent(props.participantId)}/dom-replay?route=${encodeURIComponent(v.route)}&visit=${encodeURIComponent(String(v.visit))}`,
    )
    const events = Array.isArray(res?.events) ? res.events : []
    const corruptChunkCount = Number(res?.corruptChunkCount) || 0
    domCache.set(key, { events, corruptChunkCount })
    if (selectedVisitKey.value === key) {
      domEvents.value = events
      domCorruptChunks.value = corruptChunkCount
      await mountReplayer(events, autoPlay)
    }
  }
  catch (err) {
    domError.value = err?.statusMessage || err?.message || 'Failed to load DOM replay'
  }
  finally {
    domLoading.value = false
  }
}

async function loadInteractions() {
  if (!props.projectId || !props.participantId) return
  fullSession.value = false
  destroyReplayer()
  domCache.clear()
  domEvents.value = []
  domError.value = null
  loading.value = true
  error.value = null
  try {
    payload.value = await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/participants/${encodeURIComponent(props.participantId)}/interactions?includeStreams=1`,
    )
    const list = payload.value?.visits ?? []
    // Prefer the first visit that has a DOM recording; otherwise select the first visit
    const preferred = list.find(v => v.hasDomReplay) || list[0]
    selectedVisitKey.value = preferred ? `${preferred.route}#${preferred.visit}` : ''
    await loadSelectedVisitDom()
  }
  catch (err) {
    error.value = err?.statusMessage || err?.message || 'Failed to load playback data'
    payload.value = null
    selectedVisitKey.value = ''
  }
  finally {
    loading.value = false
  }
}

watch(() => props.participantId, () => {
  payload.value = null
  selectedVisitKey.value = ''
  loadInteractions()
})

watch(speed, (val) => {
  replayer?.setConfig({ speed: val })
})

watch(skipIdle, (val) => {
  replayer?.setConfig({ skipInactive: val })
})

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measureStage)
    if (stageCanvasRef.value) resizeObserver.observe(stageCanvasRef.value)
  }
  loadInteractions()
})

watch(stageCanvasRef, (el) => {
  if (resizeObserver && el) {
    resizeObserver.disconnect()
    resizeObserver.observe(el)
    measureStage()
  }
})

onBeforeUnmount(() => {
  destroyReplayer()
  resizeObserver?.disconnect()
  resizeObserver = null
})

function selectVisit(key, { autoPlay = false, keepFullSession = false } = {}) {
  clearAdvanceTimer()
  if (!keepFullSession) {
    fullSession.value = false
  }
  if (key === selectedVisitKey.value) return
  selectedVisitKey.value = key
  playheadMs.value = 0
  loadSelectedVisitDom(autoPlay)
}

function selectFullSession() {
  clearAdvanceTimer()
  const firstRec = visits.value.find(v => v.hasDomReplay)
  if (!firstRec) return
  fullSession.value = true
  const firstKey = `${firstRec.route}#${firstRec.visit}`
  if (selectedVisitKey.value !== firstKey) {
    selectVisit(firstKey, { autoPlay: false, keepFullSession: true })
  }
  else if (replayer) {
    playheadMs.value = 0
    replayer.pause(0)
  }
}

function stepVisit(delta) {
  const idx = selectedVisitIndex.value + delta
  if (idx < 0 || idx >= visits.value.length) return
  const v = visits.value[idx]
  selectVisit(`${v.route}#${v.visit}`)
}

function togglePlay() {
  if (fullSession.value) {
    if (playing.value) {
      clearAdvanceTimer()
      replayer?.pause()
      return
    }
    const firstRec = visits.value.find(v => v.hasDomReplay)
    if (!firstRec) return
    const atEndOfVisit = playheadMs.value >= domMeta.value.durationMs
    if (atEndOfVisit) {
      const nextIdx = findNextRecordedVisitIndex(selectedVisitIndex.value)
      const targetVisit = nextIdx >= 0 ? visits.value[nextIdx] : firstRec
      const targetKey = `${targetVisit.route}#${targetVisit.visit}`
      if (selectedVisitKey.value !== targetKey) {
        selectVisit(targetKey, { autoPlay: true, keepFullSession: true })
        return
      }
      playheadMs.value = 0
      replayer?.play(0)
      return
    }
    if (!replayer || domMeta.value.durationMs <= 0) return
    replayer.play(playheadMs.value)
    return
  }

  if (!replayer || domMeta.value.durationMs <= 0) return
  if (playing.value) {
    replayer.pause()
    return
  }
  const offset = playheadMs.value >= domMeta.value.durationMs ? 0 : playheadMs.value
  playheadMs.value = offset
  replayer.play(offset)
}

function restart() {
  clearAdvanceTimer()
  if (fullSession.value) {
    const firstRec = visits.value.find(v => v.hasDomReplay)
    if (firstRec) {
      const firstKey = `${firstRec.route}#${firstRec.visit}`
      if (selectedVisitKey.value !== firstKey) {
        selectVisit(firstKey, { autoPlay: false, keepFullSession: true })
        return
      }
    }
  }
  if (!replayer) return
  playheadMs.value = 0
  replayer.pause(0)
}

function seekTo(ms) {
  const clamped = Math.max(0, Math.min(domMeta.value.durationMs, Number(ms) || 0))
  playheadMs.value = clamped
  if (!replayer) return
  if (playing.value) replayer.play(clamped)
  else replayer.pause(clamped)
}

function onScrubInput(e) {
  seekTo(Number(e.target.value))
}

function onPanelKeydown(e) {
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return
  if (e.code === 'Space') {
    e.preventDefault()
    togglePlay()
  }
  else if (e.code === 'ArrowLeft') {
    e.preventDefault()
    seekTo(playheadMs.value - 1000)
  }
  else if (e.code === 'ArrowRight') {
    e.preventDefault()
    seekTo(playheadMs.value + 1000)
  }
}
</script>

<template>
  <div
    class="sd-pb-panel"
    tabindex="0"
    @keydown="onPanelKeydown"
  >
    <div class="sd-card">
      <div class="sd-pb-head">
        <div class="sd-card-title">
          <Play class="size-3.5 shrink-0" />
          Session Playback
          <span
            v-if="recordedVisitCount > 0"
            class="sd-mode-pill"
          >DOM Replay</span>
          <span
            v-if="visits.length > 0"
            class="sd-muted"
          >· {{ recordedVisitCount }}/{{ visits.length }} {{ visits.length === 1 ? 'visit' : 'visits' }} recorded</span>
        </div>
        <button
          type="button"
          class="sd-icon-btn"
          title="Reload playback data"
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
        Loading playback sessions…
      </p>
      <template v-else-if="visits.length === 0">
        <p class="sd-help">
          No DOM recordings are stored for this participant. Enable opt-in DOM replay per route with
          <code>meta: &#123; recordDOM: true &#125;</code> or globally with <code>VITE_RECORD_DOM=true</code>.
        </p>
        <p class="sd-help">
          Note: DOM replay works for standard HTML, forms, and Vue views; high-frame-rate
          <code>&lt;canvas&gt;</code> or WebGL tasks are not captured cleanly by DOM snapshots.
        </p>
        <RouteOrder
          v-if="routeOrder.length > 0"
          :route-order="routeOrder"
        />
      </template>

      <template v-else>
        <!-- Chronological visit sequence strip -->
        <div
          class="sd-visit-pills"
          role="tablist"
          aria-label="Participant route visits"
        >
          <template v-if="recordedVisitCount > 0">
            <button
              type="button"
              role="tab"
              class="sd-visit-pill sd-session-pill is-has-dom"
              :aria-selected="fullSession"
              :class="{ active: fullSession }"
              title="Play all recorded visits in sequence"
              @click="selectFullSession"
            >
              <ListVideo class="size-3 sd-dom-icon" />
              <span>Full session</span>
              <span class="sd-pill-count">{{ recordedVisitCount }}</span>
            </button>
            <span
              class="sd-seq-divider"
              aria-hidden="true"
            />
          </template>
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
              role="tab"
              class="sd-visit-pill"
              :aria-selected="!fullSession && selectedVisitKey === `${v.route}#${v.visit}`"
              :class="{
                'active': !fullSession && selectedVisitKey === `${v.route}#${v.visit}`,
                'is-current': fullSession && selectedVisitKey === `${v.route}#${v.visit}`,
                'is-has-dom': v.hasDomReplay,
              }"
              @click="selectVisit(`${v.route}#${v.visit}`)"
            >
              <span class="sd-seq-num">{{ idx + 1 }}</span>
              <Film
                v-if="v.hasDomReplay"
                class="size-3 sd-dom-icon"
              />
              <span>{{ v.route }}</span>
              <span
                v-if="v.visit > 0"
                class="sd-pill-sub"
              >#{{ v.visit }}</span>
              <span
                v-if="v.tStart != null && v.tEnd != null && v.tEnd >= v.tStart"
                class="sd-pill-count"
              >{{ formatDuration(v.tEnd - v.tStart) }}</span>
            </button>
          </template>
        </div>

        <!-- Visit without DOM recording -->
        <div
          v-if="selectedVisit && !selectedVisit.hasDomReplay"
          class="sd-no-dom-box"
        >
          <p class="sd-no-dom-title">
            No DOM recording for <code class="sd-mono">{{ selectedVisit.route }}</code>
          </p>
          <p class="sd-help">
            Add <code>meta: &#123; recordDOM: true &#125;</code> to this route in <code>design.js</code> (or set
            <code>VITE_RECORD_DOM=true</code>) to capture full page DOM replay for future sessions.
            Inputs are masked by default; add class <code>smile-no-record</code> to exclude sensitive elements.
          </p>
          <p class="sd-help">
            DOM replay is intended for HTML/form/Vue views; custom <code>&lt;canvas&gt;</code> or WebGL tasks
            are not replayed faithfully by DOM snapshots. Interaction kinematics and flags for this visit are
            still available in the <strong>Telemetry &amp; Signals</strong> tab.
          </p>
        </div>

        <!-- Recorded DOM replay stage -->
        <template v-else>
          <div class="sd-stage-wrap">
            <div class="sd-stage-bar">
              <div class="sd-stage-bar-left">
                <span class="sd-stage-route sd-mono">
                  {{ selectedVisit.route }}<template v-if="selectedVisit.visit > 0"> #{{ selectedVisit.visit }}</template>
                </span>
                <span class="sd-stage-dim sd-mono">{{ displayViewport.w }}×{{ displayViewport.h }}</span>
                <span
                  v-if="domEvents.length > 0"
                  class="sd-stage-dim sd-mono"
                >{{ domEvents.length }} DOM events</span>
              </div>
              <div class="sd-stage-bar-right">
                <span
                  v-if="fullSession"
                  class="sd-stage-chip is-session"
                >Session {{ recordedPosition.current }}/{{ recordedPosition.total }}</span>
                <span
                  v-if="cropRect"
                  class="sd-stage-chip is-crop"
                  title="Recorded in /dev mode; cropped to the experiment viewport"
                >Experiment viewport</span>
                <span
                  v-if="domCorruptChunks > 0"
                  class="sd-stage-chip is-skip"
                  title="One or more stored DOM replay chunks failed to decompress or parse and were skipped"
                >{{ domCorruptChunks }} corrupt {{ domCorruptChunks === 1 ? 'chunk' : 'chunks' }} skipped</span>
                <span
                  v-if="skippingIdle"
                  class="sd-stage-chip is-skip"
                >Skipping idle…</span>
              </div>
            </div>

            <div
              ref="stageCanvasRef"
              class="sd-stage-canvas"
            >
              <p
                v-if="domError"
                class="sd-help is-error"
              >
                {{ domError }}
              </p>
              <p
                v-else-if="domLoading"
                class="sd-help"
              >
                Loading DOM replay…
              </p>
              <p
                v-else-if="domEvents.length === 0"
                class="sd-help"
              >
                No DOM events stored in this visit.
              </p>
              <p
                v-else-if="!hasFullSnapshot"
                class="sd-help is-error"
              >
                DOM replay is missing its initial full snapshot (the first chunk may have been lost or corrupted), so this visit cannot be rendered.
              </p>
              <div
                v-show="!domLoading && !domError && domEvents.length > 0 && hasFullSnapshot"
                class="sd-stage-scaler"
                :style="{ width: `${stageScale.scaledW}px`, height: `${stageScale.scaledH}px` }"
                @click="togglePlay"
              >
                <div
                  ref="replayerMountRef"
                  class="sd-rrweb-mount"
                  :style="mountStyle"
                />
                <div
                  v-if="activeDomKeys.length > 0"
                  class="sd-key-hud"
                  aria-label="Active keypresses"
                >
                  <kbd
                    v-for="k in activeDomKeys"
                    :key="k.id"
                    class="sd-keycap"
                    :class="{ 'is-latest': k.isLatest }"
                  >{{ k.label }}</kbd>
                </div>
              </div>
            </div>
          </div>

          <!-- Scrubber with blur/hidden bands + interaction/console markers -->
          <div class="sd-scrub-wrap">
            <div class="sd-scrub-track">
              <span
                v-for="(band, i) in annotations.inactiveBands"
                :key="`band-${i}`"
                class="sd-band"
                :class="`is-${band.kind}`"
                :style="bandStyle(band)"
                :title="`${band.kind === 'hidden' ? 'Tab hidden' : 'Window blurred'} (${formatDuration(band.endMs - band.startMs)})`"
              />
              <span
                class="sd-scrub-fill"
                :style="{ width: `${progressPct}%` }"
              />
              <span
                v-for="(m, i) in annotations.markers"
                :key="`mk-${i}`"
                class="sd-marker"
                :class="`is-${m.kind}`"
                :style="{ left: `${pctOf(m.relMs)}%` }"
                :title="`${formatClock(m.relMs)} — ${m.label}`"
              />
            </div>
            <input
              type="range"
              class="sd-scrub-input"
              aria-label="Playback timeline scrubber"
              :min="0"
              :max="Math.max(1, domMeta.durationMs)"
              :step="10"
              :value="Math.round(playheadMs)"
              :disabled="domMeta.durationMs <= 0"
              @input="onScrubInput"
            >
          </div>

          <!-- Transport controls -->
          <div class="sd-controls">
            <div class="sd-controls-left">
              <button
                type="button"
                class="sd-play-btn"
                :disabled="domMeta.durationMs <= 0 || domLoading"
                :aria-label="playing ? 'Pause' : (fullSession ? 'Play all' : 'Play')"
                @click="togglePlay"
              >
                <Pause
                  v-if="playing"
                  class="size-3.5"
                />
                <Play
                  v-else
                  class="size-3.5"
                />
                <span>{{ playing ? 'Pause' : (fullSession ? 'Play all' : 'Play') }}</span>
              </button>
              <button
                type="button"
                class="sd-ctrl-btn"
                title="Restart visit"
                aria-label="Restart visit"
                :disabled="domEvents.length === 0"
                @click="restart"
              >
                <RotateCcw class="size-3.5" />
              </button>
              <button
                type="button"
                class="sd-ctrl-btn"
                title="Previous visit"
                aria-label="Previous visit"
                :disabled="selectedVisitIndex <= 0"
                @click="stepVisit(-1)"
              >
                <ChevronLeft class="size-3.5" />
              </button>
              <button
                type="button"
                class="sd-ctrl-btn"
                title="Next visit"
                aria-label="Next visit"
                :disabled="selectedVisitIndex < 0 || selectedVisitIndex >= visits.length - 1"
                @click="stepVisit(1)"
              >
                <ChevronRight class="size-3.5" />
              </button>
              <span class="sd-clock sd-mono">{{ formatClock(playheadMs) }} / {{ formatClock(domMeta.durationMs) }}</span>
            </div>

            <div class="sd-controls-right">
              <div
                class="sd-seg sd-speed-group"
                role="group"
                aria-label="Playback speed"
              >
                <button
                  v-for="s in SPEEDS"
                  :key="s"
                  type="button"
                  class="sd-seg-btn sd-speed-btn"
                  :class="{ active: speed === s }"
                  @click="speed = s"
                >
                  {{ s }}×
                </button>
              </div>
              <button
                type="button"
                class="sd-toggle-btn"
                :class="{ active: skipIdle }"
                :aria-pressed="skipIdle"
                title="Skip quiet intervals longer than 2 seconds"
                @click="skipIdle = !skipIdle"
              >
                <FastForward class="size-3" />
                <span>Skip idle</span>
              </button>
            </div>
          </div>

          <!-- Legend -->
          <div
            v-if="annotations.markers.length > 0 || annotations.inactiveBands.length > 0"
            class="sd-legend"
          >
            <span class="sd-leg-item"><i class="sd-leg-dot is-click" /> Click</span>
            <span class="sd-leg-item"><i class="sd-leg-dot is-key" /> Key</span>
            <span class="sd-leg-item"><i class="sd-leg-dot is-step" /> Step</span>
            <span class="sd-leg-item"><i class="sd-leg-dot is-paste" /> Paste / Copy</span>
            <span class="sd-leg-item"><i class="sd-leg-dot is-blur" /> Blur / Hidden</span>
            <span class="sd-leg-item"><i class="sd-leg-dot is-error" /> Error / Untrusted</span>
          </div>

          <!-- Synchronized discrete event feed -->
          <div
            v-if="annotations.feedEvents.length > 0"
            class="sd-feed-wrap"
          >
            <div class="sd-feed-head">
              <span>Synchronized Events ({{ annotations.feedEvents.length }})</span>
              <span class="sd-muted">Click any row to seek</span>
            </div>
            <div class="sd-feed-list">
              <button
                v-for="(ev, idx) in annotations.feedEvents"
                :key="ev.id"
                type="button"
                class="sd-feed-row"
                :class="{ active: idx === activeFeedIndex }"
                @click="seekTo(ev.relMs)"
              >
                <span class="sd-feed-time sd-mono">{{ formatClock(ev.relMs) }}</span>
                <span
                  class="sd-feed-kind"
                  :class="`is-${ev.kind}`"
                >{{ ev.label }}</span>
                <span class="sd-feed-detail truncate">{{ ev.detail }}</span>
              </button>
            </div>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.sd-pb-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  outline: none;
}

.sd-card {
  background: var(--sd-panel);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  padding: 0.75rem 0.85rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.sd-pb-head {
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

.sd-mode-pill {
  font-size: 10px;
  font-weight: 500;
  padding: 0.05rem 0.38rem;
  border-radius: 4px;
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-muted {
  color: var(--sd-text-muted);
  font-weight: 400;
}

.sd-help.is-error {
  color: var(--sd-error);
}

.sd-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: var(--sd-radius);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-icon-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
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

.sd-visit-pill.is-has-dom {
  color: var(--sd-text);
}

.sd-visit-pill:hover {
  background: var(--sd-hover);
}

.sd-visit-pill.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
}

.sd-visit-pill.is-current {
  border-color: var(--sd-accent);
  color: var(--sd-text);
}

.sd-dom-icon {
  color: var(--sd-ok);
}

.sd-pill-sub {
  font-size: 10px;
  color: var(--sd-text-muted);
}

.sd-pill-count {
  font-size: 10px;
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text-muted);
}

.sd-no-dom-box {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.85rem 1rem;
  border-radius: var(--sd-radius);
  border: 1px dashed var(--sd-line);
  background: var(--sd-bg);
}

.sd-no-dom-title {
  margin: 0;
  font-size: var(--sd-font-sm);
  font-weight: 600;
  color: var(--sd-text);
}

/* Stage bezel */
.sd-stage-wrap {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
  background: var(--sd-stage);
}

.sd-stage-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.4rem;
  padding: 0.3rem 0.6rem;
  background: var(--sd-chrome);
  border-bottom: 1px solid var(--sd-line);
  font-size: 11px;
}

.sd-stage-bar-left,
.sd-stage-bar-right {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}

.sd-stage-route {
  font-weight: 600;
  color: var(--sd-text);
}

.sd-stage-dim {
  color: var(--sd-text-muted);
  font-size: 10.5px;
}

.sd-stage-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.22rem;
  padding: 0.05rem 0.38rem;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 500;
}

.sd-stage-chip.is-skip {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-stage-chip.is-crop {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-stage-chip.is-session {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-stage-canvas {
  position: relative;
  width: 100%;
  min-height: 280px;
  max-height: 460px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0.5rem;
  overflow: hidden;
}

.sd-stage-scaler {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--sd-line);
  border-radius: 4px;
  background: var(--sd-bg);
  cursor: pointer;
}

.sd-rrweb-mount {
  transform-origin: top left;
  pointer-events: none;
}

.sd-rrweb-mount :deep(.replayer-wrapper) {
  position: relative;
}

.sd-rrweb-mount :deep(iframe) {
  border: none;
  display: block;
}

.sd-rrweb-mount :deep(.replayer-mouse::after) {
  background: var(--sd-accent);
}

/* Floating keypress popover overlay */
.sd-key-hud {
  position: absolute;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  z-index: 20;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.5rem;
  border-radius: var(--sd-radius);
  background: var(--sd-panel);
  border: 1px solid var(--sd-line);
  box-shadow: var(--sd-float-shadow);
}

.sd-keycap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 28px;
  padding: 0 0.5rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  border-bottom-width: 2.5px;
  background: var(--sd-bg);
  color: var(--sd-text);
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  opacity: 0.62;
}

.sd-keycap.is-latest {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
  opacity: 1;
}

/* Scrubber */
.sd-scrub-wrap {
  position: relative;
  height: 22px;
  display: flex;
  align-items: center;
}

.sd-scrub-track {
  position: relative;
  width: 100%;
  height: 10px;
  border-radius: 999px;
  background: var(--sd-panel-2);
  border: 1px solid var(--sd-line);
  overflow: hidden;
}

.sd-scrub-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: var(--sd-accent);
  opacity: 0.35;
  pointer-events: none;
}

.sd-band {
  position: absolute;
  top: 0;
  bottom: 0;
  pointer-events: none;
}

.sd-band.is-blur {
  background: var(--sd-warn);
  opacity: 0.35;
}

.sd-band.is-hidden {
  background: var(--sd-error);
  opacity: 0.32;
}

.sd-marker {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2.5px;
  transform: translateX(-50%);
  pointer-events: none;
}

.sd-marker.is-click {
  background: var(--sd-accent);
}

.sd-marker.is-key {
  background: var(--sd-info);
}

.sd-marker.is-step {
  background: var(--sd-ok);
}

.sd-marker.is-paste,
.sd-marker.is-copy,
.sd-marker.is-warn {
  background: var(--sd-warn);
}

.sd-marker.is-error,
.sd-marker.is-untrusted {
  background: var(--sd-error);
  width: 3px;
}

.sd-scrub-input {
  position: absolute;
  inset: 0;
  width: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

/* Controls */
.sd-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sd-controls-left,
.sd-controls-right {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.sd-play-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  height: var(--sd-control-h);
  padding: 0 0.6rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-accent);
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  font-size: var(--sd-font-xs);
  font-weight: 600;
  cursor: pointer;
}

.sd-play-btn:hover:not(:disabled) {
  background: var(--sd-selected-hover);
}

.sd-play-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.sd-ctrl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--sd-control-h);
  height: var(--sd-control-h);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-ctrl-btn:hover:not(:disabled) {
  background: var(--sd-hover);
}

.sd-ctrl-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.sd-clock {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  margin-left: 0.25rem;
}

.sd-speed-btn {
  padding: 0 0.4rem;
  font-size: 10.5px;
  font-family: var(--font-mono), ui-monospace, monospace;
}

.sd-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  height: var(--sd-control-h);
  padding: 0 0.5rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  cursor: pointer;
}

.sd-toggle-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-toggle-btn.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
  font-weight: 500;
}

/* Legend */
.sd-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  font-size: 10.5px;
  color: var(--sd-text-muted);
}

.sd-leg-item {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.sd-leg-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
}

.sd-leg-dot.is-click {
  background: var(--sd-accent);
}

.sd-leg-dot.is-key {
  background: var(--sd-info);
}

.sd-leg-dot.is-step {
  background: var(--sd-ok);
}

.sd-leg-dot.is-paste {
  background: var(--sd-warn);
}

.sd-leg-dot.is-blur {
  background: var(--sd-warn);
  opacity: 0.5;
}

.sd-leg-dot.is-error {
  background: var(--sd-error);
}

/* Event feed */
.sd-feed-wrap {
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
  background: var(--sd-bg);
}

.sd-feed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.3rem 0.55rem;
  background: var(--sd-chrome);
  border-bottom: 1px solid var(--sd-line);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--sd-text-muted);
}

.sd-feed-list {
  max-height: 170px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.sd-feed-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  text-align: left;
  padding: 0.28rem 0.55rem;
  border-bottom: 1px solid var(--sd-line);
  font-size: 11px;
  color: var(--sd-text);
  cursor: pointer;
}

.sd-feed-row:last-child {
  border-bottom: none;
}

.sd-feed-row:hover {
  background: var(--sd-hover);
}

.sd-feed-row.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
}

.sd-feed-time {
  flex: 0 0 auto;
  font-size: 10.5px;
  color: var(--sd-text-muted);
  min-width: 2.9rem;
}

.sd-feed-kind {
  flex: 0 0 auto;
  font-size: 9.5px;
  font-weight: 600;
  text-transform: uppercase;
  padding: 0.05rem 0.35rem;
  border-radius: 4px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
}

.sd-feed-kind.is-click,
.sd-feed-kind.is-key {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-feed-kind.is-step {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.sd-feed-kind.is-paste,
.sd-feed-kind.is-copy,
.sd-feed-kind.is-blur,
.sd-feed-kind.is-warn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.sd-feed-kind.is-error,
.sd-feed-kind.is-untrusted,
.sd-feed-kind.is-hidden {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.sd-feed-detail {
  flex: 1;
  min-width: 0;
}
</style>
