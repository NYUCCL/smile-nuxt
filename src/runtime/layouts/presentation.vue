<script setup>
import { computed, ref, onMounted } from 'vue'
import { useHead } from '#imports'
import '../css/dev-theme.css'
import '../css/dev-palettes.css'
import useAPI from '#smile-composables/useAPI'

import PresentationNavBar from '#smile-dev/presentation/PresentationNavBar.vue'
import { useDevTheme } from '#smile-composables/useDevPalette'
import DevScope from '#smile-dev/DevScope.vue'

const api = useAPI()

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

// Standalone presentation mode toggles light/dark for both the bar and the
// presented page. Put the mode on <html> so the page and its portaled UI match;
// the bar carries its own sd-root and data-sd-palette.
const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()
useHead({ htmlAttrs: { class: devMode } })
</script>

<template>
  <ClientOnly>
    <!-- Main app container for presentation mode -->
    <div class="sd-app-container">
      <!-- Top toolbar with navigation -->
      <DevScope>
        <div
          class="sd-toolbar sd-root"
          :class="devMode"
          v-bind="devThemeAttrs"
        >
          <PresentationNavBar />
        </div>
      </DevScope>

      <!-- Middle row - content area -->
      <div class="sd-content-wrapper">
        <div class="sd-content-and-console">
          <!-- Main content - scrollable -->
          <div class="sd-main-content @container bg-background text-foreground">
            <!-- Loading state -->
            <div
              v-if="isLoading"
              class="sd-loading-container"
              v-bind="devThemeAttrs"
            >
              <div class="sd-loading-spinner" />
              <p>Loading...</p>
            </div>
            <!-- Route not found -->
            <div
              v-else-if="isRouteNotFound"
              class="sd-loading-container"
            >
              <p class="sd-not-found-title">
                Route Not Found
              </p>
              <p class="sd-not-found-message">
                The path <code>{{ api.route.path }}</code> is not registered in the timeline.
              </p>
            </div>
            <!-- Main app content via slot -->
            <template v-else>
              <slot />
            </template>
          </div>
        </div>
      </div>
    </div>
  </ClientOnly>
</template>

<style scoped>
/* Main app container layout */
.sd-app-container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
}

/* Top toolbar styling */
.sd-toolbar {
  margin-top: auto;
  margin-bottom: auto;
  height: 36px;
  width: full;
  background-color: var(--sd-bar);
}

/* Content wrapper layout */
.sd-content-wrapper {
  display: flex;
  flex: 1;
  overflow: hidden;
  width: 100%;
}

/* Content and console container */
.sd-content-and-console {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

/* Main content area */
.sd-main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  overflow-x: auto;
  min-height: 0;
  min-width: 0;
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
  color: var(--muted-foreground);
  font-size: 0.875rem;
}

.sd-not-found-message code {
  background-color: var(--muted);
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 0.8rem;
}
</style>
