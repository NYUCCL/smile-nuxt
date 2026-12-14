/**
 * Thin wrapper around the shared WCAG color contrast toolkit in
 * `src/runtime/check/color.js`, adding `readCss()` relative to the repo root.
 */
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'

export { tokensIn, toOklab, contrast, PARTICIPANT_CONTRAST_PAIRS } from '../../src/runtime/check/color.js'

export function readCss(relativeToRepo) {
  return readFileSync(resolvePath(__dirname, '../..', relativeToRepo), 'utf8')
}
