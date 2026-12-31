import { test, expect } from './fixture.ts'
import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { averages } from '../../examples/lessons.ts'

for (const [width, colorScheme] of [
  [320, 'light'],
  [390, 'light'],
  [390, 'dark'],
  [1440, 'light'],
  [1440, 'dark'],
] as const) {
  test(
    'short viewport keeps keyboard choices in view through grading and comparison at ' +
      width +
      ' ' +
      colorScheme,
    async ({ page }) => {
      const store = new StudyStore(':memory:')
      const lesson = structuredClone(averages)
      lesson.questions[1]!.options.push({
        id: 'fifth',
        text: '점수의 합이 같다',
        reason: '사람 수를 비교해야 해요.',
      })
      store.install(lesson)
      const app = await serve(store, 0)
      try {
        await page.setViewportSize({ width, height: 560 })
        await page.emulateMedia({ colorScheme })
        const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
        await page.goto(app.url)
        await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
        await button('풀어 보기').click()
        await button('시험 시작').click()
        await expect(page.locator('.exam')).toBeVisible()
        await page.keyboard.press('b')
        await expect(button('찍었어요')).toBeVisible()
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('.pick')).toHaveCount(6)
        await page.keyboard.press('e')
        await page.keyboard.press('g')
        await expect(button('찍었다고 표시했어요')).toBeVisible()
        const checkVisible = async () => {
          const pick = page.locator('.pick[aria-pressed=true]')
          await expect(pick).toBeFocused()
          await expect(pick).toBeInViewport({ ratio: 1 })
          expect(
            await pick.evaluate((el) => {
              const { x, y, width, height } = el.getBoundingClientRect()
              return (
                el.contains(document.elementFromPoint(x + 20, y + height - 4)) &&
                el.contains(document.elementFromPoint(x + width / 2, y + 4))
              )
            }),
          ).toBe(true)
        }
        await checkVisible()
        await page.keyboard.press('f')
        await expect(button('F 모르겠음')).toHaveAttribute('aria-pressed', 'true')
        await checkVisible()
        await page.keyboard.press('ArrowRight')
        await expect(page.locator('.pick')).toHaveCount(5)
        await page.keyboard.press('e')
        await button('제출하기').click()
        await button('제출 확정').click()
        await expect(page.locator('.summary')).toBeVisible()
        await button('바뀐 설명 보기').click()
        await expect(page.locator('.comparison')).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        await button('지금은 두기').click()
        await expect(button('바뀐 설명 보기')).toBeFocused()
        await button('오답 1문항').click()
        await expect(page.locator('.problem summary').first()).toBeFocused()
        await button('모르겠음 2문항').click()
        await expect(page.locator('.problem summary').nth(1)).toBeFocused()
      } finally {
        await app.close()
        store.close()
      }
    },
  )
}
