<script setup>
/**
 * Docs mode: the SMILE docs for the installed version, inside the dev tools.
 * Dev server only: the layout loads this view only when import.meta.dev, so a
 * build (even with SMILE_DEV_TOOLS=include) has neither it nor its route.
 * Pages come from the dev-only /__smile/docs route (server/dev/docs.ts), which
 * renders the markdown that ships with the module. Links between pages stay
 * here; the page you were on comes back next time (store.dev.docsPage).
 *
 * If the route doesn't answer (no docs found in the installed module), it
 * shows the website instead.
 */
import { BookMarked, ExternalLink, Search, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import useAPI from '../../../composables/useAPI'
import { useDevTheme } from '../../../composables/useDevPalette'
import { provideDevScope } from '../../../composables/useDevScope'
import { Button } from '../../ui/button'
import DevModeLabel from '../navbar/DevModeLabel.vue'
import DevScope from '../DevScope.vue'
import DocsExampleViewer from './DocsExampleViewer.vue'
import { docsJump } from '../palette/bus'
import './docs-prose.css'

provideDevScope()

const api = useAPI()
const { mode: devMode, attrs: devThemeAttrs } = useDevTheme()
const WEBSITE = 'https://smile.gureckislab.org'
const FIRST_PAGE = 'introduction.md'

const index = ref(null) // { version, sections: [{ section, pages: [{ path, title }] }] }
const unavailable = ref(false) // no docs route: show the website
const page = ref(null) // the rendered page
const loading = ref(false)
const error = ref('')
const query = ref('')
const results = ref([])
const content = ref(null)
const searchInput = ref(null)

const current = computed(() => api.store.dev.docsPage || FIRST_PAGE)
// The page on screen. Not `current`: the palette's search sets docsPage to
// where it's going before this view has loaded it.
const shownPath = ref(null)

async function load(path, hash = '') {
  loading.value = true
  error.value = ''
  try {
    page.value = await $fetch('/__smile/docs/page', { query: { path } })
    shownPath.value = path
    api.store.dev.docsPage = path
    await nextTick()
    scrollTo(hash)
  }
  catch {
    error.value = `Couldn't load ${path}.`
  }
  finally {
    loading.value = false
  }
}

function scrollTo(hash) {
  const el = hash ? content.value?.querySelector(`[id="${CSS.escape(hash)}"]`) : null
  if (el) el.scrollIntoView({ block: 'start' })
  else content.value?.scrollTo({ top: 0 })
  updateActiveHeading()
}

// "On this page": the page's h2-h6s, with the one you're reading marked
const activeHeading = ref('')
const toc = computed(() => (page.value?.outline === false ? [] : page.value?.headings) || [])

function updateActiveHeading() {
  const main = content.value
  if (!main || !toc.value.length) {
    activeHeading.value = ''
    return
  }
  // At the bottom, the last heading is the one you're reading
  if (main.scrollTop + main.clientHeight >= main.scrollHeight - 4) {
    activeHeading.value = toc.value.at(-1).id
    return
  }
  const top = main.getBoundingClientRect().top + 96
  let active = ''
  for (const h of toc.value) {
    const el = main.querySelector(`[id="${CSS.escape(h.id)}"]`)
    if (el && el.getBoundingClientRect().top <= top) active = h.id
  }
  activeHeading.value = active
}

let scrollFrame
function onScroll() {
  cancelAnimationFrame(scrollFrame)
  scrollFrame = requestAnimationFrame(updateActiveHeading)
}

// The copy button on a code block
async function copyCode(button) {
  const code = button.parentElement?.querySelector('pre code')
  if (!code) return
  try {
    await navigator.clipboard.writeText(code.textContent)
  }
  catch {
    return
  }
  button.classList.add('is-copied')
  setTimeout(() => button.classList.remove('is-copied'), 2000)
}

// Links in a page: to another page (stay here), to a heading, or out.
function onContentClick(e) {
  const copy = e.target.closest('.sd-docs-copy')
  if (copy) {
    copyCode(copy)
    return
  }
  const link = e.target.closest('a')
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  const target = link.dataset.docsPage
  const hash = link.dataset.docsHash || ''
  if (target) {
    e.preventDefault()
    if (target === shownPath.value) scrollTo(hash)
    else load(target, hash)
  }
  else if (hash) {
    e.preventDefault()
    scrollTo(hash)
  }
}

let searchTimer
watch(query, (q) => {
  clearTimeout(searchTimer)
  if (!q.trim()) {
    results.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    try {
      results.value = await $fetch('/__smile/docs/search', { query: { q } })
    }
    catch {
      results.value = []
    }
  }, 150)
})

