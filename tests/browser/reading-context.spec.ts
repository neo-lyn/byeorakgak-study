import { test, expect } from './fixture.ts'
import type { Chapter, Shelf } from '../../apps/web/client.ts'

for (const width of [320, 1440]) {
  test(
    'a long source returns to the same expanded explanation at ' + width,
    async ({ page, bookURL }) => {
      await page.setViewportSize({ width, height: 680 })
      await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
      await page.route('**/api/book', async (route) => {
        const sections: Chapter = await (await route.fetch()).json()
        for (const section of sections)
          section.source.quote += '\n\n' + '두 집단을 합칠 때는 인원수를 확인합니다. '.repeat(120)
        await route.fulfill({ json: sections })
      })
      await page.goto(bookURL + '/#/book/averages')
      await expect(page.locator('.chapter h1')).toBeVisible()
      await page.getByRole('button', { name: '보기 설정' }).press('Enter')
      await page.getByRole('radio', { name: '아주 크게' }).check()
      await page.keyboard.press('Escape')
      const trigger = page.getByRole('button', { name: '문제·해설' })
      await trigger.press('Enter')
      const panel = page.locator('.panel')
      const question = panel.locator('.problem').last()
      await question.locator('summary').press('Enter')
      const reference = question.getByRole('button', { name: /근거/ })
      if (width === 320) {
        // Tapping a button need not focus it. Simulate that without assuming a browser engine.
        await reference.evaluate((el) =>
          el.addEventListener('mousedown', (e) => e.preventDefault()),
        )
        await reference.click()
      } else await reference.press('Enter')
      await expect(panel.locator('.panel-body > blockquote')).toHaveCSS('font-size', '23px')
      const back = panel.getByRole('button', { name: '해설로 돌아가기' })
      await expect(back).toBeFocused()
      expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      await panel.evaluate((node) => (node.scrollTop = node.scrollHeight))
      await back.press('Enter')
      await expect(reference).toBeFocused()
      await expect(reference).toBeInViewport()
      await expect(panel.locator('.problem[open]')).toHaveCount(2)
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    },
  )
}

test('resuming at the first concept keeps the title and scoped practice visible', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.route('**/api/library', async (route) => {
    const shelf: Shelf = await (await route.fetch()).json()
    shelf[0]!.place = { concept: 'total', at: 1 }
    await route.fulfill({ json: shelf })
  })
  await page.goto(bookURL + '/#/book/averages')
  await expect(page.locator('.resume-line')).toBeVisible()
  await expect(page.locator('.chapter h1')).toBeInViewport({ ratio: 1 })
  const section = page.locator('.passage').first()
  const practice = section.getByRole('button', { name: /이 절 1문항 직접 풀기/ })
  await expect(practice).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await practice.press('Enter')
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.locator('.reader')).toHaveCount(0)
})
