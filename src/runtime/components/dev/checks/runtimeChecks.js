/**
 * Browser-side runtime checks for the dev tools' Checks panel (#65).
 *
 * Inspects loaded `document.styleSheets` for unlayered third-party stylesheets
 * (from node_modules or external links) whose unlayered rules target bare
 * controls or common class names used by SMILE's built-in components.
 */

const COLLISION_SELECTOR = /(?:^|[\s>+~])(?:button|input|select|textarea|\.(?:btn|card|container|hidden|sd-[\w-]+))(?=$|[\s.:#[>+~,])/

const SMILE_INTERNAL_PATTERNS = [
  /\/src\/runtime\/css\//,
  /\/@nyuccl\/smile-nuxt\//,
  /vue-sonner/,
  /rrweb/,
  /fonts\.googleapis\.com/,
  /smile-dev-docs-css/,
]

function isSmileOwnedSheet(href, ownerNode) {
  const id = ownerNode?.getAttribute?.('data-vite-dev-id') || href || ''
  if (!id) return true
  return SMILE_INTERNAL_PATTERNS.some(re => re.test(id))
}

function isVendorSheet(href, ownerNode) {
  const id = ownerNode?.getAttribute?.('data-vite-dev-id') || href || ''
  return id.includes('/node_modules/') || (/^https?:\/\//.test(href || '') && !id.includes('fonts.googleapis.com'))
}

function displaySheetName(href, ownerNode) {
  const raw = ownerNode?.getAttribute?.('data-vite-dev-id') || href || '(inline stylesheet)'
  const nm = raw.indexOf('/node_modules/')
  if (nm !== -1) return raw.slice(nm + '/node_modules/'.length).split('?')[0]
  return raw
}

/**
 * Inspects `doc.styleSheets` for unlayered vendor CSS rules that can override
 * Tailwind layers on SMILE's built-in components.
 *
 * @param {Document} [doc] - Defaults to global `document`
 * @returns {Array<object>} Runtime check findings
 */
export function runRuntimeStyleChecks(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !doc.styleSheets) return []
  const findings = []

  for (const sheet of Array.from(doc.styleSheets)) {
    const href = sheet.href || ''
    const ownerNode = sheet.ownerNode
    if (isSmileOwnedSheet(href, ownerNode)) continue
    if (!isVendorSheet(href, ownerNode)) continue

    let rules
    try {
      rules = sheet.cssRules
    }
    catch {
      // Cross-origin stylesheet cannot be inspected
      continue
    }
    if (!rules || rules.length === 0) continue

    const unlayeredHits = []
    for (const rule of Array.from(rules)) {
      // Skip @layer blocks (CSSLayerBlockRule has type 0 / constructor name CSSLayerBlockRule or `name` property + cssRules)
      if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) continue
      if (rule.constructor?.name === 'CSSLayerBlockRule') continue
      if (rule.selectorText && COLLISION_SELECTOR.test(rule.selectorText)) {
        unlayeredHits.push(rule.selectorText.trim())
        if (unlayeredHits.length >= 3) break
      }
    }

    if (unlayeredHits.length > 0) {
      const sheetName = displaySheetName(href, ownerNode)
      findings.push({
        id: 'runtime-unlayered-stylesheet',
        area: 'styles',
        areaLabel: 'Styles',
        severity: 'warn',
        runtime: true,
        file: sheetName,
        message: `loaded stylesheet is not in a cascade layer and targets ${unlayeredHits.slice(0, 3).map(s => `"${s}"`).join(', ')}`,
        fix: `Import this stylesheet in assets/css/app.css as \`@import '${sheetName}' layer(vendor);\`.`,
      })
    }
  }

  return findings
}
