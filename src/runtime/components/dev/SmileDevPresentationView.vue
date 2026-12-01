<script setup>
import { ref, computed, onMounted } from 'vue'
import PresentationNavBar from '#smile-dev/presentation/PresentationNavBar.vue'
import DevScope from './DevScope.vue'
import PresentationModeView from '../builtins/PresentationModeView.vue'
import useSmileStore from '../../stores/smilestore'
import useAPI from '../../composables/useAPI'
import { useDevTheme } from '../../composables/useDevPalette'

const store = useSmileStore()
useAPI()

const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()

const timelineReady = ref(false)

// In inline mode we always show the root presentation home
const presentationHome = computed(() => {
  if (!timelineReady.value) return null
  return store.config.global_app_components?.presentation_home || PresentationModeView
})

const presentationHomeProps = computed(() => {
  if (!timelineReady.value) return {}
  return store.config.global_app_components?.presentation_home_props || {}
})

const isLoading = computed(() => {
  return !timelineReady.value
})

onMounted(() => {
  timelineReady.value = true
})
</script>

<template>
  <div
    class="sd-presentation-container bg-background"
    :class="devMode"
  >
    <!-- Top toolbar with presentation navigation -->
    <DevScope>
      <div
        class="sd-toolbar sd-root"
        :class="devMode"
        v-bind="devThemeAttrs"
      >
        <PresentationNavBar hide-dark-mode />
      </div>
    </DevScope>

    <!-- Content area -->
    <div class="sd-content-wrapper">
      <div class="sd-content-and-console">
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
          <!-- Presentation home (root view) -->
          <component
            :is="presentationHome"
            v-else
            v-bind="presentationHomeProps"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-presentation-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  flex: 1;
  width: 100%;
}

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
</style>
