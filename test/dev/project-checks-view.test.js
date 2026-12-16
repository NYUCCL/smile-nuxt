/**
 * @fileoverview Unit tests for the dev tools' ProjectChecksView (#65).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import ProjectChecksView from '../../src/runtime/components/dev/checks/ProjectChecksView.vue'
import { createStore, createFakeApi, mountComponent } from '../components/mount'

const fake = vi.hoisted(() => ({ api: null, runtimeFindings: [] }))
vi.mock('../../src/runtime/composables/useAPI', async original => ({ ...(await original()), default: () => fake.api }))
vi.mock('../../src/runtime/components/dev/checks/runtimeChecks', () => ({
  runRuntimeStyleChecks: () => fake.runtimeFindings,
}))

let wrapper
let pinia

beforeEach(() => {
  let store;
  ({ pinia, store } = createStore())
  fake.api = createFakeApi(store)
  fake.runtimeFindings = []
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.unstubAllGlobals()
})

function stubFetch(status, body) {
  const fn = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }))
  vi.stubGlobal('fetch', fn)
  return fn
}

const sampleReport = {
  checksRun: 26,
  counts: { error: 1, warn: 1, info: 1, ignored: 1, total: 3 },
  areas: [],
  findings: [
    {
      id: 'tracked-env-secrets',
      area: 'deploy',
      areaLabel: 'Environment & deploy',
      severity: 'error',
      file: '.env',
      message: 'secret variable TURSO_AUTH_TOKEN is set in tracked file .env',
      fix: 'Move TURSO_AUTH_TOKEN to .env.local.',
    },
    {
      id: 'consent-placeholder',
      area: 'content',
      areaLabel: 'Consent & content',
      severity: 'warn',
      file: 'components/InformedConsentText.vue',
      line: 10,
      message: 'still has the template placeholder',
      fix: 'Replace it with your IRB consent text.',
    },
    {
      id: 'debug-leftovers',
      area: 'health',
      areaLabel: 'Project health',
      severity: 'info',
      file: 'components/Task.vue',
      line: 4,
      message: 'contains a console.log() call',
      fix: 'Remove temporary console.log calls.',
    },
  ],
  ignored: [
    {
      id: 'template-logo',
      file: 'public/universitylogo.png',
      reason: 'pilot only',
    },
  ],
}

describe('ProjectChecksView', () => {
  it('renders clean state when all checks pass', async () => {
    stubFetch(200, {
      checksRun: 26,
      counts: { error: 0, warn: 0, info: 0, ignored: 0, total: 0 },
      areas: [],
      findings: [],
      ignored: [],
    })
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('All 26 project checks passed.')
  })

  it('renders grouped static and runtime findings, filters by severity and query, and shows ignored checks', async () => {
    fake.runtimeFindings = [{
      id: 'runtime-unlayered-stylesheet',
      area: 'styles',
      areaLabel: 'Styles',
      severity: 'warn',
      runtime: true,
      file: 'somelib/style.css',
      message: 'loaded stylesheet is not in a cascade layer',
      fix: 'Import in layer(vendor).',
    }]
    const fetchSpy = stubFetch(200, sampleReport)

    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()

    expect(wrapper.text()).toContain('All (4)')
    expect(wrapper.text()).toContain('1 error')
    expect(wrapper.text()).toContain('2 warnings')
    expect(wrapper.text()).toContain('1 info')
    expect(wrapper.text()).toContain('components/InformedConsentText.vue:10')
    expect(wrapper.text()).toContain('runtime')
    expect(wrapper.text()).toContain('1 silenced check')
    expect(wrapper.text()).toContain('pilot only')

    // Filter to errors only
    const pills = wrapper.findAll('.sd-pill')
    await pills[1].trigger('click')
    expect(wrapper.findAll('.sd-finding')).toHaveLength(1)
    expect(wrapper.text()).toContain('tracked-env-secrets')

    // Filter to warnings only
    await pills[2].trigger('click')
    expect(wrapper.findAll('.sd-finding')).toHaveLength(2)

    // Filter to info only
    await pills[3].trigger('click')
    expect(wrapper.findAll('.sd-finding')).toHaveLength(1)

    // Back to all + search filter matching nothing
    await pills[0].trigger('click')
    await wrapper.find('.sd-checks-search input').setValue('zzzz-no-match')
    expect(wrapper.text()).toContain('No findings match the current filter.')

    // Search matching one item
    await wrapper.find('.sd-checks-search input').setValue('consent')
    expect(wrapper.findAll('.sd-finding')).toHaveLength(1)

    // Re-run button calls fetch again
    await wrapper.find('.sd-checks-refresh').trigger('click')
    await flushPromises()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('shows helpful error messages on 404, server error, and network failure', async () => {
    stubFetch(404, {})
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('Restart `pnpm dev` and reload.')
    wrapper.unmount()

    stubFetch(500, { error: 'Checks failed on server.' })
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('Checks failed on server.')
    wrapper.unmount()

    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('Network down')
    }))
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('Network down')
    wrapper.unmount()

    // Non-OK response without body.error + plural errors/ignored + missing optional fields
    stubFetch(503, {})
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('The server answered 503.')
    wrapper.unmount()

    stubFetch(200, {
      checksRun: 10,
      counts: { error: 2, warn: 1, info: 0, ignored: 2, total: 3 },
      areas: [],
      findings: [
        { id: 'e1', area: 'deploy', severity: 'error', message: 'err1' },
        { id: 'e2', area: 'deploy', severity: 'error', message: 'err2', fix: 'fix2' },
        { id: 'w1', area: 'content', areaLabel: 'Content', severity: 'warn', message: 'warn1', fix: 'fix1' },
      ],
      ignored: [
        { id: 'ign1' },
        { id: 'ign2', file: 'design.js', reason: 'ok' },
      ],
    })
    wrapper = mountComponent(ProjectChecksView, { pinia })
    await flushPromises()
    expect(wrapper.text()).toContain('2 errors')
    expect(wrapper.text()).toContain('1 warning')
    expect(wrapper.text()).toContain('2 silenced checks')
    expect(wrapper.text()).toContain('silenced')
  })
})
