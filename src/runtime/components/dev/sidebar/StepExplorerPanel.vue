<script setup>
import { ChevronLeft, ChevronRight, Home, Trash2 } from 'lucide-vue-next'
import { ref, computed, watch } from 'vue'
import StepNode from './StepNode.vue'
import StepDataViewer from './StepDataViewer.vue'
import useViewAPI from '../../../composables/useViewAPI'

/**
 * API instance for step navigation and data access
 * @type {import('@/core/composables/useViewAPI')}
 */
const api = useViewAPI()

/**
 * Computed state machine visualization data
 * @type {import('vue').ComputedRef<object>}
 */
const stateMachine = computed(() => api.steps.visualize())

/**
 * Checks if a node is currently selected
 * @param {string} nodePath - The path of the node to check
 * @returns {boolean} True if the node is selected
 */
const isNodeSelected = (nodePath) => {
  if (!api.path) return false
  const currentPathStr = api.pathString
  return nodePath === currentPathStr
}

/**
 * Handles node click events for navigation
 * @param {string} path - The path of the clicked node
 */
const handleNodeClick = (path) => {
  console.log('Node clicked with path:', path)
  if (api.steps) {
    api.goToStep(path)
    // Scroll will happen via the watcher
  }
  else {
    console.warn('Stepper not available for path reset')
  }
}

/**
 * Reference to the tree container for scrolling
 * @type {import('vue').Ref<HTMLElement|null>}
 */
const treeContainer = ref(null)

/**
 * Scrolls to the currently selected node
 */
const scrollToSelectedNode = () => {
  if (!api.path) return

  setTimeout(() => {
    // Use the component's scope to find the selected node
    if (!treeContainer.value) return

    const selectedNode = treeContainer.value.querySelector('.sd-node-selected')
    if (!selectedNode) return

    try {
      // Get the container's scroll position and dimensions
      const container = treeContainer.value
      const containerRect = container.getBoundingClientRect()
      const nodeRect = selectedNode.getBoundingClientRect()

      // Calculate the relative position of the node within the container
      const relativeTop = nodeRect.top - containerRect.top

      // Calculate the center position we want
      const targetPosition = relativeTop - containerRect.height / 2 + nodeRect.height / 2

      // Smoothly scroll to the target position
      container.scrollTop += targetPosition
    }
    catch (e) {
      console.error('Error scrolling to selected node:', e)
    }
  }, 100)
}

/**
 * Watcher for path changes to trigger scroll to selected node
 */
watch(
  () => api.path,
  (newPath) => {
    if (newPath) {
      scrollToSelectedNode()
    }
  },
)
</script>

