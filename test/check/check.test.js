import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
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
  parseEnv,
  readCheckIgnoresFromNuxtConfig,
  registerCheck,
  runChecks,
} from '../../src/runtime/check/index.js'
import { contrast, toOklab } from '../../src/runtime/check/color.js'
import { runCli } from '../../src/runtime/cli/index.js'
import { createDevChecksHandler, handleDevChecks } from '../../src/check-handler.ts'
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

    // Handles null doc, cross-origin cssRules throw, data-vite-dev-id, and >3 selectors
    expect(runRuntimeStyleChecks(null)).toEqual([])
    const crossOriginAndVite = runRuntimeStyleChecks({
      styleSheets: [
        {
          href: 'https://cdn.example.com/lib.css',
          ownerNode: null,
          get cssRules() { throw new Error('SecurityError') },
        },
        {
          href: '',
          ownerNode: { getAttribute: () => '/app/node_modules/ui-kit/dist/index.css?v=1' },
          cssRules: [
            { selectorText: '.btn' },
            { selectorText: 'button' },
            { selectorText: 'input' },
            { selectorText: '.card' },
          ],
        },
      ],
    })
    expect(crossOriginAndVite).toHaveLength(1)
    expect(crossOriginAndVite[0].file).toBe('ui-kit/dist/index.css')
  })

  it('covers color parsing, env parsing, registry validation, formatters, git checks, and CLI edge cases', () => {
    // color.js formats & error guards
    const tokens = {
      bg: '#fff',
      fg: 'rgb(10, 20, 30)',
      lchPct: 'oklch(20% 0.05 180)',
      mixed: 'color-mix(in oklab, var(--fg) 50%, var(--bg))',
      loopA: 'var(--loopB)',
      loopB: 'var(--loopA)',
    }
    expect(contrast(tokens, 'fg', 'bg')).toBeGreaterThan(10)
    expect(toOklab(tokens, 'var(--lchPct)')).toHaveLength(3)
    expect(toOklab(tokens, 'var(--mixed)')).toHaveLength(3)
    expect(() => toOklab(tokens, 'var(--loopA)')).toThrow(/loop/)
    expect(() => toOklab(tokens, 'var(--missing)')).toThrow(/undefined token/)
    expect(() => toOklab(tokens, 'color-mix(in oklab, #000, #fff)')).toThrow(/can't read color-mix/)
    expect(() => toOklab(tokens, 'hsl(0 0% 0%)')).toThrow(/can't read color/)

    // env.js parseEnv formats (export, colon, quotes, multiline, escapes, comments)
    const parsedEnv = parseEnv([
      'export FOO = "hello\\nworld"',
      'BAR: \'single\'',
      'BAZ = `line1\nline2`',
      'PLAIN = value # inline comment',
      '# full comment',
    ].join('\n'))
    expect(parsedEnv).toEqual({
      FOO: 'hello\nworld',
      BAR: 'single',
      BAZ: 'line1\nline2',
      PLAIN: 'value',
    })

    // readCheckIgnoresFromNuxtConfig edge cases (boolean true, comments, missing blocks)
    const cfgDir = makeProject({
      'nuxt.config.mjs': `export default {
  /* block comment */
  smile: {
    // line comment
    check: {
      ignore: {
        'template-logo': true,
        'placeholder-config': 'it\\'s intentional',
      },
    },
  },
}`,
    })
    expect(readCheckIgnoresFromNuxtConfig(cfgDir)).toEqual({
      'template-logo': 'ignored in nuxt.config',
      'placeholder-config': 'it\'s intentional',
    })
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default {}' }))).toEqual({})

    // registry.js validation errors
    expect(() => registerCheck({ id: '', area: 'content', severity: 'warn', run: () => [] })).toThrow()
    expect(() => registerCheck({ id: 'bad-area', area: 'nope', severity: 'warn', run: () => [] })).toThrow(/unknown area/)
    expect(() => registerCheck({ id: 'bad-sev', area: 'content', severity: 'fatal', run: () => [] })).toThrow(/invalid severity/)
    expect(() => registerCheck({ id: 'bad-run', area: 'content', severity: 'warn', run: null })).toThrow(TypeError)

    // runner.js formatters & unknown area / explain errors
    expect(() => runChecks({ projectDir: cfgDir, runtimeDir, only: ['not-an-area'], skipGit: true })).toThrow(/Unknown check area/)
    expect(() => formatCheckExplain('does-not-exist')).toThrow(/Unknown check/)

    const bigReport = {
      checksRun: 26,
      counts: { error: 1, warn: 5, info: 1, ignored: 1, total: 7 },
      areas: [{
        id: 'content',
        label: 'Consent & content',
        findings: [
          { id: 'c1', severity: 'error', file: 'a.vue', line: 2, message: 'err', fix: 'fix it' },
          { id: 'c2', severity: 'warn', file: 'b.vue', message: 'w1', fix: '' },
          { id: 'c3', severity: 'warn', message: 'w2', fix: '' },
          { id: 'c4', severity: 'warn', message: 'w3', fix: '' },
          { id: 'c5', severity: 'warn', message: 'w4', fix: '' },
          { id: 'c6', severity: 'info', message: 'i1', fix: '' },
        ],
      }],
      findings: [
        { id: 'c1', severity: 'error' },
        { id: 'c2', severity: 'warn' },
        { id: 'c3', severity: 'warn' },
        { id: 'c4', severity: 'warn' },
        { id: 'c5', severity: 'warn' },
        { id: 'c6', severity: 'info' },
      ],
      ignored: [{}],
    }
    expect(formatCheckReport(bigReport)).toContain('1 error, 5 warnings, 1 info, 1 ignored')
    expect(formatBuildSummary(bigReport)).toContain('+1 more')
    expect(formatBuildSummary({ counts: { error: 0, warn: 0, info: 1, ignored: 2 }, findings: [] })).toBe('Project checks: passed (1 info, 2 ignored).')

    // Additional check branches: design.js recruitment, missing design.js, Turso token/placeholders, dark contrast, TODO in consent, large video, smile-lib-*
    const edgeDir = makeCleanProject({
      '.env': [
        'VITE_LAB_URL = https://cognition.nyu.edu',
        'VITE_BRAND_LOGO_FN = missing-logo.png',
        'TURSO_DATABASE_URL = libsql://your-db-name.turso.io',
        'TURSO_AUTH_TOKEN = your-turso-auth-token',
        'SMILE_PRESENTATION_ACCESS = open',
      ].join('\n'),
      'public/clip.mp4': Buffer.alloc(5 * 1024 * 1024 + 10, 0),
      'public/hero.png': Buffer.alloc(300 * 1024, 1),
      'components/InformedConsentText.vue': '<template><p>Contact TODO@example.com</p></template>\n',
      'assets/css/app.css': '@layer vendor;\n.dark { --background: #111111; --foreground: #222222; --unknown: hsl(0 0% 50%); }\n',
      'node_modules/smile-lib-demo/dist/runtime/components/DemoTrial.vue': '<template><div /></template>\n',
      'node_modules/@acme/smile-lib-extra/src/runtime/components/ExtraTrial.vue': '<template><div /></template>\n',
      'design.js': `import { markRaw } from 'vue'
import InformedConsentText from './components/InformedConsentText.vue'
import DebriefText from './components/DebriefText.vue'
import MemoryTaskView from './components/MemoryTaskView.vue'
export default function createTimeline(api) {
  const timeline = new Timeline(api)
  api.setRuntimeConfig('allowRepeats', true)
  api.setRuntimeConfig('anonymousMode', true)
  const completionCode = 'YOUR_CODE'
  timeline.pushSeqView({ name: 'consent', component: 'InformedConsentView', props: { informedConsentText: markRaw(InformedConsentText) }, meta: { setConsented: true } })
  timeline.pushSeqView({ name: 'demo', component: 'DemoTrial', preload: ['missing.png', '*.png'] })
  timeline.pushSeqView({ name: 'extra', component: 'ExtraTrial' })
  timeline.pushSeqView({ name: 'task', component: markRaw(MemoryTaskView) })
  timeline.pushSeqView({ name: 'debrief', component: 'DebriefView', props: { debriefText: markRaw(DebriefText) } })
  timeline.pushSeqView({ name: 'thanks', component: 'ThanksView', meta: { requiresDone: true } })
  timeline.registerView({ name: 'withdraw', component: 'WithdrawView', meta: { requiresWithdraw: true } })
  return timeline
}
`,
    })
    const edgeReport = runChecks({ projectDir: edgeDir, runtimeDir, skipGit: true, processEnv: {} })
    const edgeIds = new Set(edgeReport.findings.map(f => f.id))
    expect(edgeIds.has('allow-repeats-enabled')).toBe(true)
    expect(edgeIds.has('anonymous-mode-enabled')).toBe(true)
    expect(edgeIds.has('recruitment-completion-url')).toBe(true)
    expect(edgeIds.has('placeholder-config')).toBe(true)
    expect(edgeIds.has('theme-contrast')).toBe(true)
    expect(edgeIds.has('missing-public-asset')).toBe(true)
    expect(edgeIds.has('large-public-asset')).toBe(true)
    expect(edgeIds.has('dev-tools-open-access')).toBe(true)
    expect(edgeIds.has('turso-incomplete-config')).toBe(true)
    // smile-lib-* components should resolve without missing-component error
    expect(edgeIds.has('timeline-missing-component')).toBe(false)

    // Missing design.js + token without URL
    const noDesignDir = makeProject({ '.env': 'TURSO_AUTH_TOKEN = tok123\n' })
    const noDesignReport = runChecks({ projectDir: noDesignDir, runtimeDir, skipGit: true, processEnv: {} })
    expect(noDesignReport.findings.some(f => f.id === 'timeline-essential-routes' && f.severity === 'error')).toBe(true)
    expect(noDesignReport.findings.some(f => f.id === 'turso-incomplete-config' && f.message.includes('TURSO_DATABASE_URL is missing'))).toBe(true)

    // Real git repo: tracked .env.local + dirty tree
    const gitDir = makeCleanProject({ '.env.local': 'TURSO_AUTH_TOKEN=secret\n' })
    execFileSync('git', ['init', '-q'], { cwd: gitDir })
    execFileSync('git', ['add', '.env.local'], { cwd: gitDir })
    const gitReport = runChecks({ projectDir: gitDir, runtimeDir, skipGit: false, processEnv: {} })
    expect(gitReport.findings.some(f => f.id === 'tracked-env-secrets' && f.file === '.env.local')).toBe(true)
    expect(gitReport.findings.some(f => f.id === 'git-uncommitted-changes')).toBe(true)

    // createDevChecksHandler portable event wrapper & 500 error branch
    const resHeaders = new Map()
    const evt = { req: { method: 'GET', headers: { get: () => 'localhost:3000' } }, res: { status: 0, headers: { set: (k, v) => resHeaders.set(k, v) } } }
    const portable = createDevChecksHandler(() => ({ projectDir: gitDir, envDir: gitDir, runtimeDir }))
    const body = portable(evt)
    expect(evt.res.status).toBe(200)
    expect(resHeaders.get('cache-control')).toBe('no-store')
    expect(body.checksRun).toBeGreaterThan(0)

    const errRes = handleDevChecks({ method: 'GET', host: 'localhost:3000' }, () => {
      throw new Error('boom')
    })
    expect(errRes.status).toBe(500)

    // CLI extra flags & error handling
    const sink = () => {}
    expect(runCli(['--help'], { stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['unknown-cmd'], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', '--help'], { stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['check', '--list'], { stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['check', '--list', '--json'], { stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['check', '--only=content', '--strict'], { cwd: makeCleanProject(), runtimeDir, skipGit: true, processEnv: {}, stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['check', '--explain=consent-placeholder', '--json'], { stdout: sink, stderr: sink })).toBe(0)
    expect(runCli(['check', '--only'], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', '--only='], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', '--explain'], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', '--explain='], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', '--bogus', '--json'], { stdout: sink, stderr: sink })).toBe(1)
    expect(runCli(['check', 'extra-arg'], { stdout: sink, stderr: sink })).toBe(1)
    // Exits 1 on errors even without --strict
    expect(runCli(['check'], { cwd: noDesignDir, runtimeDir, skipGit: true, processEnv: {}, stdout: sink, stderr: sink })).toBe(1)
  })

  it('covers remaining edge branches in env, runner, assets, styles, timeline, data, recruitment, content, and runtimeChecks', () => {
    // env.js: unclosed quote, trailing text after quote, \r escape, missing check/ignore blocks, unbalanced braces
    const weirdEnv = parseEnv([
      'A = "line1\\r\\nline2"',
      'B = "unclosed',
      'C = "quoted" trailing',
      'D = \'single\' # comment after quote',
      'NO_SEP_LINE',
    ].join('\n'))
    expect(weirdEnv.A).toBe('line1\r\nline2')
    expect(weirdEnv.B).toBe('"unclosed')
    expect(weirdEnv.C).toBe('"quoted" trailing')
    expect(weirdEnv.D).toBe('single')

    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { devTools: true } }' }))).toEqual({})
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { check: {} } }' }))).toEqual({})
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { check: { ignore: { unclosed' }))).toEqual({})
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { /* multi\nline */ check: { ignore: { /* x */ "a": "b" } } } }' }))).toEqual({ a: 'b' })
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { unclosed' }))).toEqual({})
    expect(readCheckIgnoresFromNuxtConfig(makeProject({ 'nuxt.config.ts': 'export default { smile: { check: { unclosed' }))).toEqual({})

    // runner.js: formatCheckReport with ignored > 0 & 0 findings, singular warning, plural errors, and throwing check
    expect(formatCheckReport({
      checksRun: 5,
      counts: { error: 0, warn: 0, info: 0, ignored: 2, total: 0 },
      areas: [],
      findings: [],
      ignored: [{}, {}],
    })).toContain('(2 ignored)')
    expect(formatCheckReport({
      checksRun: 5,
      counts: { error: 2, warn: 1, info: 0, ignored: 0, total: 3 },
      areas: [{ id: 'content', label: 'Content', findings: [{ id: 'x', severity: 'other', message: 'm', fix: '' }] }],
      findings: [{ id: 'x', severity: 'other', message: 'm' }],
      ignored: [],
    })).toContain('2 errors, 1 warning')
    expect(formatBuildSummary({
      counts: { error: 2, warn: 1, info: 0, ignored: 0 },
      findings: [{ id: 'a', severity: 'error' }, { id: 'b', severity: 'warn' }],
    })).toContain('2 errors, 1 warning (a, b)')
    expect(formatBuildSummary({
      counts: { error: 0, warn: 0, info: 0, ignored: 1 },
      findings: [],
    })).toBe('Project checks: passed (1 ignored).')

    // Register a temporary throwing check (Error and string) to cover runner.js catch branch, then replace with no-op
    registerCheck({
      id: '_test-throws',
      area: 'health',
      severity: 'info',
      summary: 'test',
      explain: 'test',
      run() { throw new Error('intentional boom') },
    })
    const throwReport = runChecks({ projectDir: makeCleanProject(), runtimeDir, only: ['health'], skipGit: true, processEnv: {} })
    expect(throwReport.findings.some(f => f.id === '_test-throws' && f.message.includes('intentional boom'))).toBe(true)
    registerCheck({
      id: '_test-throws',
      area: 'health',
      severity: 'info',
      summary: 'test',
      explain: 'test',
      run() { throw 'string boom' },
    })
    const throwStrReport = runChecks({ projectDir: makeCleanProject(), runtimeDir, only: ['health'], skipGit: true, processEnv: {} })
    expect(throwStrReport.findings.some(f => f.id === '_test-throws' && f.message.includes('string boom'))).toBe(true)
    registerCheck({
      id: '_test-throws',
      area: 'health',
      severity: 'info',
      summary: 'test',
      explain: 'test',
      run() { return [] },
    })

    // assets, styles, timeline, data, recruitment, content edge branches
    const richDir = makeCleanProject({
      '.env': [
        'VITE_LAB_URL = https://cognition.nyu.edu',
        'VITE_BRAND_LOGO_FN = https://cdn.example.com/logo.png',
        'VITE_MAX_WRITES = 5000',
        'VITE_PROLIFIC_COMPLETION_CODE = ',
      ].join('\n'),
      'public/exact.png': Buffer.alloc(300 * 1024, 2),
      'components/InstructionsCustomView.vue': '<script setup>\nconst api = useViewAPI()\n</script>\n<template><p>Read this</p></template>\n',
      'components/UnusedHelperView.vue': '<template><div /></template>\n',
      'components/LocalGlobalView.vue': '<template><div /></template>\n',
      'components/MemoryTaskView.vue': `<script setup>
const api = useViewAPI()
const a = api.asset('/_smile/images/smile.svg')
const b = api.asset('https://cdn.example.com/x.png')
const c = api.asset('missing-dup.png')
const d = api.asset('missing-dup.png')
const e = api.asset(\`dyn/\${a}.png\`)
const f = '/exact.png'
api.recordPageData({ a, b, c, d, e, f })
</script>
<template><div /></template>
<style>
.my-task button { color: blue; }
@media (min-width: 600px) { .ok { display: block; } }
</style>
`,
      'assets/css/app.css': `/* header comment */
@import 'tailwindcss';
@import './local.css';
@import url("pkg-url/dist/style.css");
@layer vendor;
@layer base { .card { padding: 4px; } }
`,
      'design.js': `import { markRaw } from 'vue'
import InformedConsentText from './components/InformedConsentText.vue'
import DebriefText from './components/DebriefText.vue'
import MemoryTaskView from './components/MemoryTaskView.vue'
import InstructionsCustomView from './components/InstructionsCustomView.vue'
import UnusedHelperView from './components/UnusedHelperView.vue'
export default function createTimeline(api) {
  const timeline = new Timeline(api)
  api.setRuntimeConfig('brandLogoFn', 'missing-design-logo.png')
  const completionCode = 'REAL_LIVE_CODE_99'
  timeline.pushSeqView({ path: '/dup', component: 'LocalGlobalView', meta: { note: "escaped \\"quote\\"" } })
  timeline.pushSeqView({ path: '/dup', component: 'Button' })
  timeline.pushSeqView({ name: 'inst', component: markRaw(InstructionsCustomView) })
  timeline.pushSeqView({ name: 'consent', component: 'InformedConsentView', props: { informedConsentText: markRaw(InformedConsentText) }, meta: { setConsented: true } })
  timeline.pushSeqView({ name: 'mem', component: markRaw(MemoryTaskView), preload: ['exact.png', 'https://cdn.example.com/a.png'] })
  timeline.pushSeqView({ name: 'debrief', component: 'DebriefView', props: { debriefText: markRaw(DebriefText) } })
  timeline.pushSeqView({ name: 'thanks', component: 'ThanksView', meta: { requiresDone: true } })
  timeline.registerView({ name: 'withdraw', component: 'WithdrawView', meta: { requiresWithdraw: true } })
  return timeline
}
`,
    })
    copyFileSync(join(startDir, 'public/helpus.svg'), join(richDir, 'public/helpus.svg'))
    const richReport = runChecks({ projectDir: richDir, runtimeDir, skipGit: true, processEnv: {} })
    const richIds = new Set(richReport.findings.map(f => f.id))
    expect(richIds.has('template-logo')).toBe(true)
    expect(richIds.has('recruitment-completion-url')).toBe(true)
    expect(richIds.has('timeline-duplicate-routes')).toBe(true)
    expect(richIds.has('timeline-missing-component')).toBe(false)
    expect(richIds.has('unlayered-vendor-css')).toBe(true)
    expect(richIds.has('builtin-class-collision')).toBe(false)
    expect(richIds.has('unpreloaded-large-media')).toBe(false)
    expect(richIds.has('view-no-data-recording')).toBe(false)
    expect(richIds.has('legacy-sync-env')).toBe(false)

    // runtimeChecks.js: external CDN hit, inline empty sheet, google fonts skipped, empty cssRules, CSSLayerBlockRule instanceof
    const prevLayerCtor = globalThis.CSSLayerBlockRule
    class MockLayerRule {}
    globalThis.CSSLayerBlockRule = MockLayerRule
    try {
      const rt = runRuntimeStyleChecks({
        styleSheets: [
          { href: '', ownerNode: null, cssRules: [{ selectorText: 'button' }] },
          { href: 'https://fonts.googleapis.com/css2?family=Inter', ownerNode: null, cssRules: [{ selectorText: 'button' }] },
          { href: 'https://cdn.example.com/empty.css', ownerNode: null, cssRules: [] },
          { href: 'https://cdn.example.com/layered.css', ownerNode: null, cssRules: [new MockLayerRule()] },
          { href: 'https://cdn.example.com/unlayered.css', ownerNode: null, cssRules: [{ selectorText: '.hidden' }] },
        ],
      })
      expect(rt).toHaveLength(1)
      expect(rt[0].file).toBe('https://cdn.example.com/unlayered.css')
    }
    finally {
      globalThis.CSSLayerBlockRule = prevLayerCtor
    }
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
