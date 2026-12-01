<script setup>
import { Maximize, Moon, RotateCcwSquare, Sun, SunMoon } from 'lucide-vue-next'
import { ref, computed, watch } from 'vue'
import ResponsiveDeviceSelect from './menu/ResponsiveDeviceSelect.vue'
import DevScope from './DevScope.vue'
import { useElementSize } from '@vueuse/core'

import { devicePresets } from './devicePresets.js'
import useAPI from '../../composables/useAPI'
import { useSmileColorMode } from '../../composables/useColorMode'
import { useDevTheme } from '../../composables/useDevPalette'

const api = useAPI()

const fullScreenDiv = ref(null)
const { width: fullScreenWidth, height: fullScreenHeight } = useElementSize(fullScreenDiv)

// In fullscreen mode, sync the actual content area size to the store
// so useWindowSizer can check against the real available space
watch([fullScreenWidth, fullScreenHeight], ([w, h]) => {
  if (api.store.dev.isFullscreen && w > 0 && h > 0) {
    api.store.dev.deviceWidth = Math.round(w)
    api.store.dev.deviceHeight = Math.round(h)
  }
})

const {
  state: experimentColorMode,
  mode: experimentColorModeRaw,
  toggle: toggleColorMode,
  system,
} = useSmileColorMode('experiment')

const { state: globalColorMode } = useSmileColorMode('global')
const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()

// Initialize store values if they don't exist
if (!api.store.dev.deviceWidth || !api.store.dev.deviceHeight) {
  const initialPreset = devicePresets[api.store.dev.selectedDevice] || devicePresets.desktop1
  api.store.dev.deviceWidth = initialPreset.width
  api.store.dev.deviceHeight = initialPreset.height
}

const containerStyle = computed(() => ({
  '--device-width': `${api.store.dev.deviceWidth}px`,
  '--device-height': `${api.store.dev.deviceHeight}px`,
}))

const checkForMatchingPreset = () => {
  for (const [key, preset] of Object.entries(devicePresets)) {
    const matchesNormal = api.store.dev.deviceWidth === preset.width && api.store.dev.deviceHeight === preset.height
    const matchesRotated = api.store.dev.deviceWidth === preset.height && api.store.dev.deviceHeight === preset.width
    if (matchesNormal || matchesRotated) {
      api.store.dev.selectedDevice = key
      return
    }
  }
  api.store.dev.selectedDevice = 'custom'
}

// Resize functionality state
const isResizing = ref(false)
const resizeDirection = ref('')
const startX = ref(0)
const startY = ref(0)
const startWidth = ref(0)
const startHeight = ref(0)

const startResize = (direction, event) => {
  isResizing.value = true
  resizeDirection.value = direction
  startX.value = event.clientX
  startY.value = event.clientY
  startWidth.value = api.store.dev.deviceWidth
  startHeight.value = api.store.dev.deviceHeight
  api.store.dev.selectedDevice = 'custom'
  document.addEventListener('mousemove', handleResize)
  document.addEventListener('mouseup', stopResize)
  event.preventDefault()
}

const handleResize = (event) => {
  if (!isResizing.value) return
  const deltaX = event.clientX - startX.value
  const deltaY = event.clientY - startY.value
  api.store.dev.selectedDevice = 'custom'
  if (resizeDirection.value.includes('right')) {
    api.store.dev.deviceWidth = Math.max(200, startWidth.value + deltaX)
  }
  if (resizeDirection.value.includes('left')) {
    api.store.dev.deviceWidth = Math.max(200, startWidth.value - deltaX)
  }
  if (resizeDirection.value.includes('bottom')) {
    api.store.dev.deviceHeight = Math.max(400, startHeight.value + deltaY)
  }
}

const stopResize = () => {
  isResizing.value = false
  resizeDirection.value = ''
  document.removeEventListener('mousemove', handleResize)
  document.removeEventListener('mouseup', stopResize)
  checkForMatchingPreset()
}

const toggleRotation = () => {
  const tempWidth = api.store.dev.deviceWidth
  api.store.dev.deviceWidth = api.store.dev.deviceHeight
  api.store.dev.deviceHeight = tempWidth
  api.store.dev.isRotated = !api.store.dev.isRotated
  checkForMatchingPreset()
}

const toggleFullscreen = () => {
  api.store.dev.isFullscreen = !api.store.dev.isFullscreen
}

const shouldUseResponsiveContainer = computed(() => {
  const routeName = api.currentRouteName()
  return routeName !== undefined && routeName !== 'recruit' && routeName !== 'landing'
})

const colorMode = computed(() => {
  return experimentColorMode.value
})
</script>

