const escapeAttr = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Expand `<i-{collection}-{name} ... />` Iconify component tags into inline
 * `<svg>` elements using a pre-extracted `icons.json` map. Preserves any
 * `class="..."` attribute on the original tag so Tailwind sizing/colors work.
 *
 * @param {string} text - Markdown or Vue template text
 * @param {Record<string, { body: string, width?: number, height?: number }> | null} [icons]
 * @returns {string} Text with known Iconify tags replaced by inline SVGs
 */
export function renderIconTags(text, icons) {
  if (!icons) return text
  return text.replace(/<i-([a-z0-9]+)-([a-z0-9-]+)((?:\s[^>]*|\/)?)>/g, (match, col, name, attrs = '') => {
    const icon = icons[`${col}:${name}`]
    if (!icon?.body) return match
    const extraClass = (attrs.match(/\bclass="([^"]*)"/) || [])[1] || ''
    const cls = extraClass ? `sd-docs-icon ${extraClass}` : 'sd-docs-icon'
    const width = icon.width ?? 24
    const height = icon.height ?? 24
    return `<svg viewBox="0 0 ${width} ${height}" width="1.25em" height="1.25em" class="${escapeAttr(cls)}" aria-hidden="true">${icon.body}</svg>`
  })
}
