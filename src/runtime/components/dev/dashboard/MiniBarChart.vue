<script setup>
import { computed, ref } from 'vue'

/**
 * Compact bar chart component for the data dashboard.
 *
 * - `horizontal`: pure CSS bars with right-aligned labels, counts, and
 *   optional `footer` rows below a divider.
 * - `vertical`: zero-dependency SVG histogram/bar chart with hover tooltips
 *   and configurable x-axis `tickInterval`.
 */
const props = defineProps({
  data: {
    type: Array,
    default: () => [],
  },
  title: {
    type: String,
    default: '',
  },
  orientation: {
    type: String,
    default: 'vertical',
  },
  barColor: {
    type: String,
    default: 'var(--sd-solid)',
  },
  height: {
    type: Number,
    default: 96,
  },
  width: {
    type: Number,
    default: 0,
  },
  showAxis: {
    type: Boolean,
    default: true,
  },
  tickInterval: {
    type: Number,
    default: 1,
  },
  fullWidth: {
    type: Boolean,
    default: false,
  },
  embedded: {
    type: Boolean,
    default: false,
  },
  footer: {
    type: Array,
    default: () => [],
  },
})

const hoveredIndex = ref(null)

const hasData = computed(() => Array.isArray(props.data) && props.data.length > 0)
const allZeros = computed(() => hasData.value && props.data.every(d => (d?.value ?? 0) === 0))
const maxValue = computed(() => (hasData.value ? Math.max(...props.data.map(d => Number(d?.value) || 0), 1) : 1))

// Consistent slot width and thin 4px bars matching intake's MiniBarChart
const slotWidth = computed(() => {
  if (!hasData.value) return 12
  if (props.width > 0) return Math.max(8, Math.floor(props.width / Math.max(props.data.length, 6)))
  return 12
})

// SVG geometry for vertical bar charts (SVG covers the plot area; axis sits below)
const axisHeight = computed(() => (props.showAxis ? 18 : 0))
const plotTop = 4
const svgHeight = computed(() => Math.max(28, props.height - axisHeight.value))
const plotHeight = computed(() => Math.max(20, svgHeight.value - plotTop))
const viewWidth = computed(() => Math.max(props.width || 0, props.data.length * slotWidth.value, 84))

const bars = computed(() => {
  const max = maxValue.value
  const h = plotHeight.value
  const sw = slotWidth.value
  const barW = 4
  const step = Math.max(1, props.tickInterval)
  const contentW = props.data.length * sw
  const offsetX = Math.max(0, (viewWidth.value - contentW) / 2)
  return props.data.map((item, idx) => {
    const val = Number(item?.value) || 0
    const rawH = val > 0 ? Math.max(2, (val / max) * h) : 1
    const x = offsetX + idx * sw + (sw - barW) / 2
    const y = plotTop + (h - rawH)
    return {
      idx,
      label: String(item?.label ?? ''),
      value: val,
      hitX: offsetX + idx * sw,
      x,
      y,
      barW,
      barH: rawH,
      leftPct: ((offsetX + (idx + 0.5) * sw) / viewWidth.value) * 100,
      showTick: idx % step === 0,
    }
  })
})

const visibleTicks = computed(() => bars.value.filter(b => b.showTick))
const hoveredBar = computed(() => (hoveredIndex.value === null ? null : bars.value[hoveredIndex.value] ?? null))
</script>

