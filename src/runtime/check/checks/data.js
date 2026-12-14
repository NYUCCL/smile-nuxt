/**
 * Data checks: legacy/risky sync env settings, views that never record data,
 * and large inline binary/base64 payloads saved directly to the participant record.
 */
import { lineAt } from '../context.js'
import { registerCheck } from '../registry.js'

const NON_DATA_VIEW_PATTERNS = [
  /consent/i,
  /debrief/i,
  /welcome/i,
  /advert/i,
  /instruct/i,
  /thanks/i,
  /withdraw/i,
  /window/i,
  /header|footer|nav|modal|banner|card|icon/i,
]

registerCheck({
  id: 'legacy-sync-env',
  area: 'data',
  severity: 'warn',
  summary: 'Legacy or restrictive data-saving env setting (VITE_AUTO_SAVE_DATA or low VITE_MAX_WRITES).',
  explain: `SMILE saves participant data automatically about a second after every change (up to
10,000 saves by default). Leaving VITE_AUTO_SAVE_DATA=false or a low VITE_MAX_WRITES (< 2000)
from an older config can stop data saving partway through a long experiment.`,
  run(ctx) {
    const findings = []
    if (String(ctx.env.merged.VITE_AUTO_SAVE_DATA || '').toLowerCase() === 'false') {
      findings.push({
        file: ctx.env.sources.VITE_AUTO_SAVE_DATA || '.env',
        message: 'VITE_AUTO_SAVE_DATA=false is set (deprecated; data auto-saves by default)',
        fix: 'Remove VITE_AUTO_SAVE_DATA from your env files.',
      })
    }
    const maxRaw = ctx.env.merged.VITE_MAX_WRITES
    if (maxRaw !== undefined && maxRaw !== '') {
      const maxNum = Number(maxRaw)
      if (!Number.isNaN(maxNum) && maxNum > 0 && maxNum < 2000) {
        findings.push({
          file: ctx.env.sources.VITE_MAX_WRITES || '.env',
          message: `VITE_MAX_WRITES is ${maxNum}, which a long study can exhaust and stop saving`,
          fix: 'Remove VITE_MAX_WRITES to use the default (10000), or raise it.',
        })
      }
    }
    return findings
  },
})

registerCheck({
  id: 'view-no-data-recording',
  area: 'data',
  severity: 'info',
  summary: 'Custom experiment view in design.js does not call any data recording API.',
  explain: `Custom task views typically record responses via api.recordPageData(), api.recordData(),
api.recordForm(), api.data, or api.steps. If a task view omits all of these, participant responses
on that screen will not be saved. (Informational: static instruction or transition screens do not
need to record data.)`,
  run(ctx) {
    if (!ctx.designText) return []
    const findings = []

    // Find custom component imports in design.js
    const imported = new Map()
    for (const m of ctx.designText.matchAll(/import\s+(\w+)\s+from\s+['"]\.\/(components\/[^'"]+\.vue)['"]/g)) {
      imported.set(m[1], m[2])
    }

    for (const [ident, relPath] of imported.entries()) {
      // Must be referenced in a pushSeqView / registerView component field
      const usedAsView = new RegExp(`component\\s*:\\s*(?:markRaw\\(\\s*)?${ident}\\b`).test(ctx.designText)
      if (!usedAsView) continue
      if (NON_DATA_VIEW_PATTERNS.some(re => re.test(ident) || re.test(relPath))) continue

      const src = ctx.readText(relPath)
      if (!src) continue
      const recordsData = /\b(?:recordPageData|recordData|recordForm|recordWindowEvent|setConditionByName)\s*\(|\bapi\.data\b|\bapi\.steps\b|\bapi\.persist\b|\bstore\.data\b/.test(src)
      if (!recordsData) {
        findings.push({
          file: relPath,
          message: `view "${ident}" does not appear to record any data (no recordPageData / recordData / recordForm / api.steps)`,
          fix: 'Call api.recordPageData(...) (or api.steps) if this view collects participant responses; otherwise ignore this info check.',
        })
      }
    }

    return findings
  },
})

registerCheck({
  id: 'large-inline-data',
  area: 'data',
  severity: 'warn',
  summary: 'Project code appears to store base64/image data URLs inside the participant record.',
  explain: `Storing canvas snapshots or base64-encoded images (data:image/... or toDataURL())
directly in api.recordPageData() or api.data can quickly exceed the 4 MB per-save payload limit on
serverless hosts (Vercel) and bloat database exports. Store lightweight parameters or upload
media separately instead.`,
  run(ctx) {
    const findings = []
    for (const file of ctx.codeFiles) {
      if (!file.content) continue
      // Flag toDataURL() or data:image/ used in the same file as recordPageData / api.data
      const hasDataWrite = /\b(?:recordPageData|recordData|api\.data|store\.data)\b/.test(file.content)
      if (!hasDataWrite) continue
      const m = /toDataURL\s*\(|['"]data:(?:image|audio|video)\//.exec(file.content)
      if (m) {
        findings.push({
          file: file.relPath,
          line: lineAt(file.content, m.index),
          message: 'encodes inline media/base64 data in a view that writes to the participant record',
          fix: 'Avoid saving base64 images/audio directly in api.recordPageData() or api.data; save compact coordinates or references instead.',
        })
      }
    }
    return findings
  },
})
