/**
 * Project health checks: leftover debug statements/links and local overrides
 * of built-in UI primitives.
 */
import { basename } from 'node:path'
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

registerCheck({
  id: 'debug-leftovers',
  area: 'health',
  severity: 'info',
  summary: 'Leftover debugger statements, console.log calls, or hard-coded /dev links in project code.',
  explain: `Debug leftovers like \`debugger;\` pause execution for participants who open DevTools,
and excessive \`console.log()\` calls create noisy logs (and extra captured console telemetry).
Prefer \`api.log.debug(...)\` or remove temporary debug statements before launch.`,
  run(ctx) {
    const findings = []

    for (const file of ctx.codeFiles) {
      if (!file.content) continue
      const clean = stripJsComments(file.content)

      for (const m of clean.matchAll(/\bdebugger\b\s*;?/g)) {
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          severity: 'warn',
          message: 'contains a `debugger` statement',
          fix: 'Remove the `debugger` statement before deploying.',
        })
      }

      for (const m of clean.matchAll(/\bconsole\.log\s*\(/g)) {
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          severity: 'info',
          message: 'contains a `console.log()` call',
          fix: 'Remove temporary console.log calls or use `api.log.debug(...)` instead.',
        })
      }

      for (const m of clean.matchAll(/(?:href|to)\s*=\s*['"]\/dev[/'"`]/g)) {
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          severity: 'warn',
          message: 'contains a hard-coded link to /dev',
          fix: 'Remove participant-facing links to /dev (which 404s in production builds).',
        })
      }
    }

    return findings
  },
})

registerCheck({
  id: 'ejected-builtin-override',
  area: 'health',
  severity: 'info',
  summary: 'A local component overrides a built-in SMILE UI primitive (ui/forms/layouts).',
  explain: `Creating a local component with the same name as a SMILE UI primitive (such as
components/Button.vue or components/Checkbox.vue) overrides that component everywhere, including
inside SMILE's built-in consent, survey, and debrief views. Make sure this override is intentional
and stays compatible when upgrading @nyuccl/smile-nuxt.`,
  run(ctx) {
    const findings = []
    for (const file of ctx.codeFiles) {
      if (!file.relPath.startsWith('components/') || file.ext !== '.vue') continue
      const name = basename(file.relPath, '.vue')
      if (ctx.builtinPrimitiveNames.has(name)) {
        findings.push({
          file: file.relPath,
          message: `overrides built-in UI primitive <${name}> (affects SMILE's built-in views too)`,
          fix: `Rename to a project-specific name (e.g. My${name}) unless overriding <${name}> globally is intentional.`,
        })
      }
    }
    return findings
  },
})
