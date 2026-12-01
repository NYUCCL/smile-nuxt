<script setup>
/**
 * Interactive preview + source viewer for docs examples inside Docs mode.
 * Mounts the real Vue example component inside an isolated participant-theme
 * container (.light / .dark, without .sd-root) so buttons, switches, checkboxes,
 * and layout components render with the participant theme rather than the dev
 * tools palette. Responsive examples include a right-edge drag handle and
 * width presets so container queries (@xl:, etc.) can be tested live.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, ref } from 'vue'
import { Code2, Eye, Monitor, Moon, Smartphone, Sun, Tablet } from 'lucide-vue-next'
import docsExamples from '#build/smile-docs-examples.mjs'

const props = defineProps({
  component: { type: String, required: true },
  name: { type: String, default: '' },
  description: { type: String, default: '' },
  height: { type: String, default: '' },
  responsive: { type: Boolean, default: true },
  previewClasses: { type: String, default: '' },
  codeHtml: { type: String, default: '' },
  initialTheme: { type: String, default: 'light' },
})

const tab = ref('preview')
const previewMode = ref(props.initialTheme === 'dark' ? 'dark' : 'light')
const viewport = ref('full')
const customWidth = ref(null)
const isResizing = ref(false)
const stageWrapRef = ref(null)
const stageRef = ref(null)

const MIN_WIDTH = 240

const VIEWPORTS = [
  { id: 'full', label: 'Full width', icon: Monitor, width: '100%' },
  { id: 'tablet', label: 'Tablet (70%)', icon: Tablet, width: '70%' },
  { id: 'mobile', label: 'Mobile (375px)', icon: Smartphone, width: '375px' },
]

const loader = computed(() => docsExamples?.[props.component] || null)
const exampleComponent = computed(() => (loader.value ? defineAsyncComponent(loader.value) : null))

const activeViewport = computed(() => VIEWPORTS.find(v => v.id === viewport.value) || VIEWPORTS[0])

const isFramed = computed(() => props.responsive && (customWidth.value !== null || viewport.value !== 'full'))

const stageStyle = computed(() => {
  const style = {}
  if (props.height) style.minHeight = props.height
  if (props.responsive) {
    if (customWidth.value !== null) {
      style.width = `${customWidth.value}px`
    }
    else if (activeViewport.value.id !== 'full') {
      style.width = activeViewport.value.width
    }
  }
  return style
})

function selectViewport(id) {
  viewport.value = id
  customWidth.value = null
}

function togglePreviewMode() {
  previewMode.value = previewMode.value === 'dark' ? 'light' : 'dark'
}

let dragStartX = 0
let dragStartWidth = 0
let dragMaxWidth = 0

function onDragMove(event) {
  if (!isResizing.value) return
  const next = Math.round(dragStartWidth + (event.clientX - dragStartX))
  customWidth.value = Math.max(MIN_WIDTH, Math.min(dragMaxWidth, next))
  viewport.value = 'custom'
}

function stopDrag() {
  if (!isResizing.value) return
  isResizing.value = false
  document.removeEventListener('mousemove', onDragMove)
  document.removeEventListener('mouseup', stopDrag)
}

function startDrag(event) {
  event.preventDefault()
  const stageEl = stageRef.value
  const wrapEl = stageWrapRef.value
  const wrapWidth = wrapEl ? Math.max(MIN_WIDTH, wrapEl.clientWidth - 12) : 960
  dragMaxWidth = wrapWidth
  dragStartX = event.clientX
  dragStartWidth = stageEl?.offsetWidth || wrapWidth
  isResizing.value = true
  document.addEventListener('mousemove', onDragMove)
  document.addEventListener('mouseup', stopDrag)
}

function onHandleKeydown(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  const wrapEl = stageWrapRef.value
  const maxWidth = wrapEl ? Math.max(MIN_WIDTH, wrapEl.clientWidth - 12) : 960
  const current = customWidth.value ?? stageRef.value?.offsetWidth ?? maxWidth
  const step = event.shiftKey ? 60 : 20
  const delta = event.key === 'ArrowLeft' ? -step : step
  customWidth.value = Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(current + delta)))
  viewport.value = 'custom'
}

onBeforeUnmount(stopDrag)
</script>

<template>
  <div
    class="sd-example-card"
    :class="{ 'is-resizing': isResizing }"
    :data-testid="`docs-example-${component}`"
  >
    <div class="sd-example-bar">
      <div class="sd-example-meta">
        <span
          v-if="name"
          class="sd-example-name"
        >{{ name }}</span>
        <span
          v-if="description"
          class="sd-example-desc"
        >{{ description }}</span>
      </div>
      <div class="sd-example-actions">
        <span
          v-if="responsive && tab === 'preview' && customWidth !== null"
          class="sd-example-width-badge"
          data-testid="docs-example-width"
        >{{ customWidth }}px</span>

        <div
          v-if="responsive && tab === 'preview' && exampleComponent"
          class="sd-example-group"
          role="group"
          aria-label="Preview width"
        >
          <button
            v-for="vp in VIEWPORTS"
            :key="vp.id"
            type="button"
            class="sd-example-btn"
            :class="{ 'is-active': viewport === vp.id }"
            :title="vp.label"
            :aria-label="vp.label"
            @click="selectViewport(vp.id)"
          >
            <component :is="vp.icon" />
          </button>
        </div>

        <button
          v-if="tab === 'preview' && exampleComponent"
          type="button"
          class="sd-example-btn"
          :title="previewMode === 'dark' ? 'Preview in light mode' : 'Preview in dark mode'"
          :aria-label="previewMode === 'dark' ? 'Preview in light mode' : 'Preview in dark mode'"
          @click="togglePreviewMode"
        >
          <Sun v-if="previewMode === 'dark'" />
          <Moon v-else />
        </button>

        <div
          v-if="exampleComponent && codeHtml"
          class="sd-example-group"
          role="tablist"
          aria-label="Example view"
        >
          <button
            type="button"
            role="tab"
            class="sd-example-btn"
            :class="{ 'is-active': tab === 'preview' }"
            :aria-selected="tab === 'preview'"
            @click="tab = 'preview'"
          >
            <Eye />
            <span>Preview</span>
          </button>
          <button
            type="button"
            role="tab"
            class="sd-example-btn"
            :class="{ 'is-active': tab === 'code' }"
            :aria-selected="tab === 'code'"
            @click="tab = 'code'"
          >
            <Code2 />
            <span>Code</span>
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="tab === 'preview' && exampleComponent"
      ref="stageWrapRef"
      class="sd-example-stage-wrap"
    >
      <div class="sd-example-resize-row">
        <!-- Participant-theme container (.light / .dark, no .sd-root) so examples
             display participant tokens instead of the dev tools palette -->
        <div
          ref="stageRef"
          class="sd-example-stage @container bg-background text-foreground"
          :class="[previewMode, previewClasses, { 'is-framed': isFramed, 'is-padded': !responsive && !previewClasses }]"
          :style="stageStyle"
          data-testid="docs-example-preview"
        >
          <component :is="exampleComponent" />
        </div>
        <div
          v-if="responsive"
          class="sd-example-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize preview width"
          title="Drag to resize preview"
          tabindex="0"
          data-testid="docs-example-resize-handle"
          @mousedown="startDrag"
          @keydown="onHandleKeydown"
        />
      </div>
    </div>

    <!-- eslint-disable vue/no-v-html -- Shiki-highlighted example source from renderDocs.js -->
    <div
      v-else-if="codeHtml"
      class="sd-example-code"
      data-testid="docs-example-code"
      v-html="codeHtml"
    />
    <!-- eslint-enable vue/no-v-html -->
  </div>
</template>

<style scoped>
.sd-example-card {
  margin: 1.25rem 0;
  border: 1px solid var(--sd-reading-line);
  border-radius: 0.5rem;
  overflow: hidden;
  background: var(--sd-bg);
}

.sd-example-card.is-resizing {
  user-select: none;
  cursor: ew-resize;
}

.sd-example-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1rem;
  padding: 0.5rem 0.75rem;
  background: var(--sd-chrome);
  border-bottom: 1px solid var(--sd-reading-line);
}

.sd-example-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.5rem;
  min-width: 0;
}

.sd-example-name {
  font-size: var(--sd-font-sm);
  font-weight: 600;
  color: var(--sd-text);
}

.sd-example-desc {
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
}

.sd-example-actions {
  display: flex;
  align-items: center;
  gap: 0.375rem;
  flex-shrink: 0;
}

.sd-example-width-badge {
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  color: var(--sd-text-muted);
  padding: 0 0.375rem;
}

.sd-example-group {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--sd-line);
  border-radius: var(--sd-radius);
  overflow: hidden;
  background: var(--sd-bg);
}

.sd-example-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  height: var(--sd-control-h);
  padding: 0 0.5rem;
  border: 0;
  background: transparent;
  color: var(--sd-text-muted);
  font-size: var(--sd-font-xs);
  font-weight: 500;
  cursor: pointer;
}

.sd-example-btn:hover {
  color: var(--sd-text);
  background: var(--sd-hover);
}

.sd-example-btn.is-active {
  color: var(--sd-selected-fg);
  background: var(--sd-selected);
}

.sd-example-btn svg {
  width: 0.875rem;
  height: 0.875rem;
}

.sd-example-stage-wrap {
  background: var(--sd-stage);
  padding: 0;
  overflow-x: auto;
}

.sd-example-resize-row {
  display: flex;
  align-items: stretch;
  width: 100%;
  min-width: 0;
}

.sd-example-stage {
  flex: 0 1 auto;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  overflow: auto;
}

.sd-example-stage.is-padded {
  padding: 1.25rem;
}

.sd-example-stage.is-framed {
  border-right: 1px solid var(--sd-reading-line);
  box-shadow: var(--sd-float-shadow);
}

.sd-example-resize-handle {
  position: relative;
  flex: none;
  width: 12px;
  cursor: ew-resize;
  display: flex;
  align-items: center;
  justify-content: center;
  outline: none;
}

.sd-example-resize-handle::after {
  content: '';
  width: 5px;
  height: 36px;
  border-radius: 9999px;
  background: var(--sd-handle);
  transition: background-color 0.15s ease, height 0.15s ease;
}

.sd-example-resize-handle:hover::after,
.sd-example-resize-handle:focus-visible::after,
.sd-example-card.is-resizing .sd-example-resize-handle::after {
  background: var(--sd-handle-hover);
  height: 48px;
}

.sd-example-code :deep(.sd-docs-code) {
  margin: 0;
}

.sd-example-code :deep(.sd-docs-code-body) {
  border: 0;
  border-radius: 0;
}
</style>
