/**
 * Randomization & reproducibility checks: flags unseeded Math.random() calls
 * in experiment code.
 */
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

registerCheck({
  id: 'unseeded-math-random',
  area: 'randomization',
  severity: 'warn',
  summary: 'Project code uses Math.random() instead of SMILE\'s seeded randomization helpers.',
  explain: `SMILE seeds randomization per participant so trial orders and conditions can be
reproduced and resumed cleanly after a page reload. Calling Math.random() directly bypasses the
seed and breaks reproducibility.
Use api.randomInt(), api.shuffle(), api.sampleWithoutReplacement(), api.sampleWithReplacement(),
or stepper .shuffle() instead.`,
  run(ctx) {
    const findings = []
    for (const file of ctx.codeFiles) {
      if (!file.content || !file.content.includes('Math.random')) continue
      const clean = stripJsComments(file.content)
      for (const m of clean.matchAll(/\bMath\.random\s*\(/g)) {
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          message: 'uses Math.random(); trials will not be reproducible from the participant seed',
          fix: 'Use api.randomInt(), api.shuffle(), api.sampleWithoutReplacement(), or stepper .shuffle() instead.',
        })
      }
    }
    return findings
  },
})
