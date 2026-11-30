/**
 * @fileoverview The dev console: its rail of tabs (SmileDevConsole), the log
 * (ConsoleLogPanel), and the data and configuration browsers
 * (ConsoleDatabaseBrowsePanel with DatabaseList, ConsoleConfigPanel with
 * ConfigList).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { nextTick } from 'vue'
import SmileDevConsole from '../../src/runtime/components/dev/console/SmileDevConsole.vue'
import ConsoleLogPanel from '../../src/runtime/components/dev/console/ConsoleLogPanel.vue'
import ConsoleConfigPanel from '../../src/runtime/components/dev/console/ConsoleConfigPanel.vue'
import ConsoleDatabaseBrowsePanel from '../../src/runtime/components/dev/console/ConsoleDatabaseBrowsePanel.vue'
import ConsoleBrowserPanel from '../../src/runtime/components/dev/console/ConsoleBrowserPanel.vue'
import ConsoleTelemetryPanel from '../../src/runtime/components/dev/console/ConsoleTelemetryPanel.vue'
import ConfigList from '../../src/runtime/components/dev/console/ConfigList.vue'
import DatabaseList from '../../src/runtime/components/dev/console/DatabaseList.vue'
import useLog from '../../src/runtime/stores/log'
import { createStore, createFakeApi, mountComponent } from '../components/mount'

const fake = vi.hoisted(() => ({ api: null }))
vi.mock('../../src/runtime/composables/useAPI', async original => ({ ...(await original()), default: () => fake.api }))

// What the browsers list: api.all_data and api.all_config
const DATA = {
  private: { recruitmentInfo: { service: 'prolific', id: 'p-1' } },
  data: {
    recruitmentService: 'prolific',
    trialNum: 0,
    done: false,
    withdrawData: null,
    conditions: { taskOrder: 'AB', nested: { deep: { deeper: { deepest: 1 } } } },
    studyData: [{ rt: 512 }, { rt: 640 }],
    empty: {},
    aVeryLongFieldNameThatGoesOnAndOn: 'a value that is much longer than twenty characters',
  },
}
const CONFIG = {
  browserPersisted: { knownUser: true },
  dev: { showConsoleBar: true },
  code: { owner: 'nyuccl', branch: 'main' },
  config: {
    mode: 'development',
    maxWrites: 1000,
    labURL: null,
    windowsizerRequest: { width: 800, height: 600 },
    github: { owner: 'nyuccl', commit: { hash: 'abc1234', author: { name: 'Ada' } } },
    aSettingWithAVeryLongNameThatGoesPastThirty: 'a value that is much longer than thirty characters',
  },
}

/**
 * Makes the store and the fake API.
 * @param {object} [dev] - Parts of the store's dev state
 * @returns {{ pinia: object, store: object }} The Pinia and the store
 */
function setup(dev = {}) {
  const { pinia, store } = createStore((s) => {
    Object.assign(s.dev, {
      consoleBarTab: 'browse',
      showConsoleBar: true,
      consoleBarHeight: 300,
      dataPath: null,
      configPath: null,
      searchParams: '',
      logFilter: 'All',
      notificationFilter: 'All',
      lastViewLimit: false,
    }, dev)
  })
  fake.api = createFakeApi(store, { all_data: structuredClone(DATA), all_config: structuredClone(CONFIG) })
  return { pinia, store }
}

let wrapper
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

// A list's rows: "key: value" for a value, "key >" for something to open
const rows = list => list.findAll('li').map((li) => {
  if (li.find('button').exists()) return `${li.find('.item-key').text()} >`
  if (li.find('.primitive-item').exists()) return li.find('.item-key').text() + li.find('.item-value').text()
  return li.text()
})
const open = (list, key) => list.findAll('button').find(b => b.text() === key).trigger('click')
const crumbs = () => wrapper.find('nav').findAll('button').map(b => b.text() || '/')

