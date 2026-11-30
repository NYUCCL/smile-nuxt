<script setup>
import { computed, ref } from 'vue'
import MiniBarChart from './MiniBarChart.vue'

/**
 * Geographic distribution map & summary charts adapted from intake's
 * GeoLocationMap.vue, styled with `--sd-*` semantic dev tokens.
 *
 * Renders an equirectangular world map auto-zoomed to the participant bounding
 * box (with a toggle to switch to full world view), zoom-scaled location
 * markers with hover tooltip, and Hemisphere / Continent / Country bars.
 */
const props = defineProps({
  points: {
    type: Array,
    default: () => [],
  },
  totalRecords: {
    type: Number,
    default: 0,
  },
  source: {
    type: String,
    default: 'timezone',
  },
  ipSummary: {
    type: String,
    default: '',
  },
  extraCharts: {
    type: Array,
    default: () => [],
  },
})

const COUNTRY_TO_CONTINENT = {
  DZ: 'Africa', AO: 'Africa', BJ: 'Africa', BW: 'Africa', BF: 'Africa', BI: 'Africa',
  CM: 'Africa', EG: 'Africa', ET: 'Africa', GH: 'Africa', KE: 'Africa', MA: 'Africa',
  NG: 'Africa', SN: 'Africa', TN: 'Africa', TZ: 'Africa', UG: 'Africa', ZA: 'Africa',
  AE: 'Asia', BD: 'Asia', CN: 'Asia', HK: 'Asia', ID: 'Asia', IL: 'Asia', IN: 'Asia',
  IR: 'Asia', JP: 'Asia', KR: 'Asia', MY: 'Asia', PH: 'Asia', PK: 'Asia', SA: 'Asia',
  SG: 'Asia', TH: 'Asia', TR: 'Asia', TW: 'Asia', VN: 'Asia',
  AT: 'Europe', BE: 'Europe', BG: 'Europe', CH: 'Europe', CZ: 'Europe', DE: 'Europe',
  DK: 'Europe', EE: 'Europe', ES: 'Europe', FI: 'Europe', FR: 'Europe', GB: 'Europe',
  GR: 'Europe', HR: 'Europe', HU: 'Europe', IE: 'Europe', IS: 'Europe', IT: 'Europe',
  LT: 'Europe', LU: 'Europe', LV: 'Europe', NL: 'Europe', NO: 'Europe', PL: 'Europe',
  PT: 'Europe', RO: 'Europe', RS: 'Europe', RU: 'Europe', SE: 'Europe', SI: 'Europe',
  SK: 'Europe', UA: 'Europe',
  CA: 'N. America', CR: 'N. America', CU: 'N. America', DO: 'N. America', GT: 'N. America',
  JM: 'N. America', MX: 'N. America', PA: 'N. America', PR: 'N. America', US: 'N. America',
  AR: 'S. America', BO: 'S. America', BR: 'S. America', CL: 'S. America', CO: 'S. America',
  EC: 'S. America', PE: 'S. America', PY: 'S. America', UY: 'S. America', VE: 'S. America',
  AU: 'Oceania', FJ: 'Oceania', NZ: 'Oceania', PG: 'Oceania',
}

const FULL_MAP_W = 900
const FULL_MAP_H = 450

const zoomed = ref(true)
const hoveredPoint = ref(null)

const validPoints = computed(() =>
  props.points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)),
)

const totalLocated = computed(() =>
  validPoints.value.reduce((sum, p) => sum + Math.max(1, p.count), 0),
)

function toBars(map) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, value]) => ({ label, value }))
}

const hemisphereData = computed(() => {
  const counts = new Map()
  for (const pt of validPoints.value) {
    const h = pt.lat >= 0 ? 'Northern' : 'Southern'
    counts.set(h, (counts.get(h) || 0) + pt.count)
  }
  return ['Northern', 'Southern']
    .filter(h => counts.has(h))
    .map(label => ({ label, value: counts.get(label) }))
})

