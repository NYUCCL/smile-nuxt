<script setup>
import { computed, ref } from 'vue'
import { ChevronDown, ChevronRight } from 'lucide-vue-next'
import useAPI from '../../../composables/useAPI'
import { useComponentSources, resolveComponentSource } from '../../../composables/useComponentSources'

const api = useAPI()
const { sources: componentSources } = useComponentSources()
const showSourcePath = ref(false)

/** The timeline's entry for the current path (what design.js set, plus defaults), or null */
const view = computed(() => api._resolveTimelineRoute?.() ?? null)
const meta = computed(() => view.value?.meta ?? {})

/** The experiment's path, without the /dev or /presentation prefix */
const path = computed(() => (api.route?.path ?? '').replace(/^\/(dev|presentation)(\/|$)/, '/') || '/')

const open = computed({
  get: () => api.store.dev.viewInfoOpen !== false,
  set: (value) => {
    api.store.dev.viewInfoOpen = value
  },
})

/** The component's name: built-ins are given as a string, others as the component */
const component = computed(() => {
  const c = view.value?.component
  if (!c) return null
  if (typeof c === 'string') return c
  return c.__name || c.name || 'Component'
})

/** Where the View's component file comes from (built-in, project, or library, #50) */
const source = computed(() => resolveComponentSource(view.value?.component, componentSources.value))
const sourceBadge = computed(() => {
  const s = source.value
  if (!s) return null
  if (s.origin === 'module') {
    return {
      label: 'built-in',
      kind: 'neutral',
      title: `${s.packageName || '@nyuccl/smile-nuxt'} built-in: ${s.displayPath}`,
    }
  }
  if (s.origin === 'library') {
    const pkg = s.packageName || 'library'
    return {
      label: `from ${pkg}`,
      kind: 'info',
      title: `${pkg}: ${s.displayPath}`,
    }
  }
  return {
    label: s.overridesBuiltin ? 'project override' : 'project',
    kind: 'ok',
    title: `${s.overridesBuiltin ? 'Project override of built-in' : 'Project component'}: ${s.displayPath}`,
  }
})

/** Where the View is in the sequence */
const sequence = computed(() => {
  if (!view.value || view.value.redirect) return null
  if (meta.value.sequential === false) return { outside: true }
  return { prev: meta.value.prev || null, next: meta.value.next || null }
})

/** What a participant needs to see the View */
const access = computed(() => {
  const m = meta.value
  const out = []
  if (m.requiresConsent) out.push({ label: 'consent', title: 'requiresConsent: only for participants who have consented' })
  if (m.requiresDone) out.push({ label: 'done', title: 'requiresDone: only for participants who have finished' })
  if (m.requiresWithdraw) out.push({ label: 'withdrawn', title: 'requiresWithdraw: only for participants who have withdrawn' })
  if (m.allowAlways) {
    out.push({
      label: 'always allowed',
      title: 'allowAlways: can be opened from any View. Once the participant is in the study it is not added to routeOrder and does not become their place.',
      kind: 'info',
    })
  }
  return out
})

/** What leaving the View (or, for resetApp, entering it) changes */
const effects = computed(() => {
  const m = meta.value
  const out = []
  if (m.setConsented) out.push({ label: 'sets consented', title: 'setConsented: leaving this View marks the participant as consented and creates their record' })
  if (m.setDone) out.push({ label: 'sets done', title: 'setDone: leaving this View marks the participant as done' })
  if (m.resetApp) out.push({ label: 'resets app', title: 'resetApp: entering this View resets the participant\'s state' })
  return out
})

/** Whether pointer and key events are being recorded here (for playback) */
const interactions = computed(() => {
  const store = api.store
  const tel = store.browserEphemeral?.telemetry
  if (store.config?.captureInteractions === false) {
    return { state: 'off', label: 'Off', detail: 'captureInteractions is off in the config' }
  }
  if (meta.value.captureInteractions === false) {
    return { state: 'off', label: 'Off for this View', detail: 'meta.captureInteractions is false' }
  }
  if (tel?.interactionActive) return { state: 'ok', label: 'Recording', detail: 'Pointer, click, key and scroll events are recorded for playback' }
  if (!store.cookieState?.consented) {
    return { state: 'wait', label: 'Starts after consent', detail: 'Nothing is recorded until the participant consents' }
  }
  return { state: 'wait', label: 'Not recording', detail: 'On for this View, but the recorder is not running (no participant yet, or another tab is open)' }
})

