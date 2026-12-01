/**
 * Ship the docs with the module, for coding agents (plans/docs_in_dev_tools.md,
 * Phase 1). Runs in prepack, after nuxt-module-build (which empties dist/).
 *
 * Copies the docs pages in the website's sidebar (docs/.vitepress/sidebar.mjs),
 * the example components (docs/examples/*.vue) and the SVG images
 * (docs/images/ and docs/public/images/) to dist/docs/, and writes two generated files next to
 * them:
 *
 *   dist/docs/INDEX.md    every page with its title, path and description,
 *                         grouped like the website's sidebar
 *   dist/docs/index.json  the same list, as data
 *
 * A project gets them at node_modules/@nyuccl/smile-nuxt/dist/docs/, always
 * matching the installed module. The template (start/AGENTS.md and the
 * smile-docs skill) only points there.
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKIP_DIRS = new Set(['node_modules', '.vitepress', 'public', 'images', 'examples'])

// Pages on disk that aren't in the sidebar, so aren't shipped: the website's
// home page, and a draft that's commented out of the sidebar. A test checks
// every other page is in the sidebar.
export const NOT_SHIPPED = ['index.md', 'styling/animations.md']

/** Every docs page, as a path relative to docsDir ('coding/steps.md'). */
export function listPages(docsDir) {
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walk(path)
    return entry.name.endsWith('.md') ? [relative(docsDir, path)] : []
  })
  return walk(docsDir).sort()
}

/** The title (first # heading) and frontmatter description of a page. */
export function readPage(text) {
  let body = text
  let description = ''
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/)
  if (fm) {
    body = text.slice(fm[0].length)
    const line = fm[1].split('\n').find(l => l.startsWith('description:'))
    if (line) {
      const raw = line.slice('description:'.length).trim()
      try {
        description = raw.startsWith('"') ? JSON.parse(raw) : raw.replace(/^'|'$/g, '')
      }
      catch {
        description = raw
      }
    }
  }
  const heading = body.match(/^# (.+)$/m)
  const title = heading
    ? heading[1].replace(/<SmileText\s*\/>/g, 'Smile').replace(/:[a-z_]+:/g, '').trim()
    : ''
  return { title, description }
}

/** A sidebar link ('/coding/steps', '/styling/imagesvideo.md') as a page path. */
export function linkToPath(link) {
  return link.replace(/^\//, '').replace(/\.md$/, '') + '.md'
}

/**
 * The sidebar's pages, grouped like the sidebar. Each page:
 * { path, title, description }.
 */
export function buildIndex(docsDir, sidebar) {
  const pages = new Map(listPages(docsDir).map((path) => {
    const info = readPage(readFileSync(join(docsDir, path), 'utf8'))
    return [path, { path, ...info }]
  }))
  return sidebar.map(section => ({
    section: section.text,
    pages: section.items.map((item) => {
      const path = linkToPath(item.link)
      const page = pages.get(path)
      if (!page) throw new Error(`The sidebar links to ${item.link}, but docs/${path} doesn't exist`)
      return { ...page, title: page.title || item.text }
    }),
  }))
}

export function indexMarkdown(sections, version) {
  const out = [
    `# SMILE docs (@nyuccl/smile-nuxt ${version})`,
    '',
    'The documentation for the version of SMILE installed in this project, as',
    'markdown. Each line below is a page: its title, its file (relative to this',
    'folder) and what it covers. The website has the same pages, with images',
    'and live examples: https://smile.gureckislab.org',
    '',
    'Reading the pages:',
    '',
    '- A link like `/coding/steps` or `/coding/steps#navigating-through-steps`',
    '  is the file `coding/steps.md` here (the part after `#` is a heading).',
    '- Outside code blocks, `<SmileText/>` is the word Smile and',
    '  `<GureckisLabText/>` is \'the Gureckis Lab\'. `<ComponentViewer>` and',
    '  tags ending in `Example` show live examples on the website; their code',
    '  is in `examples/` (for example `examples/ButtonVariantsExample.vue`).',
    '- The diagrams (SVG) and a few screenshots (WebP) are in `images/`.',
    '  Other screenshots aren\'t included; the website has them.',
    '- When a page and the code disagree, the code wins: it is in',
    '  `../runtime/` (composables in `composables/`, components in',
    '  `components/`).',
    '',
  ]
  for (const { section, pages } of sections) {
    out.push(`## ${section}`, '')
    for (const p of pages) {
      out.push(`- **${p.title}** (\`${p.path}\`)${p.description ? `: ${p.description}` : ''}`)
    }
    out.push('')
  }
  return out.join('\n')
}

/** Strip frontmatter, fenced code blocks, and inline code from markdown before scanning for rendered icon tags. */
function stripMarkdownCode(text) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '')
  const kept = []
  let fence = null
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*(`{3,}|~{3,})/)
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) {
        fence = null
      }
    }
    else if (m) {
      fence = m[1]
    }
    else {
      kept.push(line)
    }
  }
  return kept.join('\n').replace(/`[^`]+`/g, '')
}

