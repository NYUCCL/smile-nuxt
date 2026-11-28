<script setup>
import { ChevronDown, ChevronRight } from 'lucide-vue-next'
/**
 * @fileoverview Console log panel component
 * Displays application logs with filtering and search capabilities
 */

import { computed, ref } from 'vue'
import useLog from '../../../stores/log'
import useAPI from '../../../composables/useAPI'

/**
 * Initialize the API instance for accessing store and configuration
 */
const api = useAPI()

/**
 * Initialize the log store for accessing log history
 */
const log = useLog()

/**
 * Compute the height percentage for the log display area
 * @returns {string} Height in pixels
 */
const height_pct = computed(() => `${api.store.dev.consoleBarHeight - 55}px`)

/**
 * Whether the list is limited to the messages logged since the current view
 * was entered: the "Since last view" switch, or the "Current page only" filter
 * @returns {boolean}
 */
const current_view_only = computed(
  () => api.store.dev.lastViewLimit || api.store.dev.logFilter === 'Current page only',
)

/**
 * Filter log messages based on search text and log type
 * @param {object} msg - Log message object
 * @param {string} msg.message - Log message text
 * @param {string} msg.type - Log type (debug, warn, error, etc.)
 * @returns {boolean} Whether the message should be displayed
 */
function filter_log(msg) {
  const search_match = msg.message.toLowerCase().includes(api.store.dev.searchParams.toLowerCase())
  let type_match = true
  switch (api.store.dev.logFilter) {
    case 'All':
    case 'Current page only': // limits the list (current_view_only), not the type
      break
    case 'Debug only':
      type_match = msg.type === 'debug'
      break
    case 'Warnings and Errors only':
      type_match = msg.type === 'warn' || msg.type === 'error'
      break
    case 'Warnings only':
      type_match = msg.type === 'warn'
      break
    case 'Errors only':
      type_match = msg.type === 'error'
      break
  }
  return search_match && type_match
}

/**
 * The messages to list: the current view's or the whole history, less what
 * the search and the filter leave out. Oldest first.
 */
const messages = computed(() => (current_view_only.value ? log.page_history : log.history).filter(filter_log))

/** How many of the listed messages are warnings and errors, for the bar */
const counts = computed(() => ({
  warn: messages.value.filter(m => m.type === 'warn').length,
  error: messages.value.filter(m => m.type === 'error').length,
}))

/**
 * The time as HH:MM:SS, as the other console panels show it. The log keeps a
 * locale string ("3:09:20 PM EST"); anything else is shown as it is.
 * @param {string} time - The message's time
 * @returns {string} The time to show
 */
function formatTime(time) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)\b/i.exec(String(time ?? ''))
  if (!m) return String(time ?? '')
  const hour = (Number(m[1]) % 12) + (m[4].toUpperCase() === 'PM' ? 12 : 0)
  return `${String(hour).padStart(2, '0')}:${m[2]}:${m[3]}`
}

/**
 * Splits "ROUTER GUARD: going to /consent" into where it came from and the
 * rest, so the source can be shown as a tag.
 * @param {string} message - The logged message
 * @returns {{ source: string|null, text: string }} The parts
 */
function parts(message) {
  const m = /^([A-Z][A-Z ]*[A-Z])\s*:\s*/.exec(message)
  return m ? { source: m[1], text: message.slice(m[0].length) } : { source: null, text: message }
}

/** The rows whose trace (where the message was logged) is open */
const expanded = ref(new Set())
function toggle(idx) {
  const next = new Set(expanded.value)
  if (next.has(idx)) next.delete(idx)
  else next.add(idx)
  expanded.value = next
}
</script>

