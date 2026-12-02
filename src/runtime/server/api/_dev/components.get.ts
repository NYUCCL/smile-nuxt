// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../types/component-sources.d.ts" />
import { existsSync, readFileSync } from 'node:fs'
import { defineEventHandler, setResponseHeader } from 'h3'
import { requireDevAuth } from '../../utils/dev-auth'
import bakedSources from '#smile-component-sources'

// Set by src/module.ts via nitro.replace under `nuxt dev`; empty in builds.
declare const __SMILE_COMPONENT_SOURCES_FILE__: string | undefined

/**
 * Returns the component source manifest (#50). Under `nuxt dev`, reads the
 * live file written by `components:extend` so HMR additions/removals appear
 * immediately without restarting Nitro; in builds with dev tools included,
 * returns the manifest baked into `#smile-component-sources` (empty `{}` when
 * dev tools are excluded).
 */
export function readComponentSources(
  devFile: string | undefined = typeof __SMILE_COMPONENT_SOURCES_FILE__ === 'undefined' ? '' : __SMILE_COMPONENT_SOURCES_FILE__,
  fallback: Record<string, unknown> = bakedSources,
): Record<string, unknown> {
  if (import.meta.dev && devFile && existsSync(devFile)) {
    try {
      return JSON.parse(readFileSync(devFile, 'utf-8')) as Record<string, unknown>
    }
    catch { /* fall back to baked manifest */ }
  }
  return fallback
}

export default defineEventHandler(async (event) => {
  await requireDevAuth(event)
  setResponseHeader(event, 'cache-control', 'no-store')
  return readComponentSources()
})
