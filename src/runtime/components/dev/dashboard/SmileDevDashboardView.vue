<script setup>
import { computed, ref, watch, onMounted } from 'vue'
import {
  Database, RefreshCw, FolderGit2, Github, ClockArrowDown, GitBranch, Search, User,
  PanelLeftClose, PanelLeftOpen, BarChart3, Users, AlertTriangle, Download,
} from 'lucide-vue-next'
import DashboardOverview from './DashboardOverview.vue'
import ParticipantInspector from './ParticipantInspector.vue'
import DashboardErrors from './DashboardErrors.vue'
import DashboardExport from './DashboardExport.vue'
import {
  formatDate, toMillis, formatDuration, formatBytes, participantStatus, statusLabel, participantDurationMs,
} from './dashboardFormat.js'

/**
 * @fileoverview Data dashboard for browsing, inspecting, debugging, and
 * exporting participant records from the linked Turso/SQLite database (#45).
 */

/** Active data mode tab ('live' = real participant data, 'test' = dev data). */
const mode = ref('live')

/** Project rail visibility. */
const railOpen = ref(true)

/** Database and scope info from /api/db-info (best effort). */
const dbInfo = ref(null)

/** All projects in the active dashboard scope. */
const projects = ref([])
const projectsLoading = ref(false)
const projectsError = ref(null)

/** Selected project and workspace tab. */
const selectedProjectId = ref(null)
const activeWorkspaceTab = ref('overview')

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
const inspectorInitialTab = ref('')
const recordData = ref(null)
const recordLoading = ref(false)
const recordError = ref(null)
const deletingRecord = ref(false)

/** Project list search and grouping. */
const searchTerm = ref('')
const viewMode = ref('updated')

/** Participant list filter & sort controls. */
const recordSearch = ref('')
const statusFilter = ref('all')
const sortBy = ref('updated')

const visibleProjects = computed(() => projects.value.filter(p => p.mode === mode.value))
const realCount = computed(() => projects.value.filter(p => p.mode === 'live').length)
const testCount = computed(() => projects.value.filter(p => p.mode === 'test').length)

const selectedProject = computed(() =>
  projects.value.find(p => p.id === selectedProjectId.value) ?? null,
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
    else if (statusFilter.value !== 'all') {
      if (participantStatus(r) !== statusFilter.value) return false
    }
    if (!q) return true
    return [r.id, r.recruitmentService, r.lastError]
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
  selectedRecordId.value = null
  inspectorInitialTab.value = ''
  recordData.value = null
  recordError.value = null
  records.value = []
  stats.value = null
  projectConsoleLogs.value = null
  await loadProjectData(projectId)
}

