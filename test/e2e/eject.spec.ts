import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from '@playwright/test'
import { clearState } from './helpers'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const playgroundDir = resolve(repoRoot, 'playground')
const binPath = resolve(repoRoot, 'bin/smile.mjs')
const ejectedFile = resolve(playgroundDir, 'components/ThanksView.vue')

/**
 * End-to-end verification of `smile eject` (#9) connected to #50:
 * runs the real CLI command against the live playground dev server, confirms
 * the ejected component's imports are rewritten to #smile-runtime/, confirms
 * Nuxt resolves ThanksView to the local file instead of the built-in, and
 * verifies the dev sidebar flips from `built-in` to `project override`.
 */
test.describe('smile eject CLI (#9)', () => {
  test.afterEach(() => {
    if (existsSync(ejectedFile)) {
      rmSync(ejectedFile, { force: true })
    }
  })

  test('ejecting a built-in view switches resolution from built-in to the local override file', async ({ page, request }) => {
    const pageErrors: string[] = []
    page.on('pageerror', err => pageErrors.push(err.message))

    // 1. Before eject: ThanksView resolves to the @nyuccl/smile-nuxt built-in
    const beforeRes = await request.get('/api/_dev/components')
    expect(beforeRes.ok()).toBe(true)
    const beforeManifest = await beforeRes.json() as Record<string, { origin: string, displayPath: string, overridesBuiltin?: boolean }>
    expect(beforeManifest.ThanksView?.origin).toBe('module')

    await page.goto('/dev/thanks')
    await clearState(page)
    await page.goto('/dev/thanks')
    await expect(page.locator('nav')).toBeVisible({ timeout: 15000 })
    await page.waitForFunction(() => Boolean(
      (document.querySelector('#__nuxt') as (Element & { __vue_app__?: { config?: { globalProperties?: { $pinia?: { _s?: Map<string, unknown> } } } } }) | null)
        ?.__vue_app__?.config?.globalProperties?.$pinia?._s?.get('smilestore'),
    ))
    await page.evaluate(() => {
      type Root = Element & { __vue_app__: { config: { globalProperties: { $pinia: { _s: Map<string, { dev: Record<string, unknown> }> } } } } }
      const store = (document.querySelector('#__nuxt') as Root).__vue_app__.config.globalProperties.$pinia._s.get('smilestore')!
      store.dev.showSideBar = true
    })

    const chip = page.getByTestId('view-source-chip')
    await expect(chip).toHaveText('built-in', { timeout: 15000 })
    await expect(chip).toHaveAttribute('data-origin', 'module')

    try {
      // 2. Run the real `smile eject ThanksView` CLI against playground/
      const stdout = execFileSync(process.execPath, [binPath, 'eject', 'ThanksView'], {
        cwd: playgroundDir,
        encoding: 'utf-8',
      })
      expect(stdout).toContain('Ejected components/ThanksView.vue')
      expect(existsSync(ejectedFile)).toBe(true)

      const content = readFileSync(ejectedFile, 'utf-8')
      expect(content).toContain('#smile-runtime/composables/useAPI.js')
      expect(content).toContain('#smile-runtime/utils/clipboard.js')
      expect(content).not.toContain('../../composables/useAPI')
      expect(content).not.toContain('../../utils/clipboard')

      // 3. Wait for Nuxt to pick up components/ThanksView.vue and update the manifest
      await expect.poll(async () => {
        const res = await request.get('/api/_dev/components')
        if (!res.ok()) return null
        const data = await res.json() as Record<string, { origin: string, displayPath: string, overridesBuiltin?: boolean }>
        return data.ThanksView
      }, { timeout: 20000 }).toEqual({
        origin: 'project',
        fileName: 'ThanksView.vue',
        displayPath: 'components/ThanksView.vue',
        overridesBuiltin: true,
      })

      // 4. Reload /dev/thanks: the ejected local file renders with zero errors
      //    and the sidebar now shows `project override` pointing to components/ThanksView.vue
      await page.goto('/dev/thanks')
      await expect(chip).toHaveText('project override', { timeout: 15000 })
      await expect(chip).toHaveAttribute('data-origin', 'project')
      await page.getByTestId('view-source-trigger').click()
      await expect(page.getByTestId('view-source-path')).toHaveText('components/ThanksView.vue')
      expect(pageErrors).toEqual([])
    }
    finally {
      // 5. Clean up and wait for Nuxt to revert ThanksView back to built-in
      if (existsSync(ejectedFile)) {
        rmSync(ejectedFile, { force: true })
      }
      await expect.poll(async () => {
        const res = await request.get('/api/_dev/components')
        if (!res.ok()) return null
        const data = await res.json() as Record<string, { origin: string }>
        return data.ThanksView?.origin ?? null
      }, { timeout: 20000 }).toBe('module')
    }
  })
})
