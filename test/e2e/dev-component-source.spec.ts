import { test, expect } from '@playwright/test'
import { clearState } from './helpers'

/**
 * Dev sidebar component source indicator (#50):
 * CurrentViewPanel shows whether the currently-viewed View comes from
 * @nyuccl/smile-nuxt (built-in), the project's own components/, or a library.
 */
test.describe('Dev sidebar component source (#50)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/dev/welcome')
    await clearState(page)
  })

  test('shows built-in vs project origin, filename, and expandable relative path', async ({ page }) => {
    // Built-in view referenced by string in design.js
    await page.goto('/dev/demograph')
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
    await expect(chip).toBeVisible({ timeout: 15000 })
    await expect(chip).toHaveText('built-in')
    await expect(chip).toHaveAttribute('data-origin', 'module')
    await expect(page.getByTestId('view-source-trigger')).toContainText('DemographicSurveyView.vue')

    // Click expands full relative path (never an absolute host filesystem path)
    await page.getByTestId('view-source-trigger').click()
    const fullPath = page.getByTestId('view-source-path')
    await expect(fullPath).toBeVisible()
    const pathText = (await fullPath.textContent())?.trim() ?? ''
    expect(pathText).toContain('DemographicSurveyView.vue')
    expect(pathText.startsWith('/')).toBe(false)

    // Custom project view imported in design.js
    await page.goto('/dev/stroop')
    await expect(chip).toHaveText('project')
    await expect(chip).toHaveAttribute('data-origin', 'project')
    await expect(page.getByTestId('view-source-trigger')).toContainText('StroopExpView.vue')
    await page.getByTestId('view-source-trigger').click()
    await expect(fullPath).toHaveText('components/StroopExpView.vue')
  })

  test('dev components endpoint returns relative paths only', async ({ request }) => {
    const res = await request.get('/api/_dev/components')
    expect(res.ok()).toBe(true)
    const manifest = await res.json() as Record<string, { origin: string, displayPath: string }>
    expect(manifest.DemographicSurveyView?.origin).toBe('module')
    expect(manifest.StroopExpView?.origin).toBe('project')
    expect(manifest.StroopExpView?.displayPath).toBe('components/StroopExpView.vue')
    for (const entry of Object.values(manifest)) {
      expect(entry.displayPath.startsWith('/')).toBe(false)
    }
  })
})
