---
description: "Run pnpm smile:check before deploying to catch template leftovers, recruitment settings, timeline issues, unlayered vendor CSS, missing/large assets, and deploy risks — plus how to silence checks or add custom checks to the registry."
---

# Project Checks (`pnpm smile:check`)

Before deploying an experiment to live participants, run:

```bash
pnpm smile:check
```

`smile:check` inspects your project and prints a report grouped by area. Each finding identifies the file and line, explains what is wrong, and suggests how to fix it.

```text
Consent & content
  ⚠ components/InformedConsentText.vue:10 still has the template placeholder  [consent-placeholder]
    → Replace it with your IRB-approved informed consent text.
  ⚠ public/universitylogo.png is the template's generic logo  [template-logo]
    → Replace public/universitylogo.png with your lab or institution logo (or update brandLogoFn).
Styles
  ⚠ components/Task.vue:3 'somelib/dist/style.css' isn't in a cascade layer and can override SMILE's built-in styles  [unlayered-vendor-css]
    → Remove this import and add `@import 'somelib/dist/style.css' layer(vendor);` in assets/css/app.css.
Randomization & reproducibility
  ⚠ components/Task.vue:42 uses Math.random(); trials will not be reproducible from the participant seed  [unseeded-math-random]
    → Use api.randomInt(), api.shuffle(), api.sampleWithoutReplacement(), or stepper .shuffle() instead.

0 errors, 4 warnings · pnpm smile:check --explain <id> for details
```

## CLI options

| Option | Behavior |
|---|---|
| *(default)* | Exits `0` on warnings and info; exits `1` only on errors (such as tracked secrets or duplicate routes). |
| `--strict` | Exits `1` if any warnings or errors are present. Useful in CI or pre-deploy scripts. |
| `--json` | Outputs structured JSON (`counts`, `checksRun`, `findings`, `ignored`) for CI and coding agents. |
| `--only <area>` | Runs checks in one area (repeatable or comma-separated, e.g. `--only content,styles`). |
| `--explain <id>` | Prints detailed rationale, fix instructions, and the config ignore snippet for one check ID. |
| `--list`, `-l` | Lists every registered check grouped by area. |

## Silencing checks in `nuxt.config.ts`

If a warning is intentional (for example during an internal pilot), silence that check ID in `nuxt.config.ts` with a reason string:

```ts
export default defineNuxtConfig({
  modules: ['@nyuccl/smile-nuxt'],
  smile: {
    check: {
      ignore: {
        'consent-placeholder': 'internal pilot, no IRB form yet',
        'template-logo': 'using default logo for pilot',
      },
    },
  },
})
```

Silenced findings are counted as `ignored` in the summary and listed under `ignored` in `--json` output and in the Dev Tools Checks view.

## Where checks appear

1. **CLI:** `pnpm smile:check` (runs `smile check` from `@nyuccl/smile-nuxt`, so new checks arrive automatically when you update the module).
2. **Production build summary:** `nuxt build` prints a one-line check summary when the build finishes. It never blocks the build unless you explicitly gate with `pnpm smile:check --strict`.
3. **Dev Tools Checks panel:** Under `pnpm dev`, click the shield icon in the left rail (or type `:checks` in the `:` command palette). In addition to all static checks, the Checks panel inspects loaded `document.styleSheets` at runtime to flag unlayered third-party stylesheets that can override SMILE's built-in controls.

## Layering third-party CSS (`layer(vendor)`)

SMILE uses Tailwind CSS v4, whose styles live inside CSS cascade layers (`theme`, `base`, `components`, `utilities`). In CSS, unlayered rules override every layered rule regardless of specificity — so importing a third-party library's CSS directly inside a `.vue` or `.js` file can restyle SMILE's built-in buttons, cards, and modals.

SMILE declares a reserved `vendor` layer before Tailwind in its main stylesheet:

```css
@layer vendor, theme, base, components, utilities;
```

Import third-party library stylesheets in `assets/css/app.css` inside `layer(vendor)` so they rank below SMILE's styles:

```css
@import 'some-library/dist/style.css' layer(vendor);
```

## Built-in check catalog