describe.each([
  ['DatabaseList', DatabaseList, '/.data', '/.data.conditions'],
  ['ConfigList', ConfigList, '/.config', '/.config.windowsizerRequest'],
])('%s', (name, List, top, nestedPath) => {
  const mountList = (props) => {
    const { pinia } = setup()
    wrapper = mountComponent(List, { pinia, props })
  }

  it('shows nothing without a path', () => {
    mountList({ data: null })
    expect(wrapper.findAll('li')).toHaveLength(0)
    expect(wrapper.find('.font-mono').exists()).toBe(false)
  })

  it('the root path lists the top-level sections under a house icon', () => {
    mountList({ data: '/' })
    expect(wrapper.find('aside > div').find('svg').exists()).toBe(true)
    expect(rows(wrapper)).toEqual(name === 'DatabaseList'
      ? ['private >', 'data >']
      : ['browserPersisted >', 'dev >', 'code >', 'config >'])
  })

  it('a path\'s header is its last part', () => {
    mountList({ data: nestedPath })
    expect(wrapper.find('aside > div').text()).toBe(nestedPath.split('.').pop())
  })

  it('a click on something to open emits its key', async () => {
    mountList({ data: top })
    const key = name === 'DatabaseList' ? 'conditions' : 'github'
    await open(wrapper, key)
    expect(wrapper.emitted('selected')).toEqual([[key]])
  })

  it('highlights the selected key', () => {
    const key = name === 'DatabaseList' ? 'conditions' : 'github'
    mountList({ data: top, selected: key })
    const marked = wrapper.findAll('button').filter(b => b.classes().includes('bg-sd-selected'))
    expect(marked.map(b => b.text())).toEqual([key])
  })
})

describe('DatabaseList', () => {
  const mountList = (data) => {
    const { pinia } = setup()
    wrapper = mountComponent(DatabaseList, { pinia, props: { data } })
  }

  it('lists values as key: value and objects and arrays as things to open', () => {
    mountList('/.data')
    expect(rows(wrapper)).toEqual([
      'recruitmentService: prolific',
      'trialNum: 0',
      'done: false',
      'withdrawData: null',
      'conditions >',
      'studyData >',
      'empty >',
      // Keys and values are cut at 30 characters
      'aVeryLongFieldNameThatGoesOnAn...: a value that is much longer th...',
    ])
  })

  it('lists an array by index', () => {
    mountList('/.data.studyData')
    expect(rows(wrapper)).toEqual(['0 >', '1 >'])
  })

  it('says an empty object is empty', () => {
    mountList('/.data.empty')
    expect(rows(wrapper)).toEqual([])
    expect(wrapper.find('.sd-tel-empty').text()).toBe('Empty currently')
  })

  it('handles null, falsy, and missing segments without crashing or falling back', () => {
    for (const path of ['/.data.withdrawData', '/.data.withdrawData.child', '/.data.done.child', '/.data.missing']) {
      wrapper?.unmount()
      mountList(path)
      expect(rows(wrapper)).toEqual([])
      expect(wrapper.find('.sd-tel-empty').text()).toBe('Empty currently')
    }
  })
})

describe('ConfigList', () => {
  const mountList = (data) => {
    const { pinia } = setup()
    wrapper = mountComponent(ConfigList, { pinia, props: { data } })
  }

  it('lists values as key: value and objects as things to open', () => {
    mountList('/.config')
    expect(rows(wrapper)).toEqual([
      'mode: development',
      'maxWrites: 1000',
      'labURL: null',
      'windowsizerRequest >',
      'github >',
      // Keys and values are cut at 30 characters
      'aSettingWithAVeryLongNameThatG...: a value that is much longer th...',
    ])
  })

  it('does not iterate a string value character by character', () => {
    mountList('/.config.mode')
    expect(rows(wrapper)).toEqual([])
    expect(wrapper.find('.sd-tel-empty').text()).toBe('Empty currently')
  })
})

