/**
 * @fileoverview The dev side bar's current View panel (CurrentViewPanel):
 * what design.js says about the View on screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import CurrentViewPanel from '../../src/runtime/components/dev/sidebar/CurrentViewPanel.vue'
import SmileDevSideBar from '../../src/runtime/components/dev/sidebar/SmileDevSideBar.vue'
import {
  fetchComponentSources,
  resolveComponentSource,
  resetComponentSourcesCache,
} from '../../src/runtime/composables/useComponentSources'
import { createStore, createFakeApi, mountComponent } from '../components/mount'

const fake = vi.hoisted(() => ({ api: null }))
vi.mock('../../src/runtime/composables/useAPI', async original => ({ ...(await original()), default: () => fake.api }))
vi.mock('../../src/runtime/composables/useViewAPI', async original => ({ ...(await original()), default: () => fake.api }))

/** A sequential View's entry, as Timeline.getViewForPath returns it */
const task = (meta = {}, more = {}) => ({
  name: 'stroop',
  component: { __name: 'StroopView' },
  props: {},
  meta: {
    prev: 'instructions', next: 'debrief', type: 'route', sequential: true, level: 0,
    requiresConsent: true, requiresDone: false, requiresWithdraw: false, ...meta,
  },
  ...more,
})

let wrapper
/**
 * Mounts the panel on a View.
 * @param {object|null} view - The timeline's entry for the current path
 * @param {(store: object) => void} [more] - Sets the state the test needs
 * @param {object} [component] - The component to mount
 * @returns {object} The store
 */
