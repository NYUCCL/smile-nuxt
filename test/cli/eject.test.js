// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it, expect, afterEach } from 'vitest'
import {
  discoverEjectableComponents,
  ejectComponents,
  findImportSpecifiers,
  resolveRelativeImport,
  rewriteImportsInFile,
  suggestComponentNames,
} from '../../src/runtime/cli/eject.js'
import { formatComponentList, parseEjectArgs, runCli } from '../../src/runtime/cli/index.js'

const REPO_ROOT = resolve(import.meta.dirname, '../..')
const RUNTIME_DIR = resolve(REPO_ROOT, 'src/runtime')
const BIN_PATH = resolve(REPO_ROOT, 'bin/smile.mjs')

const tempDirs = []
function makeTempProject() {
  const dir = mkdtempSync(join(tmpdir(), 'smile-eject-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('findImportSpecifiers and rewriteImportsInFile', () => {
  it('handles single-line, multi-line, side-effect, re-export, and dynamic imports while ignoring comments and strings', () => {
    const code = [
      `// import fake from './ignored-line-comment'`,
      `/* import fake2 from './ignored-block-comment' */`,
      `import useAPI from '../../composables/useAPI'`,
      `import {`,
      `  sidebarMenuButtonVariants,`,
      `} from '.'`,
      `import './side-effect.css'`,
      `export { helper } from './utils'`,
      `export * from '../shared/all'`,
      `const lazy = () => import('./LazyView.vue')`,
      `const text = "import nope from './not-an-import'"`,
      `const tpl = \`import nope2 from './also-not'\``,
      `obj.import('./method-call')`,
    ].join('\n')

    const found = findImportSpecifiers(code).map(s => s.value)
    expect(found).toEqual([
      '../../composables/useAPI',
      '.',
      './side-effect.css',
      './utils',
      '../shared/all',
      './LazyView.vue',
    ])
  })

  it('only rewrites inside <script> blocks for .vue files and leaves <template> untouched', () => {
    const vue = [
      `<script setup>`,
      `import useViewAPI from '../../composables/useViewAPI'`,
      `</script>`,
      `<template>`,
      `  <pre>import demo from '../../composables/useViewAPI'</pre>`,
      `</template>`,
    ].join('\n')

    const rewritten = rewriteImportsInFile(vue, '/a/b/Foo.vue', spec =>
      spec.startsWith('..') ? '#smile-runtime/composables/useViewAPI.js' : null,
    )
    expect(rewritten).toContain(`import useViewAPI from '#smile-runtime/composables/useViewAPI.js'`)
    expect(rewritten).toContain(`<pre>import demo from '../../composables/useViewAPI'</pre>`)
  })
})

describe('discoverEjectableComponents', () => {
  it('discovers builtins, layouts, forms, and ui dynamically', () => {
    const projectDir = makeTempProject()
    const catalog = discoverEjectableComponents({ projectDir, runtimeDir: RUNTIME_DIR })

    expect(catalog.get('DemographicSurveyView')?.category).toBe('builtins')
    expect(catalog.get('DemographicSurveyView')?.isPrimitive).toBe(false)
    expect(catalog.get('TwoCol')?.category).toBe('layouts')
    expect(catalog.get('TwoCol')?.isPrimitive).toBe(true)
    expect(catalog.get('MonthYearDayPicker')?.category).toBe('forms')
    expect(catalog.get('Button')?.category).toBe('ui')
    expect(catalog.get('Button')?.isPrimitive).toBe(true)
  })

  it('automatically picks up newly added built-in files without any code or list changes', () => {
    const fakeRuntime = makeTempProject()
    const projectDir = makeTempProject()
    const builtinsDir = join(fakeRuntime, 'components/builtins')
    const utilsDir = join(fakeRuntime, 'utils')
    mkdirSync(builtinsDir, { recursive: true })
    mkdirSync(utilsDir, { recursive: true })
    writeFileSync(join(utilsDir, 'brandNewHelper.js'), 'export const x = 1\n')
    writeFileSync(
      join(builtinsDir, 'BrandNewBuiltinView.vue'),
      `<script setup>\nimport { x } from '../../utils/brandNewHelper'\n</script>\n<template><div>{{ x }}</div></template>\n`,
    )

    const catalog = discoverEjectableComponents({ projectDir, runtimeDir: fakeRuntime, moduleVersion: '1.2.3' })
    expect(catalog.has('BrandNewBuiltinView')).toBe(true)

    const { files } = ejectComponents(['BrandNewBuiltinView'], { projectDir, runtimeDir: fakeRuntime, moduleVersion: '1.2.3' })
    expect(files).toHaveLength(1)
    expect(files[0].content).toContain(`<!-- Ejected from @nyuccl/smile-nuxt@1.2.3 (components/builtins/BrandNewBuiltinView.vue) -->`)
    expect(files[0].content).toContain(`import { x } from '#smile-runtime/utils/brandNewHelper.js'`)
  })

  it('discovers and ejects third-party library components from .nuxt/smile-component-sources.json', () => {
    const projectDir = makeTempProject()
    const libDir = join(projectDir, 'node_modules/@some-lab/smile-lib-demo/dist/runtime')
    mkdirSync(join(libDir, 'views'), { recursive: true })
    mkdirSync(join(libDir, 'helpers'), { recursive: true })
    writeFileSync(
      join(projectDir, 'node_modules/@some-lab/smile-lib-demo/package.json'),
      JSON.stringify({ name: '@some-lab/smile-lib-demo', version: '0.4.0' }),
    )
    writeFileSync(join(libDir, 'helpers/math.js'), 'export const add = (a, b) => a + b\n')
    writeFileSync(
      join(libDir, 'views/DemoTaskView.vue'),
      `<script setup>\nimport { add } from '../helpers/math'\n</script>\n<template><div>{{ add(1, 2) }}</div></template>\n`,
    )
    mkdirSync(join(projectDir, '.nuxt'), { recursive: true })
    writeFileSync(
      join(projectDir, '.nuxt/smile-component-sources.json'),
      JSON.stringify({
        DemoTaskView: {
          origin: 'library',
          packageName: '@some-lab/smile-lib-demo',
          fileName: 'DemoTaskView.vue',
          displayPath: 'node_modules/@some-lab/smile-lib-demo/dist/runtime/views/DemoTaskView.vue',
        },
      }),
    )

    const catalog = discoverEjectableComponents({ projectDir, runtimeDir: RUNTIME_DIR })
    expect(catalog.get('DemoTaskView')?.category).toBe('library')
    expect(catalog.get('DemoTaskView')?.packageName).toBe('@some-lab/smile-lib-demo')

    const { files } = ejectComponents(['DemoTaskView'], { projectDir, runtimeDir: RUNTIME_DIR })
    expect(files[0].relativeDest).toBe('components/DemoTaskView.vue')
    expect(files[0].content).toContain(`<!-- Ejected from @some-lab/smile-lib-demo@0.4.0`)
    expect(files[0].content).toContain(`import { add } from '@some-lab/smile-lib-demo/dist/runtime/helpers/math.js'`)
  })
})

describe('ejectComponents', () => {
  it('ejects a single built-in view and rewrites relative imports to #smile-runtime/', () => {
    const projectDir = makeTempProject()
    const { files, warnings } = ejectComponents(['DemographicSurveyView'], { projectDir, runtimeDir: RUNTIME_DIR })

    expect(warnings).toEqual([])
    expect(files).toHaveLength(1)
    expect(files[0].relativeDest).toBe('components/DemographicSurveyView.vue')
    expect(existsSync(files[0].destFile)).toBe(true)

    const written = readFileSync(files[0].destFile, 'utf-8')
    expect(written).toMatch(/^<!-- Ejected from @nyuccl\/smile-nuxt@.+ \(components\/builtins\/DemographicSurveyView\.vue\) -->/)
    expect(written).toContain(`from '#smile-runtime/lib/utils.js'`)
    expect(written).toContain(`from '#smile-runtime/composables/useViewAPI.js'`)
    expect(written).toContain(`from '#smile-runtime/shared/survey-schemas.js'`)
    expect(written).toContain(`from 'lucide-vue-next'`)
  })

  it('supports --with-deps for sibling .vue components and sibling .js helpers without collisions', () => {
    const projectDir = makeTempProject()

    // StatusBar -> ./SyncIndicator.vue
    const statusRes = ejectComponents(['StatusBar'], { projectDir, runtimeDir: RUNTIME_DIR, withDeps: true })
    expect(statusRes.files.map(f => f.relativeDest)).toEqual([
      'components/StatusBar.vue',
      'components/SyncIndicator.vue',
    ])
    expect(readFileSync(join(projectDir, 'components/StatusBar.vue'), 'utf-8')).toContain(`from './SyncIndicator.vue'`)
    expect(readFileSync(join(projectDir, 'components/SyncIndicator.vue'), 'utf-8')).toContain(`from '#smile-runtime/stores/smilestore.js'`)

    // TwoCol -> ./layoutUtils.js
    const twoColRes = ejectComponents(['TwoCol'], { projectDir, runtimeDir: RUNTIME_DIR, withDeps: true })
    expect(twoColRes.files.map(f => f.relativeDest)).toEqual([
      'components/TwoCol.vue',
      'components/layoutUtils.js',
    ])
    expect(twoColRes.warnings).toHaveLength(1)
    expect(readFileSync(join(projectDir, 'components/TwoCol.vue'), 'utf-8')).toContain(`from './layoutUtils.js'`)

    // Button -> ./index.js renamed to button-index.js so it cannot collide with Badge's index.js
    const buttonRes = ejectComponents(['Button'], { projectDir, runtimeDir: RUNTIME_DIR, withDeps: true })
    expect(buttonRes.files.map(f => f.relativeDest)).toEqual([
      'components/Button.vue',
      'components/button-index.js',
    ])
    expect(readFileSync(join(projectDir, 'components/Button.vue'), 'utf-8')).toContain(`from './button-index.js'`)
  })

  it('refuses to overwrite existing files unless --force is passed, and supports --dry-run', () => {
    const projectDir = makeTempProject()

    const dry = ejectComponents(['DebriefView'], { projectDir, runtimeDir: RUNTIME_DIR, dryRun: true })
    expect(dry.files).toHaveLength(1)
    expect(existsSync(join(projectDir, 'components/DebriefView.vue'))).toBe(false)

    ejectComponents(['DebriefView'], { projectDir, runtimeDir: RUNTIME_DIR })
    expect(() => ejectComponents(['DebriefView'], { projectDir, runtimeDir: RUNTIME_DIR }))
      .toThrow(/Refusing to overwrite existing file\(s\): components\/DebriefView\.vue/)

    const forced = ejectComponents(['DebriefView'], { projectDir, runtimeDir: RUNTIME_DIR, force: true })
    expect(forced.files).toHaveLength(1)
  })

  it('suggests close matches for misspelled component names', () => {
    const projectDir = makeTempProject()
    expect(() => ejectComponents(['demographicsurveyview'], { projectDir, runtimeDir: RUNTIME_DIR }))
      .toThrow(/Did you mean: DemographicSurveyView\?/)
    expect(suggestComponentNames('Survey', ['DemographicSurveyView', 'DeviceSurveyView', 'Button']))
      .toEqual(['DemographicSurveyView', 'DeviceSurveyView'])
  })

  it('cleanly rewrites EVERY built-in, layout, form, and UI component with zero leftover relative imports', () => {
    const projectDir = makeTempProject()
    const catalog = discoverEjectableComponents({ projectDir, runtimeDir: RUNTIME_DIR })
    expect(catalog.size).toBeGreaterThan(150)

    for (const name of catalog.keys()) {
      const { files: [file] } = ejectComponents([name], {
        projectDir,
        runtimeDir: RUNTIME_DIR,
        dryRun: true,
      })
      const leftoverRelative = []
      rewriteImportsInFile(file.content, file.destFile, (spec) => {
        if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
          leftoverRelative.push(spec)
        }
        else if (spec.startsWith('#smile-runtime/')) {
          const target = join(RUNTIME_DIR, spec.slice('#smile-runtime/'.length))
          expect(existsSync(target), `Missing target ${spec} referenced by ${file.name}`).toBe(true)
        }
        return null
      })
      expect(leftoverRelative, `${file.name} left relative imports: ${leftoverRelative.join(', ')}`).toEqual([])
    }
  })
})

