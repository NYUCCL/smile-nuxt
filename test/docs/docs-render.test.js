import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, it, expect } from 'vitest'
import { buildAgentDocs } from '../../scripts/build-agent-docs.mjs'
import { createDocs, loadHighlighter, prepareMarkdown, renderIconTags, resolveTarget, slugify, websiteUrl } from '../../src/runtime/server/dev/renderDocs.js'

/**
 * The dev tools' Docs mode renderer (src/runtime/server/dev/renderDocs.js),
 * and every shipped page through it.
 */

describe('docs renderer: pieces', () => {
  it('slugs headings like VitePress', () => {
    expect(slugify('The Design File (design.js)')).toBe('the-design-file-design-js')
    expect(slugify('Persisting data for the view (not just a step)')).toBe('persisting-data-for-the-view-not-just-a-step')
    expect(slugify('stepData vs stepDataLeaf')).toBe('stepdata-vs-stepdataleaf')
    expect(slugify('1. First')).toBe('_1-first')
  })

  it('makes the Vue in a page readable', () => {
    const md = '---\ndescription: "x"\n---\n\n<script setup>\nimport X from \'../examples/X.vue?raw\'\n</script>\n\n# Hi <SmileText/>\n\nWrite `<Button>` here.\n\n```vue\n<Button>kept</Button>\n```\n'
    const out = prepareMarkdown(md, 'a.md')
    expect(out).not.toContain('<script')
    expect(out).toContain('# Hi Smile')
    expect(out).toContain('`<Button>`') // inline code is literal
    expect(out).toContain('<Button>kept</Button>') // and so is fenced code
  })

  it('turns a live example into a mount marker and its source, or falls back to a website link', () => {
    const md = '<ComponentViewer\n  name="Buttons"\n  description="Some buttons"\n  :raw-code="ButtonsExampleRaw"\n  :responsive="false"\n  height="150px"\n  preview-classes="p-8"\n>\n  <ButtonsExample />\n</ComponentViewer>\n'
    const out = prepareMarkdown(md, 'styling/uikit.md', name => name === 'ButtonsExample' ? '<template>\n  <Button>Go</Button>\n</template>\n' : '')
    expect(out).toContain('<!--sd-example:{"component":"ButtonsExample","name":"Buttons","description":"Some buttons","height":"150px","responsive":false,"previewClasses":"p-8"}-->')
    expect(out).toContain('```vue\n<template>\n  <Button>Go</Button>')
    expect(out).toContain('<!--/sd-example-->')

    const fallback = prepareMarkdown(md, 'styling/uikit.md', () => '')
    expect(fallback).toContain('Live example: Buttons')
    expect(fallback).toContain(websiteUrl('styling/uikit.md'))
  })

  it('expands <i-{set}-{name} /> tags to inline SVGs while preserving classes', () => {
    const icons = { 'lucide:home': { body: '<path d="M0 0"/>', width: 24, height: 24 } }
    expect(renderIconTags('<i-lucide-home class="w-6 h-6 text-red-500" />', icons))
      .toBe('<svg viewBox="0 0 24 24" width="1.25em" height="1.25em" class="sd-docs-icon w-6 h-6 text-red-500" aria-hidden="true"><path d="M0 0"/></svg>')
    expect(renderIconTags('<i-lucide-home />', icons))
      .toContain('class="sd-docs-icon"')
    expect(renderIconTags('<i-lucide-unknown />', icons)).toBe('<i-lucide-unknown />')
    expect(renderIconTags('<i-lucide-home />', null)).toBe('<i-lucide-home />')
  })

  it('resolves links from the page they are on', () => {
    expect(resolveTarget('/coding/steps#x', 'api.md')).toEqual({ path: 'coding/steps', hash: 'x' })
    expect(resolveTarget('./steps.md', 'coding/timeline.md')).toEqual({ path: 'coding/steps.md', hash: '' })
    expect(resolveTarget('../images/a.svg', 'recruit/deploying.md')).toEqual({ path: 'images/a.svg', hash: '' })
    expect(resolveTarget('#here', 'api.md')).toEqual({ hash: 'here' })
    expect(resolveTarget('https://example.org', 'api.md')).toEqual({ external: 'https://example.org' })
  })
})

