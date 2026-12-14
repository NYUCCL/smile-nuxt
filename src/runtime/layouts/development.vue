<script setup>
import { computed, defineAsyncComponent, ref, onMounted } from 'vue'
import { useHead } from '#imports'
import { Toaster } from 'vue-sonner'
import 'vue-sonner/style.css'

import SmileDevAppMenu from '#smile-dev/menu/SmileDevAppMenu.vue'
import DevNavBar from '#smile-dev/navbar/SmileDevNavBar.vue'
import DevConsole from '#smile-dev/console/SmileDevConsole.vue'
import DevSideBar from '#smile-dev/sidebar/SmileDevSideBar.vue'
import ResponsiveDeviceContainer from '#smile-dev/ResponsiveDeviceContainer.vue'
import SmileDevPresentationView from '#smile-dev/SmileDevPresentationView.vue'
import BuildConfigView from '#smile-dev/buildconfig/BuildConfigView.vue'
import SmileDevDashboardView from '#smile-dev/dashboard/SmileDevDashboardView.vue'
import useAPI from '../composables/useAPI'
import useWindowSizer from '#smile-composables/useWindowSizer'
import { useSmileColorMode } from '#smile-composables/useColorMode'
import { useDevTheme } from '#smile-composables/useDevPalette'
import DevScope from '#smile-dev/DevScope.vue'

const api = useAPI()

// Docs mode exists only on the dev server (pnpm dev). In a build, even with
// SMILE_DEV_TOOLS=include, import.meta.dev is false, so the view, its styles and
// its route are left out (a saved 'docs' view opens developer mode instead).
const hasDocs = import.meta.dev
const SmileDevDocsView = import.meta.dev
  ? defineAsyncComponent(() => import('#smile-dev/docs/SmileDevDocsView.vue'))
  : null
// Project checks mode: local dev server only (reads project files via /_smile/checks)
const ProjectChecksView = import.meta.dev
  ? defineAsyncComponent(() => import('#smile-dev/checks/ProjectChecksView.vue'))
  : null
// The `:` command palette: local dev server only, like docs mode
const DevCommandPalette = import.meta.dev
  ? defineAsyncComponent(() => import('#smile-dev/palette/DevCommandPalette.vue'))
  : null
const { showAggressiveOverlay } = useWindowSizer({ useDeviceContainer: true })

const height_pct = computed(() => `${api.store.dev.consoleBarHeight}px`)

const mounted = ref(false)
onMounted(() => {
  mounted.value = true
})

const isLoading = computed(() => {
  return !mounted.value
})

const isRouteNotFound = computed(() => {
  return mounted.value && api.currentRouteName() === undefined
})

// Dev tools theme stays scoped to .sd-root / [data-sd-mode] elements, off <html>.
// <html> carries the experiment preview's mode (or presentation mode's mode when
// inline presentation is open) so portaled UI from the preview inherits it natively.
const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()
const { state: experimentMode } = useSmileColorMode('experiment')
const htmlColorMode = computed(() =>
  api.store.dev.mainView === 'presentation' ? devMode.value : experimentMode.value,
)
useHead({ htmlAttrs: { class: htmlColorMode } })
</script>

