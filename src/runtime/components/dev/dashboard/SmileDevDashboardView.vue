<script setup>
import { computed, ref, watch, onMounted } from 'vue'
import {
  Database, RotateCw, FolderGit2, Github, ClockArrowDown, GitBranch, Search,
  BarChart3, Users, AlertTriangle, Download, Bot, Monitor, Smartphone, Tablet, Tv, HelpCircle, ShieldAlert, Sparkles, Accessibility,
} from 'lucide-vue-next'
import DevModeLabel from '../navbar/DevModeLabel.vue'
import DashboardOverview from './DashboardOverview.vue'
import ParticipantInspector from './ParticipantInspector.vue'
import ParticipantProgress from './ParticipantProgress.vue'
import DashboardErrors from './DashboardErrors.vue'
import DashboardExport from './DashboardExport.vue'
import {
  deviceClassLabel, deviceClassTooltip, formatDate, formatCompactDate, toMillis, formatDuration, formatBytes, participantStatus, participantDurationMs,
} from './dashboardFormat.js'
import useSmileStore from '../../../stores/smilestore'

/**
 * @fileoverview Data dashboard for browsing, inspecting, debugging, and
 * exporting participant records from the linked Turso/SQLite database (#45).
 * Remembers the active mode, project, workspace tab, participant, inspector
 * tab, and data page in `store.dev` so reloads return to the same location.
 */

const store = useSmileStore()
const WORKSPACE_TABS = new Set(['overview', 'participants', 'errors', 'export'])
const VIEW_MODES = new Set(['updated', 'branch', 'repo', 'user'])
const INSPECTOR_TABS = new Set(['summary', 'data', 'logs', 'telemetry', 'playback', 'json'])

/** Active data mode tab ('live' = real participant data, 'test' = dev data). */
const mode = ref(store.dev.dashboardMode === 'test' ? 'test' : 'live')

/** Database and scope info from /api/db-info (best effort). */
const dbInfo = ref(null)

/** All projects in the active dashboard scope. */
const projects = ref([])
const projectsLoading = ref(false)
const projectsError = ref(null)

/** Selected project and workspace tab. */
const selectedProjectId = ref(null)
const activeWorkspaceTab = ref(WORKSPACE_TABS.has(store.dev.dashboardTab) ? store.dev.dashboardTab : 'overview')

/** Selected project's participants (lightweight rows from indexed columns). */
const records = ref([])
const recordsLoading = ref(false)
const recordsError = ref(null)

/** Selected project's aggregated overview stats and console logs. */
const stats = ref(null)
const statsLoading = ref(false)
const statsError = ref(null)
const projectConsoleLogs = ref(null)

/** Selected participant detail. */
const selectedRecordId = ref(null)
const inspectorInitialTab = ref(INSPECTOR_TABS.has(store.dev.dashboardInspectorTab) ? store.dev.dashboardInspectorTab : 'summary')
const inspectorInitialPage = ref(store.dev.dashboardDataPage || null)
const recordData = ref(null)
const recordLoading = ref(false)
const recordError = ref(null)
const deletingRecord = ref(false)

/** Project list search and grouping. */
const searchTerm = ref('')
const viewMode = ref(VIEW_MODES.has(store.dev.dashboardViewMode) ? store.dev.dashboardViewMode : 'updated')

/** Participant list filter & sort controls. */
const recordSearch = ref('')
const statusFilter = ref('all')
const deviceFilter = ref('all')
const sortBy = ref('updated')

const visibleProjects = computed(() => projects.value.filter(p => p.mode === mode.value))
const realCount = computed(() => projects.value.filter(p => p.mode === 'live').length)
const testCount = computed(() => projects.value.filter(p => p.mode === 'test').length)

const selectedProject = computed(() =>
  projects.value.find(p => p.id === selectedProjectId.value) ?? null,
)

const selectedRecordRow = computed(() =>
  records.value.find(r => r.id === selectedRecordId.value) ?? null,
)

/** Show owner/repo grouping toggles when DB-wide scope is active or multiple repos exist. */
const multiRepo = computed(() => {
  if (dbInfo.value?.dashboardScope === 'all') return true
  const repos = new Set(projects.value.map(p => `${p.owner || ''}/${p.repo || ''}`))
  return repos.size > 1
})

function matchesSearch(project) {
  const s = searchTerm.value.trim().toLowerCase()
  if (!s) return true
  return [project.owner, project.repo, project.branch, project.id]
    .some(v => (v || '').toLowerCase().includes(s))
}

