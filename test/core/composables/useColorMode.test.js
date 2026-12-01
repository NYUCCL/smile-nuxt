/**
 * @fileoverview composables/useColorMode.js: resolving a color mode setting,
 * the participant's mode, and the dev tools' two reactive scopes (global and
 * experiment).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, reactive, effectScope } from 'vue'
import {
  resolveColorMode,
  useParticipantColorMode,
  useSmileColorMode,
  getColorMode,
  setColorMode,
} from '../../../src/runtime/composables/useColorMode.js'

const preferredDark = ref(false)
let store

vi.mock('@vueuse/core', () => ({ usePreferredDark: () => preferredDark }))
vi.mock('../../../src/runtime/composables/useAPI', () => ({ default: () => ({ store }) }))

describe('useColorMode', () => {
  let scope

  /** Runs a composable in an effect scope that the test stops afterwards. */
  const run = fn => scope.run(fn)

  beforeEach(() => {
    preferredDark.value = false
    store = reactive({
      dev: { globalColorMode: 'auto', experimentColorMode: null },
      config: { colorMode: 'light' },
    })
    document.documentElement.className = ''
    document.body.innerHTML = ''
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    vi.restoreAllMocks()
  })

  describe('resolveColorMode', () => {
    it('returns light and dark as they are', () => {
      expect(resolveColorMode('light', true)).toBe('light')
      expect(resolveColorMode('dark', false)).toBe('dark')
    })

    it('follows the browser for "system" and "auto"', () => {
      expect(resolveColorMode('system', true)).toBe('dark')
      expect(resolveColorMode('system', false)).toBe('light')
      expect(resolveColorMode('auto', true)).toBe('dark')
    })

    it('ignores case and surrounding spaces', () => {
      expect(resolveColorMode(' DARK ', false)).toBe('dark')
      expect(resolveColorMode('System', true)).toBe('dark')
    })

    it('is light for a missing or unknown setting, whatever the browser prefers', () => {
      expect(resolveColorMode(undefined, true)).toBe('light')
      expect(resolveColorMode(null, true)).toBe('light')
      expect(resolveColorMode('sepia', true)).toBe('light')
    })
  })

  describe('useParticipantColorMode', () => {
    it('is the configured mode', () => {
      store.config.colorMode = 'dark'
      expect(run(() => useParticipantColorMode()).value).toBe('dark')
    })

    it('follows the browser while the setting is "system", and updates when it changes', () => {
      store.config.colorMode = 'system'
      const mode = run(() => useParticipantColorMode())
      expect(mode.value).toBe('light')
      preferredDark.value = true
      expect(mode.value).toBe('dark')
    })

    it('updates when the setting changes', () => {
      const mode = run(() => useParticipantColorMode())
      expect(mode.value).toBe('light')
      store.config.colorMode = 'dark'
      expect(mode.value).toBe('dark')
    })

    it('does not read the dev tools\' modes', () => {
      store.dev.experimentColorMode = 'dark'
      store.dev.globalColorMode = 'dark'
      expect(run(() => useParticipantColorMode()).value).toBe('light')
    })
  })

  describe('getColorMode and setColorMode', () => {
    it('read and write the global mode', () => {
      expect(getColorMode('global')).toBe('auto')
      setColorMode('global', 'dark')
      expect(store.dev.globalColorMode).toBe('dark')
      expect(getColorMode('global')).toBe('dark')
    })

    it('read and write the experiment mode (the default scope)', () => {
      setColorMode('experiment', 'dark')
      expect(store.dev.experimentColorMode).toBe('dark')
      expect(getColorMode()).toBe('dark')
      expect(store.dev.globalColorMode).toBe('auto')
    })

    it('the experiment mode shows the study\'s own setting until the dev tools pick one', () => {
      store.config.colorMode = 'dark'
      expect(getColorMode('experiment')).toBe('dark')
      store.config.colorMode = 'light'
      expect(getColorMode('experiment')).toBe('light')
      store.dev.experimentColorMode = 'dark'
      expect(getColorMode('experiment')).toBe('dark')
    })

    it('the study\'s "system" setting reads as "auto" in the dev tools', () => {
      store.config.colorMode = 'system'
      expect(getColorMode('experiment')).toBe('auto')
    })
  })

  describe('useSmileColorMode: global scope', () => {
    it('resolves "auto" to the browser preference and does not mutate <html>', () => {
      const cm = run(() => useSmileColorMode('global'))
      expect(cm.mode.value).toBe('auto')
      expect(cm.system.value).toBe('light')
      expect(cm.state.value).toBe('light')
      preferredDark.value = true
      expect(cm.system.value).toBe('dark')
      expect(cm.state.value).toBe('dark')
      expect(document.documentElement.className).toBe('')
    })

    it('the setters write the dev setting and update resolved state', () => {
      const cm = run(() => useSmileColorMode('global'))
      cm.setLight()
      expect(store.dev.globalColorMode).toBe('light')
      expect(cm.state.value).toBe('light')
      cm.setDark()
      expect(store.dev.globalColorMode).toBe('dark')
      expect(cm.state.value).toBe('dark')
      cm.setAuto()
      expect(store.dev.globalColorMode).toBe('auto')
      expect(cm.state.value).toBe('light')
    })

    it('toggle goes auto → light → dark → auto', () => {
      const cm = run(() => useSmileColorMode('global'))
      cm.toggle()
      expect(cm.mode.value).toBe('light')
      cm.toggle()
      expect(cm.mode.value).toBe('dark')
      cm.toggle()
      expect(cm.mode.value).toBe('auto')
    })
  })

  describe('useSmileColorMode: experiment scope', () => {
    it('defaults to experiment scope and keeps global and experiment scopes independent', () => {
      const global = run(() => useSmileColorMode('global'))
      const experiment = run(() => useSmileColorMode())
      global.setDark()
      experiment.setLight()
      expect(global.state.value).toBe('dark')
      expect(experiment.state.value).toBe('light')
      expect(store.dev.globalColorMode).toBe('dark')
      expect(store.dev.experimentColorMode).toBe('light')
      expect(document.documentElement.className).toBe('')
    })

    it('toggle starts from the study\'s setting when the dev tools have not picked a mode', () => {
      store.config.colorMode = 'system'
      const cm = run(() => useSmileColorMode('experiment'))
      expect(cm.mode.value).toBe('auto')
      cm.toggle()
      expect(store.dev.experimentColorMode).toBe('light')
      cm.toggle()
      expect(store.dev.experimentColorMode).toBe('dark')
      cm.toggle()
      expect(store.dev.experimentColorMode).toBe('auto')
    })
  })
})
