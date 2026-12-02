// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  parseNodeModulesPath,
  classifyComponentFile,
  buildComponentSourcesManifest,
} from '../../src/component-sources'
import { readComponentSources } from '../../src/runtime/server/api/_dev/components.get'
import { startServer, type TestServer, type Browser } from './handler-helpers'
import { setFlags, resetFlags } from '../setup/flags'

vi.mock('h3', async () => (await import('./handler-helpers')).loadH3())
vi.mock('nitropack/runtime', async () => (await import('./handler-helpers')).nitroRuntime())

describe('parseNodeModulesPath', () => {
  it('parses unscoped and scoped node_modules paths', () => {
    expect(parseNodeModulesPath('/app/node_modules/smile-lib-physics/dist/PhysicsView.vue')).toEqual({
      packageName: 'smile-lib-physics',
      displayPath: 'node_modules/smile-lib-physics/dist/PhysicsView.vue',
    })
    expect(parseNodeModulesPath('/app/node_modules/@some-lab/cognition-tasks/dist/Bandit.vue')).toEqual({
      packageName: '@some-lab/cognition-tasks',
      displayPath: 'node_modules/@some-lab/cognition-tasks/dist/Bandit.vue',
    })
  })

  it('uses the rightmost node_modules segment for pnpm store realpaths', () => {
    const pnpmPath = '/app/node_modules/.pnpm/@some-lab+cognition-tasks@1.2.3/node_modules/@some-lab/cognition-tasks/dist/runtime/views/Bandit.vue'
    expect(parseNodeModulesPath(pnpmPath)).toEqual({
      packageName: '@some-lab/cognition-tasks',
      displayPath: 'node_modules/@some-lab/cognition-tasks/dist/runtime/views/Bandit.vue',
    })
  })

  it('returns null when there is no valid node_modules package segment', () => {
    expect(parseNodeModulesPath('/app/components/MyView.vue')).toBeNull()
    expect(parseNodeModulesPath('/app/node_modules/')).toBeNull()
    expect(parseNodeModulesPath('/app/node_modules/@scope')).toBeNull()
    expect(parseNodeModulesPath('/app/node_modules/@scope/')).toBeNull()
  })
})