<template>
  <div :class="['sd-minibar-wrap', orientation === 'vertical' && !fullWidth ? 'w-fit' : 'w-full']">
    <div :class="['sd-minibar-card', embedded && 'is-embedded', allZeros && 'is-empty']">
      <div
        v-if="title || hoveredBar"
        class="sd-minibar-header"
      >
        <span class="sd-minibar-title">{{ title }}</span>
        <span
          v-if="hoveredBar"
          class="sd-minibar-tooltip"
        >
          {{ hoveredBar.label }}: <strong>{{ hoveredBar.value }}</strong>
        </span>
      </div>

      <span
        v-if="!hasData"
        class="sd-minibar-nodata"
      >No data</span>

      <!-- Vertical SVG histogram -->
      <div
        v-else-if="orientation === 'vertical'"
        class="sd-minibar-svg-wrap"
        :style="{ height: `${height}px`, width: fullWidth ? '100%' : `${viewWidth}px` }"
        @mouseleave="hoveredIndex = null"
      >
        <svg
          :viewBox="`0 0 ${viewWidth} ${svgHeight}`"
          preserveAspectRatio="none"
          class="sd-minibar-svg"
          role="img"
          :aria-label="title || 'Bar chart'"
        >
          <g
            v-for="bar in bars"
            :key="bar.idx"
            @mouseenter="hoveredIndex = bar.idx"
          >
            <!-- Invisible hit zone for easy hovering -->
            <rect
              :x="bar.hitX"
              y="0"
              :width="slotWidth"
              :height="svgHeight"
              fill="transparent"
            />
            <rect
              :x="bar.x"
              :y="bar.y"
              :width="bar.barW"
              :height="bar.barH"
              rx="1.5"
              :fill="hoveredIndex === bar.idx ? 'var(--sd-accent)' : barColor"
              :opacity="bar.value === 0 ? 0.25 : 1"
            >
              <title>{{ bar.label }}: {{ bar.value }}</title>
            </rect>
          </g>
        </svg>

        <div
          v-if="showAxis"
          class="sd-minibar-axis"
        >
          <span
            v-for="bar in visibleTicks"
            :key="`t-${bar.idx}`"
            class="sd-minibar-tick"
            :style="{ left: `${bar.leftPct}%` }"
          >
            {{ bar.label }}
          </span>
        </div>
      </div>

      <!-- Horizontal CSS bars -->
      <div
        v-else
        class="sd-minibar-hlist"
      >
        <template
          v-for="item in data"
          :key="item.label"
        >
          <span
            class="sd-minibar-hlabel"
            :title="`${item.label}: ${item.value}`"
          >{{ item.label }}</span>
          <div
            class="sd-minibar-htrack"
            :title="`${item.label}: ${item.value}`"
          >
            <div
              class="sd-minibar-hfill"
              :style="{
                width: `${((Number(item.value) || 0) / maxValue) * 100}%`,
                backgroundColor: barColor,
              }"
            />
          </div>
          <span class="sd-minibar-hval">{{ item.value }}</span>
        </template>

        <template v-if="footer.length">
          <div class="sd-minibar-divider" />
          <template
            v-for="item in footer"
            :key="`footer-${item.label}`"
          >
            <span class="sd-minibar-hlabel is-footer">{{ item.label }}</span>
            <div class="sd-minibar-hspacer" />
            <span class="sd-minibar-hval is-footer">{{ item.value }}</span>
          </template>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-minibar-wrap {
  min-width: 0;
  height: 100%;
}

.sd-minibar-card {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: var(--sd-panel);
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  padding: 0.5rem 0.65rem;
}

.sd-minibar-card.is-embedded {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
}

.sd-minibar-card.is-empty {
  opacity: 0.55;
}

.sd-minibar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.32rem;
  min-height: 15px;
}

.sd-minibar-title {
  font-size: var(--sd-font-xs);
  font-weight: 500;
  color: var(--sd-text-muted);
}

.sd-minibar-tooltip {
  font-size: var(--sd-font-xs);
  font-family: var(--font-mono), ui-monospace, monospace;
  color: var(--sd-text);
  font-variant-numeric: tabular-nums;
}

.sd-minibar-nodata {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  font-style: italic;
}

.sd-minibar-svg-wrap {
  display: flex;
  flex-direction: column;
}

.sd-minibar-svg {
  width: 100%;
  flex: 1;
  min-height: 0;
  display: block;
}

.sd-minibar-axis {
  position: relative;
  height: 18px;
  flex: 0 0 18px;
}

.sd-minibar-tick {
  position: absolute;
  top: 3px;
  transform: translateX(-50%);
  font-size: 10px;
  color: var(--sd-text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.sd-minibar-hlist {
  display: grid;
  grid-template-columns: 6.75rem minmax(64px, 1fr) 1.6rem;
  align-items: center;
  column-gap: 0.45rem;
  row-gap: 0.24rem;
}

.sd-minibar-hlabel {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  text-align: right;
  max-width: 6.75rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sd-minibar-htrack {
  height: 4px;
  background: var(--sd-panel-2);
  border-radius: 999px;
  overflow: hidden;
  width: 100%;
}

.sd-minibar-hspacer {
  width: 100%;
}

.sd-minibar-hfill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.2s ease;
}

.sd-minibar-hval {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  font-variant-numeric: tabular-nums;
  min-width: 1.5rem;
  text-align: right;
}

.sd-minibar-divider {
  grid-column: 1 / -1;
  border-top: 1px solid var(--sd-line);
  margin: 0.15rem 0;
}

.sd-minibar-hlabel.is-footer {
  font-style: italic;
}
</style>