const continentData = computed(() => {
  const counts = new Map()
  for (const pt of validPoints.value) {
    const cont = COUNTRY_TO_CONTINENT[pt.countryCode] || 'Unknown'
    counts.set(cont, (counts.get(cont) || 0) + pt.count)
  }
  return toBars(counts)
})

const countryData = computed(() => {
  const counts = new Map()
  for (const pt of validPoints.value) {
    const c = pt.country || 'Unknown'
    counts.set(c, (counts.get(c) || 0) + pt.count)
  }
  return toBars(counts)
})

const bounds = computed(() => {
  if (!zoomed.value || validPoints.value.length === 0) {
    return { minLat: -90, maxLat: 90, minLon: -180, maxLon: 180 }
  }
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const loc of validPoints.value) {
    minLat = Math.min(minLat, loc.lat)
    maxLat = Math.max(maxLat, loc.lat)
    minLon = Math.min(minLon, loc.lon)
    maxLon = Math.max(maxLon, loc.lon)
  }
  const latRange = maxLat - minLat
  const lonRange = maxLon - minLon
  const latPad = latRange < 1 ? 15 : Math.max(latRange * 0.15, 10)
  const lonPad = lonRange < 1 ? 20 : Math.max(lonRange * 0.15, 15)
  return {
    minLat: Math.max(-90, minLat - latPad),
    maxLat: Math.min(90, maxLat + latPad),
    minLon: Math.max(-180, minLon - lonPad),
    maxLon: Math.min(180, maxLon + lonPad),
  }
})

const viewBox = computed(() => {
  const b = bounds.value
  const x = ((b.minLon + 180) / 360) * FULL_MAP_W
  const y = ((90 - b.maxLat) / 180) * FULL_MAP_H
  const width = ((b.maxLon - b.minLon) / 360) * FULL_MAP_W
  const height = ((b.maxLat - b.minLat) / 180) * FULL_MAP_H
  return { width, viewBox: `${x} ${y} ${width} ${height}` }
})

const zoomFactor = computed(() => FULL_MAP_W / viewBox.value.width)

const projected = computed(() =>
  validPoints.value.map((pt, idx) => {
    const baseR = Math.min(3 + Math.log(Math.max(1, pt.count)), 7)
    return {
      idx,
      pt,
      x: ((pt.lon + 180) / 360) * FULL_MAP_W,
      y: ((90 - pt.lat) / 180) * FULL_MAP_H,
      r: baseR / Math.max(1, zoomFactor.value * 0.8),
      strokeWidth: 0.6 / Math.max(1, zoomFactor.value * 0.5),
    }
  }),
)
</script>