// Previous / next, in the sidebar's order
const allPages = computed(() => index.value?.sections.flatMap(sec => sec.pages) || [])
const position = computed(() => allPages.value.findIndex(p => p.path === current.value))
const prevPage = computed(() => (position.value > 0 ? allPages.value[position.value - 1] : null))
const nextPage = computed(() => (position.value >= 0 ? allPages.value[position.value + 1] || null : null))

// ⌘K / Ctrl+K focuses the search, as on the website
const shortcutLabel = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'

function onKeydown(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    searchInput.value?.focus()
    searchInput.value?.select()
  }
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  cancelAnimationFrame(scrollFrame)
  clearTimeout(searchTimer)
})

function openResult(result) {
  query.value = ''
  load(result.path, result.hash)
}

function clearSearch() {
  query.value = ''
  searchInput.value?.focus()
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  try {
    const data = await $fetch('/__smile/docs/index')
    // A build without the route answers with the app's HTML, not a 404
    if (!Array.isArray(data?.sections)) throw new Error('no docs route')
    index.value = data
  }
  catch {
    unavailable.value = true
    return
  }
  // A jump from the command palette's docs search, or the last page read
  const jump = docsJump.value
  docsJump.value = null
  const target = jump?.path ?? current.value
  const known = index.value.sections.some(s => s.pages.some(p => p.path === target))
  load(known ? target : FIRST_PAGE, known ? jump?.hash || '' : '')
})

// Split rendered HTML around `<!--sd-example:{...}-->...<!--/sd-example-->`
// markers so DocsExampleViewer mounts live Vue example components in place.
const pageBlocks = computed(() => {
  const html = page.value?.html || ''
  if (!html) return []
  const blocks = []
  const re = /<!--sd-example:(\{[\s\S]*?\})-->([\s\S]*?)<!--\/sd-example-->/g
  let last = 0
  for (const match of html.matchAll(re)) {
    if (match.index > last) {
      blocks.push({ type: 'html', html: html.slice(last, match.index) })
    }
    try {
      const meta = JSON.parse(match[1])
      blocks.push({ type: 'example', ...meta, codeHtml: match[2].trim() })
    }
    catch {
      blocks.push({ type: 'html', html: match[2] })
    }
    last = match.index + match[0].length
  }
  if (last < html.length) {
    blocks.push({ type: 'html', html: html.slice(last) })
  }
  return blocks
})

// The palette's docs search while Docs mode is open
watch(docsJump, (jump) => {
  if (!jump || !index.value) return
  docsJump.value = null
  if (jump.path === shownPath.value && page.value) scrollTo(jump.hash || '')
  else load(jump.path, jump.hash || '')
})
</script>

