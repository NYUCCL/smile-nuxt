import { describe, it, expect, afterEach } from 'vitest'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHECK_AREAS,
  formatBuildSummary,
  formatCheckExplain,
  formatCheckList,
  formatCheckReport,
  getChecks,
  runChecks,
} from '../../src/runtime/check/index.js'
import { runCli } from '../../src/runtime/cli/index.js'
import { handleDevChecks } from '../../src/check-handler.ts'
import { runRuntimeStyleChecks } from '../../src/runtime/components/dev/checks/runtimeChecks.js'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const runtimeDir = join(repoRoot, 'src/runtime')
const startDir = join(repoRoot, 'start')

const tempDirs = []

function makeProject(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'smile-check-'))
  tempDirs.push(dir)
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    mkdirSync(dirname(full), { recursive: true })
    if (Buffer.isBuffer(content)) writeFileSync(full, content)
    else writeFileSync(full, content, 'utf-8')
  }
  return dir
}

/** Returns a minimal, fixed-up SMILE experiment project that passes all checks cleanly. */
function makeCleanProject(overrides = {}) {
  const base = {
    'package.json': JSON.stringify({ name: 'memory-recognition-study', private: true }, null, 2),
    '.env': [
      'VITE_LAB_URL = https://cognition.nyu.edu',
      'VITE_BRAND_LOGO_FN = lab-logo.png',
      'VITE_ALLOW_REPEATS = false',
      'VITE_ANONYMOUS_MODE = false',
    ].join('\n'),
    'public/lab-logo.png': Buffer.from('custom-lab-logo-bytes'),
    'assets/css/app.css': '/* custom styles */\n',
    'nuxt.config.ts': 'export default defineNuxtConfig({ modules: [\'@nyuccl/smile-nuxt\'], smile: {} })\n',
    'components/InformedConsentText.vue': '<template><div><h1>Consent</h1><p>IRB Protocol #2026-101 at NYU. Contact lab@nyu.edu.</p></div></template>\n',
    'components/DebriefText.vue': '<template><div><h1>Debrief</h1><p>Thank you for helping us study recognition memory.</p></div></template>\n',
    'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
function submit(choice) {
  api.recordPageData({ choice })
  api.goNextView()
}
</script>
<template><div><Button @click="submit('yes')">Yes</Button></div></template>
`,
    'design.js': `import { markRaw } from 'vue'
import InformedConsentText from './components/InformedConsentText.vue'
import DebriefText from './components/DebriefText.vue'
import MemoryTaskView from './components/MemoryTaskView.vue'

export default function createTimeline(api) {
  const timeline = new Timeline(api)
  api.setRuntimeConfig('labURL', 'https://cognition.nyu.edu')
  api.setRuntimeConfig('brandLogoFn', 'lab-logo.png')
  timeline.pushSeqView({ path: '/welcome/:service?', name: 'welcome_anonymous', component: 'AdvertisementView', meta: { requiresConsent: false } })
  timeline.pushSeqView({ name: 'consent', component: 'InformedConsentView', props: { informedConsentText: markRaw(InformedConsentText) }, meta: { requiresConsent: false, setConsented: true } })
  timeline.pushSeqView({ name: 'memory', component: markRaw(MemoryTaskView) })
  timeline.pushSeqView({ name: 'debrief', component: 'DebriefView', props: { debriefText: markRaw(DebriefText) } })
  timeline.pushSeqView({ name: 'thanks', component: 'ThanksView', meta: { requiresDone: true } })
  timeline.registerView({ name: 'withdraw', component: 'WithdrawView', meta: { requiresWithdraw: true } })
  timeline.build()
  return timeline
}
`,
    ...overrides,
  }
  return makeProject(base)
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()
    try {
      rmSync(dir, { recursive: true, force: true })
    }
    catch { /* ignore */ }
  }
})

describe('smile check — starter template vs clean project', () => {
  it('registers checks across all documented areas', () => {
    const checks = getChecks()
    expect(checks.length).toBeGreaterThanOrEqual(20)
    const coveredAreas = new Set(checks.map(c => c.area))
    for (const area of CHECK_AREAS) {
      expect(coveredAreas.has(area.id)).toBe(true)
    }
  })

  it('flags expected template leftovers on the start/ template as-is', () => {
    const report = runChecks({ projectDir: startDir, runtimeDir, skipGit: true, processEnv: {} })
    const ids = new Set(report.findings.map(f => f.id))
    expect(report.counts.error).toBe(0)
    expect(ids.has('consent-placeholder')).toBe(true)
    expect(ids.has('debrief-placeholder')).toBe(true)
    expect(ids.has('template-logo')).toBe(true)
    expect(ids.has('template-task')).toBe(true)
    expect(ids.has('placeholder-config')).toBe(true)
    // Commented-out preload example in start/design.js should not false-positive
    expect(ids.has('missing-public-asset')).toBe(false)
  })

  it('produces zero findings on a clean, fixed-up experiment project', () => {
    const dir = makeCleanProject()
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {} })
    expect(report.findings).toEqual([])
    expect(report.counts).toEqual({ error: 0, warn: 0, info: 0, ignored: 0, total: 0 })
    expect(formatBuildSummary(report)).toBe('Project checks: passed.')
  })
})

describe('smile check — individual checks', () => {
  it('detects template logo copied verbatim from start/public/universitylogo.png', () => {
    const dir = makeCleanProject({
      '.env': 'VITE_LAB_URL = https://cognition.nyu.edu\nVITE_BRAND_LOGO_FN = universitylogo.png\n',
    })
    // Override brandLogoFn in design.js and copy starter logo
    writeFileSync(join(dir, 'design.js'), makeCleanProjectDesignWithLogo('universitylogo.png'))
    copyFileSync(join(startDir, 'public/universitylogo.png'), join(dir, 'public/universitylogo.png'))

    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['content'] })
    expect(report.findings.some(f => f.id === 'template-logo' && f.file === 'public/universitylogo.png')).toBe(true)
  })

  it('detects allowRepeats, anonymousMode, and placeholder completion URL', () => {
    const dir = makeCleanProject({
      '.env': [
        'VITE_LAB_URL = https://cognition.nyu.edu',
        'VITE_BRAND_LOGO_FN = lab-logo.png',
        'VITE_ALLOW_REPEATS = true',
        'VITE_ANONYMOUS_MODE = true',
        'VITE_PROLIFIC_COMPLETION_CODE = XXXX1234',
      ].join('\n'),
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['recruitment'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('allow-repeats-enabled')).toBe(true)
    expect(ids.has('anonymous-mode-enabled')).toBe(true)
    expect(ids.has('recruitment-completion-url')).toBe(true)
  })

  it('detects legacy data env, view without data recording, and inline base64 data', () => {
    const dir = makeCleanProject({
      '.env': 'VITE_AUTO_SAVE_DATA = false\nVITE_MAX_WRITES = 500\n',
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
function next() { api.goNextView() }
</script>
<template><button @click="next">Next</button></template>
`,
      'components/CanvasView.vue': `<script setup>
const api = useViewAPI()
function save(canvas) {
  api.recordPageData({ img: canvas.toDataURL('image/png') })
}
</script>
<template><canvas /></template>
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['data'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('legacy-sync-env')).toBe(true)
    expect(ids.has('view-no-data-recording')).toBe(true)
    expect(ids.has('large-inline-data')).toBe(true)
  })

  it('detects missing essential routes, duplicate routes, and unknown string components in design.js', () => {
    const dir = makeCleanProject({
      'design.js': `export default function createTimeline(api) {
  const timeline = new Timeline(api)
  timeline.pushSeqView({ name: 'intro', path: '/intro', component: 'NonExistentView' })
  timeline.pushSeqView({ name: 'intro', path: '/intro', component: 'AdvertisementView' })
  timeline.build()
  return timeline
}
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['timeline'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('timeline-essential-routes')).toBe(true)
    expect(ids.has('timeline-duplicate-routes')).toBe(true)
    expect(ids.has('timeline-missing-component')).toBe(true)
  })

  it('detects unseeded Math.random() but ignores comments', () => {
    const dir = makeCleanProject({
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
// Do not use Math.random() here
const x = Math.random()
api.recordPageData({ x })
</script>
<template><div /></template>
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['randomization'] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]).toMatchObject({ id: 'unseeded-math-random', file: 'components/MemoryTaskView.vue', line: 4 })
  })

  it('detects unlayered vendor CSS, unscoped built-in collisions, and low-contrast theme tokens', () => {
    const dir = makeCleanProject({
      'components/MemoryTaskView.vue': `<script setup>
import 'jspsych/css/jspsych.css'
const api = useViewAPI()
api.recordPageData({ ok: true })
</script>
<template><div /></template>
<style>
button { background: red; }
</style>
`,
      'assets/css/app.css': `
@import 'some-lib/style.css';
@import 'good-lib/style.css' layer(vendor);
:root {
  --primary-button: #ffffff;
  --primary-button-foreground: #eeeeee;
}
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['styles'] })
    const unlayered = report.findings.filter(f => f.id === 'unlayered-vendor-css')
    expect(unlayered).toHaveLength(2)
    expect(unlayered.some(f => f.file === 'components/MemoryTaskView.vue')).toBe(true)
    expect(unlayered.some(f => f.file === 'assets/css/app.css' && f.message.includes('some-lib/style.css'))).toBe(true)
    // Layered import should NOT be flagged
    expect(unlayered.some(f => f.message.includes('good-lib/style.css'))).toBe(false)

    expect(report.findings.some(f => f.id === 'builtin-class-collision')).toBe(true)
    expect(report.findings.some(f => f.id === 'theme-contrast' && f.message.includes('--primary-button-foreground'))).toBe(true)
  })

  it('does not flag scoped Vue styles or @layer base rules in builtin-class-collision', () => {
    const dir = makeCleanProject({
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
api.recordPageData({ ok: true })
</script>
<template><button>Go</button></template>
<style scoped>
button { color: green; }
</style>
`,
      'assets/css/app.css': '@layer base { button { cursor: pointer; } }\n',
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['styles'] })
    expect(report.findings).toEqual([])
  })

  it('detects missing public assets, oversized images, and unpreloaded large media', () => {
    const dir = makeCleanProject({
      'public/big-stimulus.png': Buffer.alloc(600 * 1024, 1),
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
const missing = api.asset('stimuli/does-not-exist.png')
const big = '/big-stimulus.png'
api.recordPageData({ missing, big })
</script>
<template><img :src="big" /></template>
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['assets'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('missing-public-asset')).toBe(true)
    expect(ids.has('large-public-asset')).toBe(true)
    expect(ids.has('unpreloaded-large-media')).toBe(true)
  })

  it('detects secrets in tracked .env, SMILE_DEV_ACCESS=open, and incomplete Turso config', () => {
    const dir = makeCleanProject({
      '.env': [
        'VITE_LAB_URL = https://cognition.nyu.edu',
        'TURSO_DATABASE_URL = libsql://my-db.turso.io',
        'SMILE_DEV_ACCESS = open',
      ].join('\n'),
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['deploy'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('tracked-env-secrets')).toBe(true)
    expect(ids.has('dev-tools-open-access')).toBe(true)
    expect(ids.has('turso-incomplete-config')).toBe(true)
    expect(report.counts.error).toBeGreaterThanOrEqual(2)
  })

  it('detects debug leftovers and local UI primitive overrides', () => {
    const dir = makeCleanProject({
      'components/Button.vue': '<template><button><slot /></button></template>\n',
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
debugger
console.log('debug')
api.recordPageData({ ok: true })
</script>
<template><a href="/dev/">Dev</a></template>
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {}, only: ['health'] })
    const ids = new Set(report.findings.map(f => f.id))
    expect(ids.has('debug-leftovers')).toBe(true)
    expect(ids.has('ejected-builtin-override')).toBe(true)
  })
})

describe('smile check — config ignores, CLI, and dev handler', () => {
  it('silences checks configured in nuxt.config.ts under smile.check.ignore with reasons', () => {
    const dir = makeCleanProject({
      'nuxt.config.ts': `export default defineNuxtConfig({
  modules: ['@nyuccl/smile-nuxt'],
  smile: {
    check: {
      ignore: {
        'unseeded-math-random': 'non-critical visual jitter only',
      },
    },
  },
})
`,
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
const jitter = Math.random()
api.recordPageData({ jitter })
</script>
<template><div /></template>
`,
    })
    const report = runChecks({ projectDir: dir, runtimeDir, skipGit: true, processEnv: {} })
    expect(report.counts.total).toBe(0)
    expect(report.counts.ignored).toBe(1)
    expect(report.ignored[0]).toMatchObject({
      id: 'unseeded-math-random',
      reason: 'non-critical visual jitter only',
    })
  })

  it('CLI supports default, --strict, --json, --only, --list, and --explain', () => {
    const dir = makeCleanProject({
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
const x = Math.random()
api.recordPageData({ x })
</script>
<template><div /></template>
`,
    })

    // Default exits 0 on warnings
    const out1 = []
    const code1 = runCli(['check', '--json'], { cwd: dir, runtimeDir, skipGit: true, processEnv: {}, stdout: m => out1.push(m), stderr: () => {} })
    expect(code1).toBe(0)
    const parsed = JSON.parse(out1.join('\n'))
    expect(parsed.counts.warn).toBe(1)
    expect(parsed.findings[0].id).toBe('unseeded-math-random')

    // --strict exits 1 on warnings
    const codeStrict = runCli(['check', '--strict'], { cwd: dir, runtimeDir, skipGit: true, processEnv: {}, stdout: () => {}, stderr: () => {} })
    expect(codeStrict).toBe(1)

    // --only content skips randomization warning -> exits 0 even with --strict
    const codeOnly = runCli(['check', '--only', 'content', '--strict'], { cwd: dir, runtimeDir, skipGit: true, processEnv: {}, stdout: () => {}, stderr: () => {} })
    expect(codeOnly).toBe(0)

    // --explain prints details
    const explainOut = []
    const codeExplain = runCli(['check', '--explain', 'unlayered-vendor-css'], { cwd: dir, runtimeDir, stdout: m => explainOut.push(m), stderr: () => {} })
    expect(codeExplain).toBe(0)
    expect(explainOut.join('\n')).toContain('layer(vendor)')
    expect(formatCheckExplain('consent-placeholder')).toContain('consent-placeholder')

    // --list prints catalog
    expect(formatCheckList()).toContain('consent-placeholder')
    expect(formatCheckReport({ ...parsed, areas: [], findings: [], counts: { error: 0, warn: 0, info: 0, ignored: 0, total: 0 } })).toContain('No issues found')
  })

  it('dev server handler enforces GET and localhost host gating', () => {
    const dir = makeCleanProject()
    const opts = () => ({ projectDir: dir, envDir: dir, runtimeDir, ignore: {} })

    const ok = handleDevChecks({ method: 'GET', host: 'localhost:3000' }, opts)
    expect(ok.status).toBe(200)
    expect(ok.body.counts.total).toBe(0)

    const methodNotAllowed = handleDevChecks({ method: 'POST', host: 'localhost:3000' }, opts)
    expect(methodNotAllowed.status).toBe(405)

    const forbidden = handleDevChecks({ method: 'GET', host: 'evil.example' }, opts)
    expect(forbidden.status).toBe(403)
  })

  it('runtime stylesheet check flags unlayered vendor sheets and skips layered / SMILE sheets', () => {
    class FakeLayerBlockRule {}
    const fakeDoc = {
      styleSheets: [
        {
          href: 'http://localhost:3000/node_modules/somelib/dist/style.css',
          ownerNode: null,
          cssRules: [{ selectorText: '.btn' }, { selectorText: 'button' }],
        },
        {
          href: 'http://localhost:3000/node_modules/layered-lib/style.css',
          ownerNode: null,
          cssRules: [Object.assign(new FakeLayerBlockRule(), { constructor: { name: 'CSSLayerBlockRule' } })],
        },
        {
          href: 'http://localhost:3000/src/runtime/css/main.css',
          ownerNode: null,
          cssRules: [{ selectorText: 'button' }],
        },
      ],
    }

    const findings = runRuntimeStyleChecks(fakeDoc)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({
      id: 'runtime-unlayered-stylesheet',
      file: 'somelib/dist/style.css',
      runtime: true,
    })
  })
})

function makeCleanProjectDesignWithLogo(logoFn) {
  return `import { markRaw } from 'vue'
import InformedConsentText from './components/InformedConsentText.vue'
import DebriefText from './components/DebriefText.vue'
import MemoryTaskView from './components/MemoryTaskView.vue'

export default function createTimeline(api) {
  const timeline = new Timeline(api)
  api.setRuntimeConfig('labURL', 'https://cognition.nyu.edu')
  api.setRuntimeConfig('brandLogoFn', '${logoFn}')
  timeline.pushSeqView({ path: '/welcome/:service?', name: 'welcome_anonymous', component: 'AdvertisementView', meta: { requiresConsent: false } })
  timeline.pushSeqView({ name: 'consent', component: 'InformedConsentView', props: { informedConsentText: markRaw(InformedConsentText) }, meta: { requiresConsent: false, setConsented: true } })
  timeline.pushSeqView({ name: 'memory', component: markRaw(MemoryTaskView) })
  timeline.pushSeqView({ name: 'debrief', component: 'DebriefView', props: { debriefText: markRaw(DebriefText) } })
  timeline.pushSeqView({ name: 'thanks', component: 'ThanksView', meta: { requiresDone: true } })
  timeline.registerView({ name: 'withdraw', component: 'WithdrawView', meta: { requiresWithdraw: true } })
  timeline.build()
  return timeline
}
`
}