<template>
  <ClientOnly>
    <!-- Toast notification system -->
    <Toaster
      close-button
      position="top-left"
      :rich-colors="true"
      class="sd-custom-toaster"
    />

    <!-- The `:` command palette (dev server only) -->
    <DevCommandPalette
      v-if="DevCommandPalette"
      context="dev"
    />

    <!-- Main sidebar provider for developer tools -->
    <SidebarProvider
      :default-open="false"
      :style="{
        '--sidebar-width': '48px',
      }"
    >
      <!-- Developer app menu sidebar -->
      <DevScope>
        <SmileDevAppMenu />
      </DevScope>

      <!-- Main content area -->
      <SidebarInset class="min-w-0 overflow-hidden">
        <!-- Main app container for developer mode -->
        <div class="sd-app-container">
          <!-- Presentation Mode - inline (shares DOM and store for dark mode sync) -->
          <SmileDevPresentationView
            v-if="api.store.dev.mainView === 'presentation'"
          />

          <!-- Build & deploy settings - read-only view of the project's env settings -->
          <DevScope v-else-if="api.store.dev.mainView === 'config'">
            <BuildConfigView />
          </DevScope>

          <!-- Dashboard Mode - browse, debug, and export data from the linked database -->
          <DevScope v-else-if="api.store.dev.mainView === 'dashboard'">
            <SmileDevDashboardView />
          </DevScope>

          <!-- Docs Mode - the docs for the installed version -->
          <SmileDevDocsView
            v-else-if="hasDocs && api.store.dev.mainView === 'docs'"
          />

          <!-- Project Checks Mode - static + runtime readiness checks (#65) -->
          <DevScope v-else-if="ProjectChecksView && api.store.dev.mainView === 'checks'">
            <ProjectChecksView />
          </DevScope>

          <!-- Developer Mode - Full interface with toolbar, sidebar, console -->
          <template v-else>
            <!-- Top toolbar with navigation controls -->
            <DevScope>
              <div
                class="sd-toolbar sd-root"
                :class="devMode"
                v-bind="devThemeAttrs"
              >
                <DevNavBar />
              </div>
            </DevScope>

            <!-- Middle row - content and sidebar -->
            <div class="sd-content-wrapper">
              <!-- Main content area with console -->
              <div class="sd-content-and-console">
                <!-- Main content - scrollable experiment container (stage carries dev tokens via data-sd-mode without .sd-root or .light/.dark) -->
                <div
                  class="sd-main-content @container bg-sd-stage text-foreground relative"
                  v-bind="devThemeAttrs"
                >
                  <!-- Loading state -->
                  <div
                    v-if="isLoading"
                    class="sd-loading-container text-sd-text"
                  >
                    <div class="sd-loading-spinner" />
                    <p>Loading...</p>
                  </div>
                  <!-- Route not found -->
                  <div
                    v-else-if="isRouteNotFound"
                    class="sd-loading-container text-sd-text"
                  >
                    <p class="sd-not-found-title">
                      Route Not Found
                    </p>
                    <p class="sd-not-found-message">
                      The path <code>{{ api.route.path }}</code> is not registered in the timeline.
                    </p>
                  </div>
                  <!-- Experiment content via slot -->
                  <template v-else>
                    <ResponsiveDeviceContainer>
                      <!-- In place of the page, so the dev tools stay usable -->
                      <OtherTabNotice
                        v-if="api.store.browserEphemeral.otherTab"
                        inline
                      />
                      <ReconnectingNotice
                        v-else-if="api.store.browserEphemeral.loadFailed"
                        inline
                      />
                      <WindowSizerView
                        v-else-if="showAggressiveOverlay"
                        triggered
                      />
                      <slot v-else />
                    </ResponsiveDeviceContainer>
                  </template>
                </div>

                <!-- Bottom console - can be toggled -->
                <Transition name="sd-console-slide">
                  <div
                    v-if="api.store.dev.showConsoleBar"
                    class="sd-console sd-root"
                    :class="devMode"
                    v-bind="devThemeAttrs"
                  >
                    <DevScope>
                      <DevConsole />
                    </DevScope>
                  </div>
                </Transition>
              </div>

              <!-- Sidebar - can be toggled, transitions in/out -->
              <Transition name="sd-sidebar-slide">
                <div
                  v-if="api.store.dev.showSideBar"
                  class="sd-sidebar sd-root"
                  :class="devMode"
                  v-bind="devThemeAttrs"
                >
                  <DevScope>
                    <DevSideBar />
                  </DevScope>
                </div>
              </Transition>
            </div>
          </template>
        </div>
      </SidebarInset>
    </SidebarProvider>
  </ClientOnly>
</template>

<style>
/* Toast notification positioning */
.sd-custom-toaster {
  --toast-offset-x: 60px;
  --toast-offset-y: 50px;
}

.sd-custom-toaster {
  top: var(--toast-offset-y) !important;
  left: var(--toast-offset-x) !important;
}

/* Override SidebarProvider's min-h-svh to prevent overflow beyond viewport */
[data-slot="sidebar-wrapper"] {
  min-height: 0 !important;
  height: 100vh;
  overflow: hidden;
}
</style>

<style scoped>
/* Main app container */
.sd-app-container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
  overflow: hidden;
}

/* Docs mode container */
/* Developer mode layout */
.sd-toolbar {
  margin-top: auto;
  margin-bottom: auto;
  height: 36px;
  width: full;
  background-color: var(--sd-bar);
}

.sd-content-wrapper {
  display: flex;
  flex: 1;
  overflow: hidden;
  width: 100%;
}

.sd-content-and-console {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.sd-main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: auto;
  min-height: 0;
  min-width: 0;
}

.sd-sidebar {
  flex: 0 0 300px;
  height: 100%;
  overflow-y: auto;
  border-left: 1px solid var(--sd-line);
  background-color: var(--sd-bg);
}

.sd-console {
  height: v-bind(height_pct);
  width: 100%;
  background-color: var(--sd-bg);
  border-top: 1px solid var(--sd-line);
  overflow: hidden;
  overflow-x: hidden;
  min-width: 0;
  max-width: 100%;
}

/* Transition effects */
.sd-sidebar-slide-enter-active,
.sd-sidebar-slide-leave-active {
  transition: all 0.3s ease-in-out;
}

.sd-sidebar-slide-enter-from,
.sd-sidebar-slide-leave-to {
  flex: 0 0 0px;
  width: 0px;
  overflow: hidden;
}

.sd-console-slide-enter-active,
.sd-console-slide-leave-active {
  transition: height 0.3s ease-in-out;
}

.sd-console-slide-enter-from,
.sd-console-slide-leave-to {
  height: 0;
}

/* Loading styles */
.sd-loading-container {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  min-height: 200px;
}

.sd-loading-spinner {
  width: 40px;
  height: 40px;
  border: 4px solid var(--sd-spinner-track);
  border-top: 4px solid var(--sd-spinner);
  border-radius: 50%;
  animation: spin 1s linear infinite;
  margin-bottom: 16px;
}

@keyframes spin {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}

.sd-not-found-title {
  font-size: 1.25rem;
  font-weight: 600;
  margin-bottom: 8px;
  color: var(--destructive);
}

.sd-not-found-message {
  color: var(--sd-text-muted);
  font-size: 0.875rem;
}

.sd-not-found-message code {
  background-color: var(--sd-chrome);
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 0.8rem;
}
</style>
