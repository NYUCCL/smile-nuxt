/**
 * Environment file parser and static `nuxt.config.*` check-ignore reader.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const KEY = /^[\w.-]+$/

/**
 * Parses a dotenv-formatted file (`KEY=value`, `#` comments, quoted values).
 * Matches `src/devconfig/envparse.ts`.
 *
 * @param {string} src - File contents
 * @returns {Record<string, string>} Parsed key/value pairs
 */
export function parseEnv(src) {
  const text = src.replace(/\r\n?/g, '\n')
  const out = {}
  let i = 0

  while (i < text.length) {
    let end = text.indexOf('\n', i)
    if (end === -1) end = text.length
    let line = text.slice(i, end).trimStart()
    let next = end + 1

    if (line.startsWith('export ')) line = line.slice(7).trimStart()
    const eq = line.indexOf('=')
    const colon = line.search(/:\s/)
    const sep = eq !== -1 && (colon === -1 || eq < colon) ? eq : colon
    const key = sep > 0 ? line.slice(0, sep).trim() : ''

    if (key && KEY.test(key) && !line.startsWith('#')) {
      let rest = line.slice(sep + 1).trimStart()
      const quote = rest[0]
      let value

      if (quote === '"' || quote === '\'' || quote === '`') {
        const startInText = end - rest.length
        const close = text.indexOf(quote, startInText + 1)
        if (close !== -1) {
          const lineEnd = text.indexOf('\n', close)
          const after = text.slice(close + 1, lineEnd === -1 ? text.length : lineEnd)
          if (/^\s*(?:#.*)?$/.test(after)) {
            value = text.slice(startInText + 1, close)
            next = lineEnd === -1 ? text.length : lineEnd + 1
          }
        }
        if (value !== undefined && quote === '"') value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r')
      }

      if (value === undefined) {
        const hash = rest.indexOf('#')
        if (hash !== -1) rest = rest.slice(0, hash)
        value = rest.trim()
      }
      out[key] = value
    }
    i = next
  }
  return out
}

/**
 * Reads all standard SMILE env files from `envDir` and returns both per-file maps
 * and a merged view (`.env` < `.env.production` < `.env.local` < `.env.production.local`).
 *
 * @param {string} envDir - Directory containing env files
 * @returns {{ files: Record<string, { path: string, exists: boolean, values: Record<string, string>, raw: string }>, merged: Record<string, string>, sources: Record<string, string> }} Parsed project env files and merged values
 */
export function readProjectEnv(envDir) {
  const names = ['.env', '.env.production', '.env.local', '.env.production.local', '.env.git.local']
  const files = {}
  const merged = {}
  const sources = {}

  for (const name of names) {
    const filePath = join(envDir, name)
    if (existsSync(filePath)) {
      let raw = ''
      try {
        raw = readFileSync(filePath, 'utf-8')
      }
      catch { /* unreadable */ }
      const values = parseEnv(raw)
      files[name] = { path: filePath, exists: true, values, raw }
      for (const [k, v] of Object.entries(values)) {
        merged[k] = v
        sources[k] = name
      }
    }
    else {
      files[name] = { path: filePath, exists: false, values: {}, raw: '' }
    }
  }

  return { files, merged, sources }
}

/**
 * Extracts a balanced `{ ... }` block starting at `openBraceIndex`.
 * Handles single/double/template strings and `//` / `/*` comments.
 *
 * @param {string} src - Source code
 * @param {number} openBraceIndex - Index of `{`
 * @returns {string | null} Contents inside the outer braces, or null if unbalanced
 */
function extractBracedBlock(src, openBraceIndex) {
  let depth = 0
  let quote = null
  let inLineComment = false
  let inBlockComment = false

  for (let i = openBraceIndex; i < src.length; i++) {
    const ch = src[i]
    const next = src[i + 1]

    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false
        i++
      }
      continue
    }
    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }

    if (ch === '/' && next === '/') {
      inLineComment = true
      i++
      continue
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true
      i++
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{') {
      depth++
    }
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return src.slice(openBraceIndex + 1, i)
      }
    }
  }
  return null
}

/**
 * Strips `//` and `/* * /` comments outside of string literals.
 *
 * @param {string} src - JS/TS source snippet
 * @returns {string} Source with comments replaced by spaces
 */
export function stripJsComments(src) {
  let out = ''
  let quote = null
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1]
    if (quote) {
      out += ch
      if (ch === '\\' && i + 1 < src.length) {
        out += src[i + 1]
        i += 2
        continue
      }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch
      out += ch
      i++
      continue
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n'
        i++
      }
      i += 2
      continue
    }
    out += ch
    i++
  }
  return out
}

/**
 * Statically reads `smile.check.ignore` from `nuxt.config.{ts,js,mjs}` without
 * executing the config file.
 *
 * Supports:
 * ```ts
 * smile: {
 *   check: {
 *     ignore: {
 *       'consent-placeholder': 'pilot, no IRB text yet',
 *     },
 *   },
 * }
 * ```
 *
 * @param {string} projectDir - Project root directory
 * @returns {Record<string, string>} Map of check ID to ignore reason
 */
export function readCheckIgnoresFromNuxtConfig(projectDir) {
  const candidates = ['nuxt.config.ts', 'nuxt.config.mjs', 'nuxt.config.js']
  let src = ''
  for (const name of candidates) {
    const p = join(projectDir, name)
    if (existsSync(p)) {
      try {
        src = readFileSync(p, 'utf-8')
        break
      }
      catch { /* ignore */ }
    }
  }
  if (!src) return {}

  const clean = stripJsComments(src)
  const smileMatch = /\bsmile\s*:\s*\{/.exec(clean)
  if (!smileMatch) return {}
  const smileBlock = extractBracedBlock(clean, smileMatch.index + smileMatch[0].length - 1)
  if (!smileBlock) return {}

  const checkMatch = /\bcheck\s*:\s*\{/.exec(smileBlock)
  if (!checkMatch) return {}
  const checkBlock = extractBracedBlock(smileBlock, checkMatch.index + checkMatch[0].length - 1)
  if (!checkBlock) return {}

  const ignoreMatch = /\bignore\s*:\s*\{/.exec(checkBlock)
  if (!ignoreMatch) return {}
  const ignoreBlock = extractBracedBlock(checkBlock, ignoreMatch.index + ignoreMatch[0].length - 1)
  if (!ignoreBlock) return {}

  const ignores = {}
  const entryRe = /(?:['"]([^'"]+)['"]|([\w-]+))\s*:\s*(?:(['"])((?:\\.|(?!\3)[^\\])*)\3|(true))/g
  for (const m of ignoreBlock.matchAll(entryRe)) {
    const id = m[1] || m[2]
    const reason = m[5] === 'true'
      ? 'ignored in nuxt.config'
      : (m[4] || '').replace(/\\(['"\\])/g, '$1')
    if (id) ignores[id] = reason
  }
  return ignores
}