<template>
  <div
    class="sd-docs-view sd-root bg-sd-bg text-sd-text"
    :class="devMode"
    v-bind="devThemeAttrs"
  >
    <iframe
      v-if="unavailable"
      :src="WEBSITE"
      class="sd-docs-website"
      title="SMILE documentation"
    />
    <template v-else>
      <!-- The bar across the top, like developer and presentation mode's -->
      <DevScope>
        <nav class="sd-docs-bar flex items-center justify-between gap-4 w-full border-b border-sd-line h-9 px-3 text-xs">
          <div class="flex items-center gap-4 min-w-0">
            <DevModeLabel
              :icon="BookMarked"
              label="SMILE docs"
              short="Docs"
            />
          </div>
          <Button
            v-if="page"
            as="a"
            variant="toolbar"
            size="menu"
            :href="page.website"
            target="_blank"
            rel="noopener"
          >
            On the website <ExternalLink />
          </Button>
        </nav>
      </DevScope>

      <div class="sd-docs-row">
        <!-- Page list -->
        <nav
          class="sd-docs-nav bg-sd-chrome border-r border-sd-line"
          aria-label="Docs pages"
        >
          <div
            class="sd-docs-search"
          >
            <Search class="sd-docs-search-icon text-sd-text-muted" />
            <input
              ref="searchInput"
              v-model="query"
              type="search"
              placeholder="Search the docs"
              aria-label="Search the docs"
              class="bg-sd-bg border border-sd-line text-sd-text"
              data-testid="docs-search"
              @keydown.esc="clearSearch"
            >
            <kbd
              v-if="!query"
              class="sd-docs-search-key border border-sd-line text-sd-text-muted"
            >{{ shortcutLabel }}</kbd>
            <button
              v-else
              class="sd-docs-search-clear text-sd-text-muted"
              aria-label="Clear search"
              @click="clearSearch"
            >
              <X class="size-3.5" />
            </button>
          </div>
          <ul
            v-if="query.trim()"
            class="sd-docs-results"
            data-testid="docs-results"
          >
            <li
              v-if="!results.length"
              class="sd-docs-empty text-sd-text-muted"
            >
              Nothing found.
            </li>
            <li
              v-for="(r, i) in results"
              :key="`${r.path}#${r.hash}-${i}`"
            >
              <button
                class="sd-docs-result hover:bg-sd-hover"
                @click="openResult(r)"
              >
                <span class="sd-docs-result-title">{{ r.title }}<template v-if="r.heading"> › {{ r.heading }}</template></span>
                <span class="sd-docs-result-snippet text-sd-text-muted">{{ r.snippet }}</span>
              </button>
            </li>
          </ul>
          <div
            v-else-if="index"
            class="sd-docs-pages"
          >
            <section
              v-for="s in index.sections"
              :key="s.section"
              class="sd-docs-section border-sd-line"
            >
              <p class="sd-docs-section-title text-sd-text">
                {{ s.section }}
              </p>
              <button
                v-for="p in s.pages"
                :key="p.path"
                class="sd-docs-page-link"
                :class="p.path === current ? 'text-sd-accent' : 'text-sd-text-muted hover:text-sd-text'"
                :aria-current="p.path === current ? 'page' : undefined"
                @click="load(p.path)"
              >
                {{ p.title }}
              </button>
            </section>
          </div>
        </nav>

        <div class="sd-docs-column">
          <!-- The page -->
          <main
            ref="content"
            class="sd-docs-main"
            @click="onContentClick"
            @scroll.passive="onScroll"
          >
            <div
              v-if="page"
              class="sd-docs-body"
            >
              <div class="sd-docs-page">
                <p
                  v-if="error"
                  class="text-sd-error"
                >
                  {{ error }}
                </p>
                <article
                  class="sd-prose"
                  :class="{ 'sd-docs-loading': loading }"
                  data-testid="docs-page"
                >
                  <template
                    v-for="(block, idx) in pageBlocks"
                    :key="`${shownPath}-${idx}`"
                  >
                    <DocsExampleViewer
                      v-if="block.type === 'example'"
                      :component="block.component"
                      :name="block.name"
                      :description="block.description"
                      :height="block.height"
                      :responsive="block.responsive"
                      :preview-classes="block.previewClasses"
                      :code-html="block.codeHtml"
                      :initial-theme="devMode"
                    />
                    <!-- eslint-disable vue/no-v-html -- the module's own docs, rendered by server/dev/renderDocs.js -->
                    <div
                      v-else
                      v-html="block.html"
                    />
                    <!-- eslint-enable vue/no-v-html -->
                  </template>
                </article>

                <!-- Previous / next page, in sidebar order -->
                <nav
                  v-if="prevPage || nextPage"
                  class="sd-docs-pager border-t border-sd-line"
                  aria-label="Previous and next pages"
                  data-testid="docs-pager"
                >
                  <button
                    v-if="prevPage"
                    class="sd-docs-pager-link border border-sd-line hover:border-sd-accent"
                    @click="load(prevPage.path)"
                  >
                    <span class="sd-docs-pager-desc text-sd-text-muted">Previous page</span>
                    <span class="sd-docs-pager-title text-sd-accent">{{ prevPage.title }}</span>
                  </button>
                  <span v-else />
                  <button
                    v-if="nextPage"
                    class="sd-docs-pager-link sd-docs-pager-next border border-sd-line hover:border-sd-accent"
                    @click="load(nextPage.path)"
                  >
                    <span class="sd-docs-pager-desc text-sd-text-muted">Next page</span>
                    <span class="sd-docs-pager-title text-sd-accent">{{ nextPage.title }}</span>
                  </button>
                </nav>
              </div>

              <aside
                v-if="toc.length"
                class="sd-docs-toc"
                aria-label="On this page"
                data-testid="docs-toc"
              >
                <p class="sd-docs-toc-title text-sd-text">
                  On this page
                </p>
                <ul class="border-l border-sd-line">
                  <li
                    v-for="h in toc"
                    :key="h.id"
                  >
                    <a
                      :href="`#${h.id}`"
                      :data-docs-hash="h.id"
                      class="sd-docs-toc-link"
                      :class="[
                        `sd-docs-toc-${Math.min(h.level, 4)}`,
                        h.id === activeHeading ? 'sd-docs-toc-active text-sd-accent' : 'text-sd-text-muted hover:text-sd-text',
                      ]"
                      :aria-current="h.id === activeHeading ? 'location' : undefined"
                    >{{ h.text }}</a>
                  </li>
                </ul>
              </aside>
            </div>
            <p
              v-else-if="error"
              class="sd-docs-error text-sd-error"
            >
              {{ error }}
            </p>
          </main>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Laid out like the website (VitePress): page list, then the page with
   "On this page" beside it, search in a bar across the top. */
.sd-docs-view {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100%;
  overflow: hidden;
}
.sd-docs-website {
  width: 100%;
  height: 100%;
  border: none;
}

