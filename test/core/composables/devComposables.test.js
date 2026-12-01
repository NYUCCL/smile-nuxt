/**
 * @fileoverview The small dev tools composables: the palette
 * (useDevPalette.js), the dev scope class for portaled content
 * (useDevScope.js), and the window size check (useWindowSizer.js).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, reactive, ref, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { DEV_PALETTES, normalizeDevPalette, useDevPalette, useDevTheme } from '../../../src/runtime/composables/useDevPalette.js'
import { DEV_SCOPE, provideDevScope, useDevScope } from '../../../src/runtime/composables/useDevScope.js'
import useWindowSizer, { statusBarHeight } from '../../../src/runtime/composables/useWindowSizer.js'

let api
const preferredDark = ref(false)

vi.mock('@vueuse/core', () => ({ usePreferredDark: () => preferredDark }))
vi.mock('../../../src/runtime/composables/useAPI', () => ({ default: () => api }))

describe('dev palette', () => {
  beforeEach(() => {
    preferredDark.value = false
    api = { store: reactive({ dev: { devPalette: 'default', globalColorMode: 'auto' }, config: { colorMode: 'light' } }) }
  })

  it('the default palette is first, and every palette has a value and a label', () => {
    expect(DEV_PALETTES[0].value).toBe('default')
    for (const palette of DEV_PALETTES) {
      expect(typeof palette.value).toBe('string')
      expect(typeof palette.label).toBe('string')
    }
    expect(new Set(DEV_PALETTES.map(p => p.value)).size).toBe(DEV_PALETTES.length)
  })

  it('normalizeDevPalette keeps a palette that exists', () => {
    for (const { value } of DEV_PALETTES) expect(normalizeDevPalette(value)).toBe(value)
  })

  it('normalizeDevPalette turns anything else into the default', () => {
    for (const value of ['dracula', '', undefined, null, 3, 'NORD', {}]) {
      expect(normalizeDevPalette(value)).toBe('default')
    }
  })

  it('useDevPalette reads the dev setting', () => {
    api.store.dev.devPalette = 'nord'
    expect(useDevPalette().value).toBe('nord')
  })

  it('useDevPalette reads a stored value that no longer exists as the default', () => {
    api.store.dev.devPalette = 'removed-palette'
    expect(useDevPalette().value).toBe('default')
    api.store.dev.devPalette = undefined
    expect(useDevPalette().value).toBe('default')
  })

  it('useDevPalette writes the dev setting, and only palettes that exist', () => {
    const palette = useDevPalette()
    palette.value = 'solarized'
    expect(api.store.dev.devPalette).toBe('solarized')
    palette.value = 'not-a-palette'
    expect(api.store.dev.devPalette).toBe('default')
  })

  it('useDevTheme exposes reactive mode, palette, and data-sd-* attrs for scoped containers', () => {
    api.store.dev.devPalette = 'github'
    api.store.dev.globalColorMode = 'dark'
    const { mode, palette, attrs } = useDevTheme()
    expect(mode.value).toBe('dark')
    expect(palette.value).toBe('github')
    expect(attrs.value).toEqual({ 'data-sd-mode': 'dark', 'data-sd-palette': 'github' })
    api.store.dev.devPalette = 'london'
    api.store.dev.globalColorMode = 'light'
    expect(attrs.value).toEqual({ 'data-sd-mode': 'light', 'data-sd-palette': 'london' })
  })
})

describe('dev scope', () => {
  beforeEach(() => {
    preferredDark.value = false
    api = { store: reactive({ dev: { devPalette: 'nord', globalColorMode: 'dark' }, config: { colorMode: 'light' } }) }
  })

  const Child = defineComponent({
    setup() {
      return useDevScope()
    },
    render() {
      return h('span', { class: this.scopeClass, ...this.scopeAttrs })
    },
  })
  const parent = provideArgs => defineComponent({
    setup() {
      if (provideArgs) provideDevScope(...provideArgs)
    },
    render() {
      return h(Child)
    },
  })

  it('adds sd-root, dev mode, and data-sd-* attrs under a DevScope subtree and updates live', async () => {
    const wrapper = mount(parent([]))
    const span = wrapper.find('span')
    expect(span.classes()).toEqual(['sd-root', 'dark'])
    expect(span.attributes('data-sd-mode')).toBe('dark')
    expect(span.attributes('data-sd-palette')).toBe('nord')
    api.store.dev.globalColorMode = 'light'
    api.store.dev.devPalette = 'london'
    await nextTick()
    expect(span.classes()).toEqual(['sd-root', 'light'])
    expect(span.attributes('data-sd-mode')).toBe('light')
    expect(span.attributes('data-sd-palette')).toBe('london')
  })

  it('falls back to plain "sd-root" when mounted inside DevScope without a store', () => {
    api = null
    const span = mount(parent([])).find('span')
    expect(span.classes()).toEqual(['sd-root'])
    expect(span.attributes('data-sd-mode')).toBeUndefined()
    expect(span.attributes('data-sd-palette')).toBeUndefined()
  })

  it('is empty outside the dev tools (and does not touch the store)', () => {
    api = null
    const span = mount(parent(null)).find('span')
    expect(span.classes()).toEqual([])
    expect(span.attributes('data-sd-mode')).toBeUndefined()
    expect(span.attributes('data-sd-palette')).toBeUndefined()
  })

  it('is empty under a subtree marked false (the experiment preview inside the dev tools)', () => {
    const span = mount(parent([false])).find('span')
    expect(span.classes()).toEqual([])
    expect(span.attributes('data-sd-mode')).toBeUndefined()
  })

  it('uses a symbol as the injection key', () => {
    expect(typeof DEV_SCOPE).toBe('symbol')
  })
})

describe('window sizer', () => {
  let wrapper

  const Host = options => defineComponent({
    setup() {
      return useWindowSizer(options)
    },
    render() {
      return h('div', String(this.showAggressiveOverlay))
    },
  })

  function setWindow(width, height) {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height)
  }

  beforeEach(() => {
    statusBarHeight.value = 0
    api = {
      store: reactive({
        dev: { deviceWidth: 400, deviceHeight: 300 },
        browserEphemeral: { tooSmall: null },
      }),
      // Too small below 800 x 600
      isBrowserTooSmall: vi.fn((width, height) => width < 800 || height < 600),
    }
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.restoreAllMocks()
    statusBarHeight.value = 0
  })

  it('checks the browser window and writes the result to the store', () => {
    setWindow(1024, 768)
    wrapper = mount(Host())
    expect(wrapper.text()).toBe('false')
    expect(api.isBrowserTooSmall).toHaveBeenLastCalledWith(1024, 768)
    expect(api.store.browserEphemeral.tooSmall).toBe(false)
  })

  it('reports a window that is too small', () => {
    setWindow(640, 768)
    wrapper = mount(Host())
    expect(wrapper.text()).toBe('true')
    expect(api.store.browserEphemeral.tooSmall).toBe(true)
  })

  it('updates when the window is resized', async () => {
    setWindow(1024, 768)
    wrapper = mount(Host())
    expect(wrapper.text()).toBe('false')
    setWindow(500, 768)
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(wrapper.text()).toBe('true')
    expect(api.store.browserEphemeral.tooSmall).toBe(true)
  })

  it('subtracts the status bar\'s height from the height available', async () => {
    setWindow(1024, 620)
    wrapper = mount(Host())
    expect(wrapper.text()).toBe('false')
    statusBarHeight.value = 40
    await nextTick()
    expect(api.isBrowserTooSmall).toHaveBeenLastCalledWith(1024, 580)
    expect(wrapper.text()).toBe('true')
  })

  it('with useDeviceContainer, checks the dev tools\' device size instead of the window', async () => {
    setWindow(1920, 1080)
    wrapper = mount(Host({ useDeviceContainer: true }))
    expect(api.isBrowserTooSmall).toHaveBeenLastCalledWith(400, 300)
    expect(wrapper.text()).toBe('true')
    api.store.dev.deviceWidth = 1024
    api.store.dev.deviceHeight = 768
    await nextTick()
    expect(api.isBrowserTooSmall).toHaveBeenLastCalledWith(1024, 768)
    expect(wrapper.text()).toBe('false')
  })

  it('stops listening for resizes when the component is unmounted', () => {
    setWindow(1024, 768)
    const remove = vi.spyOn(window, 'removeEventListener')
    wrapper = mount(Host())
    wrapper.unmount()
    wrapper = null
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function))
    const calls = api.isBrowserTooSmall.mock.calls.length
    setWindow(100, 100)
    window.dispatchEvent(new Event('resize'))
    expect(api.isBrowserTooSmall.mock.calls.length).toBe(calls)
  })
})