describe('docs renderer: the shipped pages', () => {
  let tmp
  let docs
  let rendered

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'smile-docs-render-'))
    await buildAgentDocs({ outDir: join(tmp, 'docs') })
    docs = createDocs(join(tmp, 'docs'))
    const paths = docs.index().sections.flatMap(s => s.pages.map(p => p.path))
    rendered = Object.fromEntries(paths.map(p => [p, docs.page(p)]))
  })

  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  const ids = page => new Set([...page.html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]))

  it('renders every page', () => {
    expect(Object.keys(rendered).length).toBeGreaterThan(30)
    for (const page of Object.values(rendered)) expect(page.html.length, page.path).toBeGreaterThan(100)
  })

  it('leaves no VitePress syntax or Vue components in the text', () => {
    const leftovers = []
    for (const page of Object.values(rendered)) {
      const text = page.html.replace(/<pre>[\s\S]*?<\/pre>/g, '').replace(/<code>[\s\S]*?<\/code>/g, '')
      for (const [re, what] of [[/^:::/m, 'a ::: container'], [/\{#[\w-]+\}/, 'a {#id}'], [/<script/, '<script>'], [/<[A-Z][A-Za-z]+[\s/>]/, 'a component tag'], [/\[\[toc\]\]/, '[[toc]]']]) {
        if (re.test(text)) leftovers.push(`${page.path}: ${what}`)
      }
    }
    expect(leftovers).toEqual([])
  })

  it('links only to pages and headings that exist', () => {
    const broken = []
    for (const page of Object.values(rendered)) {
      for (const m of page.html.matchAll(/data-docs-page="([^"]+)"(?: data-docs-hash="([^"]+)")?/g)) {
        const target = rendered[m[1]]
        if (!target) broken.push(`${page.path} -> ${m[1]}`)
        else if (m[2] && !ids(target).has(m[2])) broken.push(`${page.path} -> ${m[1]}#${m[2]}`)
      }
      for (const m of page.html.matchAll(/<a href="#([^"]+)" data-docs-hash/g)) {
        if (!ids(page).has(m[1])) broken.push(`${page.path} -> #${m[1]}`)
      }
    }
    expect(broken, 'fix these links in docs/ (VitePress does not check #anchors)').toEqual([])
  })

  it('serves the diagrams that ship, and links out for the rest', () => {
    const timeline = rendered['coding/timeline.md'].html
    expect(timeline).toContain('<img src="/__smile/docs/images/timeline.svg"')
    expect(docs.image('timeline.svg')).not.toBeNull()
    expect(docs.image('../index.json')).toBeNull()
    const recruitment = rendered['recruit/recruitment.md'].html
    expect(recruitment).toContain('class="sd-docs-figure"')
  })

  it('serves screenshots saved as WebP, with their dark copies', () => {
    const palette = rendered['coding/palette.md'].html
    expect(palette).toContain('<img src="/__smile/docs/images/command-palette.webp"')
    expect(palette).not.toContain('sd-docs-figure')
    const webp = docs.image('command-palette.webp')
    expect(Buffer.isBuffer(webp)).toBe(true)
    expect(webp.subarray(8, 12).toString()).toBe('WEBP')
    // with its dark copy, shown in dark mode
    expect(palette).toMatch(/<img src="\/__smile\/docs\/images\/command-palette\.webp"[^>]* class="sd-fig-light/)
    expect(palette).toMatch(/<img src="\/__smile\/docs\/images\/command-palette\.dark\.webp"[^>]* class="sd-fig-dark/)
    expect(docs.image('command-palette.dark.webp').subarray(8, 12).toString()).toBe('WEBP')
    expect(docs.image('nope.dark.webp')).toBeNull()
  })

  it('gives each diagram a dark copy, and leaves the logo alone', () => {
    const timeline = rendered['coding/timeline.md'].html
    expect(timeline).toContain('<img src="/__smile/docs/images/timeline.svg" alt="')
    expect(timeline).toMatch(/<img src="\/__smile\/docs\/images\/timeline\.dark\.svg"[^>]* class="sd-fig-dark/)
    const dark = docs.image('timeline.dark.svg')
    expect(dark).toContain('<rect width="760" height="610" fill="none"/>') // sits on the page
    expect(dark).not.toMatch(/fill="(?:white|#fff(?:fff)?)"/i)
    expect(docs.image('timeline.svg')).toContain('<rect width="760" height="610" fill="none"/>')
    expect(docs.image('smile.dark.svg')).toBeNull()
    expect(String(docs.image('smile.svg'))).toContain('cls-1') // the logo as it is
    expect(rendered['introduction.md'].html).not.toContain('sd-fig-dark')
  })

  it('finds a section by its words', () => {
    const [first] = docs.search('randomized node')
    expect(first).toMatchObject({ path: 'coding/timeline.md', hash: 'randomized-nodes' })
    expect(docs.search('')).toEqual([])
  })

  it('refuses paths that are not docs pages', () => {
    expect(docs.page('../package.json')).toBeNull()
    expect(docs.page('index.md')).toBeNull()
  })

  it('renders live example markers on uikit and layouts, inline icons on icons.md, and inline raw HTML on tailwind.md', () => {
    const uikit = rendered['styling/uikit.md'].html
    expect(uikit).toContain('<!--sd-example:{"component":"ButtonVariantsExample"')
    expect(uikit).toContain('<!--sd-example:{"component":"ButtonIconsExample"')
    expect(uikit).not.toContain('See it running on the website')

    const layouts = rendered['styling/layouts.md'].html
    expect(layouts).toContain('<!--sd-example:{"component":"TwoColBasicExample"')
    expect(layouts).toContain('<!--sd-example:{"component":"TwoColBasicExample2"')
    expect(layouts).not.toContain('See it running on the website')

    const icons = rendered['styling/icons.md'].html
    expect(icons).toContain('<svg viewBox="0 0 24 24"')
    expect(icons).toContain('class="sd-docs-icon"')
    expect(icons).toContain('class="sd-docs-icon text-red-500"')
    expect(icons).not.toMatch(/<i-(?:lucide|mdi|feather|heroicons)-/)

    const tailwind = rendered['styling/tailwind.md'].html
    expect(tailwind).toContain('class="sd-docs-raw-preview light"')
    expect(tailwind).not.toContain('See it running on the website')
  })
})

describe('docs renderer: code blocks', () => {
  let tmp
  let docs

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'smile-docs-code-'))
    await buildAgentDocs({ outDir: join(tmp, 'docs') })
    docs = createDocs(join(tmp, 'docs'), { highlight: await loadHighlighter() })
  })

  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  it('highlights them with Shiki, in both of the website\'s themes, with a copy button', () => {
    const html = docs.page('coding/timeline.md').html
    expect(html).toContain('class="shiki shiki-themes github-light github-dark')
    expect(html).toMatch(/--shiki-light:#[0-9A-F]{6};--shiki-dark:#[0-9A-F]{6}/i)
    expect(html).toContain('class="sd-docs-copy"')
    expect(html).toContain('<span class="sd-docs-lang">js</span>')
  })

  it('renders inline code in a callout title', () => {
    expect(docs.page('coding/timeline.md').html).toContain('<p class="sd-docs-callout-title">Why <code>markRaw()</code>?</p>')
  })
})
