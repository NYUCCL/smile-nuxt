/**
 * The dev tools' palette and scoped theme attributes (plans/dev_tools_theming.md).
 *
 * Both the dev mode (store.dev.globalColorMode) and palette (store.dev.devPalette)
 * are saved in the dev cookie and applied directly onto each dev chrome root
 * (`.sd-root` + mode class + `data-sd-mode` + `data-sd-palette`) rather than on
 * `<html>`, so participant views and the experiment preview are unaffected.
 */
import { computed } from 'vue'
import useAPI from './useAPI'
import { useSmileColorMode } from './useColorMode'

/** The palettes, in picker order. 'default' is dev-theme.css's own. */
export const DEV_PALETTES = [
  { value: 'default', label: 'Smile' },
  { value: 'github', label: 'GitHub' },
  { value: 'nord', label: 'Nord' },
  { value: 'solarized', label: 'Solarized' },
  { value: 'catppuccin', label: 'Catppuccin' },
  { value: 'everforest', label: 'Everforest' },
  { value: 'london', label: 'London' },
]

const known = new Set(DEV_PALETTES.map(p => p.value))

/** A stored setting, as a palette that exists (anything else is 'default'). */
export function normalizeDevPalette(value) {
  return known.has(value) ? value : 'default'
}

/** The current palette, read/write */
export function useDevPalette() {
  const api = useAPI()
  return computed({
    get: () => normalizeDevPalette(api.store.dev.devPalette),
    set: (value) => {
      api.store.dev.devPalette = normalizeDevPalette(value)
    },
  })
}

/**
 * Reactive dev tools theme state for `.sd-root` elements and the stage container.
 * Bind `:class="mode"` (on `.sd-root` elements) and `v-bind="attrs"` (`data-sd-mode`
 * and `data-sd-palette`) directly on dev containers so the dev theme stays off `<html>`.
 */
export function useDevTheme() {
  const palette = useDevPalette()
  const { state: mode } = useSmileColorMode('global')
  const attrs = computed(() => ({
    'data-sd-mode': mode.value,
    'data-sd-palette': palette.value,
  }))
  return { mode, palette, attrs }
}
