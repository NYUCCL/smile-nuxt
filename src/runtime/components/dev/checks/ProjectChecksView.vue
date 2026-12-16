<script setup>
/**
 * The dev tools' Project Checks page (rail mode 'checks', #65).
 *
 * Combines static checks from the dev-server-only endpoint `/_smile/checks`
 * with live browser-side runtime checks (unlayered vendor stylesheets in
 * `document.styleSheets`). Never ships in production builds (`import.meta.dev`
 * gated in devModes.js and layouts/development.vue).
 */
import { computed, onMounted, ref } from 'vue'
import {
  CircleAlert, CircleCheck, Info, RotateCw, Search, ShieldAlert, ShieldCheck, Terminal,
} from 'lucide-vue-next'
import DevModeLabel from '../navbar/DevModeLabel.vue'
import { useDevTheme } from '../../../composables/useDevPalette'
import { runRuntimeStyleChecks } from './runtimeChecks'

const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()

const data = ref(null)
const runtimeFindings = ref([])
const error = ref(null)
const loading = ref(false)
const filter = ref('')
const severityFilter = ref('all')

async function load() {
  loading.value = true
  error.value = null
  try {
    const res = await fetch('/_smile/checks', { headers: { accept: 'application/json' } })
    const body = await res.json().catch(() => ({}))
    if (res.status === 404) {
      throw new Error('The dev server was started before Project Checks was added. Restart `pnpm dev` and reload.')
    }
    if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`)
    data.value = body
    runtimeFindings.value = runRuntimeStyleChecks()
  }
  catch (e) {
    error.value = e.message || String(e)
  }
  finally {
    loading.value = false
  }
}

onMounted(load)

const allFindings = computed(() => {
  const staticFindings = data.value?.findings || []
  return [...staticFindings, ...runtimeFindings.value]
})

const counts = computed(() => {
  const c = { error: 0, warn: 0, info: 0, ignored: data.value?.counts?.ignored || 0 }
  for (const f of allFindings.value) {
    if (f.severity === 'error') c.error++
    else if (f.severity === 'warn') c.warn++
    else c.info++
  }
  return c
})

const groupedAreas = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const sev = severityFilter.value
  const map = new Map()

  for (const f of allFindings.value) {
    if (sev !== 'all' && f.severity !== sev) continue
    if (q) {
      const hay = `${f.id} ${f.areaLabel} ${f.file || ''} ${f.message} ${f.fix || ''}`.toLowerCase()
      if (!hay.includes(q)) continue
    }
    if (!map.has(f.area)) {
      map.set(f.area, { id: f.area, label: f.areaLabel || f.area, findings: [] })
    }
    map.get(f.area).findings.push(f)
  }

  return [...map.values()]
})

const ignoredList = computed(() => data.value?.ignored || [])
const severityIcon = { error: ShieldAlert, warn: CircleAlert, info: Info }
</script>

<template>
  <div
    class="sd-root sd-checks bg-sd-bg text-sd-text"
    :class="devMode"
    v-bind="devThemeAttrs"
  >
    <div class="sd-checks-bar">
      <DevModeLabel
        :icon="ShieldCheck"
        label="Project checks"
        short="Checks"
      />
      <div class="sd-checks-bar-right">
        <span
          v-if="data"
          class="sd-checks-cli-hint"
        >
          <Terminal class="w-3.5 h-3.5" />
          <code>pnpm smile:check</code>
        </span>
        <button
          type="button"
          class="sd-checks-refresh"
          :disabled="loading"
          title="Re-run project checks"
          @click="load"
        >
          <RotateCw :class="['w-3.5 h-3.5', { 'animate-spin': loading }]" />
          Re-run
        </button>
      </div>
    </div>

    <div class="sd-checks-body">
      <div
        v-if="error"
        class="sd-checks-error"
      >
        <ShieldAlert class="w-4 h-4 shrink-0" />
        <span>{{ error }}</span>
      </div>

      <div
        v-else-if="loading && !data"
        class="sd-checks-empty"
      >
        Running project checks…
      </div>

      <template v-else-if="data">
        <!-- Summary strip -->
        <div class="sd-checks-summary">
          <div class="sd-checks-pills">
            <button
              type="button"
              class="sd-pill"
              :class="{ 'is-active': severityFilter === 'all' }"
              @click="severityFilter = 'all'"
            >
              All ({{ allFindings.length }})
            </button>
            <button
              type="button"
              class="sd-pill sd-pill-error"
              :class="{ 'is-active': severityFilter === 'error' }"
              @click="severityFilter = 'error'"
            >
              <ShieldAlert class="w-3.5 h-3.5" />
              {{ counts.error }} {{ counts.error === 1 ? 'error' : 'errors' }}
            </button>
            <button
              type="button"
              class="sd-pill sd-pill-warn"
              :class="{ 'is-active': severityFilter === 'warn' }"
              @click="severityFilter = 'warn'"
            >
              <CircleAlert class="w-3.5 h-3.5" />
              {{ counts.warn }} {{ counts.warn === 1 ? 'warning' : 'warnings' }}
            </button>
            <button
              type="button"
              class="sd-pill sd-pill-info"
              :class="{ 'is-active': severityFilter === 'info' }"
              @click="severityFilter = 'info'"
            >
              <Info class="w-3.5 h-3.5" />
              {{ counts.info }} info
            </button>
          </div>

          <label class="sd-checks-search">
            <Search class="w-3.5 h-3.5 text-sd-text-muted" />
            <input
              v-model="filter"
              type="text"
              placeholder="Filter checks or files…"
            >
          </label>
        </div>

        <!-- Clean state -->
        <div
          v-if="allFindings.length === 0"
          class="sd-checks-clean"
        >
          <CircleCheck class="w-5 h-5 text-sd-ok" />
          <div>
            <p class="font-medium">
              All {{ data.checksRun }} project checks passed.
            </p>
            <p class="text-xs text-sd-text-muted mt-0.5">
              Run <code>pnpm smile:check --strict</code> in CI or before deploying to enforce zero warnings.
            </p>
          </div>
        </div>

        <div
          v-else-if="groupedAreas.length === 0"
          class="sd-checks-empty"
        >
          No findings match the current filter.
        </div>

        <!-- Grouped findings -->
        <div
          v-else
          class="sd-checks-groups"
        >
          <section
            v-for="area in groupedAreas"
            :key="area.id"
            class="sd-checks-group"
          >
            <header class="sd-checks-group-head">
              <h3>{{ area.label }}</h3>
              <span class="sd-checks-group-count">{{ area.findings.length }}</span>
            </header>
            <ul class="sd-checks-list">
              <li
                v-for="(f, idx) in area.findings"
                :key="`${f.id}-${f.file || ''}-${f.line || idx}`"
                class="sd-finding"
                :class="`is-${f.severity}`"
              >
                <component
                  :is="severityIcon[f.severity] || Info"
                  class="w-4 h-4 shrink-0 mt-0.5 sd-finding-icon"
                />
                <div class="sd-finding-main">
                  <div class="sd-finding-title">
                    <code
                      v-if="f.file"
                      class="sd-finding-loc"
                    >{{ f.file }}<template v-if="f.line">:{{ f.line }}</template></code>
                    <span>{{ f.message }}</span>
                  </div>
                  <p
                    v-if="f.fix"
                    class="sd-finding-fix"
                  >
                    → {{ f.fix }}
                  </p>
                  <div class="sd-finding-meta">
                    <code class="sd-finding-id">{{ f.id }}</code>
                    <span
                      v-if="f.runtime"
                      class="sd-finding-badge"
                    >runtime</span>
                  </div>
                </div>
              </li>
            </ul>
          </section>
        </div>

        <!-- Ignored findings -->
        <details
          v-if="ignoredList.length > 0"
          class="sd-checks-ignored"
        >
          <summary>
            {{ ignoredList.length }} silenced {{ ignoredList.length === 1 ? 'check' : 'checks' }} (configured in <code>nuxt.config.ts</code>)
          </summary>
          <ul>
            <li
              v-for="(f, idx) in ignoredList"
              :key="`ign-${f.id}-${idx}`"
            >
              <code>{{ f.id }}</code>
              <span v-if="f.file"> ({{ f.file }})</span>
              — {{ f.reason || 'silenced' }}
            </li>
          </ul>
        </details>
      </template>
    </div>
  </div>
</template>

<style scoped>
.sd-checks {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  font-size: 13px;
}

.sd-checks-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 12px;
  background-color: var(--sd-bar);
  border-bottom: 1px solid var(--sd-line);
  flex-shrink: 0;
}

.sd-checks-bar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sd-checks-cli-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--sd-text-muted);
}

.sd-checks-cli-hint code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: var(--sd-chrome);
  padding: 1px 5px;
  border-radius: 4px;
  color: var(--sd-text);
}

.sd-checks-refresh {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  font-size: 12px;
  border-radius: 5px;
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-checks-refresh:hover:not(:disabled) {
  background: var(--sd-hover);
}

.sd-checks-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px 28px;
  max-width: 960px;
  width: 100%;
  margin: 0 auto;
}

.sd-checks-error {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--sd-error-bg);
  color: var(--sd-error);
  border: 1px solid var(--sd-line);
}

.sd-checks-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 16px;
}

.sd-checks-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.sd-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  font-size: 12px;
  border-radius: 999px;
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  color: var(--sd-text);
  cursor: pointer;
}

.sd-pill:hover {
  background: var(--sd-hover);
}

.sd-pill.is-active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-selected);
}

.sd-pill-error:not(.is-active) {
  color: var(--sd-error);
}

.sd-pill-warn:not(.is-active) {
  color: var(--sd-warn);
}

.sd-pill-info:not(.is-active) {
  color: var(--sd-info);
}

.sd-checks-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  min-width: 220px;
}

.sd-checks-search input {
  background: transparent;
  border: none;
  outline: none;
  color: var(--sd-text);
  font-size: 12px;
  width: 100%;
}

.sd-checks-clean {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 16px;
  border-radius: 8px;
  background: var(--sd-ok-bg);
  border: 1px solid var(--sd-line);
}

.sd-checks-empty {
  padding: 28px;
  text-align: center;
  color: var(--sd-text-muted);
}

.sd-checks-groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sd-checks-group {
  border: 1px solid var(--sd-line);
  border-radius: 8px;
  background: var(--sd-panel);
  overflow: hidden;
}

.sd-checks-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  background: var(--sd-chrome);
  border-bottom: 1px solid var(--sd-line);
  font-weight: 600;
  font-size: 12px;
}

.sd-checks-group-count {
  font-size: 11px;
  color: var(--sd-text-muted);
}

.sd-checks-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.sd-finding {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 14px;
  border-top: 1px solid var(--sd-line);
}

.sd-finding:first-child {
  border-top: none;
}

.sd-finding.is-error .sd-finding-icon {
  color: var(--sd-error);
}

.sd-finding.is-warn .sd-finding-icon {
  color: var(--sd-warn);
}

.sd-finding.is-info .sd-finding-icon {
  color: var(--sd-info);
}

.sd-finding-main {
  flex: 1;
  min-width: 0;
}

.sd-finding-title {
  line-height: 1.4;
}

.sd-finding-loc {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--sd-chrome);
  margin-right: 6px;
}

.sd-finding-fix {
  margin-top: 4px;
  font-size: 12px;
  color: var(--sd-text-muted);
}

.sd-finding-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}

.sd-finding-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: var(--sd-text-muted);
}

.sd-finding-badge {
  font-size: 10px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.sd-checks-ignored {
  margin-top: 16px;
  padding: 10px 14px;
  border-radius: 8px;
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  font-size: 12px;
  color: var(--sd-text-muted);
}

.sd-checks-ignored summary {
  cursor: pointer;
}

.sd-checks-ignored ul {
  margin: 8px 0 0 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
</style>