describe('ConsoleDatabaseBrowsePanel', () => {
  const mountPanel = (dev) => {
    const { pinia, store } = setup(dev)
    wrapper = mountComponent(ConsoleDatabaseBrowsePanel, { pinia })
    return store
  }
  const lists = () => wrapper.findAllComponents(DatabaseList)

  it('starts at the root, with the other two panels empty', () => {
    mountPanel()
    expect(crumbs()).toEqual(['/'])
    expect(rows(lists()[0])).toEqual(['private >', 'data >'])
    expect(rows(lists()[1])).toEqual([])
    expect(rows(lists()[2])).toEqual([])
  })

  it('opening a section shows it in the next panel and stores the path', async () => {
    const store = mountPanel()
    await open(lists()[0], 'data')
    expect(crumbs()).toEqual(['/', 'data'])
    expect(rows(lists()[1])).toContain('conditions >')
    expect(JSON.parse(store.dev.dataPath)).toEqual(['/', 'data', null])
    await open(lists()[1], 'conditions')
    expect(crumbs()).toEqual(['/', 'data', 'conditions'])
    expect(rows(lists()[2])).toEqual(['taskOrder: AB', 'nested >'])
    expect(JSON.parse(store.dev.dataPath)).toEqual(['/', 'data', 'conditions'])
  })

  it('opening something in the last panel moves every panel one level down', async () => {
    const store = mountPanel({ dataPath: JSON.stringify(['/', 'data', 'conditions']) })
    await nextTick()
    await open(lists()[2], 'nested')
    expect(crumbs()).toEqual(['/', 'data', 'conditions', 'nested'])
    expect(lists().map(l => l.props('data'))).toEqual(['/.data', '/.data.conditions', '/.data.conditions.nested'])
    expect(rows(lists()[2])).toEqual(['deep >'])
    expect(JSON.parse(store.dev.dataPath)).toEqual(['/', 'data', 'conditions', 'nested'])
  })

  it('comes back at the stored path', async () => {
    mountPanel({ dataPath: JSON.stringify(['/', 'private', 'recruitmentInfo']) })
    await nextTick()
    expect(crumbs()).toEqual(['/', 'private', 'recruitmentInfo'])
    expect(rows(lists()[2])).toEqual(['service: prolific', 'id: p-1'])
    expect(lists()[0].props('selected')).toBe('private')
    expect(lists()[1].props('selected')).toBe('recruitmentInfo')
  })

  it('a choice in the first panel replaces what the second had open', async () => {
    mountPanel({ dataPath: JSON.stringify(['/', 'data', 'conditions']) })
    await nextTick()
    await open(lists()[0], 'private')
    expect(crumbs()).toEqual(['/', 'private'])
    expect(rows(lists()[1])).toEqual(['recruitmentInfo >'])
    expect(rows(lists()[2])).toEqual([])
  })

  it('a click on the root breadcrumb goes back to the root', async () => {
    mountPanel({ dataPath: JSON.stringify(['/', 'data', 'conditions', 'nested']) })
    await nextTick()
    await wrapper.find('nav').findAll('button')[0].trigger('click')
    expect(crumbs()).toEqual(['/'])
    expect(rows(lists()[0])).toEqual(['private >', 'data >'])
    expect(rows(lists()[1])).toEqual([])
  })

  it('a click on a breadcrumb closes what is after it and stores the path', async () => {
    const store = mountPanel({ dataPath: JSON.stringify(['/', 'data', 'conditions']) })
    await nextTick()
    await wrapper.find('nav').findAll('button')[1].trigger('click')
    expect(crumbs()).toEqual(['/', 'data'])
    expect(rows(lists()[2])).toEqual([])
    expect(JSON.parse(store.dev.dataPath)).toEqual(['/', 'data', null])
  })

  it('a click on the fourth breadcrumb of a longer path keeps the first four', async () => {
    const store = mountPanel({ dataPath: JSON.stringify(['/', 'a', 'b', 'c', 'd']) })
    await nextTick()
    await wrapper.find('nav').findAll('button')[3].trigger('click')
    expect(crumbs()).toEqual(['/', 'a', 'b', 'c'])
    expect(JSON.parse(store.dev.dataPath)).toEqual(['/', 'a', 'b', 'c'])
  })
})

