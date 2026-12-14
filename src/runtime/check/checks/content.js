/**
 * Consent & content checks: detect untouched starter placeholders, template
 * logos, sample tasks, and placeholder config metadata before going live.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

// Known SHA-256 digests of template assets shipped in start/ and runtime/public/
const TEMPLATE_LOGO_HASHES = new Set([
  '09d61f7e41f0c0ced1574d00163f1a4a04655562df2bcd8a4b110643e7c59d7b', // start/public/universitylogo.png
  '4413e7cd6a48fd3cb7bb0d94561141189ef88764cb44f1f78edbdeb6d7d855e1', // runtime/public/images/universitylogo.png
])

const TEMPLATE_AD_IMAGE_HASHES = new Set([
  'f53be2c8f5475c565a34f3896c74be1eac84a45cf5988801bdaeeb5f3a790ea7', // start/public/helpus.svg & runtime/public/images/helpus.svg
])

const CONSENT_PLACEHOLDER_PATTERNS = [
  /Replace this placeholder with your study's informed consent text/i,
  /replace the contents below with the consent language your IRB has approved/i,
  /Your consent body typically describes the study's purpose/i,
]

const DEBRIEF_PLACEHOLDER_PATTERNS = [
  /This is where you put the debrief/i,
  /Replace this text in.*DebriefText\.vue/i,
]

const TASK_PLACEHOLDER_PATTERNS = [
  /Replace this with your actual experiment/i,
  /Edit.*MyTaskView\.vue.*to get started/i,
]

registerCheck({
  id: 'consent-placeholder',
  area: 'content',
  severity: 'warn',
  summary: 'Informed consent component still contains the starter template placeholder.',
  explain: `A new SMILE project ships with placeholder instructions inside components/InformedConsentText.vue.
Participants should never see template boilerplate instead of your IRB-approved consent text.
Replace the contents of components/InformedConsentText.vue with your study's approved consent form
(you can use components/InformedConsentTextSample.vue as a structural reference).`,
  run(ctx) {
    const rel = 'components/InformedConsentText.vue'
    const text = ctx.readText(rel)
    if (text === null) return []
    for (const pat of CONSENT_PLACEHOLDER_PATTERNS) {
      const m = pat.exec(text)
      if (m) {
        return [{
          file: rel,
          line: lineAt(text, m.index),
          message: 'still has the template placeholder',
          fix: 'Replace it with your IRB-approved informed consent text.',
        }]
      }
    }
    return []
  },
})

registerCheck({
  id: 'debrief-placeholder',
  area: 'content',
  severity: 'warn',
  summary: 'Debrief component still contains the starter template placeholder.',
  explain: `components/DebriefText.vue ships with generic placeholder sentences ("This is where you put the debrief.").
Replace it with an explanation of your study's purpose, contact information, and any debriefing notes
required by your ethics protocol.`,
  run(ctx) {
    const rel = 'components/DebriefText.vue'
    const text = ctx.readText(rel)
    if (text === null) return []
    for (const pat of DEBRIEF_PLACEHOLDER_PATTERNS) {
      const m = pat.exec(text)
      if (m) {
        return [{
          file: rel,
          line: lineAt(text, m.index),
          message: 'still has the template placeholder',
          fix: 'Replace it with your study debriefing text.',
        }]
      }
    }
    return []
  },
})

registerCheck({
  id: 'template-logo',
  area: 'content',
  severity: 'warn',
  summary: 'University logo or advertisement illustration is still identical to the starter template.',
  explain: `SMILE ships with generic placeholder artwork (public/universitylogo.png and public/helpus.svg).
Deploying with the generic logo can confuse participants or misrepresent institutional affiliation.
Replace public/universitylogo.png with your own institution's logo (or set VITE_BRAND_LOGO_FN /
api.setRuntimeConfig('brandLogoFn', ...) to your logo filename).`,
  run(ctx) {
    const findings = []

    // Include live runtime hashes in case module assets are updated
    const logoHashes = new Set(TEMPLATE_LOGO_HASHES)
    const runtimeLogoHash = ctx.sha256File(join(ctx.runtimeDir, 'public/images/universitylogo.png'))
    if (runtimeLogoHash) logoHashes.add(runtimeLogoHash)

    const adHashes = new Set(TEMPLATE_AD_IMAGE_HASHES)
    const runtimeAdHash = ctx.sha256File(join(ctx.runtimeDir, 'public/images/helpus.svg'))
    if (runtimeAdHash) adHashes.add(runtimeAdHash)

    // Determine configured logo file
    const designLogoMatch = ctx.designText?.match(/setRuntimeConfig\(\s*['"]brandLogoFn['"]\s*,\s*['"]([^'"]+)['"]\s*\)/)
    const logoFn = (designLogoMatch?.[1] || ctx.env.merged.VITE_BRAND_LOGO_FN || 'universitylogo.png').replace(/^\/+/, '')
    const logoRel = `public/${logoFn}`
    const logoFull = join(ctx.projectDir, logoRel)

    if (existsSync(logoFull)) {
      const hash = ctx.sha256File(logoFull)
      if (hash && logoHashes.has(hash)) {
        findings.push({
          file: logoRel,
          message: 'is the template\'s generic logo',
          fix: `Replace ${logoRel} with your lab or institution logo (or update brandLogoFn).`,
        })
      }
    }

    for (const adFile of ['public/helpus.svg', 'public/helpus.png']) {
      const full = join(ctx.projectDir, adFile)
      if (existsSync(full)) {
        const hash = ctx.sha256File(full)
        if (hash && adHashes.has(hash)) {
          findings.push({
            file: adFile,
            severity: 'info',
            message: 'is the template\'s default advertisement illustration',
            fix: `Replace ${adFile} if you want custom branding on the welcome screen.`,
          })
        }
      }
    }

    return findings
  },
})

registerCheck({
  id: 'template-task',
  area: 'content',
  severity: 'warn',
  summary: 'Starter placeholder task (MyTaskView) or sample Stroop task is still wired into design.js.',
  explain: `The starter template includes components/MyTaskView.vue (placeholder buttons) and
components/StroopExpView.vue (example Stroop experiment) so you can preview how tasks work.
Before going live, replace MyTaskView with your real experiment task and remove StroopExpView
from design.js unless your study actually runs the sample Stroop task.`,
  run(ctx) {
    const findings = []
    if (!ctx.designText) return findings
    const cleanDesign = stripJsComments(ctx.designText)

    // Check if MyTaskView is referenced in design.js and still has placeholder copy
    if (/\bMyTaskView\b/.test(cleanDesign)) {
      const taskText = ctx.readText('components/MyTaskView.vue')
      if (taskText && TASK_PLACEHOLDER_PATTERNS.some(p => p.test(taskText))) {
        findings.push({
          file: 'components/MyTaskView.vue',
          message: 'still contains the starter placeholder task and is active in design.js',
          fix: 'Implement your experiment task in MyTaskView.vue or replace it with your own task view in design.js.',
        })
      }
    }

    // Check if the example StroopExpView is still pushed in design.js
    const stroopMatch = /component\s*:\s*(?:markRaw\(\s*)?['"]?StroopExpView['"]?\s*\)?/.exec(cleanDesign)
    if (stroopMatch) {
      findings.push({
        file: 'design.js',
        line: lineAt(cleanDesign, stroopMatch.index),
        message: 'still includes the starter example task (StroopExpView)',
        fix: 'Remove StroopExpView from design.js unless your experiment intentionally uses it.',
      })
    }

    return findings
  },
})

registerCheck({
  id: 'placeholder-config',
  area: 'content',
  severity: 'warn',
  summary: 'Lab URL, package name, or consent contact details still use starter placeholder values.',
  explain: `The starter ships with placeholder values such as VITE_LAB_URL=https://mylab.edu and
package name "my-smile-experiment". Update these so participants see real lab links and
your study metadata is identifiable in exports and logs.`,
  run(ctx) {
    const findings = []

    if (ctx.env.merged.VITE_LAB_URL && /mylab\.edu/i.test(ctx.env.merged.VITE_LAB_URL)) {
      findings.push({
        file: ctx.env.sources.VITE_LAB_URL || '.env',
        message: `VITE_LAB_URL is still the placeholder "${ctx.env.merged.VITE_LAB_URL}"`,
        fix: 'Set VITE_LAB_URL to your lab or study homepage.',
      })
    }

    if (ctx.designText) {
      const m = /setRuntimeConfig\(\s*['"]labURL['"]\s*,\s*['"]([^'"]*mylab\.edu[^'"]*)['"]\s*\)/i.exec(ctx.designText)
      if (m) {
        findings.push({
          file: 'design.js',
          line: lineAt(ctx.designText, m.index),
          message: `labURL runtime config is still the placeholder "${m[1]}"`,
          fix: 'Update api.setRuntimeConfig(\'labURL\', ...) to your real lab URL.',
        })
      }
    }

    if (ctx.pkg?.name === 'my-smile-experiment') {
      findings.push({
        file: 'package.json',
        message: 'package name is still the starter default "my-smile-experiment"',
        fix: 'Set "name" in package.json to a descriptive slug for this study.',
      })
    }

    const consent = ctx.readText('components/InformedConsentText.vue')
    if (consent && !CONSENT_PLACEHOLDER_PATTERNS.some(p => p.test(consent))) {
      const todoMatch = /\b(?:TODO|FIXME|TBD|example\.com|mylab\.edu|\[INSERT[^\]]*\])\b/i.exec(consent)
      if (todoMatch) {
        findings.push({
          file: 'components/InformedConsentText.vue',
          line: lineAt(consent, todoMatch.index),
          message: `contains unfinished placeholder text ("${todoMatch[0]}")`,
          fix: 'Replace placeholder contact or protocol details in components/InformedConsentText.vue.',
        })
      }
    }

    return findings
  },
})