describe('classifyComponentFile and buildComponentSourcesManifest', () => {
  const consumerOpts = {
    rootDir: '/Users/dev/my-exp',
    moduleRoot: '/Users/dev/my-exp/node_modules/@nyuccl/smile-nuxt',
    runtimeDir: '/Users/dev/my-exp/node_modules/@nyuccl/smile-nuxt/dist/runtime',
    builtinNames: new Set(['DemographicSurveyView', 'ThanksView', 'InformedConsentView']),
    realpath: (p: string) => p,
  }

  it('classifies SMILE module built-ins, project views, project overrides, and libraries', () => {
    const manifest = buildComponentSourcesManifest([
      {
        pascalName: 'DemographicSurveyView',
        filePath: '/Users/dev/my-exp/node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/DemographicSurveyView.vue',
        priority: -1,
      },
      {
        pascalName: 'InformedConsentView',
        filePath: '/Users/dev/my-exp/components/InformedConsentView.vue',
        priority: 0,
      },
      {
        pascalName: 'StroopExpView',
        filePath: '/Users/dev/my-exp/components/StroopExpView.vue',
        priority: 0,
      },
      {
        pascalName: 'BanditTask',
        filePath: '/Users/dev/my-exp/node_modules/.pnpm/@some-lab+cognition-tasks@1.0.0/node_modules/@some-lab/cognition-tasks/dist/BanditTask.vue',
        priority: -1,
      },
      {
        pascalName: 'ThanksView',
        filePath: '/Users/dev/my-exp/node_modules/smile-lib-custom/dist/ThanksView.vue',
        priority: -1,
      },
      { pascalName: '', filePath: '/Users/dev/my-exp/components/Ignored.vue' },
    ], consumerOpts)

    expect(manifest.DemographicSurveyView).toEqual({
      origin: 'module',
      packageName: '@nyuccl/smile-nuxt',
      fileName: 'DemographicSurveyView.vue',
      displayPath: 'node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/DemographicSurveyView.vue',
    })
    expect(manifest.InformedConsentView).toEqual({
      origin: 'project',
      fileName: 'InformedConsentView.vue',
      displayPath: 'components/InformedConsentView.vue',
      overridesBuiltin: true,
    })
    expect(manifest.StroopExpView).toEqual({
      origin: 'project',
      fileName: 'StroopExpView.vue',
      displayPath: 'components/StroopExpView.vue',
    })
    expect(manifest.BanditTask).toEqual({
      origin: 'library',
      packageName: '@some-lab/cognition-tasks',
      fileName: 'BanditTask.vue',
      displayPath: 'node_modules/@some-lab/cognition-tasks/dist/BanditTask.vue',
    })
    expect(manifest.ThanksView).toEqual({
      origin: 'library',
      packageName: 'smile-lib-custom',
      fileName: 'ThanksView.vue',
      displayPath: 'node_modules/smile-lib-custom/dist/ThanksView.vue',
      overridesBuiltin: true,
    })

    // No entry ever leaks the absolute host filesystem path
    for (const entry of Object.values(manifest)) {
      expect(entry.displayPath).not.toContain('/Users/dev')
      expect(entry.displayPath.startsWith('/')).toBe(false)
    }
  })

  it('keeps playground/ components as project even when playground lives inside the smile-nuxt repo', () => {
    const repoOpts = {
      rootDir: '/Users/dev/smile-nuxt/playground',
      moduleRoot: '/Users/dev/smile-nuxt',
      runtimeDir: '/Users/dev/smile-nuxt/src/runtime',
      builtinNames: new Set(['DemographicSurveyView']),
      realpath: (p: string) => p,
    }
    expect(classifyComponentFile(
      'DemographicSurveyView',
      '/Users/dev/smile-nuxt/src/runtime/components/builtins/DemographicSurveyView.vue',
      repoOpts,
    )).toEqual({
      origin: 'module',
      packageName: '@nyuccl/smile-nuxt',
      fileName: 'DemographicSurveyView.vue',
      displayPath: '@nyuccl/smile-nuxt/src/runtime/components/builtins/DemographicSurveyView.vue',
    })
    expect(classifyComponentFile(
      'StroopExpView',
      '/Users/dev/smile-nuxt/playground/components/StroopExpView.vue',
      repoOpts,
    )).toEqual({
      origin: 'project',
      fileName: 'StroopExpView.vue',
      displayPath: 'components/StroopExpView.vue',
    })
  })

  it('respects higher priority when duplicate pascalNames are passed', () => {
    const manifest = buildComponentSourcesManifest([
      {
        pascalName: 'DemographicSurveyView',
        filePath: '/Users/dev/my-exp/components/DemographicSurveyView.vue',
        priority: 0,
      },
      {
        pascalName: 'DemographicSurveyView',
        filePath: '/Users/dev/my-exp/node_modules/@nyuccl/smile-nuxt/dist/runtime/components/builtins/DemographicSurveyView.vue',
        priority: -1,
      },
    ], consumerOpts)
    expect(manifest.DemographicSurveyView?.origin).toBe('project')
    expect(manifest.DemographicSurveyView?.overridesBuiltin).toBe(true)
  })

  it('resolves pnpm symlinks through realpath and classifies @nyuccl/smile-nuxt in node_modules as module', () => {
    const entry = classifyComponentFile(
      'ThanksView',
      '/Users/dev/my-exp/node_modules/@nyuccl/smile-nuxt/extra/ThanksView.vue',
      {
        ...consumerOpts,
        realpath: p => p.replace('/node_modules/@nyuccl/smile-nuxt/', '/node_modules/.pnpm/@nyuccl+smile-nuxt@0.2.0/node_modules/@nyuccl/smile-nuxt/'),
      },
    )
    expect(entry).toEqual({
      origin: 'module',
      packageName: '@nyuccl/smile-nuxt',
      fileName: 'ThanksView.vue',
      displayPath: 'node_modules/@nyuccl/smile-nuxt/extra/ThanksView.vue',
    })
  })

  it('classifies locally linked packages outside rootDir via nearest package.json', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'smile-linked-lib-'))
    try {
      const libDir = join(tmp, 'smile-lib-physics')
      const viewsDir = join(libDir, 'src/runtime/views')
      mkdirSync(viewsDir, { recursive: true })
      writeFileSync(join(libDir, 'package.json'), JSON.stringify({ name: '@lab/smile-lib-physics' }))
      const file = join(viewsDir, 'PhysicsView.vue')
      writeFileSync(file, '<template><div /></template>')

      const entry = classifyComponentFile('PhysicsView', file, {
        ...consumerOpts,
        realpath: undefined,
      })
      expect(entry).toEqual({
        origin: 'library',
        packageName: '@lab/smile-lib-physics',
        fileName: 'PhysicsView.vue',
        displayPath: '@lab/smile-lib-physics/src/runtime/views/PhysicsView.vue',
      })
    }
    finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('returns null for empty filePath or paths outside project, node_modules, and packages', () => {
    expect(classifyComponentFile('Empty', '', consumerOpts)).toBeNull()
    expect(classifyComponentFile('Orphan', '/nonexistent-root-dir/Foo.vue', consumerOpts)).toBeNull()
  })
})

