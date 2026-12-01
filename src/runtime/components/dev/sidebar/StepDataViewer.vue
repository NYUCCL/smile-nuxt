<script setup>
import { ref } from 'vue'

/**
 * Props for the StepDataViewer component
 * @typedef {object} Props
 * @property {object | Array | string | number | boolean | null} data - The data to be displayed in the viewer
 */
const _props = defineProps({
  data: {
    type: [Object, Array, String, Number, Boolean, null],
    required: true,
  },
})

/**
 * Set of expanded node paths for tracking which nodes are expanded
 * @type {import('vue').Ref<Set>}
 */
const expandedNodes = ref(new Set())

/**
 * Toggles the expansion state of a node
 * @param {string} path - The path/key of the node to toggle
 */
const toggleNode = (path) => {
  if (expandedNodes.value.has(path)) {
    expandedNodes.value.delete(path)
  }
  else {
    expandedNodes.value.add(path)
  }
}

/**
 * Formats a value for display in the viewer
 * @param {*} value - The value to format
 * @returns {string} The formatted value string
 */
const formatValue = (value) => {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return `"${value}"`
  return String(value)
}

/**
 * Checks if a value is expandable (object or array)
 * @param {*} value - The value to check
 * @returns {boolean} True if the value is expandable
 */
const isExpandable = (value) => {
  return value !== null && (typeof value === 'object' || Array.isArray(value))
}

/**
 * Checks if a value is a single primitive type
 * @param {*} value - The value to check
 * @returns {boolean} True if the value is a string, number, or boolean
 */
const isSinglePrimitive = (value) => {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}
</script>

<template>
  <!-- Main data viewer container -->
  <div class="sd-data-path-viewer">
    <!-- Render expandable objects/arrays -->
    <template v-if="isExpandable(data)">
      <div
        v-for="(value, key) in data"
        :key="key"
        class="sd-data-node"
      >
        <!-- Render primitive values directly -->
        <template v-if="isSinglePrimitive(value)">
          <div class="sd-node-content">
            <span class="sd-key">{{ key }}:</span>
            <span class="sd-primitive-value">{{ formatValue(value) }}</span>
          </div>
        </template>
        <!-- Render expandable objects/arrays with toggle functionality -->
        <template v-else>
          <div
            class="sd-node-content"
            @click="toggleNode(key)"
          >
            <span class="sd-expand-icon">{{ expandedNodes.has(key) ? '▼' : '▶' }}</span>
            <span class="sd-key">{{ key }}:</span>
            <span
              v-if="!expandedNodes.has(key)"
              class="sd-preview"
            >
              {{ Array.isArray(value) ? `[${value.length} items]` : '{...}' }}
            </span>
          </div>
          <!-- Nested content when expanded -->
          <div
            v-if="expandedNodes.has(key)"
            class="sd-nested-content"
          >
            <StepDataViewer :data="value" />
          </div>
        </template>
      </div>
    </template>
    <!-- Render primitive values directly -->
    <template v-else>
      <span class="sd-primitive-value">{{ formatValue(data) }}</span>
    </template>
  </div>
</template>

<style scoped>
.sd-data-path-viewer {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  line-height: 1.4;
}

.sd-data-node {
  margin: 2px 0;
}

.sd-node-content {
  cursor: pointer;
  padding: 2px 0;
  user-select: none;
}

.sd-node-content:hover {
  background-color: var(--sd-chrome);
}

.sd-expand-icon {
  display: inline-block;
  width: 16px;
  color: var(--sd-text-muted);
}

.sd-key {
  color: var(--sd-key);
  margin-right: 4px;
}

.sd-preview {
  color: var(--sd-text-muted);
  font-style: italic;
}

.sd-primitive-value {
  color: var(--sd-value);
}

.sd-nested-content {
  padding-left: 20px;
  border-left: 1px dotted var(--sd-line);
}
</style>
