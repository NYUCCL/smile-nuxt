/**
 * @fileoverview The dev side bar's current View panel (CurrentViewPanel):
 * what design.js says about the View on screen.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { nextTick } from 'vue'
import CurrentViewPanel from '../../src/runtime/components/dev/sidebar/CurrentViewPanel.vue'
import SmileDevSideBar from '../../src/runtime/components/dev/sidebar/SmileDevSideBar.vue'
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

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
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
})
