/**
 * Color mode composables for SMILE UI.
 *
 * Manages separate reactive color modes for different UI contexts:
 * - Participant view (`useParticipantColorMode`): reads `store.config.colorMode`
 *   (applied to `<html>` by `layouts/experiment.vue`).
 * - Dev tools (`useSmileColorMode('global')`): reads/writes `store.dev.globalColorMode`
 *   (bound onto each `.sd-root` / `[data-sd-mode]` element, never onto `<html>` in dev mode).
 * - Experiment preview (`useSmileColorMode('experiment')`): reads/writes
 *   `store.dev.experimentColorMode` (applied to `<html>` by `layouts/development.vue`
 *   and to the preview container in `ResponsiveDeviceContainer.vue`, so portaled UI
 *   opened from the experiment preview inherits the preview's mode automatically).
 */

import { computed } from 'vue'
import { usePreferredDark } from '@vueuse/core'
import useAPI from './useAPI'
import { normalizeColorMode } from '../core/config'

/**
 * Resolve a color mode setting to the mode to show.
 * @param {string|undefined} setting - 'light' | 'dark' | 'system' ('auto' = 'system')
 * @param {boolean} prefersDark - whether the browser/OS prefers dark
 * @returns {'light'|'dark'} The mode to show
 */
export function resolveColorMode(setting, prefersDark) {
  const mode = normalizeColorMode(setting)
  if (mode === 'system') return prefersDark ? 'dark' : 'light'
  return mode
}

/**
 * The mode participants see: the experiment's colorMode setting (VITE_COLOR_MODE,
 * or api.setRuntimeConfig('colorMode', …)), with 'system' following the
 * browser's prefers-color-scheme live (#32).
 * @returns {import('vue').ComputedRef<'light'|'dark'>} The mode participants see
 */
export function useParticipantColorMode() {
  const api = useAPI()
  const preferredDark = usePreferredDark()
  return computed(() => resolveColorMode(api.store.config.colorMode, preferredDark.value))
}

function readExperimentMode(store) {
  const picked = store.dev.experimentColorMode
  if (picked) return picked
  const configured = normalizeColorMode(store.config.colorMode)
  return configured === 'system' ? 'auto' : configured
}

/**
 * Creates a color mode manager for different UI contexts.
 * @param {string} scope - Either 'global' or 'experiment' to specify which scope to manage
 * @param {object} _options - Configuration options
 * @returns {object} Color mode management object
 */
// eslint-disable-next-line no-unused-vars
export function useSmileColorMode(scope = 'experiment', _options = {}) {
  const api = useAPI()
  const preferredDark = usePreferredDark()

  const modeRef = scope === 'global'
    ? computed({
        get: () => api.store.dev.globalColorMode,
        set: (value) => {
          api.store.dev.globalColorMode = value
        },
      })
    : computed({
        get: () => readExperimentMode(api.store),
        set: (value) => {
          api.store.dev.experimentColorMode = value
        },
      })

  // System computed value
  const system = computed(() => (preferredDark.value ? 'dark' : 'light'))

  // Actual resolved state (auto -> system preference)
  const state = computed(() => (modeRef.value === 'auto' ? system.value : modeRef.value))

  return {
    // Reactive color mode value (can be 'auto', 'light', or 'dark')
    mode: modeRef,

    // System preference
    system,

    // Resolved state (never 'auto', always 'light' or 'dark')
    state,

    // Convenience setter functions
    setLight: () => {
      modeRef.value = 'light'
    },
    setDark: () => {
      modeRef.value = 'dark'
    },
    setAuto: () => {
      modeRef.value = 'auto'
    },

    // Toggle function
    toggle: () => {
      if (modeRef.value === 'auto') {
        modeRef.value = 'light'
      }
      else if (modeRef.value === 'light') {
        modeRef.value = 'dark'
      }
      else {
        modeRef.value = 'auto'
      }
    },
  }
}

/**
 * Get the current color mode for a specific scope without creating a new instance
 * @param {string} scope - Either 'global' or 'experiment'
 * @returns {string} Current color mode ('auto', 'light', or 'dark')
 */
export function getColorMode(scope = 'experiment') {
  const api = useAPI()
  return scope === 'global' ? api.store.dev.globalColorMode : readExperimentMode(api.store)
}

/**
 * Set the color mode for a specific scope
 * @param {string} scope - Either 'global' or 'experiment'
 * @param {string} mode - Color mode ('auto', 'light', or 'dark')
 */
export function setColorMode(scope, mode) {
  const api = useAPI()
  if (scope === 'global') {
    api.store.dev.globalColorMode = mode
  }
  else {
    api.store.dev.experimentColorMode = mode
  }
}
