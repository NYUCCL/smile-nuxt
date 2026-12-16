/**
 * Timeline checks: static inspection of design.js for essential routes
 * (consent, withdraw, thanks), duplicate route names/paths, and missing
 * string component references.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { lineAt } from '../context.js'
import { stripJsComments } from '../env.js'
import { registerCheck } from '../registry.js'

/**
 * Extracts route objects passed to `pushSeqView(...)` / `registerView(...)`
 * in `design.js` with their line numbers.
 *
 * @param {string} src - Raw `design.js` contents
 * @returns {Array<{ method: string, name?: string, path?: string, componentString?: string, line: number, raw: string }>} Parsed route descriptors
 */
export function parseDesignRoutes(src) {
  const routes = []
  const clean = stripJsComments(src)
  const callRe = /\.(pushSeqView|registerView)\s*\(\s*\{/g
  let match

  while ((match = callRe.exec(clean)) !== null) {
    const startIdx = match.index + match[0].length - 1
    // Find matching closing brace
    let depth = 0
    let quote = null
    let endIdx = -1
    for (let i = startIdx; i < clean.length; i++) {
      const ch = clean[i]
      if (quote) {
        if (ch === '\\') {
          i++
          continue
        }
        if (ch === quote) quote = null
        continue
      }
      if (ch === '\'' || ch === '"' || ch === '`') {
        quote = ch
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          endIdx = i
          break
        }
      }
    }
    if (endIdx === -1) continue

    const body = clean.slice(startIdx + 1, endIdx)
    const nameMatch = /(?:^\s*|[,\n{]\s*)name\s*:\s*['"]([^'"]+)['"]/.exec(body)
    const pathMatch = /(?:^\s*|[,\n{]\s*)path\s*:\s*['"]([^'"]+)['"]/.exec(body)
    const compStrMatch = /(?:^\s*|[,\n{]\s*)component\s*:\s*['"]([^'"]+)['"]/.exec(body)

    routes.push({
      method: match[1],
      name: nameMatch?.[1],
      path: pathMatch?.[1],
      componentString: compStrMatch?.[1],
      line: lineAt(clean, match.index),
      raw: body,
    })
  }

  return routes
}

/**
 * Scans installed `smile-lib-*` packages in `node_modules` for component `.vue` basenames.
 *
 * @param {string} projectDir - Project root directory
 * @returns {Set<string>} Component names exported by installed smile-lib-* packages
 */
function scanSmileLibComponents(projectDir) {
  const names = new Set()
  const nm = join(projectDir, 'node_modules')
  if (!existsSync(nm)) return names

  const dirsToCheck = []
  try {
    for (const entry of readdirSync(nm, { withFileTypes: true })) {
      if (entry.name.startsWith('smile-lib-')) {
        dirsToCheck.push(join(nm, entry.name))
      }
      else if (entry.name.startsWith('@')) {
        const scopeDir = join(nm, entry.name)
        try {
          for (const sub of readdirSync(scopeDir, { withFileTypes: true })) {
            if (sub.name.startsWith('smile-lib-')) {
              dirsToCheck.push(join(scopeDir, sub.name))
            }
          }
        }
        catch { /* ignore */ }
      }
    }
  }
  catch { /* ignore */ }

  function walkVue(dir) {
    if (!existsSync(dir)) return
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walkVue(p)
        else if (e.isFile() && e.name.endsWith('.vue')) names.add(e.name.slice(0, -4))
      }
    }
    catch { /* ignore */ }
  }

  for (const pkgDir of dirsToCheck) {
    walkVue(join(pkgDir, 'dist/runtime/components'))
    walkVue(join(pkgDir, 'src/runtime/components'))
  }
  return names
}

registerCheck({
  id: 'timeline-essential-routes',
  area: 'timeline',
  severity: 'warn',
  summary: 'design.js is missing an essential consent, withdraw, or thanks route.',
  explain: `A standard SMILE experiment timeline should register:
- a consent route (meta: { setConsented: true } or InformedConsentView),
- a withdraw route (meta: { requiresWithdraw: true } or WithdrawView), and
- a thanks/completion route (meta: { requiresDone: true } or ThanksView).
Missing any of these can break navigation guards or leave participants unable to withdraw or finish.`,
  run(ctx) {
    if (!ctx.designText) {
      return [{
        file: 'design.js',
        severity: 'error',
        message: 'design.js not found in project root',
        fix: 'Create a design.js file exporting createTimeline(api).',
      }]
    }

    const routes = parseDesignRoutes(ctx.designText)
    const findings = []

    const hasConsent = routes.some(r => /\bsetConsented\s*:\s*true\b/.test(r.raw) || r.componentString === 'InformedConsentView' || r.name === 'consent')
    const hasWithdraw = routes.some(r => /\brequiresWithdraw\s*:\s*true\b/.test(r.raw) || r.componentString === 'WithdrawView' || r.name === 'withdraw')
    const hasThanks = routes.some(r => /\brequiresDone\s*:\s*true\b/.test(r.raw) || r.componentString === 'ThanksView' || r.name === 'thanks')

    const anonMode = String(ctx.env.merged.VITE_ANONYMOUS_MODE || '').toLowerCase() === 'true'
    if (!hasConsent && !anonMode) {
      findings.push({
        file: 'design.js',
        message: 'no consent route found (InformedConsentView or meta.setConsented: true)',
        fix: 'Add an InformedConsentView route with meta: { setConsented: true } to design.js.',
      })
    }
    if (!hasWithdraw) {
      findings.push({
        file: 'design.js',
        message: 'no withdraw route found (WithdrawView or meta.requiresWithdraw: true)',
        fix: 'Register a WithdrawView route with meta: { requiresWithdraw: true } in design.js.',
      })
    }
    if (!hasThanks) {
      findings.push({
        file: 'design.js',
        message: 'no completion/thanks route found (ThanksView or meta.requiresDone: true)',
        fix: 'Add a ThanksView route with meta: { requiresDone: true } to design.js.',
      })
    }

    return findings
  },
})

registerCheck({
  id: 'timeline-duplicate-routes',
  area: 'timeline',
  severity: 'error',
  summary: 'design.js registers duplicate route names or paths.',
  explain: `Timeline.pushSeqView() and Timeline.registerView() throw DuplicateNameError /
DuplicatePathError at runtime if two routes share the same name or path. Catching duplicates
statically prevents a crash on page load.`,
  run(ctx) {
    if (!ctx.designText) return []
    const routes = parseDesignRoutes(ctx.designText)
    const findings = []
    const seenNames = new Map()
    const seenPaths = new Map()

    for (const r of routes) {
      if (r.name) {
        if (seenNames.has(r.name)) {
          findings.push({
            file: 'design.js',
            line: r.line,
            message: `duplicate route name "${r.name}" (first declared on line ${seenNames.get(r.name)})`,
            fix: 'Give every route in design.js a unique `name`.',
          })
        }
        else {
          seenNames.set(r.name, r.line)
        }
      }
      if (r.path) {
        if (seenPaths.has(r.path)) {
          findings.push({
            file: 'design.js',
            line: r.line,
            message: `duplicate route path "${r.path}" (first declared on line ${seenPaths.get(r.path)})`,
            fix: 'Give every route in design.js a unique `path`.',
          })
        }
        else {
          seenPaths.set(r.path, r.line)
        }
      }
    }

    return findings
  },
})

registerCheck({
  id: 'timeline-missing-component',
  area: 'timeline',
  severity: 'error',
  summary: 'design.js references a string component name that does not exist.',
  explain: `Built-in views (e.g. 'InformedConsentView') and global components can be referenced
by string name in design.js. A typo or removed component renders a blank screen at runtime.`,
  run(ctx) {
    if (!ctx.designText) return []
    const routes = parseDesignRoutes(ctx.designText)
    const libComponents = scanSmileLibComponents(ctx.projectDir)
    const findings = []

    for (const r of routes) {
      if (!r.componentString) continue
      const name = r.componentString
      if (
        ctx.builtinViewNames.has(name)
        || ctx.builtinPrimitiveNames.has(name)
        || ctx.localComponentNames.has(name)
        || libComponents.has(name)
      ) {
        continue
      }
      findings.push({
        file: 'design.js',
        line: r.line,
        message: `route "${r.name || r.path || '?'}" references unknown component "${name}"`,
        fix: `Check the spelling of "${name}", import it with markRaw(...), or create components/${name}.vue.`,
      })
    }

    return findings
  },
})