describe('ConsoleConfigPanel', () => {
  const mountPanel = (dev) => {
    const { pinia, store } = setup(dev)
    wrapper = mountComponent(ConsoleConfigPanel, { pinia })
    return store
  }
  const lists = () => wrapper.findAllComponents(ConfigList)

  it('starts at the root, with a link to the configuration docs', () => {
    mountPanel()
    expect(crumbs()).toEqual(['/'])
    expect(rows(lists()[0])).toEqual(['browserPersisted >', 'dev >', 'code >', 'config >'])
    expect(rows(lists()[1])).toEqual([])
    expect(wrapper.find('a').attributes('href')).toBe('https://smile.gureckislab.org/configuration.html')
  })

  it('opening a section shows it in the next panel and stores the path', async () => {
    const store = mountPanel()
    await open(lists()[0], 'config')
    expect(crumbs()).toEqual(['/', 'config'])
    expect(rows(lists()[1])).toContain('mode: development')
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', null])
    await open(lists()[1], 'github')
    expect(crumbs()).toEqual(['/', 'config', 'github'])
    expect(rows(lists()[2])).toEqual(['owner: nyuccl', 'commit >'])
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', 'github'])
  })

  it('opening an object in the last panel moves every panel one level down', async () => {
    const store = mountPanel({ configPath: JSON.stringify(['/', 'config', 'github']) })
    await nextTick()
    await open(lists()[2], 'commit')
    expect(crumbs()).toEqual(['/', 'config', 'github', 'commit'])
    expect(rows(lists()[2])).toEqual(['hash: abc1234', 'author >'])
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', 'github', 'commit'])
  })

  it('a value chosen in the last panel is not opened', async () => {
    const store = mountPanel({ configPath: JSON.stringify(['/', 'config', 'github']) })
    await nextTick()
    lists()[2].vm.$emit('selected', 'owner')
    await nextTick()
    expect(crumbs()).toEqual(['/', 'config', 'github'])
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', 'github'])
  })

  it('a choice in the first panel replaces what the second had open', async () => {
    mountPanel({ configPath: JSON.stringify(['/', 'config', 'github']) })
    await nextTick()
    await open(lists()[0], 'code')
    expect(crumbs()).toEqual(['/', 'code'])
    expect(rows(lists()[1])).toEqual(['owner: nyuccl', 'branch: main'])
    expect(rows(lists()[2])).toEqual([])
  })

  it('a click on a breadcrumb closes what is after it', async () => {
    const store = mountPanel({ configPath: JSON.stringify(['/', 'config', 'github', 'commit']) })
    await nextTick()
    await wrapper.find('nav').findAll('button')[1].trigger('click')
    expect(crumbs()).toEqual(['/', 'config'])
    expect(rows(lists()[1])).toContain('github >')
    expect(rows(lists()[2])).toEqual([])
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', null])
  })

  it('a click on the last breadcrumb of a longer path keeps the whole path', async () => {
    const store = mountPanel({ configPath: JSON.stringify(['/', 'config', 'github', 'commit']) })
    await nextTick()
    await wrapper.find('nav').findAll('button')[3].trigger('click')
    expect(crumbs()).toEqual(['/', 'config', 'github', 'commit'])
    expect(JSON.parse(store.dev.configPath)).toEqual(['/', 'config', 'github', 'commit'])
  })
})

