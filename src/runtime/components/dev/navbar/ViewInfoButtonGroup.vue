<script setup>
import { ArrowDown, ChevronsLeft, ChevronsRight, Diamond, Pin, PinOff, Presentation, WandSparkles } from 'lucide-vue-next'
// Vue composables
import { computed } from 'vue'

// Local components
import RouteJumper from './RouteJumper.vue'
import { useRoute } from '#imports'
import useAPI from '../../../composables/useAPI'

/**
 * API instance for accessing application state and methods
 */
const api = useAPI()
const route = useRoute()

const isDevMode = computed(() => route.path.startsWith('/dev/') || route.path === '/dev')

// Reactive current route meta from the timeline (not Vue Router)
const currentTimelineMeta = computed(() => {
  const config = api._resolveTimelineRoute()
  return config?.meta || {}
})

/**
 * Computed style for the button group based on pinned route state
 *
 * @returns {string} CSS class string for pinned state styling
 */
const buttonstyle = computed(() => {
  const base = ''
  if (api.store.dev.pinnedRoute !== null) {
    return base + ' sd-pinned'
  }
  else {
    return base
  }
})

/**
 * Handles dropdown menu open/close state changes
 * Only allows opening if no route is pinned
 *
 * @param {boolean} open - Whether the dropdown should be open
 */
const handleDropdownOpenChange = (open) => {
  if (api.store.dev.pinnedRoute == null) {
    api.store.dev.routePanelVisible = open
  }
}

/**
 * Toggles the pin state of the current route
 * If no route is pinned, pins the current route
 * If a route is pinned, unpins it
 */
const togglePin = () => {
  api.store.dev.pinnedRoute = api.store.dev.pinnedRoute === null ? api.currentRouteName() : null
  api.store.dev.routePanelVisible = false
}
</script>

<template>
  <!-- View information button group with tooltips -->
  <TooltipProvider>
    <ButtonGroup
      variant="toolbar"
      size="menu"
    >
      <!-- Autofill button -->
      <Tooltip>
        <TooltipTrigger as-child>
          <ButtonGroupItem
            :disabled="!api.hasAutofill()"
            @click="api.autofill()"
          >
            <WandSparkles />
          </ButtonGroupItem>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {{ api.hasAutofill() ? 'Autofill (Ctrl + A)' : 'No autofill available' }}
        </TooltipContent>
      </Tooltip>

      <!-- Previous view button -->
      <template v-if="api.hasPrevView()">
        <Tooltip>
          <TooltipTrigger as-child>
            <ButtonGroupItem
              :disabled="api.store.dev.pinnedRoute !== null"
              @click="api.goToView(api.route?.meta?.prev)"
            >
              <ChevronsLeft />
            </ButtonGroupItem>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Previous View (Up Arrow)
          </TooltipContent>
        </Tooltip>
      </template>
      <template v-else>
        <ButtonGroupItem disabled>
          <ChevronsLeft />
        </ButtonGroupItem>
      </template>

      <!-- Next view button -->
      <template v-if="api.hasNextView()">
        <Tooltip>
          <TooltipTrigger as-child>
            <ButtonGroupItem
              :disabled="api.store.dev.pinnedRoute !== null"
              @click="api.goNextView()"
            >
              <ChevronsRight />
            </ButtonGroupItem>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Next View (Down Arrow)
          </TooltipContent>
        </Tooltip>
      </template>
      <template v-else>
        <ButtonGroupItem disabled>
          <ChevronsRight />
        </ButtonGroupItem>
      </template>

      <!-- Pin route button (dev mode only, not presentation) -->
      <template v-if="isDevMode">
        <Tooltip>
          <TooltipTrigger as-child>
            <ButtonGroupItem
              :class="{ 'sd-pinned': api.store.dev.pinnedRoute !== null }"
              @click="togglePin()"
            >
              <PinOff v-if="api.store.dev.pinnedRoute !== null" />
              <Pin v-else />
            </ButtonGroupItem>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            Pin current route (Ctrl + P)
          </TooltipContent>
        </Tooltip>
      </template>

      <!-- Route dropdown menu -->
      <DropdownMenu
        :open="api.store.dev.routePanelVisible"
        @update:open="handleDropdownOpenChange"
      >
        <DropdownMenuTrigger as-child>
          <!-- ml-1: a gap so the pinned (yellow) pin button doesn't touch it -->
          <ButtonGroupItem :class="['ml-1', buttonstyle]">
            <div class="font-mono text-[0.65rem] font-medium min-w-[100px]">
              <!-- Route type icons -->
              <ArrowDown
                v-if="currentTimelineMeta.sequential"
                class="inline size-3 mr-1"
              />
              <Presentation
                v-else-if="api.currentRouteName() === 'presentation_home'"
                class="inline size-3 mr-1"
              />
              <Diamond
                v-else
                class="inline size-3 mr-1"
              />
              /{{ api.currentRouteName() }}
            </div>
          </ButtonGroupItem>
        </DropdownMenuTrigger>
        <RouteJumper />
      </DropdownMenu>
    </ButtonGroup>
  </TooltipProvider>
</template>

<style scoped>
.sd-pinned {
  background-color: var(--sd-pinned);
  color: var(--sd-pinned-fg);
}
</style>
