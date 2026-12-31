import { test, expect } from './fixture.ts'
import type { Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('display choices fit a short phone screen and communicate the current settings', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 568, height: 300 })
  await page.goto(bookURL)
  const trigger = button(page, '보기 설정')
  await trigger.press('Enter')
  const menu = page.getByRole('group', { name: '보기 설정' })
  await expect(menu).toBeInViewport({ ratio: 1 })
  await expect(menu.getByText('아주 크게')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('radio', { name: '보통' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('radio', { name: '어둡게' })).toBeChecked()
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(menu).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.locator('html')).toHaveAttribute('data-reading', '23')
})

test('sample feedback leads directly to real practice without recording a sample grade', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/library', (route) => route.fulfill({ json: [] }), { times: 1 })
  await page.setViewportSize({ width: 320, height: 620 })
  await page.goto(bookURL)
  await button(page, '3개').press('Enter')
  const begin = button(page, '예시 교재에서 더 풀기')
  await expect(begin).toBeInViewport({ ratio: 1 })
  await begin.press('Enter')
  await expect(page.locator('.chapter h1')).toHaveText('반응식으로 분자 수 세기')
  await button(page, '벼락각 서재').click()
  await expect(page.locator('.volume')).toHaveCount(2)
  await expect(page.locator('.volume').filter({ hasText: '평균이 대표하는 것' })).toHaveCount(1)
  await expect(page.locator('.volume').first()).toContainText('아직 풀지 않음')
})

test('shelf returns to the filter and lets an empty search recover in one action', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/library', async (route) => {
    const [book] = await (await route.fetch()).json()
    book.sections[0].trouble = true
    await route.fulfill({
      json: [
        book,
        ...Array.from({ length: 6 }, (_, i) => ({
          ...book,
          id: 'more-' + i,
          chapter: '노트 ' + i,
          sections: [],
        })),
      ],
    })
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(bookURL)
  const field = page.getByRole('searchbox')
  const filter = button(page, '헷갈린 교재만')
  await filter.click()
  await field.fill('평균이')
  await page.locator('.volume').click()
  await expect(page.locator('.chapter')).toBeVisible()
  await page.goBack()
  await expect(field).toHaveValue('평균이')
  await expect(filter).toHaveAttribute('aria-pressed', 'true')
  await field.fill('시험')
  await expect(page.locator('.volume')).toHaveCount(0)
  await button(page, '전체 교재 보기').press('Enter')
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('')
  await expect(filter).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.volume')).toHaveCount(7)
  await field.fill('노트')
  await expect(page.locator('.volume')).toHaveCount(6)
  await button(page, '검색어 지우기').click()
  await expect(field).toBeFocused()
  await expect(page.locator('.volume')).toHaveCount(7)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.reload()
  await expect(field).toHaveValue('')
})

for (const action of ['검색어 지우기', '전체 교재 보기', '교재 다시 열기']) {
  test(
    'a smaller shelf keeps focus after ' + action + ' and retires an obsolete filter',
    async ({ page, bookURL }) => {
      let total = 6
      let trouble = true
      await page.route('**/api/library', async (route) => {
        const [book] = await (await route.fetch()).json()
        book.sections[0].trouble = trouble
        await route.fulfill({
          json: Array.from({ length: total }, (_, i) =>
            i === 0 ? book : { ...book, id: 'also-' + i, chapter: '노트 ' + i, sections: [] },
          ),
        })
      })
      await page.goto(bookURL)
      const field = page.getByRole('searchbox')
      const filter = button(page, '헷갈린 교재만')
      await filter.click()
      await field.fill('평균이')
      await page.locator('.volume').click()
      await expect(page.locator('.chapter')).toBeVisible()
      total = 5
      trouble = false
      await page.goBack()
      await expect(field).toHaveValue('평균이')
      await expect(filter).toHaveCount(0)
      if (action !== '교재 다시 열기') {
        if (action === '전체 교재 보기') await field.fill('결과 없음')
        await button(page, action).press('Enter')
        await expect(field).toBeFocused({ timeout: 1200 })
        await expect(page.locator('.volume')).toHaveCount(5)
      }
      await page.locator('.volume').first().click()
      await expect(page.locator('.chapter')).toBeVisible()
      trouble = true
      await page.goBack()
      await expect(filter).toHaveAttribute('aria-pressed', 'false', { timeout: 1200 })
      if (action === '교재 다시 열기') await button(page, '검색어 지우기').click()
      await expect(page.locator('.volume')).toHaveCount(5)
    },
  )
}

test('the last book menu opens within the screen above its button and restores keyboard focus', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 640, height: 320 })
  await page.route('**/api/library', async (route) => {
    const [book] = await (await route.fetch()).json()
    await route.fulfill({
      json: Array.from({ length: 5 }, (_, i) => ({
        ...book,
        chapter: '자료 ' + i,
        id: 'book-' + i,
      })),
    })
  })
  await page.goto(bookURL)
  const last = button(page, '교재 메뉴').last()
  await last.evaluate((e) => e.scrollIntoView({ block: 'end' }))
  await last.press('Enter')
  await expect(button(page, '삭제')).toBeInViewport({ ratio: 1 })
  await expect(button(page, 'Markdown으로 내려받기')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(last).toBeFocused()
})