describe('ConsoleLogPanel', () => {
  const HISTORY = [
    { type: 'log', time: '12:00:01', message: 'ROUTER GUARD: going to /consent', trace: 'guard.js:10' },
    { type: 'debug', time: '12:00:02', message: 'SMILESTORE: syncing', trace: 'store.js:20' },
    { type: 'warn', time: '12:00:03', message: 'DEV MODE: slow save', trace: 'dev.js:30' },
    { type: 'error', time: '12:00:04', message: 'DATABASE: save failed', trace: 'db.js:40' },
    { type: 'success', time: '12:00:05', message: 'TIMELINE STEPPER: built', trace: 'timeline.js:50' },
    { type: 'log', time: '12:00:06', message: 'TRIAL STEPPER: step 2', trace: 'stepper.js:60' },
    { type: 'log', time: '12:00:07', message: 'a plain message', trace: 'view.vue:70' },
  ]
  const PAGE = HISTORY.slice(5)

  const mountPanel = (dev, page = PAGE) => {
    const { pinia, store } = setup({ consoleBarTab: 'log', ...dev })
    vi.mocked(useLog).mockReturnValue({ history: HISTORY, page_history: page })
    wrapper = mountComponent(ConsoleLogPanel, { pinia })
    return store
  }
  // A row as "time source: text" ("time text" for a message with no source)
  const messages = () => wrapper.findAll('.sd-tel-row').map((li) => {
    const source = li.find('.sd-tel-route')
    const text = li.find('.sd-tel-msg').text()
    return `${li.find('.sd-tel-time').text()} ${source.exists() ? `${source.text()}: ` : ''}${text}`
  })
  const select = label => wrapper.find(`select[aria-label="${label}"]`)
  const sinceLastView = () => wrapper.findAll('button').find(b => b.text() === 'Since last view')

  it('shows every message with its time, its type and where it came from', () => {
    mountPanel()
    expect(messages()).toHaveLength(7)
    expect(messages()[0]).toBe('12:00:01 ROUTER GUARD: going to /consent')
    const first = wrapper.findAll('.sd-tel-row')[0]
    expect(first.find('.sd-tel-level').text()).toBe('log')
    expect(first.find('.sd-tel-route').text()).toBe('ROUTER GUARD')
    expect(first.find('.sd-tel-msg').text()).toBe('going to /consent')
    // A message with no source has no tag
    expect(wrapper.findAll('.sd-tel-row')[6].find('.sd-tel-route').exists()).toBe(false)
  })

  it('shows the log store\'s 12-hour times as HH:MM:SS', () => {
    const { pinia } = setup({ consoleBarTab: 'log' })
    vi.mocked(useLog).mockReturnValue({
      history: [
        { type: 'log', time: '3:09:20 PM EST', message: 'afternoon', trace: '' },
        { type: 'log', time: '12:05:00 AM EST', message: 'midnight', trace: '' },
        { type: 'log', time: '12:05:00 PM EST', message: 'noon', trace: '' },
      ],
      page_history: [],
    })
    wrapper = mountComponent(ConsoleLogPanel, { pinia })
    expect(wrapper.findAll('.sd-tel-time').map(t => t.text())).toEqual(['15:09:20', '00:05:00', '12:05:00'])
  })

  it('where a message was logged opens and closes under it', async () => {
    mountPanel()
    const first = () => wrapper.findAll('.sd-tel-row')[0]
    expect(first().find('.sd-log-trace').exists()).toBe(false)
    await first().find('button[aria-label="Show where this was logged"]').trigger('click')
    expect(first().find('.sd-log-trace').text()).toBe('guard.js:10')
    expect(wrapper.findAll('.sd-log-trace')).toHaveLength(1)
    await first().find('button[aria-label="Hide where this was logged"]').trigger('click')
    expect(first().find('.sd-log-trace').exists()).toBe(false)
  })

  it('a message with no trace has nothing to open', () => {
    const { pinia } = setup({ consoleBarTab: 'log' })
    vi.mocked(useLog).mockReturnValue({ history: [{ type: 'log', time: '12:00:01', message: 'plain', trace: '' }], page_history: [] })
    wrapper = mountComponent(ConsoleLogPanel, { pinia })
    expect(wrapper.find('.sd-tel-row button').exists()).toBe(false)
  })

  it('marks each message with its type', () => {
    mountPanel()
    const types = wrapper.findAll('.sd-tel-row').map(li => li.classes().find(c => c.startsWith('is-')))
    expect(types).toEqual(['is-log', 'is-debug', 'is-warn', 'is-error', 'is-success', 'is-log', 'is-log'])
  })

  it('the bar says what is listed, and counts the errors and warnings', async () => {
    const store = mountPanel()
    const status = () => wrapper.find('.sd-tel-status').findAll(':scope > span').map(el => el.text().replace(/\s+/g, ' ')).filter(Boolean)
    expect(status()).toEqual(['Log: All views', '7 messages', '1 error', '1 warning'])
    store.dev.lastViewLimit = true
    await nextTick()
    expect(status()).toEqual(['Log: This view', '2 messages'])
  })

  it('says so when nothing is logged, and when nothing matches', async () => {
    const { pinia, store } = setup({ consoleBarTab: 'log' })
    vi.mocked(useLog).mockReturnValue({ history: [], page_history: [] })
    wrapper = mountComponent(ConsoleLogPanel, { pinia })
    expect(wrapper.find('.sd-tel-empty').text()).toContain('Nothing logged yet')
    wrapper.unmount()
    mountPanel()
    expect(wrapper.find('.sd-tel-empty').exists()).toBe(false)
    store.dev.searchParams = ''
    await wrapper.find('input').setValue('no such text')
    expect(wrapper.find('.sd-tel-empty').text()).toBe('No log messages match the current filter.')
  })

  it('with "since last view" on, shows only the messages of the current view', async () => {
    const store = mountPanel({ lastViewLimit: true })
    expect(messages()).toEqual(['12:00:06 TRIAL STEPPER: step 2', '12:00:07 a plain message'])
    store.dev.lastViewLimit = false
    await nextTick()
    expect(messages()).toHaveLength(7)
  })

  it('the "Since last view" button changes the stored setting and shows it is on', async () => {
    const store = mountPanel()
    expect(sinceLastView().attributes('aria-pressed')).toBe('false')
    await sinceLastView().trigger('click')
    expect(store.dev.lastViewLimit).toBe(true)
    expect(sinceLastView().attributes('aria-pressed')).toBe('true')
    expect(messages()).toHaveLength(2)
  })

  it('typing in the search box keeps the messages that contain the text, in any case', async () => {
    const store = mountPanel()
    await wrapper.find('input').setValue('stepper')
    expect(store.dev.searchParams).toBe('stepper')
    expect(messages()).toEqual(['12:00:05 TIMELINE STEPPER: built', '12:00:06 TRIAL STEPPER: step 2'])
  })

  it.each([
    ['All', 7],
    ['Debug only', ['SMILESTORE: syncing']],
    ['Warnings and Errors only', ['DEV MODE: slow save', 'DATABASE: save failed']],
    ['Warnings only', ['DEV MODE: slow save']],
    ['Errors only', ['DATABASE: save failed']],
  ])('the filter "%s" keeps the messages of that type', (logFilter, expected) => {
    mountPanel({ logFilter })
    if (typeof expected === 'number') expect(messages()).toHaveLength(expected)
    else expect(messages().map(m => m.slice(9))).toEqual(expected)
  })

  it('the filter and the search apply together, to the current view\'s messages too', () => {
    mountPanel({ lastViewLimit: true, logFilter: 'Errors only' })
    expect(messages()).toEqual([])
  })

  it('the "Current page only" filter shows only the messages of the current view', () => {
    mountPanel({ logFilter: 'Current page only' })
    expect(messages()).toEqual(['12:00:06 TRIAL STEPPER: step 2', '12:00:07 a plain message'])
  })

  it('choosing a filter stores it and filters the list', async () => {
    const store = mountPanel()
    await select('Filter log messages by type').setValue('Errors only')
    expect(store.dev.logFilter).toBe('Errors only')
    expect(messages()).toEqual(['12:00:04 DATABASE: save failed'])
  })

  it('the filter and the notifications menus offer every stored value', () => {
    mountPanel()
    const values = label => select(label).findAll('option').map(o => o.attributes('value'))
    expect(values('Filter log messages by type')).toEqual(
      ['All', 'Current page only', 'Debug only', 'Warnings and Errors only', 'Warnings only', 'Errors only'])
    expect(values('Which messages pop up as notifications')).toEqual(
      ['All', 'None', 'Warnings and Errors', 'Warnings only', 'Errors only', 'Success only'])
  })

  it('choosing which notifications to show stores it', async () => {
    const store = mountPanel()
    await select('Which messages pop up as notifications').setValue('Errors only')
    expect(store.dev.notificationFilter).toBe('Errors only')
  })

  it('the list is as tall as the console less its control bar', () => {
    mountPanel({ consoleBarHeight: 400 })
    expect(wrapper.find('.sd-tel-scroll').attributes('style')).toContain('height: 345px')
  })
})