/**
 * Scan shipped docs pages and example components for `<i-{collection}-{name} />`
 * tags and extract only those icons' SVG bodies from `@iconify/json`.
 * Throws if a referenced icon is missing from `@iconify/json`.
 */
export function extractDocsIcons(docsDir, pagePaths) {
  const refs = new Set()
  const scan = (text) => {
    for (const m of text.matchAll(/<i-([a-z0-9]+)-([a-z0-9-]+)(?=[\s/>])/g)) {
      refs.add(`${m[1]}:${m[2]}`)
    }
  }

  for (const path of pagePaths) {
    scan(stripMarkdownCode(readFileSync(join(docsDir, path), 'utf8')))
  }
  const examplesDir = join(docsDir, 'examples')
  for (const file of readdirSync(examplesDir).filter(f => f.endsWith('.vue'))) {
    scan(readFileSync(join(examplesDir, file), 'utf8'))
  }

  const collections = new Map()
  const icons = {}
  const missing = []
  for (const id of [...refs].sort()) {
    const [col, name] = id.split(':')
    if (!collections.has(col)) {
      let jsonPath
      try {
        jsonPath = require.resolve(`@iconify/json/json/${col}.json`)
      }
      catch {
        missing.push(id)
        continue
      }
      collections.set(col, JSON.parse(readFileSync(jsonPath, 'utf8')))
    }
    const data = collections.get(col)
    let entry = data.icons?.[name]
    let alias = data.aliases?.[name]
    let guard = 0
    while (!entry && alias && guard++ < 8) {
      entry = data.icons?.[alias.parent]
      alias = entry ? null : data.aliases?.[alias.parent]
    }
    if (!entry?.body) {
      missing.push(id)
      continue
    }
    icons[id] = {
      body: entry.body,
      width: entry.width ?? data.width ?? 24,
      height: entry.height ?? data.height ?? 24,
    }
  }
  if (missing.length) {
    throw new Error(`Docs reference unknown Iconify icon(s): ${missing.join(', ')}`)
  }
  return icons
}

export async function buildAgentDocs({ docsDir = join(repoRoot, 'docs'), outDir = join(repoRoot, 'dist/docs') } = {}) {
  const { sidebar } = await import(pathToFileURL(join(docsDir, '.vitepress/sidebar.mjs')).href)
  const { version } = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const sections = buildIndex(docsDir, sidebar)
  const pagePaths = sections.flatMap(s => s.pages.map(p => p.path))

  rmSync(outDir, { recursive: true, force: true })
  for (const path of pagePaths) {
    mkdirSync(dirname(join(outDir, path)), { recursive: true })
    cpSync(join(docsDir, path), join(outDir, path))
  }
  // The examples as a project would write them (what the website shows).
  const { forReaders } = await import(pathToFileURL(join(docsDir, '.vitepress/theme/forReaders.js')).href)
  mkdirSync(join(outDir, 'examples'), { recursive: true })
  for (const file of readdirSync(join(docsDir, 'examples')).filter(f => f.endsWith('.vue'))) {
    writeFileSync(join(outDir, 'examples', file), forReaders(readFileSync(join(docsDir, 'examples', file), 'utf8')))
  }
  // Inline SVG definitions for every <i-{set}-{name} /> icon rendered in the
  // docs pages and example components, so Docs mode shows them offline without
  // shipping the full @iconify/json dataset.
  const icons = extractDocsIcons(docsDir, pagePaths)
  writeFileSync(join(outDir, 'icons.json'), JSON.stringify(icons, null, 2) + '\n')
  // The diagrams: small, and drawn as SVG, so agents can read them too and
  // the dev tools' Docs mode can show them offline. Screenshots saved as WebP
  // (small) ship too, so Docs mode shows them; PNG/JPEG screenshots stay out.
  mkdirSync(join(outDir, 'images'), { recursive: true })
  for (const dir of ['images', 'public/images']) {
    for (const file of readdirSync(join(docsDir, dir)).filter(f => /\.(?:svg|webp)$/.test(f))) {
      cpSync(join(docsDir, dir, file), join(outDir, 'images', file))
    }
  }
  writeFileSync(join(outDir, 'INDEX.md'), indexMarkdown(sections, version))
  writeFileSync(join(outDir, 'index.json'), JSON.stringify({ version, sections }, null, 2) + '\n')
  const count = sections.reduce((n, s) => n + s.pages.length, 0)
  return { count, outDir, iconCount: Object.keys(icons).length }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { count, outDir } = await buildAgentDocs()
  console.log(`  ✔  ${count} docs pages copied to ${relative(repoRoot, outDir)}/ (INDEX.md, index.json)`)
}