function mountOn(view, more, component = CurrentViewPanel) {
  const { pinia, store } = createStore((s) => {
    s.config = { ...s.config, captureInteractions: true }
    if (more) more(s)
  })
  const next = createFakeApi(store, {
    config: store.config,
    steps: null,
    route: { path: '/dev/stroop' },
    _resolveTimelineRoute: () => view,
  })
  if (fake.api) Object.assign(fake.api, next)
  else fake.api = next
  wrapper = mountComponent(component, { pinia })
  return store
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  resetComponentSourcesCache()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** The panel's rows as { label: text } */
const rows = () => Object.fromEntries(
  wrapper.findAll('dt').map(dt => [dt.text(), dt.element.nextElementSibling.textContent.replace(/\s+/g, ' ').trim()]),
)

describe('CurrentViewPanel', () => {
  it('names the View, its path without the /dev prefix, and its component', () => {
    mountOn(task())
    const head = wrapper.find('.sd-view-head').text()
    expect(head).toContain('stroop')
    expect(head).toContain('/stroop')
    expect(head).not.toContain('/dev')
    expect(rows().Component).toBe('StroopView')
  })

  it('a built-in View given by name shows that name', () => {
    mountOn(task({}, { component: 'ThanksView' }))
    expect(rows().Component).toBe('ThanksView')
  })

  it('shows the Views before and after it', () => {
    mountOn(task())
    expect(rows().Sequence).toBe('← instructionsdebrief →')
  })

  it('shows the start and the end of the sequence', () => {
    mountOn(task({ prev: null, next: null }))
    expect(rows().Sequence).toBe('← startend →')
  })

  it('a View added with registerView is outside the sequence', () => {
    mountOn(task({ sequential: false, prev: null, next: null }))
    expect(rows().Sequence).toBe('Outside the sequence')
  })

  it('lists what the View requires', () => {
    mountOn(task({ requiresDone: true, allowAlways: true }))
    expect(rows().Requires).toBe('consentdonealways allowed')
    expect(wrapper.find('.sd-view-chip[data-kind="info"]').attributes('title')).toContain('routeOrder')
  })

  it('says so when the View requires nothing', () => {
    mountOn(task({ requiresConsent: false }))
    expect(rows().Requires).toBe('nothing')
  })

  it('has an Effects row only for a View that sets something', () => {
    mountOn(task())
    expect(rows()).not.toHaveProperty('Effects')
    wrapper.unmount()
    mountOn(task({ setConsented: true, setDone: true }))
    expect(rows().Effects).toBe('sets consentedsets done')
  })

  describe('playback', () => {
    it('is off when the config turns it off', () => {
      mountOn(task(), (s) => {
        s.config.captureInteractions = false
      })
      expect(rows().Playback).toBe('Off')
    })

    it('is off for a View whose meta turns it off', () => {
      mountOn(task({ captureInteractions: false }))
      expect(rows().Playback).toBe('Off for this View')
    })

    it('waits for consent', () => {
      mountOn(task(), (s) => {
        s.cookieState.consented = false
      })
      expect(rows().Playback).toBe('Starts after consent')
    })

    it('follows the recorder', async () => {
      const store = mountOn(task(), (s) => {
        s.cookieState.consented = true
      })
      expect(rows().Playback).toBe('Not recording')
      store.browserEphemeral.telemetry.interactionActive = true
      await nextTick()
      expect(rows().Playback).toBe('Recording')
      expect(wrapper.find('.sd-view-state').attributes('data-state')).toBe('ok')
    })
  })

  it('counts the visits to this View in routeOrder', () => {
    mountOn(task(), (s) => {
      s.data.routeOrder = [{ route: 'instructions' }, { route: 'stroop' }, { route: 'stroop' }]
    })
    expect(rows().Visits).toBe('2')
  })

  it('shows preload, props and other meta only when the View has them', () => {
    mountOn(task())
    expect(Object.keys(rows())).toEqual(['Component', 'Sequence', 'Requires', 'Playback', 'Visits'])
    wrapper.unmount()
    mountOn(task({ block: 2 }, { preload: ['stimuli/*.png'], props: { nTrials: 9, practice: true } }))
    expect(rows().Preload).toBe('stimuli/*.png')
    expect(rows().Props).toBe('nTrials, practice')
    expect(rows()['Other meta']).toBe('block: 2')
  })

  it('says when the path is not a View', () => {
    mountOn(null)
    expect(wrapper.text()).toContain('not a View in the timeline')
    expect(wrapper.find('dl').exists()).toBe(false)
  })

  it('shows where a redirect goes', () => {
    mountOn({ name: 'landing', redirect: '/welcome', meta: {} })
    expect(wrapper.text()).toContain('Redirects to /welcome')
  })

  it('the header closes and opens the details, and the choice is stored', async () => {
    const store = mountOn(task())
    await wrapper.find('.sd-view-head').trigger('click')
    expect(store.dev.viewInfoOpen).toBe(false)
    expect(wrapper.find('dl').exists()).toBe(false)
    expect(wrapper.find('.sd-view-head').text()).toContain('stroop')
    await wrapper.find('.sd-view-head').trigger('click')
    expect(wrapper.find('dl').exists()).toBe(true)
  })

  it('is at the top of the side bar', () => {
    mountOn(task(), null, SmileDevSideBar)
    expect(wrapper.find('.sd-sidebar-container').element.firstElementChild.classList.contains('sd-view-info')).toBe(true)
  })

  describe('component source indicator (#50)', () => {
    const manifest = {
      ThanksView: {
        origin: 'module',
        packageName: '@nyuccl/smile-nuxt',
        fileName: 'ThanksView.vue',
        displayPath: 'node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/ThanksView.vue',
      },
      DemographicSurveyView: {
        origin: 'project',
        fileName: 'DemographicSurveyView.vue',
        displayPath: 'components/DemographicSurveyView.vue',
        overridesBuiltin: true,
      },
      StroopView: {
        origin: 'project',
        fileName: 'StroopView.vue',
        displayPath: 'components/StroopView.vue',
      },
      TasksNestedTask: {
        origin: 'project',
        fileName: 'NestedTask.vue',
        displayPath: 'components/tasks/NestedTask.vue',
      },
      BanditTask: {
        origin: 'library',
        packageName: '@some-lab/cognition-tasks',
        fileName: 'BanditTask.vue',
        displayPath: 'node_modules/@some-lab/cognition-tasks/dist/BanditTask.vue',
      },
    }

    async function stubManifest(data = manifest) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        json: async () => data,
      }))
      await fetchComponentSources({ force: true })
    }

    it('shows built-in origin, filename, tooltip, and expands the full path on click', async () => {
      await stubManifest()
      mountOn(task({}, { component: 'ThanksView' }))
      await nextTick()

      const chip = wrapper.find('[data-testid="view-source-chip"]')
      expect(chip.text()).toBe('built-in')
      expect(chip.attributes('data-origin')).toBe('module')
      expect(chip.attributes('data-kind')).toBe('neutral')
      expect(rows().Source).toContain('ThanksView.vue')

      const trigger = wrapper.find('[data-testid="view-source-trigger"]')
      expect(trigger.attributes('title')).toContain('node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/ThanksView.vue')
      expect(wrapper.find('[data-testid="view-source-path"]').exists()).toBe(false)

      await trigger.trigger('click')
      expect(wrapper.find('[data-testid="view-source-path"]').text()).toBe('node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/ThanksView.vue')
    })

    it('distinguishes a project override from a custom project view', async () => {
      await stubManifest()
      mountOn(task({}, { component: 'DemographicSurveyView' }))
      await nextTick()

      const overrideChip = wrapper.find('[data-testid="view-source-chip"]')
      expect(overrideChip.text()).toBe('project override')
      expect(overrideChip.attributes('data-origin')).toBe('project')
      expect(overrideChip.attributes('data-kind')).toBe('ok')

      wrapper.unmount()
      mountOn(task())
      await nextTick()

      const projectChip = wrapper.find('[data-testid="view-source-chip"]')
      expect(projectChip.text()).toBe('project')
      expect(projectChip.attributes('data-origin')).toBe('project')
      expect(projectChip.attributes('data-kind')).toBe('ok')
    })

    it('shows a library badge with package name for third-party module components', async () => {
      await stubManifest()
      mountOn(task({}, { component: 'BanditTask' }))
      await nextTick()

      const chip = wrapper.find('[data-testid="view-source-chip"]')
      expect(chip.text()).toBe('from @some-lab/cognition-tasks')
      expect(chip.attributes('data-origin')).toBe('library')
      expect(chip.attributes('data-kind')).toBe('info')
      expect(rows().Source).toContain('BanditTask.vue')
    })

    it('matches nested project components via __file suffix when pascalName includes folder prefix', () => {
      const entry = resolveComponentSource(
        { __name: 'NestedTask', __file: '/Users/dev/exp/components/tasks/NestedTask.vue' },
        manifest,
      )
      expect(entry).toEqual(manifest.TasksNestedTask)
      expect(resolveComponentSource(null, manifest)).toBeNull()
      expect(resolveComponentSource('Missing', manifest)).toBeNull()
    })

    it('hides the Source row cleanly when the manifest fetch fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
      mountOn(task({}, { component: 'ThanksView' }))
      await nextTick()
      expect(wrapper.find('[data-testid="view-source-chip"]').exists()).toBe(false)
    })
  })
})