const projectGroups = computed(() => {
  const list = visibleProjects.value.filter(matchesSearch)

  if (viewMode.value === 'updated') {
    const sorted = [...list].sort((a, b) => toMillis(b.lastUpdated) - toMillis(a.lastUpdated))
    return [{ label: null, projects: sorted }]
  }

  const key = viewMode.value === 'branch' ? 'branch' : viewMode.value === 'repo' ? 'repo' : 'owner'
  const groups = {}
  for (const project of list) {
    const label = project[key] || 'Other'
    ;(groups[label] ||= []).push(project)
  }
  return Object.keys(groups)
    .sort((a, b) => a.localeCompare(b))
    .map(label => ({
      label,
      projects: groups[label].sort((a, b) =>
        `${a.repo}/${a.branch}`.localeCompare(`${b.repo}/${b.branch}`),
      ),
    }))
})

const filteredProjectCount = computed(() =>
  projectGroups.value.reduce((n, g) => n + g.projects.length, 0),
)

const filteredRecords = computed(() => {
  const q = recordSearch.value.trim().toLowerCase()
  const filtered = records.value.filter((r) => {
    if (statusFilter.value === 'errors') {
      if (!r.oversize && !r.lastError && !(r.consoleErrorCount > 0)) return false
    }
    else if (statusFilter.value === 'flagged') {
      if (!Array.isArray(r.telemetryFlags) || r.telemetryFlags.length === 0) return false
    }
    else if (statusFilter.value !== 'all') {
      if (participantStatus(r) !== statusFilter.value) return false
    }
    if (deviceFilter.value === 'desktop' || deviceFilter.value === 'tablet' || deviceFilter.value === 'mobile') {
      if (r.deviceClass !== deviceFilter.value) return false
    }
    else if (deviceFilter.value === 'non_desktop') {
      if (r.deviceClass !== 'mobile' && r.deviceClass !== 'tablet') return false
    }
    else if (deviceFilter.value === 'tv_other') {
      if (r.deviceClass !== 'tv' && r.deviceClass !== 'other') return false
    }
    else if (deviceFilter.value === 'webdriver') {
      if (!r.webdriver) return false
    }
    else if (deviceFilter.value === 'ai_tools') {
      if (!r.reportedAi && !r.reportedTools) return false
    }
    else if (deviceFilter.value === 'assistive') {
      if (!r.reportedAssistiveTech) return false
    }
    if (!q) return true
    return [r.id, r.recruitmentService, r.lastError, r.deviceClass, r.reportedDeviceType]
      .some(v => (v || '').toLowerCase().includes(q))
  })

  return [...filtered].sort((a, b) => {
    if (sortBy.value === 'created') return toMillis(b.createdAt) - toMillis(a.createdAt)
    if (sortBy.value === 'duration') return (participantDurationMs(b) ?? -1) - (participantDurationMs(a) ?? -1)
    if (sortBy.value === 'size') return (b.dataBytes ?? -1) - (a.dataBytes ?? -1)
    return toMillis(b.updatedAt || b.createdAt) - toMillis(a.updatedAt || a.createdAt)
  })
})

const problemCount = computed(() => {
  const saveProblems = stats.value?.problems ? stats.value.problems.length : records.value.filter(r => r.oversize || r.lastError).length
  const logErrors = projectConsoleLogs.value?.summary?.errorCount ?? 0
  return saveProblems + logErrors
})

async function loadDbInfo() {
  try {
    dbInfo.value = await $fetch('/api/db-info')
  }
  catch {
    // optional metadata banner
  }
}

async function loadProjects() {
  projectsLoading.value = true
  projectsError.value = null
  try {
    projects.value = await $fetch('/api/projects')
  }
  catch (err) {
    projectsError.value = err?.statusMessage || err?.message || 'Failed to load projects'
    projects.value = []
  }
  finally {
    projectsLoading.value = false
  }
}

async function loadProjectData(projectId) {
  recordsLoading.value = true
  recordsError.value = null
  statsLoading.value = true
  statsError.value = null

  const enc = encodeURIComponent(projectId)
  const [recResult, statResult, logsResult] = await Promise.allSettled([
    $fetch(`/api/projects/${enc}/participants`),
    $fetch(`/api/projects/${enc}/stats`),
    $fetch(`/api/projects/${enc}/console-logs`),
  ])

  if (selectedProjectId.value !== projectId) return

  if (recResult.status === 'fulfilled') {
    records.value = Array.isArray(recResult.value) ? recResult.value : []
  }
  else {
    const err = recResult.reason
    recordsError.value = err?.statusMessage || err?.message || 'Failed to load records'
    records.value = []
  }
  recordsLoading.value = false

  if (statResult.status === 'fulfilled') {
    stats.value = statResult.value
  }
  else {
    const err = statResult.reason
    statsError.value = err?.statusMessage || err?.message || 'Failed to load statistics'
    stats.value = null
  }
  statsLoading.value = false

  projectConsoleLogs.value = logsResult.status === 'fulfilled' ? logsResult.value : null
}