describe('SmileDevConsole', () => {
  const mountConsole = (dev) => {
    const { pinia, store } = setup(dev)
    vi.mocked(useLog).mockReturnValue({ history: [], page_history: [] })
    wrapper = mountComponent(SmileDevConsole, { pinia, attachTo: document.body })
    return store
  }
  const shown = () => ({
    browse: wrapper.findComponent(ConsoleDatabaseBrowsePanel).exists(),
    log: wrapper.findComponent(ConsoleLogPanel).exists(),
    config: wrapper.findComponent(ConsoleConfigPanel).exists(),
    browser: wrapper.findComponent(ConsoleBrowserPanel).exists(),
    telemetry: wrapper.findComponent(ConsoleTelemetryPanel).exists(),
  })
  const rail = () => wrapper.find('.sd-rail').findAll('button')

  it.each(['browse', 'log', 'config', 'browser', 'telemetry'])('shows the panel of the stored tab: %s', (tab) => {
    mountConsole({ consoleBarTab: tab })
    expect(shown()).toEqual({
      browse: tab === 'browse',
      log: tab === 'log',
      config: tab === 'config',
      browser: tab === 'browser',
      telemetry: tab === 'telemetry',
    })
    const marked = rail().map(b => b.classes().includes('bg-sd-selected'))
    expect(marked).toEqual([tab === 'browse', tab === 'log', tab === 'config', tab === 'browser', tab === 'telemetry', false])
  })

  it('the rail\'s buttons change the tab', async () => {
    const store = mountConsole()
    await rail()[1].trigger('click')
    expect(store.dev.consoleBarTab).toBe('log')
    expect(shown()).toEqual({ browse: false, log: true, config: false, browser: false, telemetry: false })
    await rail()[2].trigger('click')
    expect(store.dev.consoleBarTab).toBe('config')
    expect(shown()).toEqual({ browse: false, log: false, config: true, browser: false, telemetry: false })
    await rail()[3].trigger('click')
    expect(store.dev.consoleBarTab).toBe('browser')
    expect(shown()).toEqual({ browse: false, log: false, config: false, browser: true, telemetry: false })
    await rail()[4].trigger('click')
    expect(store.dev.consoleBarTab).toBe('telemetry')
    expect(shown()).toEqual({ browse: false, log: false, config: false, browser: false, telemetry: true })
    await rail()[0].trigger('click')
    expect(store.dev.consoleBarTab).toBe('browse')
    expect(shown()).toEqual({ browse: true, log: false, config: false, browser: false, telemetry: false })
  })

  it('a rail button shows its name when it has the keyboard focus', async () => {
    mountConsole()
    for (const [i, name] of ['Data Explorer', 'Narrative Log', 'Configuration', 'Browser Console', 'Interaction Telemetry', 'Hide Console'].entries()) {
      await rail()[i].trigger('focus')
      await vi.waitFor(() => expect(document.body.textContent).toContain(name))
      await rail()[i].trigger('blur')
    }
  })

  it('the bottom button hides the console', async () => {
    const store = mountConsole()
    await rail()[5].trigger('click')
    expect(store.dev.showConsoleBar).toBe(false)
  })
})

