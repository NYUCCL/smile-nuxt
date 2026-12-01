# Plan: `smile-lib-*` Extension Ecosystem (Core Runtime Support)

**Tracking issue:** [NYUCCL/smile-nuxt#87](https://github.com/NYUCCL/smile-nuxt/issues/87)
**Related issues:** [#9 (`smile eject`)](https://github.com/NYUCCL/smile-nuxt/issues/9), [#50 (Dev sidebar component source)](https://github.com/NYUCCL/smile-nuxt/issues/50), [#51 (Dev hover inspector)](https://github.com/NYUCCL/smile-nuxt/issues/51)
**Companion plan:** [plans/smile-lib-trial-components.md](./smile-lib-trial-components.md) (component designs for `@nyuccl/smile-lib-jspsych`)

---

## 1. Goal and Scope

Enable labs and researchers to build, publish, and share standalone npm packages (`smile-lib-*`) that add reusable experiment views, sub-components, composables, static assets, server routes, and third-party dependencies (such as physics engines or media libraries) to any SMILE experiment.

**v1 scope (core runtime mechanics):**
1. A discoverable npm/GitHub package convention (`smile-lib-*`).
2. Core support in `@nyuccl/smile-nuxt` via a `defineSmileLib()` helper and shared registration hook.
3. A GitHub template repository (`nyuccl/smile-lib-template`) demonstrating the full pattern and serving as an end-to-end test bed.
4. Documentation for library authors and experimenters.

**Deferred to post-v1:**
- Surfacing installed library docs inside local Dev Tools Docs mode and agent docs.
- Recording installed library names and versions in experiment/participant metadata and the Dev Tools info view.
- `smile eject` integration (#9) and Dev Tools component origin chips (#50, #51).
- Automated npm directory page on the docs website.

---

## 2. Discoverability Convention

Following Slidev's npm ecosystem pattern, packages are discoverable without a central registry:

| Field | Convention | Example |
|---|---|---|
| Package name | `smile-lib-<name>` or `@<scope>/smile-lib-<name>` | `@nyuccl/smile-lib-jspsych`, `@somelab/smile-lib-physics`, `smile-lib-audio` |
| npm `keywords` | Must include `"smile"`, `"smile-nuxt"`, `"smile-lib"` | `["smile", "smile-nuxt", "smile-lib", "physics"]` |
| GitHub topic | `smile-lib` | `https://github.com/topics/smile-lib` |
| Peer dependency | `@nyuccl/smile-nuxt` | `"peerDependencies": { "@nyuccl/smile-nuxt": ">=0.2.0" }` |
| Consumer config | Standard Nuxt `modules` array | `modules: ['@pinia/nuxt', '@nyuccl/smile-nuxt', '@nyuccl/smile-lib-jspsych']` |

Using the standard Nuxt `modules` array keeps module options, TypeScript type generation, and Nuxt tooling standard without introducing a parallel plugin loader.

---

## 3. Package Structure Convention

```text
smile-lib-example/
├── src/
│   ├── module.ts                 # ~10 lines calling defineSmileLib()
│   └── runtime/
│       ├── components/           # Layer 1 sub-components / atoms (auto-imported in .vue templates)
│       ├── views/                # Layer 2 full views (global: true; string-usable in design.js)
│       ├── composables/          # Auto-imported composables (optional)
│       ├── public/               # Static assets mounted at /_smile/libs/<slug>/ (optional)
│       └── server/               # Nitro server routes/middleware/utils (optional)
├── playground/                   # Minimal working SMILE experiment for dev + E2E tests
│   ├── design.js
│   ├── nuxt.config.ts
│   └── components/
├── test/                         # Vitest unit tests + Playwright E2E tests
├── package.json
└── README.md
```

Libraries may also export `.vue` components directly from `package.json` `exports` for researchers who prefer explicit `import { SomeView } from '@scope/smile-lib-example'` in `design.js`, while `runtime/views/` makes string references (`component: 'SomeView'`) work automatically.

---

## 4. `defineSmileLib()` Helper API

Exported from `@nyuccl/smile-nuxt` (implemented in `src/smile-lib.ts` and re-exported from `src/module.ts`):

```ts
export interface SmileLibDefinition<TOptions extends Record<string, unknown> = Record<string, unknown>> {
  /** npm package name, e.g. '@nyuccl/smile-lib-jspsych' or 'smile-lib-physics' */
  name: string
  /**
   * Short URL-safe identifier used for `/_smile/libs/<slug>/` static assets.
   * Defaults to the package name with any `@scope/` and `smile-lib-` prefix stripped.
   */
  slug?: string
  /** Pass `import.meta.url` from `src/module.ts` so runtime dirs and deps resolve relative to the library. */
  metaUrl: string
  /** Optional Nuxt module configKey if the library accepts options in nuxt.config.ts. */
  configKey?: string
  /** Default module options when configKey is used. */
  defaults?: TOptions
  /** Override default relative directory paths (defaults: './runtime/components', etc.). */
  dirs?: {
    runtime?: string
    components?: string | false
    views?: string | false
    composables?: string | false
    public?: string | false
    server?: string | false
  }
  /**
   * Direct dependencies imported by the library's runtime `.vue`/`.js` files that
   * need explicit aliases under pnpm strict isolation (resolved via createRequire(metaUrl)).
   */
  aliasDeps?: string[]
  /**
   * CJS or non-ESM dependencies to add to Vite's `optimizeDeps.include` as `<name> > <dep>`.
   */
  optimizeDeps?: string[]
  /** Optional escape hatch for library-specific Nuxt/Vite setup. */
  setup?: (options: TOptions, nuxt: Nuxt) => void | Promise<void>
}
```

### Example `src/module.ts` in a library

```ts
import { defineSmileLib } from '@nyuccl/smile-nuxt'

export default defineSmileLib({
  name: '@yourlab/smile-lib-physics',
  metaUrl: import.meta.url,
  aliasDeps: ['matter-js'],
  optimizeDeps: ['matter-js'],
})
```

### What `defineSmileLib()` does on `setup()`

1. Resolves `runtimeDir` (default `./runtime`) via `createResolver(metaUrl)`.
2. Reads `version` from `../package.json` relative to `metaUrl` (falling back to `'0.0.0'`).
3. Pushes `runtimeDir` to `nuxt.options.build.transpile` so Vite compiles `.vue`/`.js`/`.ts` files shipped inside `node_modules/`.
4. Registers component directories if they exist:
   - `runtime/components`: `addComponentsDir({ path, pathPrefix: false, global: false, extensions: ['vue'], priority: -1 })`
   - `runtime/views`: `addComponentsDir({ path, pathPrefix: false, global: true, extensions: ['vue'], priority: -1 })`
5. If `runtime/composables` exists, calls `addImportsDir(composablesDir)`.
6. If `runtime/server` exists, calls `addServerScanDir(serverDir)`.
7. If `runtime/public` exists, mounts it via `nuxt.options.nitro.publicAssets.push({ dir: publicDir, baseURL: '/_smile/libs/' + slug })`.
8. For each entry in `aliasDeps`, resolves `dirname(createRequire(metaUrl).resolve(`${dep}/package.json`))` and registers `nuxt.options.alias[dep]` (skipping if already aliased, logging a warning if aliased to a different path).
9. For each entry in `optimizeDeps`, pushes `${name} > ${dep}` to `nuxt.options.vite.optimizeDeps.include`.
10. Appends a `SmileLibRegistration` record (name, slug, version, resolved dirs) to the shared registry on `nuxt`.
11. Calls optional custom `setup(options, nuxt)`.

---

## 5. Core Changes in `src/module.ts`

### 5.1 Order-independent shared registry

A user might list a `smile-lib-*` either before or after `@nyuccl/smile-nuxt` in `nuxt.config.ts`:

```ts
modules: ['@nyuccl/smile-lib-jspsych', '@nyuccl/smile-nuxt'] // must still work
```

Use a shared registry helper attached to the `nuxt` instance (e.g., via a `Symbol.for('smile:libs')` property on `nuxt`) so both `src/module.ts` and `defineSmileLib()` read/write the same array regardless of which module's `setup()` runs first.

All cross-library work in `src/module.ts` runs lazily after all modules have finished `setup()`:
- **CSS `@source` generation:** inside `addTemplate({ filename: 'smile-css.css', write: true, getContents: () => ... })` (`getContents` runs during template generation, after `modules:done`).
- **Global override promotion:** inside `_nuxt.hook('components:extend', ...)` (runs after all `addComponentsDir` calls).
- **Duplicate slug validation:** inside `_nuxt.hook('modules:done', ...)` (logs a clear warning or error if two libraries mount the same `/_smile/libs/<slug>/`).

### 5.2 Component and view precedence

Update `@nyuccl/smile-nuxt`'s four `addComponentsDir` calls in `src/module.ts` from `priority: -1` to `priority: -2`:

```text
project components/ (priority 0)  >  smile-lib-* (priority -1)  >  @nyuccl/smile-nuxt (priority -2)
```

- A project component always wins over both libraries and built-ins.
- A library can intentionally override a built-in view if needed, while still losing to a project's local override.
- In `components:extend`:
  - Collect all view names from every registered library's `viewsDir` alongside `@nyuccl/smile-nuxt`'s `builtins/` into `globalViewNames`.
  - Any component matching `globalViewNames` with `!c.global` is promoted to `c.global = true`, so dropping `components/CategorizationTask.vue` into a project overrides a library's string-referenced view seamlessly.
  - Keep the primitive-shadowing warning for `@nyuccl/smile-nuxt`'s `ui/`, `forms/`, and `layouts/` primitives, updating the message if the shadowing file comes from a library vs the project.

### 5.3 Automatic Tailwind v4 `@source` injection

Today, `src/module.ts` emits `.nuxt/smile-dev-docs-css.css` only in dev mode when `devDocsDir` exists. Generalize this to a single generated stylesheet template `.nuxt/smile-css.css` (or only emit it when needed: dev docs mode OR at least one registered `smile-lib-*`):

```css
/* Generated by @nyuccl/smile-nuxt */
@import "/abs/path/to/main.css"; /* or main-with-dev.css when devTools included */
@source "/abs/path/to/smile-lib-a/dist/runtime/components/**/*.vue";
@source "/abs/path/to/smile-lib-a/dist/runtime/components/**/*.{js,ts}";
@source "/abs/path/to/smile-lib-a/dist/runtime/views/**/*.vue";
@source "/abs/path/to/smile-lib-a/dist/runtime/views/**/*.{js,ts}";
/* + dev docs @source lines when _nuxt.options.dev && devDocsDir */
```

Key properties:
- Always generated when libraries are present in **both** `nuxt dev` and `nuxt build` (production).
- Does **not** duplicate `@import 'tailwindcss'` — it imports SMILE's single base stylesheet and appends `@source` directives.
- Normalizes Windows path separators to `/` (`p.split(sep).join('/')`).
- Still unshifted to `_nuxt.options.css` so the project's `assets/css/app.css` loads after it and retains override precedence.

---

## 6. Template Repository Blueprint (`nyuccl/smile-lib-template`)

Once #87 lands in `@nyuccl/smile-nuxt`, create `nyuccl/smile-lib-template` as a GitHub template repository with:

1. **`src/module.ts`**: Minimal `defineSmileLib()` call.
2. **`src/runtime/components/ChoiceCard.vue`** (Layer 1 atom): Renders stimulus slot + response buttons using SMILE's `<Button>` and Tailwind tokens, emits `response`.
3. **`src/runtime/views/SampleTaskView.vue`** (Layer 2 full view): Uses `useViewAPI()`, `api.steps`, `api.recordStep()`, `api.setAutofill()`, `ConstrainedTaskWindow`, and `<ChoiceCard />`, plus a small third-party dependency example (to validate `aliasDeps` / `optimizeDeps` under pnpm).
4. **`src/runtime/composables/useSampleTiming.js`**: Shows auto-imported composable pattern.
5. **`src/runtime/public/badge.svg`**: Shows `/_smile/libs/<slug>/` static asset serving.
6. **`playground/`**: Working SMILE experiment referencing `'SampleTaskView'` by string in `design.js`, with dev tools, light/dark mode, and autofill working out of the box.
7. **`test/`**: Vitest component tests and a Playwright E2E test verifying the playground runs, Tailwind classes apply, static assets load, and local view overrides work.
8. **`package.json` & `.github/workflows/ci.yml`**: Correct `keywords`, `peerDependencies`, `nuxt-module-build` (`prepack`), lint, unit tests, and publish workflow.

After `smile-lib-template` is validated end-to-end, create `nyuccl/smile-lib-jspsych` from the template and implement Phase 1 of [plans/smile-lib-trial-components.md](./smile-lib-trial-components.md).

---

## 7. Testing Plan for #87 in `smile-nuxt`

1. **Unit tests (`test/module.test.ts` and `test/smile-lib.test.ts`):**
   - `defineSmileLib()` slug derivation, dir auto-discovery (skipping missing optional dirs), `transpile`, `aliasDeps`, `optimizeDeps`, `nitro.publicAssets`.
   - Registration order independence (`smile-lib` before `@nyuccl/smile-nuxt` and after `@nyuccl/smile-nuxt`).
   - Priority chain (`-2` built-ins, `-1` libraries, `0` project) and `components:extend` promoting project overrides of library views to `global: true`.
   - Generated `smile-css.css` contains `@import` of `main.css` / `main-with-dev.css` and `@source` lines for every registered library's `components` and `views` dirs in both dev and production modes.
   - Duplicate asset slug detection warning.
2. **Integration / E2E verification:**
   - Test fixture (or local mock library wired in a dedicated test) verifying that a library view referenced by string in `design.js` renders with library-only Tailwind classes in both `nuxt dev` and `nuxt build`, serves its `/_smile/libs/<slug>/` asset, and can be overridden by a project component.
3. **Docs:**
   - Update `docs/coding/overrides.md` ("Building a library of SMILE-based components" section) to reflect `defineSmileLib()`, the `-2 / -1 / 0` priority chain, and `/_smile/libs/<slug>/`.
   - Add a guide page explaining how to create, test, and publish a `smile-lib-*` package.

---

## 8. Post-v1 Follow-ups

1. **Local Docs mode & agent docs:** Allow libraries to include a `docs/` directory (or `README.md`) registered via `defineSmileLib()` so Dev Tools Docs mode displays an "Installed Libraries" section and coding agents can read library docs automatically.
2. **Reproducibility metadata:** Expose registered library names and versions in `runtimeConfig.public.smile.libs` and save them alongside `smileVersion` and git metadata in participant records and the Dev Tools info view.
3. **`smile eject` (#9):** Read the registered library manifest so `smile eject CategorizationTask` works for both `@nyuccl/smile-nuxt` and installed `smile-lib-*` packages.
4. **Dev Tools component source (#50, #51):** Use the registered library manifest to populate the `library` origin badge with package name and version.
5. **Community discovery:** Add a page on `smile.gureckislab.org` listing packages tagged with npm keyword `smile-lib`.