| Area (`--only`) | Check ID | Default | What it checks |
|---|---|---|---|
| `content` | `consent-placeholder` | `warn` | Starter placeholder text still in `components/InformedConsentText.vue` |
| `content` | `debrief-placeholder` | `warn` | Starter placeholder text still in `components/DebriefText.vue` |
| `content` | `template-logo` | `warn` / `info` | `public/universitylogo.png` (or `helpus.svg`) byte-identical to the starter template |
| `content` | `template-task` | `warn` | Starter `MyTaskView` placeholder or example `StroopExpView` still wired into `design.js` |
| `content` | `placeholder-config` | `warn` | `https://mylab.edu`, `my-smile-experiment`, or `TODO`/`example.com` in consent/config |
| `recruitment` | `allow-repeats-enabled` | `warn` | `VITE_ALLOW_REPEATS=true` or `setRuntimeConfig('allowRepeats', true)` |
| `recruitment` | `anonymous-mode-enabled` | `warn` | `VITE_ANONYMOUS_MODE=true` (skips informed consent) |
| `recruitment` | `recruitment-completion-url` | `warn` | Empty or placeholder completion code/URL (`XXXX`, `YOUR_`, etc.) |
| `data` | `legacy-sync-env` | `warn` | Deprecated `VITE_AUTO_SAVE_DATA=false` or low `VITE_MAX_WRITES` (`< 2000`) |
| `data` | `view-no-data-recording` | `info` | Custom task view in `design.js` that calls no data recording API |
| `data` | `large-inline-data` | `warn` | `toDataURL()` or `data:image/` inside a view writing to the participant record |
| `timeline` | `timeline-essential-routes` | `warn` | Missing consent, withdraw, or thanks route in `design.js` |
| `timeline` | `timeline-duplicate-routes` | `error` | Duplicate route `name` or `path` in `design.js` |
| `timeline` | `timeline-missing-component` | `error` | String component name in `design.js` that does not match any built-in, local, or `smile-lib-*` component |
| `randomization` | `unseeded-math-random` | `warn` | `Math.random()` used instead of SMILE's seeded randomization API |
| `styles` | `unlayered-vendor-css` | `warn` | `node_modules` CSS imported outside a CSS cascade layer |
| `styles` | `builtin-class-collision` | `warn` | Unscoped, unlayered CSS rules targeting bare `button`/`input` or `.btn`/`.card`/`.container`/`.hidden`/`.sd-*` |
| `styles` | `theme-contrast` | `warn` | Custom theme token overrides in `assets/css/` failing WCAG AA (`4.5:1`) contrast |
| `assets` | `missing-public-asset` | `warn` | Paths in `brandLogoFn`, `preload: [...]`, or `api.asset('...')` missing from `public/` |
| `assets` | `large-public-asset` | `warn` | Images `> 500 kB` or audio/video `> 5 MB` in `public/` |
| `assets` | `unpreloaded-large-media` | `info` | Large media (`> 250 kB`) referenced in a view without a matching `preload` entry in `design.js` |
| `deploy` | `tracked-env-secrets` | `error` | Secrets in tracked `.env` files or `.env.local` tracked by git |
| `deploy` | `dev-tools-open-access` | `error` / `info` | `SMILE_DEV_ACCESS=open` (unauthenticated `/dev/`) or `SMILE_PRESENTATION_ACCESS=open` |
| `deploy` | `turso-incomplete-config` | `warn` | `TURSO_DATABASE_URL` without `TURSO_AUTH_TOKEN` (or vice versa) or placeholder values |
| `deploy` | `git-uncommitted-changes` | `info` | Uncommitted changes in git working tree |
| `health` | `debug-leftovers` | `info` / `warn` | `debugger`, `console.log()`, or hard-coded `/dev` links in project code |
| `health` | `ejected-builtin-override` | `info` | Local `components/<Name>.vue` overriding a built-in UI primitive |

## Adding a check to the registry

Checks live in `src/runtime/check/checks/` inside `@nyuccl/smile-nuxt`. Each check registers itself with `registerCheck()` from `src/runtime/check/registry.js`:

```js
import { registerCheck } from '../registry.js'

registerCheck({
  id: 'my-check-id',
  area: 'content', // content | recruitment | data | timeline | randomization | styles | assets | deploy | health
  severity: 'warn', // error | warn | info
  summary: 'One-line description shown in --list and --explain.',
  explain: 'Longer explanation of why the check matters and how to fix it.',
  run(ctx) {
    // ctx provides: projectDir, envDir, runtimeDir, pkg, env, designText,
    // codeFiles, cssFiles, publicFiles, builtinViewNames, builtinPrimitiveNames,
    // localComponentNames, ignore, git, readText(), sha256File()
    return [
      {
        file: 'design.js',
        line: 12,
        message: 'what is wrong',
        fix: 'how to fix it',
      },
    ]
  },
})
```

Import the new file in `src/runtime/check/index.js` and add positive/negative fixture tests under `test/check/`.
