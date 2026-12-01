/**
 * Dev tools scope for portaled UI.
 *
 * Popovers, selects, dropdown menus, tooltips and sheets render at the end of
 * <body> (reka-ui portals), outside the dev tools' `.sd-root` elements. Because
 * the dev tools' mode and palette live on `.sd-root` rather than on `<html>`,
 * portaled content opened from inside the dev tools needs `sd-root`, the dev
 * mode class (`light` or `dark`), `data-sd-mode`, and `data-sd-palette`.
 *
 * The dev tools mark their part of the component tree (DevScope.vue /
 * provideDevScope), and portaled UI components call `useDevScope()` to apply
 * those classes and attributes. Provide/inject follows the component tree, so
 * it crosses the portal.
 *
 * The experiment preview is not marked: a participant view's select or popover
 * gets no dev classes and inherits the experiment's color mode from `<html>`.
 */
import { computed, inject, provide } from 'vue'
import { useDevTheme } from './useDevPalette'

export const DEV_SCOPE = Symbol('smile-dev-scope')

/** Mark this component's subtree as dev tools UI. */
export function provideDevScope(value = true) {
  provide(DEV_SCOPE, value)
}

/**
 * Reactive class and data attributes for portaled UI components.
 * Outside a DevScope subtree, returns empty values without touching the store.
 * Inside a DevScope subtree, returns `sd-root <mode>` and `{ 'data-sd-mode', 'data-sd-palette' }`.
 */
export function useDevScope() {
  const inDevScope = Boolean(inject(DEV_SCOPE, false))
  if (!inDevScope) {
    return {
      inDevScope: false,
      scopeClass: computed(() => ''),
      scopeAttrs: computed(() => ({})),
    }
  }

  let mode = null
  let palette = null
  try {
    const theme = useDevTheme()
    // Probe once synchronously so a missing store or mocked null API falls back cleanly
    void theme.mode.value
    void theme.palette.value
    mode = theme.mode
    palette = theme.palette
  }
  catch {
    // Allow isolated component tests that mount <DevScope> without a Pinia store
  }

  const scopeClass = computed(() => (mode ? `sd-root ${mode.value}` : 'sd-root'))
  const scopeAttrs = computed(() => (mode && palette
    ? { 'data-sd-mode': mode.value, 'data-sd-palette': palette.value }
    : {}))

  return { inDevScope: true, scopeClass, scopeAttrs }
}
