<script setup>
import { ChevronRight, House } from 'lucide-vue-next'
/**
 * @fileoverview Configuration list component
 * Displays hierarchical configuration structures with navigation capabilities
 */

import { computed } from 'vue'
import useAPI from '../../../composables/useAPI'

/**
 * Component props for configuration data and selection state
 * @typedef {object} Props
 * @property {string|null} data - The configuration path to display
 * @property {string|null} selected - Currently selected item
 */
const props = defineProps({
  data: {
    type: String,
    default: null,
  },
  selected: {
    type: String,
    default: null,
  },
})

/**
 * Initialize the API instance for accessing configuration and store
 */
const api = useAPI()

/**
 * Define component emits for selection events
 */
const emit = defineEmits(['selected'])

/**
 * Compute the header text from the configuration path
 * @returns {string|null} Header text or null if no data
 */
const header = computed(() => {
  if (props.data === undefined || props.data === null) {
    return null
  }
  else {
    const pieces = props.data.split('.')
    return pieces[pieces.length - 1]
  }
})

/**
 * Compute the configuration field to display based on the current path
 * @returns {object | null} Configuration object or null if invalid path
 */
const data_field = computed(() => {
  if (props.data === undefined || props.data === null) return null
  const pieces = props.data.split('.')
  let view_data = api.all_config
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i] === '/' || pieces[i] === '') continue
    if (view_data != null && typeof view_data === 'object' && pieces[i] in view_data) {
      view_data = view_data[pieces[i]]
    }
    else {
      return null
    }
  }
  return view_data != null && typeof view_data === 'object' ? view_data : null
})

/**
 * Truncate text to a maximum length with ellipsis
 * @param {string} text - Text to truncate
 * @param {number} maxLength - Maximum length before truncation
 * @returns {string} Truncated text
 */
function truncateText(text, maxLength = 30) {
  if (text === null || text === undefined) return text
  const str = String(text)
  if (str.length <= maxLength) return str
  return str.substring(0, maxLength) + '...'
}

/**
 * Handle option selection and emit the selected event
 * @param {string} option - Selected option key
 */
function option_selected(option) {
  emit('selected', option)
}
</script>

<template>
  <!-- One column of the key browser: its title, then a row per key -->
  <aside class="w-full h-full flex flex-col bg-sd-bg config-list-container">
    <!-- The key this column shows -->
    <div
      v-if="header"
      class="sd-tel-head"
    >
      <template v-if="header == '/'">
        <House />
      </template>
      <template v-else>
        <span class="font-mono">{{ header }}</span>
      </template>
    </div>

    <div class="sd-tel-scroll flex-1">
      <p
        v-if="
          (data_field === null || data_field === undefined || Object.keys(data_field).length == 0) && header !== null
        "
        class="sd-tel-empty"
      >
        Empty currently
      </p>
      <ul
        v-else
        class="sd-tel-list sd-tel-keys"
      >
        <li
          v-for="(option, key) in data_field"
          :key="key"
        >
          <!-- A value: shown, not opened -->
          <div
            v-if="option === null || (typeof option != 'object' && !Array.isArray(option))"
            class="sd-tel-row primitive-item"
            :title="`${key}: ${option}`"
          >
            <span class="sd-tel-msg"><span class="item-key">{{ truncateText(key) }}</span><span class="item-value">: {{ option === null ? 'null' : truncateText(String(option)) }}</span></span>
          </div>

          <!-- An object or array: opens in the next column -->
          <button
            v-else
            type="button"
            class="sd-tel-row sd-tel-key object-item"
            :class="{ 'is-selected bg-sd-selected': key === props.selected }"
            @click="option_selected(key)"
          >
            <span class="item-key">{{ truncateText(key) }}</span>
            <ChevronRight />
          </button>
        </li>
      </ul>
    </div>
  </aside>
</template>