/* Page list */
.sd-docs-nav {
  width: 17rem;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sd-docs-pages {
  flex: 1;
  overflow-y: auto;
  padding: 0.75rem 1.25rem 1.5rem;
}
.sd-docs-section:first-child {
  border-top-width: 0;
}
.sd-docs-section {
  padding: 0.625rem 0 1.5rem;
  border-top-width: 1px;
}
.sd-docs-section-title {
  font-size: 0.875rem;
  font-weight: 700;
  line-height: 1.5rem;
  padding: 0.25rem 0.5rem;
}
.sd-docs-page-link {
  display: block;
  width: 100%;
  text-align: left;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.5rem;
  padding: 0.25rem 0.5rem;
  border-radius: 0.375rem;
}

/* The bar across the top: developer and presentation mode's bar */
.sd-docs-bar {
  flex-shrink: 0;
  background-color: var(--sd-bar);
}
.sd-docs-row {
  flex: 1;
  min-height: 0;
  display: flex;
}
.sd-docs-column {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--sd-reading-bg);
}
/* Search, at the top of the page list; results take the list's place */
.sd-docs-search {
  position: relative;
  flex-shrink: 0;
  margin: 0.875rem 1.25rem 0.25rem;
}
.sd-docs-search input {
  width: 100%;
  height: 2rem;
  border-radius: 0.5rem;
  padding: 0 3rem 0 2rem;
  font-size: 0.875rem;
  outline: none;
}
.sd-docs-search input:focus {
  border-color: var(--sd-accent);
}
.sd-docs-search input::-webkit-search-cancel-button {
  display: none;
}
.sd-docs-search-icon {
  position: absolute;
  left: 0.625rem;
  top: 50%;
  transform: translateY(-50%);
  width: 0.875rem;
  height: 0.875rem;
  pointer-events: none;
}
.sd-docs-search-key {
  position: absolute;
  right: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
  font-family: inherit;
  font-size: 0.6875rem;
  line-height: 1;
  padding: 0.1875rem 0.375rem;
  border-radius: 0.25rem;
  pointer-events: none;
}
.sd-docs-search-clear {
  position: absolute;
  right: 0.5rem;
  top: 50%;
  transform: translateY(-50%);
}
.sd-docs-results {
  flex: 1;
  overflow-y: auto;
  padding: 0.5rem 0.75rem 1rem;
}
.sd-docs-result {
  display: block;
  width: 100%;
  text-align: left;
  padding: 0.5rem 0.625rem;
  border-radius: 0.375rem;
}
.sd-docs-result-title {
  display: block;
  font-size: 0.875rem;
  font-weight: 500;
}
.sd-docs-result-snippet {
  font-size: 0.75rem;
  line-height: 1.4;
  margin-top: 0.125rem;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.sd-docs-empty {
  font-size: 0.875rem;
  padding: 0.5rem;
}

/* The page and "On this page" (688px + 256px on the website) */
.sd-docs-main {
  flex: 1;
  overflow-y: auto;
  container-type: inline-size;
}
.sd-docs-body {
  display: flex;
  justify-content: center;
  gap: 3rem;
  padding: 2.5rem 2rem 4rem;
}
.sd-docs-page {
  flex: 1;
  min-width: 0;
  max-width: 43rem;
}
.sd-docs-error {
  padding: 1.5rem 2rem;
}
.sd-docs-loading {
  opacity: 0.5;
}
.sd-docs-toc {
  width: 14rem;
  flex-shrink: 0;
  position: sticky;
  top: 2.5rem;
  align-self: flex-start;
  max-height: calc(100vh - 6rem);
  overflow-y: auto;
  padding-top: 0.5rem;
}
.sd-docs-toc-title {
  font-size: 0.875rem;
  font-weight: 600;
  line-height: 2rem;
  padding-left: 1rem;
}
.sd-docs-toc-link {
  display: block;
  font-size: 0.875rem;
  line-height: 1.375rem;
  padding: 0.3125rem 0 0.3125rem 1rem;
  margin-left: -1px;
  border-left: 1px solid transparent;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sd-docs-toc-3 {
  padding-left: 1.75rem;
}
.sd-docs-toc-4 {
  padding-left: 2.5rem;
}
.sd-docs-toc-active {
  border-left-color: var(--sd-accent);
  font-weight: 500;
}
/* Room for the page first: "On this page" goes when the column is narrow */
@container (max-width: 50rem) {
  .sd-docs-toc {
    display: none;
  }
}

/* Previous / next */
.sd-docs-pager {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  margin-top: 3rem;
  padding-top: 1.5rem;
}
.sd-docs-pager-link {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  padding: 0.6875rem 1rem 0.8125rem;
  border-radius: 0.5rem;
  transition: border-color 0.15s;
}
.sd-docs-pager-next {
  align-items: flex-end;
  text-align: right;
}
.sd-docs-pager-desc {
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.25rem;
}
.sd-docs-pager-title {
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.25rem;
}
</style>