<template>
  <div class="sd-geo-wrap">
    <div class="sd-geo-meta-bar">
      <span class="sd-geo-meta-text">
        Showing {{ totalLocated }} {{ totalLocated === 1 ? 'location' : 'locations' }}
        <template v-if="totalRecords > 0">
          from {{ totalRecords }} {{ totalRecords === 1 ? 'record' : 'records' }}
        </template>
        <span class="sd-geo-badge">{{ source === 'ip' ? 'IP geolocation' : 'Timezone estimate' }}</span>
        <span
          v-if="ipSummary"
          class="sd-geo-ip"
        >· {{ ipSummary }}</span>
      </span>

      <div class="sd-geo-right">
        <span
          v-if="hoveredPoint"
          class="sd-geomap-tooltip"
        >
          <strong>{{ hoveredPoint.city || hoveredPoint.label }}</strong><template v-if="hoveredPoint.regionName">, {{ hoveredPoint.regionName }}</template>
          <template v-if="hoveredPoint.country"> ({{ hoveredPoint.country }})</template>
          · {{ hoveredPoint.lat.toFixed(2) }}, {{ hoveredPoint.lon.toFixed(2) }}
          · <strong>{{ hoveredPoint.count }}</strong>
        </span>
        <button
          type="button"
          class="sd-geo-zoom-btn"
          @click="zoomed = !zoomed"
        >
          {{ zoomed ? 'Full world' : 'Zoom to data' }}
        </button>
      </div>
    </div>

    <div class="sd-geo-main">
      <div class="sd-geo-map-frame">
        <svg
          :viewBox="viewBox.viewBox"
          class="sd-geomap-svg"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Geographic Distribution"
          @mouseleave="hoveredPoint = null"
        >
          <image
            href="https://upload.wikimedia.org/wikipedia/commons/8/83/Equirectangular_projection_SW.jpg"
            x="0"
            y="0"
            :width="FULL_MAP_W"
            :height="FULL_MAP_H"
            class="sd-geo-bg-img"
            preserveAspectRatio="none"
          />
          <g>
            <circle
              v-for="item in projected"
              :key="item.idx"
              :cx="item.x"
              :cy="item.y"
              :r="item.r"
              :stroke-width="item.strokeWidth"
              class="sd-geomap-dot"
              :class="{ 'is-hovered': hoveredPoint === item.pt }"
              @mouseenter="hoveredPoint = item.pt"
            >
              <title>{{ item.pt.label }}: {{ item.pt.count }}</title>
            </circle>
          </g>
        </svg>
      </div>

      <!-- Hemisphere, Continent, Country, and location breakdown bars -->
      <div
        v-if="hemisphereData.length || continentData.length || countryData.length || extraCharts.length"
        class="sd-geo-bars-col"
      >
        <MiniBarChart
          v-if="hemisphereData.length"
          :data="hemisphereData"
          title="Hemisphere"
          orientation="horizontal"
        />
        <MiniBarChart
          v-if="continentData.length"
          :data="continentData"
          title="Continent"
          orientation="horizontal"
        />
        <MiniBarChart
          v-if="countryData.length"
          :data="countryData"
          :title="source === 'ip' ? 'Country (IP)' : 'Country'"
          orientation="horizontal"
        />
        <MiniBarChart
          v-for="c in extraCharts"
          :key="c.title"
          :data="c.data"
          :title="c.title"
          orientation="horizontal"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-geo-wrap {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sd-geo-meta-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.5rem;
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-geo-meta-text,
.sd-geo-right {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.sd-geo-badge {
  font-size: 10px;
  padding: 0.05rem 0.38rem;
  border-radius: 4px;
  background: var(--sd-panel-2);
  color: var(--sd-text-muted);
}

.sd-geo-ip,
.sd-geomap-tooltip {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.sd-geomap-tooltip strong {
  color: var(--sd-text);
}

.sd-geo-zoom-btn {
  display: inline-flex;
  align-items: center;
  height: var(--sd-control-h);
  padding: 0 0.5rem;
  font-size: var(--sd-font-xs);
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-bg);
  color: var(--sd-text-muted);
  cursor: pointer;
}

.sd-geo-zoom-btn:hover {
  background: var(--sd-hover);
  color: var(--sd-text);
}

.sd-geo-main {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 0.6rem;
  align-items: stretch;
  width: 100%;
}

.sd-geo-map-frame {
  padding: 0.5rem;
  border-radius: var(--sd-radius);
  border: 1px solid var(--sd-line);
  background: var(--sd-panel);
  display: flex;
  align-items: center;
  min-width: 0;
}

.sd-geomap-svg {
  width: 100%;
  height: auto;
  max-height: 280px;
  display: block;
  border-radius: 4px;
  background: var(--sd-bg);
}

.sd-geo-bg-img {
  opacity: 0.3;
}

.sd-geomap-dot {
  fill: var(--sd-error);
  fill-opacity: 0.8;
  stroke: var(--sd-bg);
  cursor: pointer;
}

.sd-geomap-dot.is-hovered {
  fill-opacity: 1;
}

.sd-geo-bars-col {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 0.6rem;
  align-content: start;
  min-width: 0;
}
</style>