describe('ConsoleBrowserPanel', () => {
  it('shows empty states for active vs disabled capture and filters/sorts/clears live console entries', async () => {
    const { pinia, store } = setup({ consoleBarTab: 'browser', consoleBarHeight: 355 })
    store.browserEphemeral.telemetry.consoleActive = false
    wrapper = mountComponent(ConsoleBrowserPanel, { pinia })
    expect(wrapper.text()).toContain('Console capture is disabled')
    expect(wrapper.find('.sd-tel-scroll').attributes('style')).toContain('height: 300px')

    store.browserEphemeral.telemetry.consoleActive = true
    store.browserEphemeral.telemetry.consoleBatchesSent = 1
    store.browserEphemeral.telemetry.consolePending = 2
    await nextTick()
    expect(wrapper.text()).toContain('Capturing')
    expect(wrapper.text()).toContain('1 batch saved')
    expect(wrapper.text()).toContain('2 pending')
    expect(wrapper.text()).toContain('No browser console logs captured in this tab yet')

    store.browserEphemeral.telemetry.consoleLogs.push(
      { time: 1000, type: 'log', message: 'Started study', route: 'welcome' },
      { time: 2000, type: 'warn', message: 'Slow asset', route: 'task' },
      { time: 3000, type: 'error', message: 'Trial crash\nStack line 2', route: 'task' },
    )
    await nextTick()

    // Severity sort floats error -> warn -> log
    const rows = () => wrapper.findAll('.sd-tel-row').map(r => r.text())
    expect(rows()[0]).toContain('Trial crash')
    expect(rows()[1]).toContain('Slow asset')
    expect(rows()[2]).toContain('Started study')

    // Sort newest first + filter by levels and search
    await wrapper.find('select[aria-label="Sort browser console logs"]').setValue('newest')
    expect(rows()[0]).toContain('Trial crash')
    await wrapper.find('select[aria-label="Sort browser console logs"]').setValue('severity')

    const levelSel = wrapper.find('select[aria-label="Filter browser console level"]')
    await levelSel.setValue('warn_error')
    expect(rows()).toHaveLength(2)
    await levelSel.setValue('errors')
    expect(rows()).toHaveLength(1)
    await levelSel.setValue('warn')
    expect(rows()[0]).toContain('Slow asset')
    await levelSel.setValue('log')
    expect(rows()[0]).toContain('Started study')
    await levelSel.setValue('all')

    const search = wrapper.find('input[aria-label="Filter browser console logs"]')
    await search.setValue('nomatch')
    expect(wrapper.text()).toContain('No captured console entries match')
    await search.setValue('asset')
    expect(rows()).toHaveLength(1)
    await search.setValue('')

    // Copy all + copy individual entry + expand/collapse long message
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const agentBtn = wrapper.findAll('button').find(b => b.text().includes('Copy for my agent'))
    await agentBtn.trigger('click')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText.mock.calls[0][0]).toContain('debugging a SMILE experiment run')
    expect(writeText.mock.calls[0][0]).toContain('Trial crash')

    await wrapper.find('button[aria-label="Copy this log entry for my agent"]').trigger('click')
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText.mock.calls[1][0]).toContain('single log entry')

    expect(wrapper.text()).not.toContain('Stack line 2')
    await wrapper.find('button[aria-label="Expand log message"]').trigger('click')
    expect(wrapper.text()).toContain('Stack line 2')
    await wrapper.find('button[aria-label="Collapse log message"]').trigger('click')
    expect(wrapper.text()).not.toContain('Stack line 2')

    // Clear removes entries from the local view
    const clearBtn = wrapper.findAll('.sd-tel-clear').find(b => b.text().includes('Clear'))
    await clearBtn.trigger('click')
    expect(store.browserEphemeral.telemetry.consoleLogs).toHaveLength(0)
  })
})