<template>
  <!-- Fullscreen mode -->
  <div
    v-if="api.store.dev.isFullscreen || !shouldUseResponsiveContainer"
    ref="fullScreenDiv"
    class="sd-fullscreen-container bg-background text-foreground"
    :class="api.currentViewName() !== 'recruit' ? colorMode : globalColorMode"
  >
    <slot />
  </div>

  <!-- Normal device container mode with responsive controls -->
  <div
    v-else
    class="sd-device-container-wrapper"
    :style="containerStyle"
  >
    <div class="sd-device-content-wrapper">
      <!-- Device information and control panel -->
      <div class="sd-device-info">
        <DevScope>
          <div
            class="sd-device-controls sd-root"
            :class="devMode"
            v-bind="devThemeAttrs"
          >
            <ResponsiveDeviceSelect />

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="xs"
                    @click="toggleRotation"
                  >
                    <RotateCcwSquare :class="{ 'text-sd-link': api.store.dev.isRotated }" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>Rotate device</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <Separator orientation="vertical" />

            <div class="sd-device-dimensions">
              {{ api.store.dev.deviceWidth }} x {{ api.store.dev.deviceHeight }}
            </div>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="xs"
                    @click="toggleColorMode"
                  >
                    <Moon v-if="experimentColorModeRaw === 'light'" />
                    <SunMoon v-else-if="experimentColorModeRaw === 'dark'" />
                    <Sun v-else />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p v-if="experimentColorModeRaw === 'light'">
                    Switch to Dark Mode
                  </p>
                  <p v-else-if="experimentColorModeRaw === 'dark'">
                    Switch to System ({{ system }})
                  </p>
                  <p v-else>
                    Switch to Light Mode
                  </p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="xs"
                    @click="toggleFullscreen"
                  >
                    <Maximize />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  <p>Fullscreen Mode</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </DevScope>
      </div>

      <!-- Device container with resize handles -->
      <div
        class="sd-device-wrapper"
        :class="api.currentRouteName() !== 'recruit' ? colorMode : globalColorMode"
      >
        <div class="sd-device-container bg-background text-foreground">
          <slot />
        </div>

        <div
          class="sd-resize-handle sd-resize-handle-left"
          @mousedown="startResize('left', $event)"
        />
        <div
          class="sd-resize-handle sd-resize-handle-right"
          @mousedown="startResize('right', $event)"
        />
        <div
          class="sd-resize-handle sd-resize-handle-bottom"
          @mousedown="startResize('bottom', $event)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.sd-fullscreen-container {
  width: 100%;
  height: 100%;
  position: relative;
}

.sd-device-container-wrapper {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100%;
  max-width: 100%;
  box-shadow: var(--sd-stage-shadow);
  background-image:
    linear-gradient(var(--sd-stage-grid) 1px, transparent 1px),
    linear-gradient(90deg, var(--sd-stage-grid) 1px, transparent 1px);
  background-size: 20px 20px;
  background-position: -1px 0px;
  overflow-y: auto;
  overflow-x: auto;
  container-type: inline-size;
}

.sd-device-content-wrapper {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  padding: 20px;
}

@container (min-width: 800px) {
  .sd-device-content-wrapper {
    align-items: center;
    padding: 20px;
  }

  .sd-device-wrapper {
    justify-content: center;
    margin-left: 15px;
  }
}

@container (max-width: 799px) {
  .sd-device-content-wrapper {
    align-items: flex-start;
    margin-left: 0;
  }

  .sd-device-wrapper {
    justify-content: flex-start;
    margin-left: 15px;
  }

  .sd-device-info {
    margin-left: 15px;
  }
}

.sd-device-info {
  text-align: center;
  margin-bottom: 10px;
  font-family: monospace;
  font-size: 14px;
  background-color: var(--sd-bg);
  border: 1px solid var(--sd-line);
  border-radius: 10px;
  padding: 5px;
  box-shadow: var(--sd-float-shadow);
}

.sd-device-controls {
  display: flex;
  flex-direction: row;
  gap: 8px;
  align-items: center;
}

.sd-device-controls > * {
  display: flex;
  align-items: center;
  gap: 16px;
}

.sd-device-dimensions {
  font-family: monospace;
  font-size: 0.8em;
  color: var(--sd-text-muted);
}

.sd-device-wrapper {
  position: relative;
  display: flex;
  justify-content: flex-start;
  align-items: center;
  background-color: var(--background);
  border-radius: 12px; /* same as .sd-device-container, or its square corners show */
}

.sd-device-container {
  display: inline-block;
  width: var(--device-width);
  height: var(--device-height);
  overflow-x: auto;
  overflow-y: auto;
  box-shadow: var(--sd-device-shadow);
  border: 2px solid var(--border);
  border-radius: 12px;
}

.sd-resize-handle {
  position: absolute;
  background: var(--sd-handle);
  border-radius: 20px;
  transition: all 0.2s;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
  transform-origin: center;
}

.sd-resize-handle:hover {
  background: var(--sd-handle-hover);
  transform: scale(1.1);
}

.sd-resize-handle:active {
  background: var(--sd-handle-hover);
  transform: scale(1.05);
}

.sd-resize-handle-left {
  top: 50%;
  left: -15px;
  width: 8px;
  height: 40px;
  cursor: ew-resize;
  transform: translateY(-50%);
}

.sd-resize-handle-left:hover {
  transform: translateY(-50%) scale(1.1);
}

.sd-resize-handle-left:active {
  transform: translateY(-50%) scale(1.05);
}

.sd-resize-handle-right {
  top: 50%;
  right: -15px;
  width: 8px;
  height: 40px;
  cursor: ew-resize;
  transform: translateY(-50%);
}

.sd-resize-handle-right:hover {
  transform: translateY(-50%) scale(1.1);
}

.sd-resize-handle-right:active {
  transform: translateY(-50%) scale(1.05);
}

.sd-resize-handle-bottom {
  bottom: -15px;
  left: 50%;
  width: 40px;
  height: 8px;
  cursor: ns-resize;
  transform: translateX(-50%);
}

.sd-resize-handle-bottom:hover {
  transform: translateX(-50%) scale(1.1);
}

.sd-resize-handle-bottom:active {
  transform: translateX(-50%) scale(1.05);
}
</style>