<template>
  <!-- Main step explorer container -->
  <TooltipProvider v-if="api.steps">
    <div class="sd-tree-viewer-container">
      <!-- Navigation controls section -->
      <div :class="{ disabled: !api.hasSteps() }">
        <div class="sd-path-display-container">
          <!-- Current path display -->
          <div class="sd-path-info">
            <div class="sd-path-display sd-mono">
              {{ api.pathString }}
            </div>
          </div>

          <!-- Navigation buttons -->
          <ButtonGroup
            variant="toolbar"
            size="menu"
          >
            <Tooltip>
              <TooltipTrigger as-child>
                <ButtonGroupItem
                  :disabled="!api.hasSteps()"
                  @click="api.goPrevStep()"
                >
                  <ChevronLeft />
                </ButtonGroupItem>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Previous Step
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger as-child>
                <ButtonGroupItem
                  :disabled="!api.hasSteps()"
                  @click="api.goNextStep()"
                >
                  <ChevronRight />
                </ButtonGroupItem>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Next Step
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger as-child>
                <ButtonGroupItem
                  :disabled="!api.hasSteps()"
                  @click="api.goFirstStep()"
                >
                  <Home />
                </ButtonGroupItem>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                First Step
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger as-child>
                <ButtonGroupItem
                  :disabled="!api.hasSteps()"
                  @click="api.clear()"
                >
                  <Trash2 />
                </ButtonGroupItem>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Clear Steps
              </TooltipContent>
            </Tooltip>
          </ButtonGroup>
        </div>
      </div>

      <!-- Tree structure display -->
      <div
        ref="treeContainer"
        class="sd-tree-container"
      >
        <div v-if="api.hasSteps()">
          <!-- Step index display -->
          <div class="sd-index-display">
            <Tooltip>
              <TooltipTrigger>{{ api.stepIndex }}/{{ api.nSteps }}</TooltipTrigger>
              <TooltipContent side="bottom">
                Step index
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                class="ml-1"
                style="color: var(--sd-step-label)"
              >
                ({{ api.blockIndex }}/{{ api.blockLength }})
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Index within block
              </TooltipContent>
            </Tooltip>
          </div>

          <!-- Tree structure -->
          <ul class="sd-tree-root">
            <li
              v-if="stateMachine"
              class="sd-tree-node sd-root-node"
            >
              <ul
                v-if="stateMachine.rows && stateMachine.rows.length > 0"
                class="sd-children"
              >
                <StepNode
                  v-for="(state, index) in stateMachine.rows"
                  :key="index"
                  :state="state"
                  :index="index"
                  :total="stateMachine.rows.length"
                  :is-node-selected="isNodeSelected"
                  :depth="1"
                  :max-depth="5"
                  :vertical-lines="[]"
                  @node-click="handleNodeClick"
                />
              </ul>
            </li>
          </ul>
        </div>
        <!-- Empty state when no steps defined -->
        <div
          v-else
          class="sd-tree-viewer-container-empty disabled"
        >
          No steps defined
        </div>
      </div>

      <!-- Global persisted variables section -->
      <div
        class="sd-data-container-global"
        :class="{ disabled: Object.keys(api.persist).length === 0 }"
      >
        <div class="sd-section">
          <span>Persisted <code class="sd-mono">.persist</code></span>
          <Button
            variant="toolbar"
            size="menu"
            title="Clear persisted variables"
            @click="api.clearPersist()"
          >
            <Trash2 />
          </Button>
        </div>
        <div class="sd-global-data-display">
          <StepDataViewer
            v-if="Object.keys(api.persist).length !== 0"
            :data="api.persist"
          />
          <div
            v-else
            class="sd-help"
          >
            No variables persisted
          </div>
        </div>
      </div>

      <!-- Step data section -->
      <div
        class="sd-data-container"
        :class="{ disabled: !api.hasSteps() }"
      >
        <div class="sd-section">
          <span>Step data <code class="sd-mono">.stepData</code></span>
        </div>
        <div class="sd-data-display">
          <StepDataViewer
            v-if="api.hasSteps()"
            :data="api.stepData"
          />
          <div
            v-else
            class="sd-help"
          >
            No data on this step
          </div>
        </div>
      </div>
    </div>
  </TooltipProvider>
</template>

<style scoped>
.sd-tree-viewer-container {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0; /* Important for nested flex containers */
  overflow: hidden;
  background-color: var(--sd-bg);
}

.sd-tree-viewer-container-empty {
  padding: 8px 12px;
  font-size: var(--sd-font-sm);
  color: var(--sd-text-muted);
}

.sd-path-display-container {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 4px 0 12px;
  flex-shrink: 0;
}

.sd-path-info {
  display: flex;
  align-items: center;
  min-width: 0;
}

.sd-path-display {
  color: var(--sd-step-path);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sd-index-display {
  position: absolute;
  top: 6px;
  right: 8px;
  z-index: 50;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
  color: var(--sd-step-index);
}

.sd-tree-container {
  flex: 0 1 auto; /* don't grow, can shrink, auto basis */
  overflow: auto;
  border-top: 1px solid var(--sd-line);
  position: relative;
  scroll-behavior: smooth;
  max-height: 300px;
  min-height: 50px;
  background-color: var(--sd-bg);
}

.sd-data-container-global {
  flex: 0 0 auto; /* don't grow, don't shrink, auto basis */
  overflow: visible;
  display: flex;
  flex-direction: column;
  min-height: 120px;
  background-color: var(--sd-bg);
  text-align: left;
}

.sd-data-container {
  flex: 0 0 auto; /* don't grow, don't shrink, auto basis */
  overflow: visible;
  display: flex;
  flex-direction: column;
  background-color: var(--sd-bg);
  text-align: left;
}

.sd-data-container.disabled {
  opacity: 0.5;
  pointer-events: none;
}

.sd-data-container-global.disabled {
  opacity: 0.5;
  pointer-events: none;
}

.disabled {
  opacity: 0.5;
  pointer-events: none;
}

.sd-tree-root {
  list-style-type: none;
  padding: 4px 0;
  margin: 0;
}

.sd-tree-node {
  margin: 0; /* the rows touch, so the tree's lines join */
  position: relative;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
}

/* First tree node has no padding */
.sd-tree-root > li.sd-tree-node {
  padding-left: 0;
}

.sd-global-data-display {
  flex: 1;
  overflow: auto;
  padding: 8px 12px;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
}

.sd-data-display {
  flex: 1;
  overflow: auto;
  padding: 8px 12px;
  min-height: 180px;
  font-family: var(--font-mono), ui-monospace, monospace;
  font-size: var(--sd-font-xs);
}
</style>