describe('CLI argument parsing, formatting, and bin/smile.mjs execution', () => {
  it('parses flags and errors on unknown flags or missing --dest values', () => {
    expect(parseEjectArgs(['ThanksView', '--with-deps', '--force', '--dry-run', '--json', '--dest', 'custom']))
      .toEqual({
        names: ['ThanksView'],
        list: false,
        withDeps: true,
        force: true,
        dryRun: true,
        json: true,
        help: false,
        destDir: 'custom',
      })
    expect(parseEjectArgs(['--dest=my-components']).destDir).toBe('my-components')
    expect(() => parseEjectArgs(['--dest'])).toThrow(/requires a directory/)
    expect(() => parseEjectArgs(['--dest='])).toThrow(/requires a directory/)
    expect(() => parseEjectArgs(['--bogus'])).toThrow(/Unknown option/)
  })

  it('runs list, help, unknown command, json output, and eject via runCli()', () => {
    const projectDir = makeTempProject()
    const out = []
    const err = []
    const io = { cwd: projectDir, runtimeDir: RUNTIME_DIR, stdout: m => out.push(m), stderr: m => err.push(m) }

    expect(runCli(['--help'], io)).toBe(0)
    expect(out.join('\n')).toContain('smile eject')

    out.length = 0
    expect(runCli(['eject', '--help'], io)).toBe(0)
    expect(out.join('\n')).toContain('--json')

    expect(runCli(['unknown'], io)).toBe(1)
    expect(err.join('\n')).toContain('Unknown command')

    // Missing component name with --json returns structured error
    err.length = 0
    expect(runCli(['eject', '--json'], io)).toBe(1)
    expect(JSON.parse(err[0]).error).toContain('Specify at least one component name')

    // --list --json returns structured component catalog
    out.length = 0
    expect(runCli(['eject', '--list', '--json'], io)).toBe(0)
    const listed = JSON.parse(out[0])
    expect(listed.components.some(c => c.name === 'DemographicSurveyView' && c.category === 'builtins')).toBe(true)

    // Eject with --json + .vue suffix + deduplication
    out.length = 0
    expect(runCli(['eject', 'ThanksView.vue', 'ThanksView', '--json'], io)).toBe(0)
    const ejectedJson = JSON.parse(out[0])
    expect(ejectedJson.dryRun).toBe(false)
    expect(ejectedJson.files).toHaveLength(1)
    expect(ejectedJson.files[0].relativeDest).toBe('components/ThanksView.vue')

    // --dry-run and primitive warning in text mode
    out.length = 0
    err.length = 0
    expect(runCli(['eject', 'TwoCol', '--with-deps', '--dry-run'], io)).toBe(0)
    expect(out.join('\n')).toContain('[dry-run] Would eject components/TwoCol.vue')
    expect(out.join('\n')).toContain('(dependency)')
    expect(err.join('\n')).toContain('<TwoCol>')

    // --list now marks ThanksView as [ejected]
    out.length = 0
    expect(runCli(['eject', '--list'], io)).toBe(0)
    expect(out.join('\n')).toContain('ThanksView  [ejected]')
    expect(formatComponentList(discoverEjectableComponents({ projectDir, runtimeDir: RUNTIME_DIR }))).toContain('builtins (')
  })

  it('executes the real bin/smile.mjs binary in a child process', () => {
    const projectDir = makeTempProject()
    const stdout = execFileSync(process.execPath, [BIN_PATH, 'eject', 'ThanksView'], {
      cwd: projectDir,
      encoding: 'utf-8',
    })
    expect(stdout).toContain('Ejected components/ThanksView.vue')
    const written = readFileSync(join(projectDir, 'components/ThanksView.vue'), 'utf-8')
    expect(written).toContain(`from '#smile-runtime/composables/useAPI.js'`)
    expect(written).toContain(`from '#smile-runtime/utils/clipboard.js'`)
  })

  it('resolveRelativeImport returns null when target does not exist', () => {
    expect(resolveRelativeImport(join(RUNTIME_DIR, 'components/builtins/ThanksView.vue'), './does-not-exist')).toBeNull()
  })

  it('handles empty component list, unknown name without suggestion, primitive warning, and --dest= syntax', () => {
    const projectDir = makeTempProject()
    expect(() => ejectComponents([], { projectDir, runtimeDir: RUNTIME_DIR })).toThrow()
    expect(() => ejectComponents(['ZzzzzzzQqqqq'], { projectDir, runtimeDir: RUNTIME_DIR })).toThrow(/Unknown component/)
    expect(suggestComponentNames('ZzzzzzzQqqqq', ['Button'])).toEqual([])
    expect(suggestComponentNames('button', ['Button'])).toEqual(['Button'])
    expect(suggestComponentNames('Butt', ['Button'])).toEqual(['Button'])

    const res = ejectComponents(['Button'], { projectDir, runtimeDir: RUNTIME_DIR })
    expect(res.warnings.length).toBeGreaterThan(0)
    expect(parseEjectArgs(['Button', '--dest=custom-dir', '-f', '-l']).destDir).toBe('custom-dir')
    expect(() => parseEjectArgs(['--dest='])).toThrow(/--dest/)
    expect(() => parseEjectArgs(['--dest', '--force'])).toThrow(/--dest/)

    const out = []
    const err = []
    expect(runCli(['eject', '--help'], { cwd: projectDir, runtimeDir: RUNTIME_DIR, stdout: m => out.push(m), stderr: m => err.push(m) })).toBe(0)
    expect(runCli(['eject', 'Button', '--force'], { cwd: projectDir, runtimeDir: RUNTIME_DIR, stdout: m => out.push(m), stderr: m => err.push(m) })).toBe(0)
    expect(err.length).toBeGreaterThan(0)
    expect(runCli(['eject', '--bad-flag', '--json'], { cwd: projectDir, runtimeDir: RUNTIME_DIR, stdout: m => out.push(m), stderr: m => err.push(m) })).toBe(1)
  })
})