describe('ConsoleTelemetryPanel', () => {
  it('shows idle/disabled/recording interaction telemetry status, modality counters, filtered feed, and clear', async () => {
    const { pinia, store } = setup({ consoleBarTab: 'telemetry', consoleBarHeight: 355 })
    store.config.captureInteractions = false
    wrapper = mountComponent(ConsoleTelemetryPanel, { pinia })
    expect(wrapper.text()).toContain('Interaction telemetry is disabled')

    store.config.captureInteractions = true
    await nextTick()
    expect(wrapper.text()).toContain('Waiting for participant consent')

    store.cookieState.consented = true
    store.cookieState.participantId = 'p-1'
    await nextTick()
    expect(wrapper.text()).toContain('Idle on this view')

    store.browserEphemeral.otherTab = 'newer-tab'
    await nextTick()
    expect(wrapper.text()).toContain('Paused because another tab')
    store.browserEphemeral.otherTab = false

    const t = store.browserEphemeral.telemetry
    t.interactionActive = true
    t.interactionRoute = 'stroop'
    t.interactionVisit = 1
    t.interactionEvents = 42
    t.interactionChunksSent = 2
    t.interactionPending = 1
    t.domReplayChunksSent = 1
    Object.assign(t.interactionCounts, { moves: 30, clicks: 4, centerClicks: 2, keys: 5, pastes: 1, scrolls: 2, blurs: 1, untrusted: 1 })
    await nextTick()
    expect(wrapper.text()).toContain('Recording')
    expect(wrapper.text()).toContain('stroop #1')
    expect(wrapper.text()).toContain('42 events · 2 chunks saved')
    expect(wrapper.text()).toContain('1 pending')
    expect(wrapper.text()).toContain('DOM replay: 1 chunks')
    expect(wrapper.text()).toContain('No notable interaction events recorded yet')

    t.interactionRecent.push(
      { time: 1000, kind: 'click', route: 'stroop', trusted: false, detail: 'click (100, 100) on button#go [center]' },
      { time: 2000, kind: 'paste', route: 'stroop', trusted: true, detail: 'Pasted 40 chars into textarea#resp' },
    )
    await nextTick()
    expect(wrapper.findAll('.sd-tel-row')).toHaveLength(2)
    expect(wrapper.text()).toContain('untrusted')

    await wrapper.find('select[aria-label="Filter telemetry event kind"]').setValue('paste')
    expect(wrapper.findAll('.sd-tel-row')).toHaveLength(1)
    expect(wrapper.text()).toContain('Pasted 40 chars')
    await wrapper.find('select[aria-label="Filter telemetry event kind"]').setValue('all')

    await wrapper.find('.sd-tel-clear').trigger('click')
    expect(t.interactionRecent).toHaveLength(0)
  })
})