async function selectRecord(participantId, tab = '') {
  if (!selectedProjectId.value) return
  activeWorkspaceTab.value = 'participants'
  inspectorInitialTab.value = tab
  selectedRecordId.value = participantId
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

watch(mode, () => {
  selectedProjectId.value = null
  selectedRecordId.value = null
  records.value = []
  stats.value = null
  recordData.value = null
})

onMounted(() => {
  loadProjects()
  loadDbInfo()
})
</script>

<template>
  <div class="dashboard sd-root">
    <!-- Top bar -->
    <div class="dash-header">
      <div class="dash-header-left">
        <button
          type="button"
          class="icon-btn"
          :title="railOpen ? 'Hide projects' : 'Show projects'"
          @click="railOpen = !railOpen"
        >
          <PanelLeftClose
            v-if="railOpen"
            class="size-4"
          />
          <PanelLeftOpen
            v-else
            class="size-4"
          />
        </button>
        <Database class="size-4 text-sd-text-muted" />
        <h1 class="dash-title">
          Data Dashboard
        </h1>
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
      </div>

      <button
        type="button"
        class="icon-btn"
        title="Refresh"
        :disabled="projectsLoading"
        @click="refreshAll"
      >
        <RefreshCw
          class="size-4"
          :class="{ 'animate-spin': projectsLoading }"
        />
      </button>
    </div>

    <!-- Body -->
    <div class="dash-body">
      <!-- Projects rail -->
      <aside
        v-if="railOpen"
        class="pane projects-pane"
      >
        <Tabs
          v-model="mode"
          class="w-full gap-0"
        >
          <TabsList class="w-full grid grid-cols-2 h-auto p-0 rounded-none border-b bg-sd-chrome">
            <TabsTrigger
              value="live"
              class="rounded-none border-0 py-2"
            >
              Real <span class="tab-count">{{ realCount }}</span>
            </TabsTrigger>
            <TabsTrigger
              value="test"
              class="rounded-none border-0 py-2"
            >
              Testing <span class="tab-count">{{ testCount }}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div class="controls">
          <ToggleGroup
            v-model="viewMode"
            type="single"
            variant="outline"
            size="sm"
            class="shrink-0"
          >
            <ToggleGroupItem
              v-if="multiRepo"
              value="user"
              title="Group by GitHub user"
              class="size-7 p-0"
            >
              <Github class="size-3.5" />
            </ToggleGroupItem>
            <ToggleGroupItem
              v-if="multiRepo"
              value="repo"
              title="Group by repo"
              class="size-7 p-0"
            >
              <FolderGit2 class="size-3.5" />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="branch"
              title="Group by branch"
              class="size-7 p-0"
            >
              <GitBranch class="size-3.5" />
            </ToggleGroupItem>
            <ToggleGroupItem
              value="updated"
              title="Sort by last updated"
              class="size-7 p-0"
            >
              <ClockArrowDown class="size-3.5" />
            </ToggleGroupItem>
          </ToggleGroup>

          <div class="search-wrap">
            <Search class="search-icon size-3.5" />
            <Input
              v-model="searchTerm"
              placeholder="Search projects…"
              class="sd-field h-7 pl-7 text-xs"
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

            <div class="sd-tabs ws-tabs">
              <button
                type="button"
                class="sd-tab"
                :data-state="activeWorkspaceTab === 'overview' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'overview'"
              >
                <BarChart3 />
                <span>Overview</span>
              </button>
              <button
                type="button"
                class="sd-tab"
                :data-state="activeWorkspaceTab === 'participants' ? 'active' : 'inactive'"
                @click="activeWorkspaceTab = 'participants'"
              >
                <Users />
                <span>Participants ({{ records.length }})</span>
              </button>
              <button
                type="button"
                class="sd-tab"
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
                class="sd-tab"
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
                <div class="pane-title">
                  Records
                  <span
                    v-if="!recordsLoading"
                    class="pane-count"
                  >({{ filteredRecords.length }}{{ filteredRecords.length !== records.length ? ` / ${records.length}` : '' }})</span>
                </div>

                <!-- Record search & filters -->
                <div class="rec-filters">
                  <div class="search-wrap">
                    <Search class="search-icon size-3.5" />
                    <Input
                      v-model="recordSearch"
                      placeholder="Filter ID or service…"
                      class="sd-field h-7 pl-7 text-xs"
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
                        Save issues
                      </option>
                    </select>
                    <select
                      v-model="sortBy"
                      aria-label="Sort participants"
                      class="sd-select-native"
                    >
                      <option value="updated">
                        Updated
                      </option>
                      <option value="created">
                        Created
                      </option>
                      <option value="duration">
                        Duration
                      </option>
                      <option value="size">
                        Size
                      </option>
                    </select>
                  </div>
                </div>

                <div class="pane-scroll">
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
                    <User class="size-3.5 shrink-0 text-sd-text-muted" />
                    <span class="rec-item-body">
                      <span class="rec-item-top">
                        <span class="rec-id sd-mono truncate">{{ record.id }}</span>
                        <span
                          class="rec-status-dot"
                          :class="`is-${participantStatus(record)}`"
                          :title="statusLabel(participantStatus(record))"
                        />
                        <span
                          v-if="record.oversize || record.lastError || record.consoleErrorCount > 0"
                          class="error-dot"
                          :title="record.lastError || (record.consoleErrorCount > 0 ? `${record.consoleErrorCount} console errors` : 'Oversize record')"
                        />
                      </span>
                      <span class="rec-item-meta">
                        <span>{{ formatDate(record.updatedAt || record.createdAt) }}</span>
                        <span v-if="record.recruitmentService">· {{ record.recruitmentService }}</span>
                        <span v-if="participantDurationMs(record) !== null">· {{ formatDuration(participantDurationMs(record)) }}</span>
                        <span v-if="record.dataBytes != null">· {{ formatBytes(record.dataBytes) }}</span>
                      </span>
                    </span>
                  </button>
                </div>
              </div>

              <div class="pane detail-pane">
                <ParticipantInspector
                  :project-id="selectedProjectId"
                  :record="recordData"
                  :loading="recordLoading"
                  :error="recordError"
                  :deleting="deletingRecord"
                  :initial-tab="inspectorInitialTab"
                  @select-participant="selectRecord"
                  @delete="handleDeleteRecord"
                />
              </div>
            </div>

            <!-- Errors & Logs -->
            <DashboardErrors
              v-else-if="activeWorkspaceTab === 'errors'"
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

.dash-header-left {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.dash-title {
  font-size: var(--sd-font-md);
  font-weight: 600;
  margin: 0;
  color: var(--sd-text);
}

.db-pill {
  font-size: 10px;
  padding: 0.08rem 0.45rem;
  border-radius: 999px;
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
}

.db-pill.is-scope {
  background: var(--sd-info-bg);
  color: var(--sd-info);
  border-color: transparent;
}

.tab-count {
  font-size: 0.7rem;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
  border-radius: 999px;
  padding: 0 0.4rem;
  margin-left: 0.35rem;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.3rem;
  border-radius: var(--sd-radius);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.icon-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.dash-body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--sd-line);
}

.projects-pane {
  flex: 0 0 264px;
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
  padding: 0.05rem 0.45rem;
  border-radius: 999px;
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
  padding: 0 0.5rem;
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
  overflow: hidden;
}

.participants-split {
  display: flex;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.records-pane {
  flex: 0 0 296px;
}

.detail-pane {
  flex: 1;
  min-width: 0;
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
}

.rec-filters {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.45rem;
  border-bottom: 1px solid var(--sd-line);
  background: var(--sd-panel);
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
  align-items: flex-start;
  gap: 0.45rem;
  width: 100%;
  text-align: left;
  padding: 0.42rem 0.5rem;
  border-radius: var(--sd-radius);
  cursor: pointer;
  color: var(--sd-text);
}

.list-item:hover {
  background: var(--sd-hover);
}

.list-item.selected {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
}

.rec-item-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.rec-item-top {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.rec-id {
  flex: 1;
  min-width: 0;
}

.rec-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--sd-panel-2);
  flex: 0 0 auto;
}

.rec-status-dot.is-done {
  background: var(--sd-ok);
}

.rec-status-dot.is-in_progress {
  background: var(--sd-info);
}

.rec-status-dot.is-withdrawn {
  background: var(--sd-warn);
}

.rec-item-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  font-size: 10.5px;
  color: var(--sd-text-muted);
}
</style>
