import { defineNuxtModule, addDevServerHandler, addPlugin, addTemplate, updateTemplates, addImports, addRouteMiddleware, createResolver, extendPages, addComponentsDir, addServerHandler, addServerScanDir, addServerImportsDir, useLogger } from '@nuxt/kit'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
import { createDevConfigHandler, DEV_CONFIG_ROUTE, resolvedAllowedHosts } from './devconfig/handler'
import { createDevChecksHandler, DEV_CHECKS_ROUTE } from './check-handler'
import { buildComponentSourcesManifest, type ComponentSourceManifest } from './component-sources'
import { renderIconTags } from './runtime/server/dev/iconTags.js'
import { formatBuildSummary, runChecks } from './runtime/check/index.js'

// Module options TypeScript interface definition
export interface ModuleOptions {
  /**
   * Paths (relative to public/) of images to warm into the browser cache
   * when api.preloadAllImages() is called from a built-in or custom view.
   * @example ['stimuli/dog.png', 'stimuli/cat.png']
   */
  preloadImages?: string[]
  /**
   * Paths (relative to public/) of videos to warm into the browser cache
   * when api.preloadAllVideos() is called.
   */
  preloadVideos?: string[]
  /**
   * Load the files that the views in design.js list under `preload` in the
   * background, starting when the page opens, in timeline order. A view still
   * waits for its own files if they are not in memory when it is reached.
   * Set false to load a view's files only when the participant gets to it.
   * Default true.
   */
  preloadAhead?: boolean
  /**
   * Include the developer tools (/dev and its data endpoints) in a production
   * build. Off by default: participant-facing deploys ship without them. The
   * SMILE_DEV_TOOLS env var (include | exclude) overrides this, so production
   * and preview deploys can differ. `nuxt dev` always has them.
   */
  devTools?: boolean
  /**
   * Configuration for `pnpm smile:check` (#65). Silence individual checks with
   * a reason string, e.g. `{ ignore: { 'consent-placeholder': 'pilot only' } }`.
   */
  check?: {
    ignore?: Record<string, string>
  }
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@nyuccl/smile-nuxt',
    configKey: 'smile',
    compatibility: { nuxt: '>=4.0.0' },
  },
  defaults: {
    preloadImages: [],
    preloadVideos: [],
    preloadAhead: true,
    devTools: false,
    check: {
      ignore: {},
    },
  },
  // The runtime's stores are Pinia stores, so the module installs @pinia/nuxt.
  // Nuxt skips this when the project's `modules` already lists it.
  moduleDependencies: {
    '@pinia/nuxt': {},
  },
  setup(_options, _nuxt) {
    const resolver = createResolver(import.meta.url)
    const includeDevTools = resolveDevToolsBuild(_options.devTools, _nuxt.options.dev)
    const runtimeDir = fileURLToPath(new URL('./runtime', import.meta.url))
    const _require = createRequire(import.meta.url)

    // Experiments are pure client-side apps (no SEO needed, dynamic state).
    // Disable SSR for fast SPA-style navigation without server round-trips.
    _nuxt.options.ssr = false

    // Transpile runtime directory so .js files are processed
    _nuxt.options.build.transpile.push(runtimeDir)

    // Exclude noisy/large directories from file watchers. Reduces chokidar
    // descriptor count (helps avoid EMFILE on macOS) and prevents rebuild
    // loops from .data/ (migrate plugin writes experiment.db on startup).
    const watchIgnores = [
      '**/.data/**',
      '**/node_modules/**',
      '**/.nuxt/**',
      '**/.output/**',
      '**/.vercel/**',
      '**/analysis/**',
      '**/test/**',
      '**/test-results/**',
      '**/playwright-report/**',
    ]
    _nuxt.options.nitro = _nuxt.options.nitro || {}
    _nuxt.options.nitro.watchOptions = _nuxt.options.nitro.watchOptions || {}
    _nuxt.options.nitro.watchOptions.ignored = _nuxt.options.nitro.watchOptions.ignored || []
    if (Array.isArray(_nuxt.options.nitro.watchOptions.ignored)) {
      _nuxt.options.nitro.watchOptions.ignored.push(...watchIgnores)
    }
    _nuxt.options.watchers = _nuxt.options.watchers || {} as typeof _nuxt.options.watchers
    _nuxt.options.watchers.chokidar = _nuxt.options.watchers.chokidar || {}
    _nuxt.options.watchers.chokidar.ignored = _nuxt.options.watchers.chokidar.ignored || []
    if (Array.isArray(_nuxt.options.watchers.chokidar.ignored)) {
      _nuxt.options.watchers.chokidar.ignored.push(...watchIgnores)
    }

    // Serve module static assets (e.g. smile.svg) at /_smile/
    _nuxt.options.nitro.publicAssets = _nuxt.options.nitro.publicAssets || []
    _nuxt.options.nitro.publicAssets.push({
      dir: resolver.resolve('./runtime/public'),
      baseURL: '/_smile',
    })

    // Register server routes, middleware, and utilities from runtime/server/
    addServerScanDir(resolver.resolve('./runtime/server'))
    // Bake whether this build has the dev tools into the server bundle, so the
    // dev data endpoints and dev login 404 when it doesn't (#38). Also wire the
    // component-source manifest for /api/_dev/components (#50): under nuxt dev,
    // components:extend writes a live JSON file in buildDir so HMR changes take
    // effect without restarting Nitro; in builds with dev tools included, Nitro
    // bundles the manifest via the #smile-component-sources virtual module.
    const moduleRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
    const componentSourcesFile = _nuxt.options.dev
      ? join(_nuxt.options.buildDir || join(_nuxt.options.rootDir, '.nuxt'), 'smile-component-sources.json')
      : ''
    let latestComponentSources: ComponentSourceManifest = {}
    _nuxt.options.nitro.replace = {
      ..._nuxt.options.nitro.replace,
      __SMILE_DEV_TOOLS__: JSON.stringify(includeDevTools),
      ...(componentSourcesFile ? { __SMILE_COMPONENT_SOURCES_FILE__: JSON.stringify(componentSourcesFile) } : {}),
    }
    _nuxt.options.nitro.virtual = _nuxt.options.nitro.virtual || {}
    _nuxt.options.nitro.virtual['#smile-component-sources'] = () =>
      `export default ${JSON.stringify(includeDevTools ? latestComponentSources : {})}`
    addServerImportsDir(resolver.resolve('./runtime/server/utils'))

    // The dev tools' Docs mode renders the docs that ship with the module
    // (dist/docs/, from scripts/build-agent-docs.mjs). Only under `nuxt dev`:
    // a build never has this route, and a deployed Docs mode shows the website.
    // In this repo's stub mode the module runs from src/, so look in dist/ too
    // (dev:prepare writes it).
    let devDocsDir: string | undefined
    if (_nuxt.options.dev) {
      const docsDir = [resolver.resolve('./docs'), resolver.resolve('../dist/docs')]
        .find(dir => existsSync(join(dir, 'index.json')))
      if (docsDir) {
        devDocsDir = docsDir
        _nuxt.options.nitro.replace = { ..._nuxt.options.nitro.replace, __SMILE_DOCS_DIR__: JSON.stringify(docsDir) }
        addServerHandler({ route: '/__smile/docs/**', handler: resolver.resolve('./runtime/server/dev/docs') })
      }
      else {
        useLogger('smile').warn('No shipped docs found (dist/docs/index.json); the dev tools\' Docs mode will show the website. Run `pnpm docs:agents`.')
      }
    }

    // The dev tools' build settings page reads the project's env files through
    // this route. Dev server only: a dev server handler runs in the Nuxt
    // process and is never part of a build (unlike runtime/server/, which
    // every build scans). Read-only, no secrets in the reply.
    if (_nuxt.options.dev) {
      // Env files are read from Vite's envDir (the playground's is the repo root).
      const envDir = () => resolve(_nuxt.options.rootDir, _nuxt.options.vite.envDir || '.')
      // As written in nuxt.config.ts (undefined if not set), not the merged default.
      const devToolsOption = (_nuxt.options as { smile?: ModuleOptions }).smile?.devTools
      addDevServerHandler({
        route: DEV_CONFIG_ROUTE,
        handler: {
          nuxt: createDevConfigHandler(
            () => ({ rootDir: envDir(), env: process.env, devToolsOption }),
            () => resolvedAllowedHosts(_nuxt.options.vite.server?.allowedHosts),
          ),
        },
      })
      addDevServerHandler({
        route: DEV_CHECKS_ROUTE,
        handler: {
          nuxt: createDevChecksHandler(
            () => ({
              projectDir: _nuxt.options.rootDir,
              envDir: envDir(),
              runtimeDir,
              ignore: _options.check?.ignore,
            }),
            () => resolvedAllowedHosts(_nuxt.options.vite.server?.allowedHosts),
          ),
        },
      })
    }

    // Print a compact project check summary at the end of production builds (#65).
    // Never fails the build by default — use `pnpm smile:check --strict` to gate CI.
    if (!_nuxt.options.dev) {
      const checkLogger = useLogger('smile')
      _nuxt.hook('build:done', () => {
        try {
          const envDir = resolve(_nuxt.options.rootDir, _nuxt.options.vite.envDir || '.')
          const report = runChecks({
            projectDir: _nuxt.options.rootDir,
            envDir,
            runtimeDir,
            ignore: _options.check?.ignore,
            skipGit: true,
          })
          const summary = formatBuildSummary(report)
          if (report.counts.error > 0 || report.counts.warn > 0) {
            checkLogger.warn(summary)
          }
          else {
            checkLogger.info(summary)
          }
        }
        catch { /* never fail a build because of static checks */ }
      })
    }

    // Server-only secrets (dev password, Turso credentials, the participant
    // auth secret) are deliberately NOT put in runtimeConfig. runtimeConfig is
    // baked at *build* time, but on serverless hosts (e.g. Vercel) these env
    // vars are only reliably present at *request* time — a build-time read sees
    // empty strings, silently disabling the dev-route password and weakening
    // the auth secret. They are read directly from process.env at runtime
    // instead; see runtime/server/utils/db.ts and runtime/server/utils/dev-auth.ts.
    _nuxt.options.runtimeConfig = _nuxt.options.runtimeConfig || {}

    // Public experiment identity is safe to bake at build time: it is derived
    // from the build's git context (VITE_* vars) and is exposed to the client.
    _nuxt.options.runtimeConfig.public = _nuxt.options.runtimeConfig.public || {}
    // Merged into whatever the project set under runtimeConfig.public.smile:
    // the project's other keys are kept, and the module's values win for the
    // keys below. (Typed loosely: the declared type of public.smile is
    // generated from this object by `nuxt prepare`.)
    const publicConfig = _nuxt.options.runtimeConfig.public as Record<string, unknown>
    publicConfig.smile = {
      ...(publicConfig.smile as Record<string, unknown> | undefined),
      codeName: process.env.VITE_CODE_NAME || 'unnamed-experiment',
      owner: process.env.VITE_GIT_OWNER || 'local',
      repo: process.env.VITE_GIT_REPO_NAME || 'experiment',
      branch: process.env.VITE_GIT_BRANCH_NAME || 'main',
      preloadImages: _options.preloadImages || [],
      preloadVideos: _options.preloadVideos || [],
      preloadAhead: _options.preloadAhead !== false,
    }

    // The project's public files, for patterns in a preload list
    // ('stimuli/*.png'). Imported on first use (composables/usePreload.js), so
    // it is its own chunk. Rewritten when a public file is added or removed
    // while `nuxt dev` runs.
    const publicDir = resolve(_nuxt.options.rootDir, _nuxt.options.dir?.public || 'public')
    addTemplate({
      filename: 'smile-public-files.mjs',
      getContents: () => `export default ${JSON.stringify(listPublicFiles(publicDir))}\n`,
    })
    if (_nuxt.options.dev) {
      _nuxt.hook('builder:watch', (event, path) => {
        if (event === 'change') return
        if (!resolve(_nuxt.options.rootDir, path).startsWith(publicDir)) return
        updateTemplates({ filter: template => template.filename === 'smile-public-files.mjs' })
      })
    }

    // Live UI/layout example components for Docs mode (dev server only).
    // Auto-discovers every .vue file in dist/docs/examples/ and writes it into
    // .nuxt/smile-docs-examples/ with <i-*> icon tags expanded from icons.json,
    // so adding a new example to docs/examples/ requires no manual registry.
    let devDocsCss: { dst?: string } | undefined
    if (_nuxt.options.dev && devDocsDir) {
      const examplesDir = join(devDocsDir, 'examples')
      const iconsFile = join(devDocsDir, 'icons.json')
      const docsIcons = existsSync(iconsFile) ? JSON.parse(readFileSync(iconsFile, 'utf8')) : null
      const exampleFiles = existsSync(examplesDir)
        ? readdirSync(examplesDir).filter(f => f.endsWith('.vue')).sort()
        : []
      for (const file of exampleFiles) {
        addTemplate({
          filename: `smile-docs-examples/${file}`,
          write: true,
          getContents: () => renderIconTags(readFileSync(join(examplesDir, file), 'utf8'), docsIcons),
        })
      }
      addTemplate({
        filename: 'smile-docs-examples.mjs',
        write: true,
        getContents: () => {
          const entries = exampleFiles.map((file) => {
            const name = basename(file, '.vue')
            return `  ${JSON.stringify(name)}: () => import('./smile-docs-examples/${file}'),`
          })
          return `export default {\n${entries.join('\n')}\n}\n`
        },
      })
      const toCssPath = (p: string) => p.split(sep).join('/')
      const mainWithDevPath = toCssPath(resolver.resolve('./runtime/css/main-with-dev.css'))
      const iconsMdPath = toCssPath(join(devDocsDir, 'styling/icons.md'))
      const tailwindMdPath = toCssPath(join(devDocsDir, 'styling/tailwind.md'))
      devDocsCss = addTemplate({
        filename: 'smile-dev-docs-css.css',
        write: true,
        getContents: () => [
          `/* Dev-server-only entry: includes dev tools styles plus Tailwind scanning for live docs previews. */`,
          `@import ${JSON.stringify(mainWithDevPath)};`,
          `@source "./smile-docs-examples/*.vue";`,
          `@source ${JSON.stringify(iconsMdPath)};`,
          `@source ${JSON.stringify(tailwindMdPath)};`,
          '',
        ].join('\n'),
      })
    }
    else {
      addTemplate({
        filename: 'smile-docs-examples.mjs',
        write: true,
        getContents: () => 'export default {}\n',
      })
    }

    // Aliases for layouts and ejected components (#9) — layouts are copied into
    // .nuxt/ and ejected components live in the consumer's components/ folder,
    // so relative imports into the module break without these aliases.
    _nuxt.options.alias['#smile-runtime'] = runtimeDir
    _nuxt.options.alias['#smile-dev'] = resolver.resolve('./runtime/components/dev')
    _nuxt.options.alias['#smile-composables'] = resolver.resolve('./runtime/composables')

    // Resolve module dependencies so that .vue component files inside
    // node_modules/@nyuccl/smile-nuxt/dist/runtime/ AND ejected components in
    // the consumer's components/ folder can import them correctly
    // (pnpm strict isolation prevents Vite from resolving across package boundaries)
    for (const dep of ['lucide-vue-next', '@vueuse/core', 'motion']) {
      _nuxt.options.alias[dep] = dirname(_require.resolve(`${dep}/package.json`))
    }
    // UI/form runtime deps are aliased on Vite directly (not nuxt.options.alias)
    // so .pnpm/ realpaths never leak into .nuxt/tsconfig.json and break mkdist dts.
    _nuxt.options.vite.resolve = _nuxt.options.vite.resolve || {}
    const uiDepAliases: Array<{ find: string, replacement: string }> = [
      'reka-ui/date',
      'reka-ui',
      'vue-sonner/style.css',
      'vue-sonner',
      '@internationalized/date',
      'class-variance-authority',
    ].map(dep => ({ find: dep, replacement: fileURLToPath(import.meta.resolve(dep)) }))
    if (Array.isArray(_nuxt.options.vite.resolve.alias)) {
      _nuxt.options.vite.resolve.alias.push(...uiDepAliases)
    }
    else {
      const existing = (_nuxt.options.vite.resolve.alias || {}) as Record<string, string>
      _nuxt.options.vite.resolve.alias = {
        ...Object.fromEntries(uiDepAliases.map(a => [a.find, a.replacement])),
        ...existing,
      }
    }

    // Dedupe shared singletons: when the module is installed into a consumer
    // (via link: or normal npm), pnpm's strict isolation may resolve `vue` and
    // `pinia` to two different copies — one from the module's node_modules,
    // one from the consumer's. That breaks Pinia (setActivePinia registers on
    // one instance, getActivePinia reads from the other) and creates subtle
    // bugs with Vue reactivity. Forcing dedupe collapses them to a single copy.
    _nuxt.options.vite.resolve = _nuxt.options.vite.resolve || {}
    _nuxt.options.vite.resolve.dedupe = _nuxt.options.vite.resolve.dedupe || []
    if (Array.isArray(_nuxt.options.vite.resolve.dedupe)) {
      for (const dep of ['vue', 'pinia']) {
        if (!_nuxt.options.vite.resolve.dedupe.includes(dep)) {
          _nuxt.options.vite.resolve.dedupe.push(dep)
        }
      }
    }

    // Inject SMILE version so config.js can read it via import.meta.env
    let smileVersion = '0.0.0'
    try {
      const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf-8'))
      smileVersion = pkg.version
    }
    catch { /* ignored */ }
    _nuxt.options.vite.define = _nuxt.options.vite.define || {}
    _nuxt.options.vite.define['import.meta.env.VITE_SMILE_VERSION'] = JSON.stringify(smileVersion)

    // Register Tailwind CSS via Vite plugin
    _nuxt.options.vite.plugins = _nuxt.options.vite.plugins || []
    _nuxt.options.vite.plugins.push(tailwindcss())

    // Pre-bundle CJS dependencies so Vite converts them to ESM for the browser
    _nuxt.options.vite.optimizeDeps = _nuxt.options.vite.optimizeDeps || {}
    _nuxt.options.vite.optimizeDeps.include = _nuxt.options.vite.optimizeDeps.include || []
    _nuxt.options.vite.optimizeDeps.include.push(
      '@nyuccl/smile-nuxt > seedrandom',
      '@nyuccl/smile-nuxt > qrcode-svg',
      '@nyuccl/smile-nuxt > lucide-vue-next',
      '@nyuccl/smile-nuxt > reka-ui',
      '@nyuccl/smile-nuxt > reka-ui/date',
      '@nyuccl/smile-nuxt > @internationalized/date',
      '@nyuccl/smile-nuxt > vue-sonner',
      '@nyuccl/smile-nuxt > class-variance-authority',
      '@nyuccl/smile-nuxt > clsx',
      '@nyuccl/smile-nuxt > tailwind-merge',
      '@nyuccl/smile-nuxt > @vueuse/core',
      '@nyuccl/smile-nuxt > motion',
      '@nyuccl/smile-nuxt > rrweb',
      // Nuxt devtools deps — Vite discovers these at runtime on first dev page
      // load and triggers a full reload to re-optimize. Including them upfront
      // avoids that reload. (Not prefixed with `@nyuccl/smile-nuxt >` because
      // they come from Nuxt itself, not the module's dep subgraph.)
      '@vue/devtools-core',
      '@vue/devtools-kit',
    )

    // Add global CSS (Tailwind theme + SMILE styles).
    // Unshift (not push) so the module's stylesheet loads BEFORE the consumer's
    // CSS array entries. That way a consumer's `assets/css/app.css` overrides
    // the module's theme tokens at equal specificity.
    // Dev tools tokens and palettes (dev-theme.css, dev-palettes.css) are only
    // bundled when dev tools are included in the build (#66).
    const baseCss = resolver.resolve(includeDevTools ? './runtime/css/main-with-dev.css' : './runtime/css/main.css')
    _nuxt.options.css.unshift(devDocsCss?.dst ?? baseCss)

    // Client-only plugins — order matters:
    // 1. store-sync: restores the position (stepper states, conditions, the current
    //    View) from the local snapshot, then watches the store to write cookies and the snapshot
    addPlugin(resolver.resolve('./runtime/plugins/store-sync.client'))
    // 2. seed: initializes global random seed (needs the restored localState)
    addPlugin(resolver.resolve('./runtime/plugins/seed.client'))
    // 3. dev-sync: syncs dev cookie (after store is fully initialized)
    addPlugin(resolver.resolve('./runtime/plugins/dev-sync.client'))
    // 4. timeline: creates timeline instance (needs seed set)
    addPlugin(resolver.resolve('./runtime/plugins/timeline.client'))
    // 5. preload: starts loading the views' files in the background (needs the timeline)
    addPlugin(resolver.resolve('./runtime/plugins/preload.client'))
    // 6. console-capture: optional client console/exception capture (#39, needs timeline/config)
    addPlugin(resolver.resolve('./runtime/plugins/console-capture.client'))
    // 7. interaction-tracker: lightweight post-consent interaction telemetry (#40, needs timeline & store-sync)
    addPlugin(resolver.resolve('./runtime/plugins/interaction-tracker.client'), { append: true })

    // Register global navigation guard middleware
    addRouteMiddleware({
      name: 'smile-timeline',
      path: resolver.resolve('./runtime/middleware/timeline.global'),
      global: true,
    })

    // Register layouts. Not with addLayout(): its app:templates hook runs again
    // each time nuxt dev regenerates the app, finds the layout it added last
    // time, and logs NUXT_B4014 ("already provided") over and over. This hook
    // is idempotent and still yields to a project's own layouts/<name>.vue.
    const smileLayouts: Record<string, string> = {
      experiment: resolver.resolve('./runtime/layouts/experiment.vue'),
      presentation: resolver.resolve('./runtime/layouts/presentation.vue'),
    }
    if (includeDevTools) smileLayouts.development = resolver.resolve('./runtime/layouts/development.vue')
    _nuxt.hook('app:templates', (app) => {
      for (const [name, file] of Object.entries(smileLayouts)) {
        if (!app.layouts[name] || app.layouts[name].file === file) {
          app.layouts[name] = { name, file }
        }
      }
    })

    // Register catch-all page for experiment routes + dev/presentation mode pages
    extendPages((pages) => {
      pages.push({
        name: 'slug',
        path: '/:slug(.*)*',
        file: resolver.resolve('./runtime/pages/[...slug].vue'),
      })
      if (includeDevTools) {
        pages.push({
          name: 'dev-slug',
          path: '/dev/:slug(.*)*',
          file: resolver.resolve('./runtime/pages/dev/[...slug].vue'),
        })
      }
      pages.push({
        name: 'presentation-slug',
        path: '/presentation/:slug(.*)*',
        file: resolver.resolve('./runtime/pages/presentation/[...slug].vue'),
      })
      pages.push({
        name: 'dev-login',
        path: '/dev-login',
        file: resolver.resolve('./runtime/pages/dev-login.vue'),
      })
      // Info page is now rendered inside the dev layout (mainView = 'info')
    })

    // Register UI component directories for auto-import
    // priority: -1 ensures user's local components/ override these module-provided ones (issue #10)
    addComponentsDir({ path: resolver.resolve('./runtime/components/ui'), pathPrefix: false, global: true, extensions: ['vue'], priority: -1 })
    addComponentsDir({ path: resolver.resolve('./runtime/components/forms'), pathPrefix: false, global: true, extensions: ['vue'], priority: -1 })
    addComponentsDir({ path: resolver.resolve('./runtime/components/layouts'), pathPrefix: false, global: true, extensions: ['vue'], priority: -1 })
    addComponentsDir({ path: resolver.resolve('./runtime/components/builtins'), pathPrefix: false, global: true, extensions: ['vue'], priority: -1 })

    // Ensure local components that override module globals inherit the global flag (issue #10).
    // Without this, a user's local InformedConsentView.vue would win by priority but lose
    // the global: true registration, breaking <component :is="'InformedConsentView'"> resolution.
    //
    // Scan module component dirs at setup time to build a known set of global component names,
    // then in components:extend, promote any user override that shadows a module global.
    //
    // We also track UI *primitives* (ui/forms/layouts) separately. The module ships its
    // runtime .vue files as source (transpiled in the consumer build), so a user's local
    // same-named primitive (e.g. components/Checkbox.vue) overrides it EVERYWHERE — including
    // inside SMILE's own built-in views — which usually breaks them. We don't block this
    // (full-view overrides rely on the same mechanism and are intentional), but we warn so a
    // user who didn't realize they were shadowing a built-in finds out. See docs/coding/organization.md.
    const moduleGlobalNames = new Set<string>()
    const modulePrimitiveNames = new Set<string>()
    const moduleBuiltinNames = new Set<string>()
    const runtimeComponentsRoot = resolver.resolve('./runtime/components')
    const primitiveComponentDirs = [
      resolver.resolve('./runtime/components/ui'),
      resolver.resolve('./runtime/components/forms'),
      resolver.resolve('./runtime/components/layouts'),
    ]
    const viewComponentDirs = [
      resolver.resolve('./runtime/components/builtins'),
    ]
    function scanDir(dir: string, into: Set<string>) {
      try {
        for (const entry of readdirSync(dir)) {
          const full = join(dir, entry)
          if (statSync(full).isDirectory()) {
            scanDir(full, into)
          }
          else if (extname(entry) === '.vue') {
            // Convert filename to PascalCase component name
            into.add(basename(entry, '.vue'))
          }
        }
      }
      catch { /* ignore unreadable directories */ }
    }
    for (const dir of primitiveComponentDirs) {
      scanDir(dir, modulePrimitiveNames)
    }
    for (const name of modulePrimitiveNames) {
      moduleGlobalNames.add(name)
    }
    for (const dir of viewComponentDirs) {
      scanDir(dir, moduleBuiltinNames)
    }
    for (const name of moduleBuiltinNames) {
      moduleGlobalNames.add(name)
    }

    const componentsLogger = useLogger('smile')
    _nuxt.hook('components:extend', (components) => {
      for (const c of components) {
        if (!c.global && moduleGlobalNames.has(c.pascalName)) {
          c.global = true
        }
        // Warn (don't block) when a user component shadows a built-in UI primitive.
        const isUserComponent = !!c.filePath && !c.filePath.startsWith(runtimeComponentsRoot)
        if (isUserComponent && modulePrimitiveNames.has(c.pascalName)) {
          componentsLogger.warn(
            `components/${basename(c.filePath)} overrides the built-in SMILE UI component `
            + `<${c.pascalName}>. Because SMILE's built-in views use <${c.pascalName}> too, your `
            + `version replaces it inside those views as well and may break them. If that's `
            + `intended, ignore this; otherwise rename your component (e.g. My${c.pascalName}) `
            + `or restyle via CSS theme tokens in assets/css/app.css.`,
          )
        }
      }

      if (includeDevTools) {
        latestComponentSources = buildComponentSourcesManifest(components, {
          rootDir: _nuxt.options.rootDir,
          moduleRoot,
          runtimeDir,
          builtinNames: moduleBuiltinNames,
        })
        if (_nuxt.options.dev && componentSourcesFile) {
          try {
            mkdirSync(dirname(componentSourcesFile), { recursive: true })
            writeFileSync(componentSourcesFile, JSON.stringify(latestComponentSources), 'utf-8')
          }
          catch { /* ignore unwritable buildDir in mocked tests */ }
        }
      }
    })

    // Auto-import composables and core classes so they're available in consuming apps without explicit imports
    addImports([
      { name: 'default', as: 'useAPI', from: resolver.resolve('./runtime/composables/useAPI') },
      { name: 'default', as: 'useViewAPI', from: resolver.resolve('./runtime/composables/useViewAPI') },
      { name: 'default', as: 'useTimeline', from: resolver.resolve('./runtime/composables/useTimeline') },
      { name: 'default', as: 'useStepper', from: resolver.resolve('./runtime/composables/useStepper') },
      { name: 'useSmileColorMode', from: resolver.resolve('./runtime/composables/useColorMode') },
      { name: 'getColorMode', from: resolver.resolve('./runtime/composables/useColorMode') },
      { name: 'setColorMode', from: resolver.resolve('./runtime/composables/useColorMode') },
      { name: 'default', as: 'Timeline', from: resolver.resolve('./runtime/core/timeline/Timeline') },
      { name: 'cn', from: resolver.resolve('./runtime/lib/utils') },
      { name: 'default', as: 'useSmileStore', from: resolver.resolve('./runtime/stores/smilestore') },
      { name: 'default', as: 'useLog', from: resolver.resolve('./runtime/stores/log') },
    ])

    // Dev server banner: show SMILE-specific URLs after Nuxt's default output
    if (_nuxt.options.dev) {
      const logger = useLogger('smile')
      _nuxt.hook('listen', async (_server, listener) => {
        const { colors } = await import('consola/utils')
        const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../package.json'), 'utf-8'))
        const fmt = (url: string) => colors.cyan(colors.underline(url))
        const urls = await listener.getURLs()
        const local = urls.find((u: { type: string }) => u.type === 'local')
        if (local) {
          const base = local.url.replace(/\/$/, '')
          logger.info(``)
          logger.info(`  ${colors.bold(`SMILE ${pkg.version}`)}`)
          logger.info(`  Experiment:    ${fmt(base)}`)
          logger.info(`  Dev:           ${fmt(`${base}/dev/`)}`)
          logger.info(`  Presentation:  ${fmt(`${base}/presentation/`)}`)
        }
      })
    }
  },
})

