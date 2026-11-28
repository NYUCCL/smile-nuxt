<script setup>
import { BookOpen, ChevronRight, House } from 'lucide-vue-next'
/**
 * @fileoverview Configuration panel component
 * Provides a hierarchical navigation interface for exploring configuration settings
 */

import { reactive, computed, onMounted } from 'vue'
import ConfigList from './ConfigList.vue'
import useAPI from '../../../composables/useAPI'

/**
 * Initialize the API instance for accessing store and configuration
 */
const api = useAPI()

/**
 * Reactive state for managing the navigation path through the configuration structure
 * @type {import('vue').Reactive<{path: Array<string|null>}>}
 */
const browse_panels = reactive({ path: ['/', null, null] })

/**
 * Initialize the browse panels path from stored state on component mount
 */
onMounted(() => {
  if (api.store.dev.configPath !== null) {
    browse_panels.path = JSON.parse(api.store.dev.configPath) // hydrate from api.store
  }
})

/**
 * Save the current navigation path to the store for persistence
 */
function save_path() {
  api.store.dev.configPath = JSON.stringify(browse_panels.path)
}

/**
 * Compute the number of active panels in the navigation path
 * @returns {number} Count of non-null path segments
 */
const n_active_panels = computed(() => {
  let count = 0
  for (let i = 0; i < browse_panels.path.length; i++) {
    if (browse_panels.path[i] !== null) {
      count++
    }
  }
  return count
})

/**
 * Generate a path string for a specific panel based on cutoff index
 * @param {number} cutoff - Number of segments to exclude from the end
 * @returns {string|null} Path string or null if invalid
 */
function panel_path(cutoff) {
  let path = ''
  if (browse_panels.path[browse_panels.path.length - cutoff - 1] == null) {
    return null
  }
  else {
    for (let i = 0; i < browse_panels.path.length - cutoff; i++) {
      path += String(browse_panels.path[i])
      if (i < browse_panels.path.length - cutoff - 1) {
        path += '.'
      }
    }
    return path
  }
}

/**
 * Handle selection in the first panel (leftmost)
 * @param {string} option - Selected option key
 */
function panel1_select(option) {
  browse_panels.path.pop()
  browse_panels.path.pop()
  browse_panels.path.push(String(option))
  if (browse_panels.path.length < 3) {
    browse_panels.path.push(null)
  }
  save_path()
}

/**
 * Handle selection in the second panel (middle)
 * @param {string} option - Selected option key
 */
function panel2_select(option) {
  browse_panels.path.pop()
  browse_panels.path.push(String(option))
  save_path()
}

/**
 * Handle selection in the third panel (rightmost)
 * @param {string} option - Selected option key
 */
function panel3_select(option) {
  // Navigate to the selected item and check if it's a navigable object
  const currentPath = panel_path(0)
  if (currentPath) {
    const pieces = currentPath.split('.')
    let view_data = api.all_config
    for (let i = 0; i < pieces.length; i++) {
      if (view_data != null && typeof view_data === 'object' && pieces[i] in view_data) {
        view_data = view_data[pieces[i]]
      }
    }
    // Only navigate deeper if the selected item is a non-null object
    if (view_data != null && typeof view_data === 'object' && option in view_data) {
      const child = view_data[option]
      if (child == null || typeof child !== 'object') {
        return // Don't navigate into primitive values
      }
    }
  }
  browse_panels.path.push(String(option))
  save_path()
}

/**
 * Jump to a specific panel in the navigation path
 * @param {number} index - Index of the panel to jump to
 */
function panel_jump(index) {
  // keep the path up to the breadcrumb, with at least three places for the panels
  const path = browse_panels.path.slice(0, index + 1)
  while (path.length < 3) {
    path.push(null)
  }
  browse_panels.path = path
  save_path()
}

/**
 * Reset the developer state by clearing localStorage and reloading the page
 */
function _resetDevState() {
  localStorage.removeItem(api.config.devLocalStorageKey) // delete the local store
  location.reload()
}
</script>

<template>
  <!-- Configuration panel with breadcrumb navigation and three-panel layout -->
  <div class="h-full m-0 p-0 flex flex-col">
    <!-- The path through the keys -->
    <div class="sd-controlbar sd-tel-bar">
      <div class="sd-tel-status">
        <span class="sd-tel-stat">
          Config:
        </span>
        <nav aria-label="Path">
          <ol class="sd-tel-crumbs">
            <template
              v-for="(option, index) in browse_panels.path"
              :key="index"
            >
              <li v-if="option !== null">
                <button
                  type="button"
                  :aria-label="option == '/' ? 'Top' : undefined"
                  @click="panel_jump(index)"
                >
                  <House v-if="option == '/'" />
                  <template v-else>
                    {{ option }}
                  </template>
                </button>
                <ChevronRight v-if="index < n_active_panels - 1" />
              </li>
            </template>
          </ol>
        </nav>
      </div>
      <div class="sd-tel-controls">
        <a
          href="https://smile.gureckislab.org/configuration.html"
          target="_blank"
          rel="noopener"
          class="sd-tel-clear"
          title="Read about the configuration options in the docs"
        >
          <BookOpen class="size-3" />
          <span>Docs</span>
        </a>
      </div>
    </div>

    <!-- Main content area: the three-panel layout -->
    <div class="flex flex-row flex-1 overflow-hidden">
      <!-- Three-panel configuration browser -->
      <div class="flex-1 grid grid-cols-3 gap-0 bg-sd-bg overflow-hidden">
        <!-- Left panel -->
        <div class="border-r border-sd-line h-full overflow-hidden">
          <ConfigList
            :data="panel_path(2)"
            :selected="browse_panels.path[browse_panels.path.length - 2]"
            @selected="panel1_select"
          />
        </div>
        <!-- Middle panel -->
        <div class="border-r border-sd-line h-full overflow-hidden">
          <ConfigList
            :data="panel_path(1)"
            :selected="browse_panels.path[browse_panels.path.length - 1]"
            @selected="panel2_select"
          />
        </div>
        <!-- Right panel -->
        <div class="bg-sd-bg h-full overflow-hidden">
          <ConfigList
            :data="panel_path(0)"
            @selected="panel3_select"
          />
        </div>
      </div>
    </div>
  </div>
</template>
