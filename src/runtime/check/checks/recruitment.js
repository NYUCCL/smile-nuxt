/**
 * Recruitment & completion checks: flags testing flags left enabled
 * (allowRepeats, anonymousMode) and placeholder completion URLs/codes.
 */
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

registerCheck({
  id: 'allow-repeats-enabled',
  area: 'recruitment',
  severity: 'warn',
  summary: 'allowRepeats is enabled, allowing participants to restart and submit multiple times.',
  explain: `VITE_ALLOW_REPEATS=true (or api.setRuntimeConfig('allowRepeats', true)) resets participant
state on completion so you can repeatedly test the flow. Leaving it enabled in production allows
the same participant to complete the experiment more than once.`,
  run(ctx) {
    const findings = []
    if (String(ctx.env.merged.VITE_ALLOW_REPEATS || '').toLowerCase() === 'true') {
      findings.push({
        file: ctx.env.sources.VITE_ALLOW_REPEATS || '.env',
        message: 'VITE_ALLOW_REPEATS is set to true',
        fix: 'Set VITE_ALLOW_REPEATS = false before collecting live data.',
      })
    }
    if (ctx.designText) {
      const cleanDesign = stripJsComments(ctx.designText)
      const m = /setRuntimeConfig\(\s*['"]allowRepeats['"]\s*,\s*true\s*\)/.exec(cleanDesign)
      if (m) {
        findings.push({
          file: 'design.js',
          line: lineAt(cleanDesign, m.index),
          message: 'api.setRuntimeConfig(\'allowRepeats\', true) is enabled',
          fix: 'Set allowRepeats to false before collecting live data.',
        })
      }
    }
    return findings
  },
})

registerCheck({
  id: 'anonymous-mode-enabled',
  area: 'recruitment',
  severity: 'warn',
  summary: 'anonymousMode is enabled, which skips the informed consent view.',
  explain: `VITE_ANONYMOUS_MODE=true (or api.setRuntimeConfig('anonymousMode', true)) hides lab
branding and automatically advances past InformedConsentView. Only keep this enabled if your study
is intentionally running without an informed consent screen.`,
  run(ctx) {
    const findings = []
    if (String(ctx.env.merged.VITE_ANONYMOUS_MODE || '').toLowerCase() === 'true') {
      findings.push({
        file: ctx.env.sources.VITE_ANONYMOUS_MODE || '.env',
        message: 'VITE_ANONYMOUS_MODE is set to true (skips informed consent)',
        fix: 'Set VITE_ANONYMOUS_MODE = false for studies requiring informed consent.',
      })
    }
    if (ctx.designText) {
      const cleanDesign = stripJsComments(ctx.designText)
      const m = /setRuntimeConfig\(\s*['"]anonymousMode['"]\s*,\s*true\s*\)/.exec(cleanDesign)
      if (m) {
        findings.push({
          file: 'design.js',
          line: lineAt(cleanDesign, m.index),
          message: 'api.setRuntimeConfig(\'anonymousMode\', true) is enabled',
          fix: 'Set anonymousMode to false for studies requiring informed consent.',
        })
      }
    }
    return findings
  },
})

registerCheck({
  id: 'recruitment-completion-url',
  area: 'recruitment',
  severity: 'warn',
  summary: 'Recruitment completion URL or code looks like a placeholder or example value.',
  explain: `Recruitment platforms (Prolific, CloudResearch, Sona, MTurk) rely on a valid completion
code or redirect URL at the end of the experiment. Placeholder values like "XXXX", "YOUR_CODE",
or example URLs prevent participants from receiving credit or payment.`,
  run(ctx) {
    const findings = []
    const PLACEHOLDER_RE = /XXXX|YOUR[_-]|EXAMPLE|PLACEHOLDER|REPLACE[_-]?ME|123456/i

    for (const [key, val] of Object.entries(ctx.env.merged)) {
      if (/(?:PROLIFIC|SONA|MTURK|CLOUDRESEARCH|COMPLETION).*(?:CODE|URL|LINK|TOKEN)/i.test(key)) {
        if (!val || PLACEHOLDER_RE.test(val)) {
          findings.push({
            file: ctx.env.sources[key] || '.env',
            message: `${key} is empty or still uses a placeholder value ("${val}")`,
            fix: `Set ${key} to the real completion code/URL from your recruitment platform.`,
          })
        }
      }
    }

    if (ctx.designText) {
      const cleanDesign = stripJsComments(ctx.designText)
      for (const m of cleanDesign.matchAll(/(?:prolific|sona|cloudresearch|completion(?:Code|Url|Link))\s*[:=]\s*['"]([^'"]*)['"]/gi)) {
        const val = m[1]
        if (!val || PLACEHOLDER_RE.test(val)) {
          findings.push({
            file: 'design.js',
            line: lineAt(cleanDesign, m.index),
            message: `recruitment completion setting looks like a placeholder ("${val}")`,
            fix: 'Replace the placeholder completion code/URL in design.js with your live platform value.',
          })
        }
      }
    }

    return findings
  },
})
