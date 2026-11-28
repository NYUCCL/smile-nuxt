<script setup>
import { ChevronRight, House } from 'lucide-vue-next'
/**
 * @fileoverview Database browsing panel component
 * Provides a hierarchical navigation interface for exploring data structures
 */

import { reactive, computed, onMounted } from 'vue'
import DatabaseList from './DatabaseList.vue'
import useAPI from '../../../composables/useAPI'

/**
 * Initialize the API instance for accessing store and data
 */
const api = useAPI()

/**
 * Reactive state for managing the navigation path through the data structure
 * @type {import('vue').Reactive<{path: Array<string|null>}>}
 */
const browse_panels = reactive({ path: ['/', null, null] })

/**
 * Initialize the browse panels path from stored state on component mount
 */
onMounted(() => {
  if (api.store.dev.dataPath !== null) {
    browse_panels.path = JSON.parse(api.store.dev.dataPath) // hydrate from api.store
  }
})

/**
 * Save the current navigation path to the store for persistence
 */
function save_path() {
  api.store.dev.dataPath = JSON.stringify(browse_panels.path)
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
</script>

<template>
  <!-- Database browsing panel with breadcrumb navigation and three-panel layout -->
  <div class="h-full p-0 m-0 flex flex-col">
    <!-- The path through the keys -->
    <div class="sd-controlbar sd-tel-bar">
      <div class="sd-tel-status">
        <span class="sd-tel-stat">
          Data:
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
    </div>

    <!-- Three-panel layout for hierarchical data navigation -->
    <div class="flex flex-1 overflow-hidden">
      <!-- Left panel - 25% width -->
      <div class="w-1/4 h-full border-r border-sd-line p-0 m-0">
        <!-- two from end -->
        <DatabaseList
          :data="panel_path(2)"
          :selected="browse_panels.path[browse_panels.path.length - 2]"
          @selected="panel1_select"
        />
      </div>
      <!-- Middle panel - 25% width -->
      <div class="w-1/4 h-full border-r border-sd-line p-0 m-0 bg-sd-bg">
        <!-- one from end -->
        <DatabaseList
          :data="panel_path(1)"
          :selected="browse_panels.path[browse_panels.path.length - 1]"
          @selected="panel2_select"
        />
      </div>
      <!-- Right panel - 50% width -->
      <div class="w-1/2 h-full p-0 m-0 bg-sd-bg">
        <!-- zero from end -->
        <DatabaseList
          :data="panel_path(0)"
          @selected="panel3_select"
        />
      </div>
    </div>
  </div>
</template>