async function selectProject(projectId) {
  selectedProjectId.value = projectId
  store.dev.dashboardProject = projectId
  selectedRecordId.value = null
  store.dev.dashboardRecord = null
  inspectorInitialTab.value = 'summary'
  inspectorInitialPage.value = null
  store.dev.dashboardInspectorTab = 'summary'
  store.dev.dashboardDataPage = null
  recordData.value = null
  recordError.value = null
  records.value = []
  stats.value = null
  projectConsoleLogs.value = null
  await loadProjectData(projectId)
}

async function selectRecord(participantId, tab = '', { keepWorkspaceTab = false, dataPage = null } = {}) {
  if (!selectedProjectId.value) return
  const fromOutsideParticipants = activeWorkspaceTab.value !== 'participants'
  if (!keepWorkspaceTab) activeWorkspaceTab.value = 'participants'
  const nextTab = tab || (fromOutsideParticipants && !keepWorkspaceTab ? 'summary' : inspectorInitialTab.value)
  inspectorInitialTab.value = nextTab
  inspectorInitialPage.value = dataPage
  store.dev.dashboardInspectorTab = nextTab
  store.dev.dashboardDataPage = dataPage
  selectedRecordId.value = participantId
  store.dev.dashboardRecord = participantId
  recordData.value = null
  recordLoading.value = true
  recordError.value = null
  try {
    const res = await $fetch(
      `/api/projects/${encodeURIComponent(selectedProjectId.value)}/participants/${encodeURIComponent(participantId)}`,
    )
    recordData.value = res ?? null
  }
  catch (err) {
    recordError.value = err?.statusMessage || err?.message || 'Failed to load record'
  }
  finally {
    recordLoading.value = false
  }
}

function onInspectorTabChange(tab) {
  inspectorInitialTab.value = tab
  store.dev.dashboardInspectorTab = tab
}

function onInspectorPageChange(page) {
  inspectorInitialPage.value = page
  store.dev.dashboardDataPage = page
}