/** How many times this View has been entered (each one is a visit_N in its page data) */
const visits = computed(() => {
  const name = view.value?.name
  if (!name) return 0
  return (api.store.data?.routeOrder ?? []).filter(entry => entry?.route === name).length
})

const preload = computed(() => {
  const p = view.value?.preload
  if (!p) return null
  return Array.isArray(p) ? p : [p]
})

const props = computed(() => Object.keys(view.value?.props ?? {}))

/** Any other meta field set in design.js, shown as written */
const KNOWN = new Set([
  'next', 'prev', 'type', 'sequential', 'level', 'root', 'requiresConsent', 'requiresDone', 'requiresWithdraw',
  'allowAlways', 'setConsented', 'setDone', 'resetApp', 'captureInteractions',
])
const other = computed(() => Object.entries(meta.value)
  .filter(([key, value]) => !KNOWN.has(key) && value !== undefined)
  .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`))
</script>

<template>
  <!-- The current View: what design.js says about it -->
  <div class="sd-view-info">
    <button
      type="button"
      class="sd-section sd-view-head"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="sd-view-title">
        <component :is="open ? ChevronDown : ChevronRight" />
        View
        <span class="sd-mono truncate">{{ view?.name ?? 'none' }}</span>
      </span>
      <span class="sd-mono truncate">{{ path }}</span>
    </button>

    <template v-if="open">
      <p
        v-if="!view"
        class="sd-help sd-view-empty"
      >
        This path is not a View in the timeline.
      </p>
      <p
        v-else-if="view.redirect"
        class="sd-help sd-view-empty"
      >
        Redirects to <span class="sd-mono">{{ view.redirect }}</span>.
      </p>
      <dl
        v-else
        class="sd-view-rows"
      >
        <dt class="sd-label">
          Component
        </dt>
        <dd class="sd-mono truncate">
          {{ component }}
        </dd>

        <template v-if="source && sourceBadge">
          <dt class="sd-label">
            Source
          </dt>
          <dd class="sd-view-source">
            <button
              type="button"
              class="sd-view-source-btn"
              :title="sourceBadge.title"
              :aria-expanded="showSourcePath"
              data-testid="view-source-trigger"
              @click="showSourcePath = !showSourcePath"
            >
              <span
                class="sd-view-chip sd-view-source-chip"
                :data-kind="sourceBadge.kind"
                :data-origin="source.origin"
                data-testid="view-source-chip"
              >{{ sourceBadge.label }}</span>
              <span class="sd-mono truncate">{{ source.fileName }}</span>
            </button>
            <div
              v-if="showSourcePath"
              class="sd-view-source-path sd-mono"
              data-testid="view-source-path"
            >
              {{ source.displayPath }}
            </div>
          </dd>
        </template>

        <dt class="sd-label">
          Sequence
        </dt>
        <dd
          v-if="sequence.outside"
          title="Added with registerView(): not part of the sequence, so it has no previous or next View"
        >
          Outside the sequence
        </dd>
        <dd
          v-else
          class="sd-view-seq sd-mono"
        >
          <span
            class="truncate"
            :title="`Previous View: ${sequence.prev ?? 'none (the start)'}`"
          >← {{ sequence.prev ?? 'start' }}</span>
          <span
            class="truncate"
            :title="`Next View: ${sequence.next ?? 'none (the end)'}`"
          >{{ sequence.next ?? 'end' }} →</span>
        </dd>

        <dt class="sd-label">
          Requires
        </dt>
        <dd class="sd-view-chips">
          <span
            v-for="item in access"
            :key="item.label"
            class="sd-view-chip"
            :data-kind="item.kind"
            :title="item.title"
          >{{ item.label }}</span>
          <span
            v-if="!access.length"
            class="sd-label"
          >nothing</span>
        </dd>

        <template v-if="effects.length">
          <dt class="sd-label">
            Effects
          </dt>
          <dd class="sd-view-chips">
            <span
              v-for="item in effects"
              :key="item.label"
              class="sd-view-chip"
              data-kind="warn"
              :title="item.title"
            >{{ item.label }}</span>
          </dd>
        </template>

        <dt class="sd-label">
          Playback
        </dt>
        <dd
          class="sd-view-state"
          :data-state="interactions.state"
          :title="interactions.detail"
        >
          <span class="sd-view-dot" />{{ interactions.label }}
        </dd>

        <dt class="sd-label">
          Visits
        </dt>
        <dd
          class="sd-mono"
          title="How many times this View has been entered. A reload counts. Data recorded now goes into the last one's visit_N."
        >
          {{ visits }}
        </dd>

        <template v-if="preload">
          <dt class="sd-label">
            Preload
          </dt>
          <dd
            class="sd-mono truncate"
            :title="preload.join('\n')"
          >
            {{ preload.join(', ') }}
          </dd>
        </template>

        <template v-if="props.length">
          <dt class="sd-label">
            Props
          </dt>
          <dd
            class="sd-mono truncate"
            :title="props.join(', ')"
          >
            {{ props.join(', ') }}
          </dd>
        </template>

        <template v-if="other.length">
          <dt class="sd-label">
            Other meta
          </dt>
          <dd
            class="sd-mono truncate"
            :title="other.join('\n')"
          >
            {{ other.join(', ') }}
          </dd>
        </template>
      </dl>
    </template>
  </div>
</template>

<style scoped>
.sd-view-info {
  border-bottom: 1px solid var(--sd-line);
}

.sd-view-head {
  width: 100%;
  border-top: 0;
  text-align: left;
  cursor: pointer;
}
.sd-view-info:has(.sd-view-head[aria-expanded='false']) {
  border-bottom: 0;
}
.sd-view-head:hover {
  background-color: var(--sd-hover);
}
.sd-view-title {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.sd-view-title svg {
  flex: none;
  width: 12px;
  height: 12px;
  margin-left: -6px;
  color: var(--sd-text-muted);
}
.sd-view-title .sd-mono {
  color: var(--sd-text);
}
.sd-view-head > .sd-mono {
  flex: 0 1 auto;
  min-width: 0;
}

.sd-view-empty {
  padding: 8px 12px;
}

.sd-view-rows {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: 3px 10px;
  padding: 8px 12px;
  font-size: var(--sd-font-sm);
  color: var(--sd-text);
}

/* Previous at the left, next at the right; each shortens on its own */
.sd-view-seq {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.sd-view-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.sd-view-chip {
  padding: 0 6px;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  font-size: var(--sd-font-xs);
  line-height: 1.6;
  white-space: nowrap;
}
.sd-view-chip[data-kind='info'] {
  border-color: transparent;
  color: var(--sd-info);
  background-color: var(--sd-info-bg);
}
.sd-view-chip[data-kind='ok'] {
  border-color: transparent;
  color: var(--sd-ok);
  background-color: var(--sd-ok-bg);
}
.sd-view-chip[data-kind='neutral'] {
  color: var(--sd-text-muted);
  background-color: var(--sd-chrome);
}
.sd-view-chip[data-kind='warn'] {
  border-color: transparent;
  color: var(--sd-warn);
  background-color: var(--sd-warn-bg);
}

.sd-view-source {
  min-width: 0;
}
.sd-view-source-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.sd-view-source-btn:hover .sd-mono {
  text-decoration: underline;
}
.sd-view-source-chip {
  flex: none;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sd-view-source-path {
  margin-top: 3px;
  padding: 3px 6px;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  background-color: var(--sd-chrome);
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  word-break: break-all;
}

.sd-view-state {
  display: flex;
  align-items: center;
  gap: 6px;
}
.sd-view-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--sd-text-muted);
}
.sd-view-state[data-state='ok'] .sd-view-dot {
  background-color: var(--sd-ok);
}
.sd-view-state[data-state='wait'] .sd-view-dot {
  background-color: var(--sd-warn);
}
</style>