describe('readComponentSources', () => {
  afterEach(() => resetFlags())

  it('reads live JSON from devFile when import.meta.dev is true and falls back cleanly', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'smile-sources-file-'))
    try {
      const liveFile = join(tmp, 'sources.json')
      const live = { ThanksView: { origin: 'project', fileName: 'ThanksView.vue', displayPath: 'components/ThanksView.vue', overridesBuiltin: true } }
      writeFileSync(liveFile, JSON.stringify(live))

      setFlags({ dev: true })
      expect(readComponentSources(liveFile, {})).toEqual(live)

      // Invalid JSON falls back to baked manifest
      writeFileSync(liveFile, '{not-json')
      expect(readComponentSources(liveFile, { Fallback: { origin: 'module' } })).toEqual({ Fallback: { origin: 'module' } })

      // Non-dev ignores devFile and returns baked fallback
      setFlags({ dev: false })
      writeFileSync(liveFile, JSON.stringify(live))
      expect(readComponentSources(liveFile, { Baked: { origin: 'module' } })).toEqual({ Baked: { origin: 'module' } })
    }
    finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('GET /api/_dev/components auth gating', () => {
  const ENV = ['SMILE_AUTH_SECRET', 'SMILE_DEV_PASSWORD', 'SMILE_DEV_ACCESS']
  let server: TestServer
  let browser: Browser

  beforeEach(async () => {
    for (const key of ENV) vi.stubEnv(key, '')
    resetFlags()
    server = await startServer()
    browser = server.browser()
  })

  afterEach(() => {
    server.close()
    resetFlags()
    vi.restoreAllMocks()
  })

  it('returns 404 when dev access is disabled (default production)', async () => {
    const reply = await browser.get('/api/_dev/components')
    expect(reply.status).toBe(404)
  })

  it('returns 403 when dev access is password-protected and unauthenticated', async () => {
    vi.stubEnv('SMILE_DEV_ACCESS', 'password')
    vi.stubEnv('SMILE_DEV_PASSWORD', 'secret')
    const reply = await browser.get('/api/_dev/components')
    expect(reply.status).toBe(403)
  })

  it('returns 200 with no-store header once signed in as dev user', async () => {
    vi.stubEnv('SMILE_DEV_ACCESS', 'password')
    vi.stubEnv('SMILE_DEV_PASSWORD', 'secret')
    const login = await browser.post('/api/auth/login', { password: 'secret' })
    expect(login.status).toBe(200)

    const reply = await browser.get('/api/_dev/components')
    expect(reply.status).toBe(200)
    expect(reply.headers.get('cache-control')).toBe('no-store')
    expect(reply.body).toEqual({})
  })

  it('returns 200 without login in local dev mode', async () => {
    setFlags({ dev: true })
    const reply = await browser.get('/api/_dev/components')
    expect(reply.status).toBe(200)
    expect(reply.body).toEqual({})
  })
})