async function handleDeleteRecord(participantId) {
  if (!selectedProjectId.value) return
  deletingRecord.value = true
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(selectedProjectId.value)}/participants/${encodeURIComponent(participantId)}`,
      { method: 'DELETE' },
    )
    records.value = records.value.filter(r => r.id !== participantId)
    if (selectedRecordId.value === participantId) {
      selectedRecordId.value = null
      store.dev.dashboardRecord = null
      store.dev.dashboardDataPage = null
      recordData.value = null
    }
    await Promise.all([loadProjects(), loadProjectData(selectedProjectId.value)])
  }
  catch (err) {
    recordError.value = err?.statusMessage || err?.message || 'Failed to delete participant'
  }
  finally {
    deletingRecord.value = false
  }
}

async function refreshAll() {
  await loadProjects()
  if (selectedProjectId.value) {
    await loadProjectData(selectedProjectId.value)
  }
}

watch(mode, (val) => {
  store.dev.dashboardMode = val
  store.dev.dashboardProject = null
  store.dev.dashboardRecord = null
  store.dev.dashboardDataPage = null
  selectedProjectId.value = null
  selectedRecordId.value = null
  records.value = []
  stats.value = null
  recordData.value = null
})

watch(viewMode, (val) => {
  store.dev.dashboardViewMode = val
})

watch(activeWorkspaceTab, (val) => {
  store.dev.dashboardTab = val
})

async function restoreSavedSelection() {
  const savedProject = store.dev.dashboardProject
  if (!savedProject) return
  if (!projects.value.some(p => p.id === savedProject && p.mode === mode.value)) {
    store.dev.dashboardProject = null
    store.dev.dashboardRecord = null
    store.dev.dashboardDataPage = null
    return
  }
  selectedProjectId.value = savedProject
  await loadProjectData(savedProject)
  if (selectedProjectId.value !== savedProject) return
  const savedRecord = store.dev.dashboardRecord
  if (!savedRecord) return
  if (!records.value.some(r => r.id === savedRecord)) {
    store.dev.dashboardRecord = null
    store.dev.dashboardDataPage = null
    return
  }
  await selectRecord(savedRecord, inspectorInitialTab.value, {
    keepWorkspaceTab: true,
    dataPage: inspectorInitialPage.value,
  })
}

onMounted(async () => {
  loadDbInfo()
  await loadProjects()
  await restoreSavedSelection()
})
</script>

<template>
  <div class="dashboard sd-root">
    <!-- Top bar: same layout as developer, docs, and build-config modes -->
    <nav class="dash-header">
      <div class="dash-header-left">
        <DevModeLabel
          :icon="Database"
          label="Data Dashboard"
          short="Data"
        />
      </div>

      <div class="dash-header-right">
        <span
          v-if="dbInfo?.type"
          class="db-pill"
          :title="dbInfo.url"
        >{{ dbInfo.type }}</span>
        <span
          v-if="dbInfo?.dashboardScope === 'all'"
          class="db-pill is-scope"
          title="SMILE_DASHBOARD_SCOPE=all (showing every project in the database)"
        >All repos</span>
        <div
          v-if="dbInfo?.type || dbInfo?.dashboardScope === 'all'"
          class="sd-toolbar-rule"
        />
        <Button
          size="menu"
          variant="toolbar"
          class="icon-btn"
          title="Refresh"
          aria-label="Refresh"
          :disabled="projectsLoading"
          @click="refreshAll"
        >
          <RotateCw :class="{ 'animate-spin': projectsLoading }" />
        </Button>
      </div>
    </nav>

    <!-- Body -->
    <div class="dash-body">
      <!-- Projects rail -->
      <aside class="pane projects-pane">
        <Tabs
          v-model="mode"
          class="w-full gap-0"
        >
          <TabsList class="sd-tabs mode-tabs-list">
            <TabsTrigger
              value="live"
              class="sd-tab mode-tab-trigger"
            >
              Real <span class="tab-count">{{ realCount }}</span>
            </TabsTrigger>
            <TabsTrigger
              value="test"
              class="sd-tab mode-tab-trigger"
            >
              Testing <span class="tab-count">{{ testCount }}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div class="controls">
          <div
            class="sd-seg view-mode-seg"
            role="group"
            aria-label="Group projects"
          >
            <button
              v-if="multiRepo"
              type="button"
              class="sd-seg-btn is-icon"
              :class="{ active: viewMode === 'user' }"
              :aria-pressed="viewMode === 'user'"
              data-view-mode="user"
              title="Group by GitHub user"
              aria-label="Group by GitHub user"
              @click="viewMode = 'user'"
            >
              <Github class="size-3.5" />
            </button>
            <button
              v-if="multiRepo"
              type="button"
              class="sd-seg-btn is-icon"
              :class="{ active: viewMode === 'repo' }"
              :aria-pressed="viewMode === 'repo'"
              data-view-mode="repo"
              title="Group by repo"
              aria-label="Group by repo"
              @click="viewMode = 'repo'"
            >
              <FolderGit2 class="size-3.5" />
            </button>
            <button
              type="button"
              class="sd-seg-btn is-icon"
              :class="{ active: viewMode === 'branch' }"
              :aria-pressed="viewMode === 'branch'"
              data-view-mode="branch"
              title="Group by branch"
              aria-label="Group by branch"
              @click="viewMode = 'branch'"
            >
              <GitBranch class="size-3.5" />
            </button>
            <button
              type="button"
              class="sd-seg-btn is-icon"
              :class="{ active: viewMode === 'updated' }"
              :aria-pressed="viewMode === 'updated'"
              data-view-mode="updated"
              title="Sort by last updated"
              aria-label="Sort by last updated"
              @click="viewMode = 'updated'"
            >
              <ClockArrowDown class="size-3.5" />
            </button>
          </div>

          <div class="search-wrap">
            <Search class="search-icon size-3.5" />
            <Input
              v-model="searchTerm"
              placeholder="Search projects…"
              class="sd-field bg-sd-bg pl-7 text-xs"
            />
          </div>
        </div>

        <div class="pane-scroll">
          <p
            v-if="projectsError"
            class="empty is-error"
          >
            {{ projectsError }}
          </p>
          <p
            v-else-if="projectsLoading"
            class="empty"
          >
            Loading…
          </p>
          <p
            v-else-if="visibleProjects.length === 0"
            class="empty"
          >
            No {{ mode === 'live' ? 'real' : 'testing' }} data yet.
          </p>
          <p
            v-else-if="filteredProjectCount === 0"
            class="empty"
          >
            No projects match “{{ searchTerm }}”.
          </p>
          <template v-else>
            <div
              v-for="group in projectGroups"
              :key="group.label ?? '__all__'"
              class="project-group"
            >
              <div
                v-if="group.label"
                class="group-label"
              >
                {{ group.label }}
              </div>
              <button
                v-for="project in group.projects"
                :key="project.id"
                type="button"
                class="project-card"
                :class="{ selected: project.id === selectedProjectId }"
                @click="selectProject(project.id)"
              >
                <span class="project-name truncate">{{ project.repo }}</span>
                <span class="branch-badge">{{ project.branch }}</span>
                <span
                  v-if="project.errorCount > 0"
                  class="error-dot"
                  :title="`${project.errorCount} save issues`"
                />
                <span
                  class="record-count"
                  :title="`${project.recordCount} records`"
                >{{ project.recordCount }}</span>
              </button>
            </div>
          </template>
        </div>
      </aside>

      <!-- Project workspace -->
      <main class="workspace">
        <div
          v-if="!selectedProjectId"
          class="workspace-empty"
        >
          <p class="empty">
            Select a project from the list to view statistics, participant records, errors, and exports.
          </p>
        </div>

        <template v-else>
          <!-- Project subheader + workspace tabs -->
          <div class="ws-header">
            <div class="ws-project-meta">
              <span class="ws-owner">{{ selectedProject?.owner }}</span>
              <span class="ws-slash">/</span>
              <span class="ws-repo">{{ selectedProject?.repo }}</span>
              <span class="branch-badge">{{ selectedProject?.branch }}</span>
              <span
                class="mode-badge"
                :class="selectedProject?.mode === 'live' ? 'is-live' : 'is-test'"
              >{{ selectedProject?.mode === 'live' ? 'Real' : 'Testing' }}</span>
            </div>

            <div
              class="sd-tabs ws-tabs"
              role="tablist"
              aria-label="Project sections"
            >
              <button
                type="button"
                role="tab"
                class="sd-tab"
                :aria-selected="activeWorkspaceTab === 'overview'"
                :data-state="activeWorkspaceTab === 'overview' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'overview'"
              >
                <BarChart3 />
                <span>Overview</span>
              </button>
              <button
                type="button"
                role="tab"
                class="sd-tab"
                :aria-selected="activeWorkspaceTab === 'participants'"
                :data-state="activeWorkspaceTab === 'participants' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'participants'"
              >
                <Users />
                <span>Participants ({{ records.length }})</span>
              </button>
              <button
                type="button"
                role="tab"
                class="sd-tab"
                :aria-selected="activeWorkspaceTab === 'errors'"
                :data-state="activeWorkspaceTab === 'errors' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'errors'"
              >
                <AlertTriangle />
                <span>Errors</span>
                <span
                  v-if="problemCount > 0"
                  class="err-pill"
                >{{ problemCount }}</span>
              </button>
              <button
                type="button"
                role="tab"
                class="sd-tab"
                :aria-selected="activeWorkspaceTab === 'export'"
                :data-state="activeWorkspaceTab === 'export' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'export'"
              >
                <Download />
                <span>Export</span>
              </button>
            </div>
          </div>

          <!-- Active workspace tab body -->
          <div class="ws-body">
            <!-- Overview -->
            <DashboardOverview
              v-if="activeWorkspaceTab === 'overview'"
              :project-id="selectedProjectId"
              :stats="stats"
              :loading="statsLoading"
              :error="statsError"
              @open-errors="activeWorkspaceTab = 'errors'"
            />

            <!-- Participants split pane -->
            <div
              v-else-if="activeWorkspaceTab === 'participants'"
              class="participants-split"
            >
              <div class="pane records-pane">
                <div class="pane-title is-split">
                  <span>
                    Records
                    <span
                      v-if="!recordsLoading"
                      class="pane-count"
                    >({{ filteredRecords.length }}{{ filteredRecords.length !== records.length ? ` / ${records.length}` : '' }})</span>
                  </span>
                  <select
                    v-model="sortBy"
                    aria-label="Sort participants"
                    class="sd-select-inline"
                  >
                    <option value="updated">
                      Sort: Updated
                    </option>
                    <option value="created">
                      Sort: Created
                    </option>
                    <option value="duration">
                      Sort: Duration
                    </option>
                    <option value="size">
                      Sort: Size
                    </option>
                  </select>
                </div>

                <!-- Record search & filters -->
                <div class="rec-filters">
                  <div class="search-wrap">
                    <Search class="search-icon size-3.5" />
                    <Input
                      v-model="recordSearch"
                      placeholder="Filter ID or service…"
                      class="sd-field bg-sd-bg pl-7 text-xs"
                    />
                  </div>
                  <div class="rec-filter-row">
                    <select
                      v-model="statusFilter"
                      aria-label="Filter by status"
                      class="sd-select-native"
                    >
                      <option value="all">
                        All statuses
                      </option>
                      <option value="done">
                        Completed
                      </option>
                      <option value="in_progress">
                        In progress
                      </option>
                      <option value="withdrawn">
                        Withdrawn
                      </option>
                      <option value="not_consented">
                        No consent
                      </option>
                      <option value="errors">
                        Save / console errors
                      </option>
                      <option value="flagged">
                        Flagged
                      </option>
                    </select>
                    <select
                      v-model="deviceFilter"
                      aria-label="Filter by device or screening"
                      class="sd-select-native"
                    >
                      <option value="all">
                        All devices
                      </option>
                      <option value="desktop">
                        Desktop
                      </option>
                      <option value="tablet">
                        Tablet
                      </option>
                      <option value="mobile">
                        Mobile
                      </option>
                      <option value="non_desktop">
                        Mobile / Tablet
                      </option>
                      <option value="tv_other">
                        TV / Other
                      </option>
                      <option value="webdriver">
                        Webdriver
                      </option>
                      <option value="ai_tools">
                        AI / Tools
                      </option>
                      <option value="assistive">
                        Assistive tech
                      </option>
                    </select>
                  </div>
                </div>

                <div class="pane-scroll records-scroll">
                  <p
                    v-if="recordsError"
                    class="empty is-error"
                  >
                    {{ recordsError }}
                  </p>
                  <p
                    v-else-if="recordsLoading"
                    class="empty"
                  >
                    Loading…
                  </p>
                  <p
                    v-else-if="records.length === 0"
                    class="empty"
                  >
                    No records in this project.
                  </p>
                  <p
                    v-else-if="filteredRecords.length === 0"
                    class="empty"
                  >
                    No records match the current filter.
                  </p>
                  <button
                    v-for="record in filteredRecords"
                    v-else
                    :key="record.id"
                    type="button"
                    class="list-item"
                    :class="{ selected: record.id === selectedRecordId }"
                    @click="selectRecord(record.id)"
                  >
                    <!-- Row 1: recruitment channel & device (left), compact local time (right) -->
                    <span class="rec-row-top">
                      <span class="rec-meta-left">
                        <span
                          v-if="record.recruitmentService"
                          class="rec-channel"
                        >{{ record.recruitmentService }}</span>
                        <span
                          v-if="record.deviceClass"
                          class="rec-device"
                          :class="record.deviceClass === 'mobile' ? 'is-mobile' : ''"
                          :title="deviceClassTooltip(record)"
                        >
                          <Smartphone
                            v-if="record.deviceClass === 'mobile'"
                            class="size-2.5"
                          />
                          <Tablet
                            v-else-if="record.deviceClass === 'tablet'"
                            class="size-2.5"
                          />
                          <Tv
                            v-else-if="record.deviceClass === 'tv'"
                            class="size-2.5"
                          />
                          <HelpCircle
                            v-else-if="record.deviceClass === 'other'"
                            class="size-2.5"
                          />
                          <Monitor
                            v-else
                            class="size-2.5"
                          />
                          <span>{{ deviceClassLabel(record.deviceClass, record.reportedDeviceType) }}</span>
                        </span>
                      </span>
                      <span
                        class="rec-time"
                        :title="`Updated (your local time): ${formatDate(record.updatedAt || record.createdAt)}`"
                      >{{ formatCompactDate(record.updatedAt || record.createdAt) }}</span>
                    </span>

                    <!-- Row 2: truncated participant ID (left), duration & data size (right) -->
                    <span class="rec-row-id">
                      <span
                        class="rec-id sd-mono truncate"
                        :title="record.id"
                      >{{ record.id }}</span>
                      <span class="rec-meta-right">
                        <span v-if="participantDurationMs(record) !== null">{{ formatDuration(participantDurationMs(record)) }}</span>
                        <span
                          v-if="participantDurationMs(record) !== null && record.dataBytes != null"
                          class="rec-sep"
                        >·</span>
                        <span v-if="record.dataBytes != null">{{ formatBytes(record.dataBytes) }}</span>
                      </span>
                    </span>

                    <!-- Row 3: lifecycle progress chevrons + wrapping status/flag pills -->
                    <span class="rec-row-status">
                      <ParticipantProgress
                        size="compact"
                        :consented="Boolean(record.consented)"
                        :verified="Boolean(record.verifiedVisibility)"
                        :done="Boolean(record.done)"
                        :withdrawn="Boolean(record.withdrawn)"
                      />
                      <span
                        v-if="record.oversize || record.lastError"
                        class="rec-tag is-error"
                        :title="record.lastError || 'Oversize record'"
                      >{{ record.oversize ? 'Oversize' : 'Save error' }}</span>
                      <span
                        v-if="record.consoleErrorCount > 0"
                        class="rec-tag is-error"
                        :title="`${record.consoleErrorCount} console ${record.consoleErrorCount === 1 ? 'error' : 'errors'}`"
                      >{{ record.consoleErrorCount }} err</span>
                      <span
                        v-if="record.webdriver"
                        class="rec-tag is-error is-clickable"
                        title="navigator.webdriver is true — click to inspect Telemetry & Signals"
                        @click.stop="selectRecord(record.id, 'telemetry')"
                      >
                        <ShieldAlert class="size-2.5" />
                        <span>Webdriver</span>
                      </span>
                      <span
                        v-if="record.reportedAi"
                        class="rec-tag is-error"
                        title="Participant self-reported as AI in device survey"
                      >
                        <Sparkles class="size-2.5" />
                        <span>AI use</span>
                      </span>
                      <span
                        v-if="record.reportedTools"
                        class="rec-tag is-withdrawn"
                        title="Participant reported using AI or external tools in device survey"
                      >
                        <Sparkles class="size-2.5" />
                        <span>Tool use</span>
                      </span>
                      <span
                        v-if="record.reportedAssistiveTech"
                        class="rec-tag is-in_progress"
                        title="Participant reported using assistive technology in device survey"
                      >
                        <Accessibility class="size-2.5" />
                        <span>Assistive tech</span>
                      </span>
                      <span
                        v-if="(record.telemetryFlags?.length ?? 0) > 0"
                        class="rec-tag is-clickable"
                        :class="record.telemetryFlags.some(f => f.severity === 'high') ? 'is-error' : 'is-withdrawn'"
                        :title="`${record.telemetryFlags.map(f => f.detail ? `${f.label}: ${f.detail}` : f.label || f.shortLabel).join('\n')}\nClick to inspect telemetry & flags`"
                        @click.stop="selectRecord(record.id, 'telemetry')"
                      >
                        <Bot class="size-2.5" />
                        <span>{{ record.telemetryFlags.length === 1 ? 'Bot flag' : `Bot flag (${record.telemetryFlags.length})` }}</span>
                      </span>
                    </span>
                  </button>
                </div>
              </div>

              <div class="pane detail-pane">
                <ParticipantInspector
                  :project-id="selectedProjectId"
                  :project="selectedProject"
                  :db-info="dbInfo"
                  :record="recordData"
                  :interaction-summary="selectedRecordRow?.interactionSummary ?? null"
                  :telemetry-flags="selectedRecordRow?.telemetryFlags ?? []"
                  :loading="recordLoading"
                  :error="recordError"
                  :deleting="deletingRecord"
                  :initial-tab="inspectorInitialTab"
                  :initial-page="inspectorInitialPage"
                  @select-participant="selectRecord"
                  @delete="handleDeleteRecord"
                  @update:tab="onInspectorTabChange"
                  @update:page="onInspectorPageChange"
                />
              </div>
            </div>

            <!-- Errors & Logs -->
            <DashboardErrors
              v-else-if="activeWorkspaceTab === 'errors'"
              :project="selectedProject"
              :db-info="dbInfo"
              :problems="stats?.problems ?? []"
              :console-logs="projectConsoleLogs"
              :loading="statsLoading"
              @select-participant="selectRecord"
            />

            <!-- Export -->
            <DashboardExport
              v-else
              :project-id="selectedProjectId"
              :records="records"
            />
          </div>
        </template>
      </main>
    </div>
  </div>
</template>

<style scoped>
.dashboard {
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--sd-bg);
  color: var(--sd-text);
}

.dash-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 0.75rem;
  box-sizing: border-box;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
  flex: 0 0 auto;
}

.dash-header-left,
.dash-header-right {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}

.db-pill {
  font-size: 10px;
  padding: 0.08rem 0.4rem;
  border-radius: 4px;
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
}

.db-pill.is-scope {
  background: var(--sd-info-bg);
  color: var(--sd-info);
  border-color: transparent;
}

.mode-tabs-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

.mode-tab-trigger {
  justify-content: center;
}

.tab-count {
  font-size: 10px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  border-radius: 999px;
  padding: 0 0.35rem;
  font-variant-numeric: tabular-nums;
}

.mode-tab-trigger[data-state='active'] .tab-count {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
}

.dash-body {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}

.pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--sd-line);
}

.projects-pane {
  flex: 0 0 240px;
  width: 240px;
  max-width: 240px;
  min-width: 0;
  overflow: hidden;
  background: var(--sd-bg);
}

.workspace {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.workspace-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
}

.ws-header {
  flex: 0 0 auto;
  background: var(--sd-chrome);
}

.ws-project-meta {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem 0.85rem;
  border-bottom: 1px solid var(--sd-line);
  font-size: var(--sd-font-sm);
}

.ws-owner {
  color: var(--sd-text-muted);
}

.ws-slash {
  color: var(--sd-text-muted);
}

.ws-repo {
  font-weight: 600;
  color: var(--sd-text);
}

.mode-badge {
  font-size: 10px;
  padding: 0.05rem 0.4rem;
  border-radius: 4px;
  font-weight: 500;
}

.mode-badge.is-live {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.mode-badge.is-test {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.ws-tabs {
  padding: 0;
}

.err-pill {
  font-size: 10px;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--sd-error-bg);
  color: var(--sd-error);
  font-variant-numeric: tabular-nums;
}

.ws-body {
  flex: 1;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}

.participants-split {
  display: flex;
  height: 100%;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}

.records-pane {
  flex: 0 0 268px;
  width: 268px;
  max-width: 268px;
  min-width: 0;
  overflow: hidden;
}

.detail-pane {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  border-right: none;
}

.pane-title {
  flex: 0 0 auto;
  padding: 0.45rem 0.75rem;
  font-size: var(--sd-font-xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--sd-text-muted);
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
}

.pane-title.is-split {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
  padding: 0.35rem 0.65rem;
}

.sd-select-inline {
  height: var(--sd-control-h);
  font-size: var(--sd-font-xs);
  text-transform: none;
  letter-spacing: 0;
  padding: 0 0.35rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text);
}

.pane-count {
  font-weight: 400;
  margin-left: 0.25rem;
}

.pane-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0.25rem;
}

.records-scroll {
  padding: 0;
}

.empty {
  padding: 0.75rem;
  font-size: var(--sd-font-sm);
  color: var(--sd-text-muted);
}

.empty.is-error {
  color: var(--sd-error);
}

.controls {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.45rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
}

.rec-filters {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.45rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-chrome);
}

.rec-filter-row {
  display: flex;
  gap: 0.35rem;
}

.sd-select-native {
  flex: 1;
  min-width: 0;
  height: 24px;
  font-size: var(--sd-font-xs);
  padding: 0 0.35rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text);
}

.search-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.search-icon {
  position: absolute;
  left: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
  color: var(--sd-text-muted);
  pointer-events: none;
}

.project-group {
  background: var(--sd-panel);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  padding: 0.25rem;
  margin: 0.25rem;
}

.group-label {
  padding: 0.25rem 0.4rem 0.15rem;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--sd-text-muted);
}

.project-card {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  width: 100%;
  text-align: left;
  padding: 0.38rem 0.45rem;
  border-radius: var(--sd-radius);
  font-size: var(--sd-font-sm);
  cursor: pointer;
  color: var(--sd-text);
}

.project-card:hover {
  background: var(--sd-hover);
}

.project-card.selected {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
}

.project-name {
  flex: 1;
  min-width: 0;
  font-weight: 500;
}

.branch-badge {
  flex: 0 0 auto;
  max-width: 45%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  font-family: var(--font-mono), ui-monospace, monospace;
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  border: 1px solid var(--sd-line);
  border-radius: 4px;
  padding: 0.05rem 0.35rem;
}

.record-count {
  flex: 0 0 auto;
  font-size: var(--sd-font-xs);
  font-variant-numeric: tabular-nums;
  color: var(--sd-text-muted);
  min-width: 1.4rem;
  text-align: right;
}

.error-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--sd-error);
  flex: 0 0 auto;
}

.list-item {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0.22rem;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  text-align: left;
  padding: 0.45rem 0.55rem;
  border-bottom: 1px solid var(--sd-line);
  cursor: pointer;
  color: var(--sd-text);
  transition: background-color 0.1s ease;
}

.list-item:hover {
  background: var(--sd-hover);
}

.list-item.selected {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  box-shadow: inset 3px 0 0 var(--sd-accent);
}

.rec-row-top,
.rec-row-id {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem;
  width: 100%;
  min-width: 0;
}

.rec-row-top {
  font-size: 10.5px;
  color: var(--sd-text-muted);
}

.rec-id {
  flex: 1 1 0;
  min-width: 0;
  font-size: 11px;
  font-weight: 500;
}

.rec-time {
  flex: 0 0 auto;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--sd-text-muted);
}

.rec-meta-left {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  overflow: hidden;
}

.rec-channel {
  text-transform: capitalize;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rec-device {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  white-space: nowrap;
}

.rec-device.is-mobile {
  color: var(--sd-info);
  font-weight: 500;
}

.rec-meta-right {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  flex: 0 0 auto;
  font-size: 10px;
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.rec-sep {
  opacity: 0.6;
}

.rec-row-status {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  width: 100%;
  min-width: 0;
  margin-top: 0.05rem;
}

.rec-tag {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 10px;
  line-height: 1.3;
  padding: 0.05rem 0.38rem;
  border-radius: 4px;
  font-weight: 500;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
}

.rec-tag.is-done {
  background: var(--sd-ok-bg);
  color: var(--sd-ok);
}

.rec-tag.is-in_progress {
  background: var(--sd-info-bg);
  color: var(--sd-info);
}

.rec-tag.is-withdrawn {
  background: var(--sd-warn-bg);
  color: var(--sd-warn);
}

.rec-tag.is-error {
  background: var(--sd-error-bg);
  color: var(--sd-error);
}

.rec-tag.is-clickable {
  cursor: pointer;
}

.rec-tag.is-clickable:hover {
  text-decoration: underline;
}
</style>
