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
    class="sd-route-charts"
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
      :height="76"
      :width="220"
      :tick-interval="Math.max(1, Math.ceil(selectedRoute.data.length / 5))"
    />
  </div>
</template>

<style scoped>
.sd-route-charts {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.55rem;
}

.sd-route-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  flex: 1 1 220px;
  max-width: 440px;
}

.sd-route-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.2rem 0.5rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-route-pill:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-route-pill.active {
  background: var(--sd-solid);
  color: var(--sd-solid-fg);
  border-color: var(--sd-solid);
}

.sd-route-pill-meta {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 10px;
  opacity: 0.8;
}
</style>
