/**
 * Styles checks: unlayered vendor CSS from node_modules, unscoped collisions
 * with built-in selectors, and WCAG AA contrast validation for custom theme tokens.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PARTICIPANT_CONTRAST_PAIRS, contrast, tokensIn } from '../color.js'
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

const TAILWIND_IMPORTS = new Set(['tailwindcss', 'tw-animate-css'])

function isBareSpecifier(spec) {
  return Boolean(spec) && !spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('~') && !spec.startsWith('@/') && !spec.startsWith('#') && !/^https?:\/\//i.test(spec)
}

/**
 * Strips `@layer name { ... }` blocks from CSS so only unlayered rules remain.
 */
function stripLayeredBlocks(css) {
  let out = ''
  let i = 0
  while (i < css.length) {
    if (css.startsWith('@layer', i)) {
      // Distinguish `@layer a, b;` (statement) from `@layer name { ... }` (block)
      let j = i + 6
      while (j < css.length && css[j] !== '{' && css[j] !== ';') j++
      if (css[j] === ';') {
        out += css.slice(i, j + 1)
        i = j + 1
        continue
      }
      if (css[j] === '{') {
        let depth = 0
        for (; j < css.length; j++) {
          if (css[j] === '{') depth++
          else if (css[j] === '}') {
            depth--
            if (depth === 0) {
              // Preserve newlines so line numbers stay accurate
              out += css.slice(i, j + 1).replace(/[^\n]/g, ' ')
              i = j + 1
              break
            }
          }
        }
        continue
      }
    }
    out += css[i]
    i++
  }
  return out
}

registerCheck({
  id: 'unlayered-vendor-css',
  area: 'styles',
  severity: 'warn',
  summary: 'Third-party CSS imported from node_modules is not in a cascade layer and can override SMILE built-ins.',
  explain: `SMILE uses Tailwind CSS v4, which puts styles in CSS cascade layers (@layer theme, base,
components, utilities). In CSS, any unlayered stylesheet beats EVERY layered rule regardless of
specificity. Importing a library's CSS directly in a component or without layer(...) lets its
.btn, .card, .container, .hidden, or bare button/input rules restyle SMILE's built-in views.

SMILE declares \`@layer vendor, theme, base, components, utilities;\` in its main stylesheet so
anything placed in \`layer(vendor)\` ranks safely below SMILE's styles.
Move the import into assets/css/app.css as:
  @import 'package/dist/style.css' layer(vendor);`,
  run(ctx) {
    const findings = []

    // 1. JS / Vue files importing third-party CSS directly
    for (const file of ctx.codeFiles) {
      if (!file.content || !file.content.includes('.css')) continue
      const clean = stripJsComments(file.content)
      for (const m of clean.matchAll(/(?:^|[\n;])\s*import\s+['"]([^'"]+\.css)['"]/g)) {
        const spec = m[1]
        if (!isBareSpecifier(spec)) continue
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          message: `'${spec}' isn't in a cascade layer and can override SMILE's built-in styles`,
          fix: `Remove this import and add \`@import '${spec}' layer(vendor);\` in assets/css/app.css.`,
        })
      }
    }

    // 2. CSS files in assets/ importing third-party CSS without layer(...)
    for (const file of ctx.cssFiles) {
      if (!file.content || !file.content.includes('@import')) continue
      const clean = file.content.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
      for (const m of clean.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"](?:\s*\))?([^;\n]*);/g)) {
        const spec = m[1]
        const tail = m[2] || ''
        if (!isBareSpecifier(spec) || TAILWIND_IMPORTS.has(spec)) continue
        if (/\blayer\s*\(/.test(tail) || /\blayer\b/.test(tail)) continue
        findings.push({
          file: file.relPath,
          line: lineAt(clean, m.index),
          message: `@import '${spec}' isn't in a cascade layer and can override SMILE's built-in styles`,
          fix: `Wrap it in the vendor layer: \`@import '${spec}' layer(vendor);\``,
        })
      }
    }

    return findings
  },
})

