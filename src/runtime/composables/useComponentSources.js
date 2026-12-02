/**
 * Client composable for the dev component-source manifest (#50, #51).
 *
 * Fetches GET /api/_dev/components once per session, caches it in module state,
 * and refreshes automatically after Vite HMR updates so adding or removing a
 * local override in components/ updates the sidebar chip without a full reload.
 */
import { onMounted, ref } from 'vue'

export const COMPONENT_SOURCES_ROUTE = '/api/_dev/components'

const sources = ref(null)
let inFlight = null
let hotBound = false

/**
 * Fetches the component source manifest from the dev server route.
 * Fails silently (returns null) when the endpoint is unavailable or rejected.
 *
 * @param {object} [options] - Fetch options
 * @param {boolean} [options.force] - Ignore cached data and re-fetch
 * @returns {Promise<Record<string, object> | null>} Manifest or null
 */
export async function fetchComponentSources({ force = false } = {}) {
  if (!force && sources.value !== null) return sources.value
  if (!force && inFlight) return inFlight
  if (typeof fetch !== 'function') return null

  const run = (async () => {
    try {
      const res = await fetch(COMPONENT_SOURCES_ROUTE, { headers: { accept: 'application/json' } })
      if (!res.ok) return null
      const data = await res.json()
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        sources.value = data
        return data
      }
      return null
    }
    catch {
      return null
    }
    finally {
      if (inFlight === run) inFlight = null
    }
  })()

  inFlight = run
  return run
}

/**
 * Looks up a timeline View's `component` (string name or Vue component object)
 * in the component source manifest.
 *
 * @param {string | object | null | undefined} viewComponent - `view.component` from design.js
 * @param {Record<string, object> | null | undefined} manifest - Loaded component source manifest
 * @returns {object | null} Matching ComponentSourceEntry or null
 */
export function resolveComponentSource(viewComponent, manifest) {
  if (!viewComponent || !manifest || typeof manifest !== 'object') return null
  if (typeof viewComponent === 'string') {
    return manifest[viewComponent] ?? null
  }
  if (typeof viewComponent === 'object') {
    if (typeof viewComponent.__file === 'string' && viewComponent.__file) {
      const normalized = viewComponent.__file.replace(/\\/g, '/')
      const byFile = Object.values(manifest).find(
        entry => entry?.displayPath && (normalized === entry.displayPath || normalized.endsWith(`/${entry.displayPath}`)),
      )
      if (byFile) return byFile
    }
    const name = viewComponent.__name || viewComponent.name
    if (name && manifest[name]) return manifest[name]
  }
  return null
}

/**
 * Resets the cached manifest (for unit tests).
 */
export function resetComponentSourcesCache() {
  sources.value = null
  inFlight = null
  hotBound = false
}

/**
 * Reactive access to the dev component-source manifest.
 *
 * @returns {{ sources: import('vue').Ref<Record<string, object> | null>, refresh: () => Promise<Record<string, object> | null> }} Manifest ref and refresh helper
 */
export function useComponentSources() {
  if (!hotBound && import.meta.hot) {
    hotBound = true
    import.meta.hot.on('vite:afterUpdate', () => {
      fetchComponentSources({ force: true })
    })
  }
  onMounted(() => {
    fetchComponentSources()
  })
  return {
    sources,
    refresh: () => fetchComponentSources({ force: true }),
  }
}
