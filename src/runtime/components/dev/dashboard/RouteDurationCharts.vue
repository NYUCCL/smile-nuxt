<script setup>
import { computed, ref, watch } from 'vue'
import MiniBarChart from './MiniBarChart.vue'
import { formatDuration } from './dashboardFormat.js'

const props = defineProps({
  routeDurations: {
    type: Array,
    default: () => [],
  },
})

const selectedIndex = ref(0)

const selectedRoute = computed(() => {
  if (!props.routeDurations?.length) return null
  return props.routeDurations[selectedIndex.value] ?? props.routeDurations[0]
})

watch(() => props.routeDurations, (list) => {
  if (selectedIndex.value >= (list?.length ?? 0)) {
    selectedIndex.value = 0
  }
})

function truncateRoute(route, maxLength = 18) {
  if (!route || route.length <= maxLength) return route
  return `${route.slice(0, maxLength - 1)}…`
}
</script>

<template>
  <div
    v-if="routeDurations.length > 0"
    class="sd-route-card"
  >
    <div class="sd-route-pills">
      <button
        v-for="(route, index) in routeDurations"
        :key="route.route"
        type="button"
        class="sd-route-pill"
        :class="{ active: selectedIndex === index }"
        :title="`${route.route} (${route.count} visits, median ${formatDuration(route.medianMs)})`"
        @click="selectedIndex = index"
      >
        <span>{{ truncateRoute(route.route) }}</span>
        <span class="sd-route-pill-meta">{{ formatDuration(route.medianMs) }}</span>
      </button>
    </div>

    <MiniBarChart
      v-if="selectedRoute"
      :data="selectedRoute.data"
      :title="`${selectedRoute.route} · ${selectedRoute.count} visits (med ${formatDuration(selectedRoute.medianMs)})`"
      :height="100"
      :tick-interval="6"
      full-width
      embedded
    />
  </div>
</template>

<style scoped>
.sd-route-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.55rem 0.7rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

.sd-route-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  padding-bottom: 0.45rem;
  border-bottom: 1px solid var(--sd-line);
}

.sd-route-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.2rem 0.5rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-route-pill:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-route-pill.active {
  background: var(--sd-selected);
  color: var(--sd-selected-fg);
  border-color: var(--sd-accent);
}

.sd-route-pill-meta {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 10px;
  opacity: 0.8;
}
</style>