<template>
  <!-- Narrative log: its state and controls, over the messages -->
  <div class="h-full p-0 m-0 overflow-hidden">
    <div class="sd-controlbar sd-tel-bar">
      <div class="sd-tel-status">
        <span class="sd-tel-dot is-active" />
        <span class="sd-tel-stat">
          Log: <strong>{{ current_view_only ? 'This view' : 'All views' }}</strong>
        </span>
        <span class="sd-tel-chip">
          {{ messages.length }} {{ messages.length === 1 ? 'message' : 'messages' }}
        </span>
        <span
          v-if="counts.error > 0"
          class="sd-tel-chip is-error"
        >
          {{ counts.error }} {{ counts.error === 1 ? 'error' : 'errors' }}
        </span>
        <span
          v-if="counts.warn > 0"
          class="sd-tel-chip is-warn"
        >
          {{ counts.warn }} {{ counts.warn === 1 ? 'warning' : 'warnings' }}
        </span>
      </div>

      <div class="sd-tel-controls">
        <input
          v-model="api.store.dev.searchParams"
          type="text"
          placeholder="Filter log…"
          aria-label="Filter log messages by text"
          class="sd-tel-input"
        >
        <select
          v-model="api.store.dev.logFilter"
          aria-label="Filter log messages by type"
          class="sd-tel-select"
        >
          <option value="All">
            All messages
          </option>
          <option value="Current page only">
            Current page only
          </option>
          <option value="Debug only">
            Debug only
          </option>
          <option value="Warnings and Errors only">
            Warnings &amp; errors
          </option>
          <option value="Warnings only">
            Warnings
          </option>
          <option value="Errors only">
            Errors
          </option>
        </select>
        <select
          v-model="api.store.dev.notificationFilter"
          aria-label="Which messages pop up as notifications"
          title="Which messages pop up as notifications"
          class="sd-tel-select"
        >
          <option value="All">
            Notify: all
          </option>
          <option value="None">
            Notify: none
          </option>
          <option value="Warnings and Errors">
            Notify: warnings &amp; errors
          </option>
          <option value="Warnings only">
            Notify: warnings
          </option>
          <option value="Errors only">
            Notify: errors
          </option>
          <option value="Success only">
            Notify: successes
          </option>
        </select>
        <button
          type="button"
          class="sd-tel-clear"
          :aria-pressed="api.store.dev.lastViewLimit"
          title="Show only the messages logged since the current view was entered"
          @click="api.store.dev.lastViewLimit = !api.store.dev.lastViewLimit"
        >
          Since last view
        </button>
      </div>
    </div>

    <!-- The newest message is at the bottom, and the list stays scrolled to it -->
    <div
      class="sd-tel-scroll sd-log-scroll"
      :style="{ height: height_pct }"
    >
      <p
        v-if="messages.length === 0"
        class="sd-tel-empty"
      >
        <template v-if="(current_view_only ? log.page_history : log.history).length === 0">
          Nothing logged yet. SMILE's own messages (navigation, saving, the stepper) and your
          <code>api.log</code> calls appear here as they happen.
        </template>
        <template v-else>
          No log messages match the current filter.
        </template>
      </p>
      <ul
        v-else
        class="sd-tel-list"
      >
        <li
          v-for="(msg, idx) in messages"
          :key="idx"
          class="sd-tel-row"
          :class="`is-${msg.type}`"
        >
          <button
            v-if="msg.trace"
            type="button"
            class="sd-tel-icon-btn"
            :aria-label="expanded.has(idx) ? 'Hide where this was logged' : 'Show where this was logged'"
            @click="toggle(idx)"
          >
            <ChevronDown
              v-if="expanded.has(idx)"
              class="size-3"
            />
            <ChevronRight
              v-else
              class="size-3"
            />
          </button>
          <span class="sd-tel-time">{{ formatTime(msg.time) }}</span>
          <span class="sd-tel-level">{{ msg.type }}</span>
          <span
            v-if="parts(msg.message).source"
            class="sd-tel-route"
          >{{ parts(msg.message).source }}</span>
          <span class="sd-tel-msg">{{ parts(msg.message).text }}<span
            v-if="expanded.has(idx)"
            class="sd-log-trace"
          >{{ msg.trace }}</span></span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.sd-log-scroll {
  display: flex;
  flex-direction: column-reverse;
}
.sd-tel-row.is-debug .sd-tel-msg {
  color: var(--sd-text-muted);
}
.sd-log-trace {
  display: block;
  font-size: 10px;
  color: var(--sd-text-muted);
}
</style>
