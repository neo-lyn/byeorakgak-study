import { test, expect } from './fixture.ts'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { averages } from '../../examples/lessons.ts'

test('a keyboard user can cancel and confirm a private backup at 320px', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'bg-ui-backup-'))
  const store = new StudyStore(join(root, 'study.sqlite'))
  store.install(averages)
  const app = await serve(store, 0)
  try {
    await page.setViewportSize({ width: 320, height: 800 })
    await page.goto(app.url)
    const trigger = page.getByRole('button', { name: '서재 백업', exact: true })
    await trigger.press('Enter')
    await expect(page.getByRole('button', { name: '취소' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await trigger.click()
    await page.getByRole('button', { name: '백업 만들기' }).click()
    const status = page.getByRole('status')
    await expect(status).toContainText('backups')
    const files = readdirSync(join(root, 'backups'))
    expect(files).toHaveLength(1)
    await expect(status).toContainText(files[0]!)
    await expect(status).not.toContainText(root)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  } finally {
    await app.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  }
})
test('a failed backup can be retried without a false success message', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL)
  await page.getByRole('button', { name: '서재 백업', exact: true }).click()
  await page.getByRole('button', { name: '백업 만들기' }).click()
  await expect(page.getByRole('alert')).toContainText('백업')
  await expect(page.getByRole('button', { name: '서재 백업', exact: true })).toBeEnabled()
  await expect(page.getByText(/\.sqlite/)).toHaveCount(0)
})