/**
 * Every file under a project's public/ folder.
 * @param dir - The folder's absolute path
 * @returns Paths relative to it, with forward slashes, sorted; hidden files left out
 */
export function listPublicFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
}

/**
 * Whether this build ships the developer tools (#38). Always in `nuxt dev`.
 * For a production build: SMILE_DEV_TOOLS (include | exclude, also
 * true/false/1/0) if set, else the `devTools` module option (default false).
 */
function resolveDevToolsBuild(option: boolean | undefined, isDev: boolean): boolean {
  if (isDev) return true
  const env = (process.env.SMILE_DEV_TOOLS || '').trim().toLowerCase()
  const fromEnv = ['include', 'true', '1', 'yes', 'on'].includes(env)
    ? true
    : ['exclude', 'false', '0', 'no', 'off'].includes(env) ? false : undefined
  const include = fromEnv ?? !!option
  const logger = useLogger('smile')
  if (include) {
    logger.info('Developer tools: included in this build (/dev, behind SMILE_DEV_ACCESS / SMILE_DEV_PASSWORD).')
  }
  else {
    const access = (process.env.SMILE_DEV_ACCESS || '').trim().toLowerCase()
    if (process.env.SMILE_DEV_PASSWORD || access === 'password' || access === 'open') {
      logger.warn(
        'Developer tools are not included in this build, so /dev will 404 even though '
        + 'SMILE_DEV_ACCESS / SMILE_DEV_PASSWORD is set. Set SMILE_DEV_TOOLS=include to deploy them.',
      )
    }
    else {
      logger.info('Developer tools: not included in this build (set SMILE_DEV_TOOLS=include to deploy them).')
    }
  }
  return include
}