registerCheck({
  id: 'builtin-class-collision',
  area: 'styles',
  severity: 'warn',
  summary: 'Unscoped, unlayered CSS targets bare elements or class names used by SMILE built-ins.',
  explain: `Unscoped, unlayered rules targeting bare HTML controls (button, input, select, textarea)
or common classes (.btn, .card, .container, .hidden, .sd-*) apply globally across the entire app
and override Tailwind utility layers inside SMILE's built-in views.
Use \`<style scoped>\` in Vue components, scope selectors to a wrapper class, or place global base
rules inside \`@layer base { ... }\` or \`@layer vendor { ... }\`.`,
  run(ctx) {
    const findings = []
    const COLLISION_SEL = /(?:^|[\s>+~])(?:button|input|select|textarea|\.(?:btn|card|container|hidden|sd-[\w-]+))(?=$|[\s.:#[>+~,])/

    const scanCssBlock = (css, file, lineOffset) => {
      const noComments = css.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
      const unlayered = stripLayeredBlocks(noComments)
      for (const m of unlayered.matchAll(/([^{}@;]+)\{[^{}]*\}/g)) {
        const rawSel = m[1].trim()
        if (!rawSel || rawSel.startsWith('@')) continue
        const selectors = rawSel.split(',').map(s => s.trim()).filter(Boolean)
        for (const sel of selectors) {
          // Allow rules scoped under a project-specific prefix (e.g. `.my-task button`)
          if (/^\.[\w-]+\s+/.test(sel) && !/^\.(?:btn|card|container|hidden|sd-)/.test(sel)) continue
          if (COLLISION_SEL.test(sel)) {
            findings.push({
              file,
              line: lineOffset + lineAt(unlayered, m.index) - 1,
              message: `unscoped, unlayered selector "${sel}" can override SMILE built-in controls`,
              fix: 'Add `scoped` to `<style>`, scope the selector to a task class, or wrap it in `@layer base { ... }`.',
            })
            break
          }
        }
      }
    }

    for (const file of ctx.cssFiles) {
      if (file.content) scanCssBlock(file.content, file.relPath, 1)
    }

    for (const file of ctx.codeFiles) {
      if (file.ext !== '.vue' || !file.content) continue
      for (const m of file.content.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/gi)) {
        if (/\bscoped\b/i.test(m[1])) continue
        const blockStart = m.index + m[0].indexOf('>') + 1
        scanCssBlock(m[2], file.relPath, lineAt(file.content, blockStart))
      }
    }

    return findings
  },
})

registerCheck({
  id: 'theme-contrast',
  area: 'styles',
  severity: 'warn',
  summary: 'Custom CSS theme token overrides fail WCAG AA (4.5:1) text contrast.',
  explain: `SMILE's default light and dark themes are verified against WCAG AA text contrast (4.5:1).
When a project overrides theme tokens (--background, --foreground, --primary-button, etc.) in
assets/css/app.css, low-contrast combinations make consent forms, buttons, or surveys hard to read.
Adjust the overridden token values so every text/background pair reaches at least 4.5:1 contrast.`,
  run(ctx) {
    if (ctx.cssFiles.length === 0) return []

    const mainCssPath = join(ctx.runtimeDir, 'css/main.css')
    if (!existsSync(mainCssPath)) return []
    const mainCss = readFileSync(mainCssPath, 'utf-8')

    const baseLight = tokensIn(mainCss, s => s.includes(':root') || s.includes('.light'))
    const baseDark = { ...baseLight, ...tokensIn(mainCss, s => s.includes('.dark')) }

    const customLight = {}
    const customDark = {}
    const tokenFiles = {}

    for (const file of ctx.cssFiles) {
      if (!file.content) continue
      const lt = tokensIn(file.content, s => s.includes(':root') || s.includes('.light'))
      const dk = tokensIn(file.content, s => s.includes('.dark'))
      for (const [k, v] of Object.entries(lt)) {
        customLight[k] = v
        tokenFiles[`light:${k}`] = file.relPath
      }
      for (const [k, v] of Object.entries(dk)) {
        customDark[k] = v
        tokenFiles[`dark:${k}`] = file.relPath
      }
    }

    if (Object.keys(customLight).length === 0 && Object.keys(customDark).length === 0) {
      return []
    }

    const AA = 4.5
    const findings = []
    const modes = [
      { name: 'light', tokens: { ...baseLight, ...customLight }, custom: customLight },
      { name: 'dark', tokens: { ...baseDark, ...customDark }, custom: { ...customLight, ...customDark } },
    ]

    for (const mode of modes) {
      for (const [fg, bg] of PARTICIPANT_CONTRAST_PAIRS) {
        if (!(fg in mode.custom) && !(bg in mode.custom)) continue
        try {
          const ratio = contrast(mode.tokens, fg, bg)
          if (ratio < AA) {
            const file = tokenFiles[`${mode.name}:${fg}`] || tokenFiles[`${mode.name}:${bg}`] || tokenFiles[`light:${fg}`] || tokenFiles[`light:${bg}`]
            findings.push({
              file,
              message: `${mode.name} theme contrast for --${fg} on --${bg} is ${ratio.toFixed(2)}:1 (below WCAG AA ${AA}:1)`,
              fix: `Adjust --${fg} or --${bg} in ${file || 'assets/css/app.css'} to achieve at least 4.5:1 contrast.`,
            })
          }
        }
        catch {
          // Ignore unrecognized CSS color syntax (e.g. hsl(), named colors) rather than false-failing
        }
      }
    }

    return findings
  },
})
