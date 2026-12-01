<script setup>
import { computed } from 'vue'
import { formatDuration } from './dashboardFormat.js'

const props = defineProps({
  routeOrder: {
    type: Array,
    default: () => [],
  },
})

const hasTimingData = computed(() =>
  Array.isArray(props.routeOrder) && props.routeOrder.some(step => typeof step?.timeDelta === 'number' && step.timeDelta > 0),
)
</script>

<template>
  <div class="sd-route-order">
    <p
      v-if="!routeOrder || routeOrder.length === 0"
      class="sd-empty-note"
    >
      No route order recorded.
    </p>
    <div
      v-else
      class="sd-subway"
    >
      <div class="sd-subway-line" />
      <div
        v-for="(step, index) in routeOrder"
        :key="`${step.route}-${index}`"
        class="sd-subway-stop"
      >
        <div
          class="sd-subway-node"
          :class="{
            'is-filled': index === 0 || (index === routeOrder.length - 1 && (step.timeDelta === null || step.timeDelta === undefined)),
          }"
        >
          <span
            v-if="index === 0"
            class="sd-subway-dot"
          />
        </div>
        <div class="sd-subway-body">
          <div
            class="sd-subway-name"
            :title="step.route"
          >
            {{ step.route }}
          </div>
          <div
            v-if="hasTimingData"
            class="sd-subway-time"
          >
            <span v-if="typeof step.timeDelta === 'number' && step.timeDelta > 0">
              {{ formatDuration(step.timeDelta) }}
            </span>
            <span v-else-if="index === routeOrder.length - 1">current</span>
            <span v-else>—</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-empty-note {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-subway {
  position: relative;
  padding-left: 1.25rem;
}

.sd-subway-line {
  position: absolute;
  left: 6px;
  top: 7px;
  bottom: 7px;
  width: 2px;
  background: var(--sd-line);
}

.sd-subway-stop {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding-bottom: 0.65rem;
}

.sd-subway-stop:last-child {
  padding-bottom: 0;
}

.sd-subway-node {
  position: relative;
  z-index: 1;
  width: 14px;
  height: 14px;
  margin-left: -1.25rem;
  border-radius: 999px;
  border: 2px solid var(--sd-solid);
  background: var(--sd-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}

.sd-subway-node.is-filled {
  background: var(--sd-solid);
}

.sd-subway-dot {
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: var(--sd-solid-fg);
}

.sd-subway-body {
  min-width: 0;
  flex: 1;
  line-height: 1.25;
}

.sd-subway-name {
  font-size: var(--sd-font-sm);
  font-weight: 500;
  color: var(--sd-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-subway-time {
  font-size: var(--sd-font-xs);
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text-muted);
}
</style>
