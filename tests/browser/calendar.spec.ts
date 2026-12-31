import { test, expect } from './fixture.ts'
import type { Shelf } from '../../apps/web/client.ts'
import type { Page } from '@playwright/test'

// The shelf dates here are synthetic. Use the sample book to exercise the transition to an exam.
async function mockReview(page: Page) {
  await page.route('**/api/startReview', async (route) => {
    const { lesson, concept } = route.request().postDataJSON()
    const response = await route.fetch({
      url: new URL('/api/start', route.request().url()).href,
      postData: { lesson, concept },
    })
    await route.fulfill({ response })
  })
}

test('a learner can choose the other due section before the oldest one', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await mockReview(page)
  await page.route('**/api/library', async (route) => {
    const shelf: Shelf = await (await route.fetch()).json()
    const book = shelf[0]!
    book.sections[0]!.review = { due: '2027-01-01', days: 0, interval: 3 }
    book.sections[0]!.freshCase = true
    book.sections[1]!.review = { due: '2026-12-29', days: -3, interval: 1 }
    await route.fulfill({
      json: [book, { ...book, id: 'private', chapter: '잠긴 자료', blocked: true }],
    })
  })
  await page.goto(bookURL)
  await page.locator('.review-order summary').filter({ hasText: '복습할 절 2개' }).press('Enter')
  const queue = page.locator('.review-order')
  await expect(queue.getByRole('button')).toHaveCount(2)
  await expect(queue.getByRole('button').first()).toContainText('두 집단의 평균 합치기')
  await expect(queue).not.toContainText('잠긴 자료')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await expect(queue.getByRole('button').last()).toContainText('새 응용 문제')
  const request = page.waitForRequest('**/api/startReview')
  await queue.getByRole('button', { name: /총합과 산술평균/ }).press('Enter')
  expect((await request).postDataJSON()).toEqual({
    lesson: 'averages',
    concept: 'total',
    fresh: true,
  })
  await expect(page.locator('.exam')).toBeVisible()
})

test('the oldest due section starts on Enter and an open draft stays first', async ({
  page,
  bookURL,
}) => {
  await mockReview(page)
  await page.route('**/api/library', async (route) => {
    const shelf: Shelf = await (await route.fetch()).json()
    const book = shelf[0]!
    if (!book.draft) {
      book.sections[0]!.review = { due: '2026-12-31', days: 0, interval: 1 }
      book.sections[1]!.review = { due: '2026-12-29', days: -2, interval: 1 }
      book.sections[1]!.trouble = true
      book.sections[1]!.freshCase = false
    }
    await route.fulfill({ json: shelf })
  })
  await page.goto(bookURL)
  await expect(page.locator('.next-step')).toContainText('2일 밀린 복습 / 두 집단의 평균 합치기')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      await expect(page.locator('.volume time')).toBeInViewport()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
  await expect(page.locator('.next-step')).toContainText('기존 문제 다시 풀기')
  const request = page.waitForRequest('**/api/startReview')
  await page.getByRole('button', { name: '이 절 복습하기' }).press('Enter')
  expect((await request).postDataJSON()).toEqual({
    lesson: 'averages',
    concept: 'combine',
    fresh: false,
  })
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.getByText('두 집단의 평균 합치기')).toHaveCount(0)
  await page.goBack()
  await expect(page.getByRole('button', { name: '이어서 풀기' })).toBeVisible()
  await expect(page.locator('.volume time')).toHaveCount(0)
})

test('an open shelf switches from an upcoming date to review at local midnight', async ({
  page,
  bookURL,
}) => {
  await page.clock.install({ time: new Date('2026-12-31T23:58:00') })
  await page.clock.pauseAt(new Date('2026-12-31T23:59:00'))
  let days = 1
  await page.route('**/api/library', async (route) => {
    const shelf: Shelf = await (await route.fetch()).json()
    const book = shelf[0]!
    book.sections[0]!.review = { due: '2027-01-01', days, interval: 1 }
    book.place = { concept: 'combine', at: 1 }
    await route.fulfill({ json: shelf })
  })
  await page.goto(bookURL)
  await expect(page.locator('.volume time')).toHaveText('다음 복습 1월 1일')
  await expect(page.getByRole('button', { name: '이어서 읽기' })).toBeVisible()
  days = 0
  await page.clock.fastForward(61_000)
  await expect(page.locator('.next-step')).toContainText('오늘 복습 / 총합과 산술평균')
})

test('the reader shows the calendar date beside the scheduled section only', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.route('**/api/book', async (route) => {
    const sections = await (await route.fetch()).json()
    sections[1].review = { due: '2027-01-01', days: 0, interval: 3 }
    await route.fulfill({ json: sections })
  })
  await page.goto(bookURL + '/#/book/averages/combine')
  await expect(page.locator('.passage footer time')).toHaveText('복습일 1월 1일')
  await expect(page.locator('.passage.current time')).toHaveAttribute('datetime', '2027-01-01')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('a prepared explanation keeps priority while the menu offers the oldest due section', async ({
  page,
  bookURL,
}) => {
  await mockReview(page)
  let checkedAI = false
  await page.route('**/api/localAI', (route) => {
    checkedAI = true
    return route.fulfill({ json: { configured: true, cloud: true } })
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.route('**/api/library', async (route) => {
    const shelf: Shelf = await (await route.fetch()).json()
    const book = shelf[0]!
    book.pending = 1
    book.latest = 'done'
    book.sections[0]!.review = { due: '2027-01-01', days: 0, interval: 3 }
    book.sections[0]!.freshCase = true
    book.sections[1]!.review = { due: '2026-12-31', days: -1, interval: 1 }
    book.sections[1]!.freshCase = true
    await route.fulfill({ json: [book, { ...book, id: 'locked', chapter: '잠김', blocked: true }] })
  })
  await page.goto(bookURL)
  await expect(page.getByRole('button', { name: '바뀐 설명 보기' })).toBeVisible()
  await expect(page.locator('.volume').first()).toContainText('1일 밀린 복습 외 1개')
  const menus = page.getByRole('button', { name: '교재 메뉴' })
  await menus.last().press('Enter')
  await expect(page.locator('.menu')).not.toContainText('복습')
  await page.keyboard.press('Escape')
  await menus.first().press('Enter')
  const due = page.getByRole('button', { name: '1일 밀린 복습 / 두 집단의 평균 합치기' })
  await expect(due).toBeFocused()
  await expect(due).toContainText('새 응용 문제')
  expect(checkedAI).toBe(false)
  await expect(due).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  const request = page.waitForRequest('**/api/startReview')
  await page.keyboard.press('Space')
  expect((await request).postDataJSON()).toEqual({
    lesson: 'averages',
    concept: 'combine',
    fresh: true,
  })
  await expect(page.locator('.exam')).toBeVisible()
})

for (const provider of ['cloud', 'local'] as const) {
  test(`an exhausted section only requests a new ${provider} case after confirmation`, async ({
    page,
    bookURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.route('**/api/library', async (route) => {
      const shelf: Shelf = await (await route.fetch()).json()
      for (const section of shelf[0]!.sections) {
        section.review = { due: '2027-01-01', days: 0, interval: 3 }
        section.freshCase = false
      }
      await route.fulfill({ json: shelf })
    })
    await page.route('**/api/localAI', (route) =>
      route.fulfill({ json: { configured: true, cloud: true } }),
    )
    const requests: unknown[] = []
    await page.route('**/api/generateReview', (route) => {
      requests.push(route.request().postDataJSON())
      return route.fulfill({ status: 409, json: { error: '생성 보류' } })
    })
    await page.goto(bookURL)
    const name = provider === 'cloud' ? /Ollama Cloud로/ : /로컬 AI로/
    const create = page.locator('.next-step').getByRole('button', { name })
    await expect(create).toBeVisible()
    await expect(page.getByRole('button', { name: '이 절 복습하기' })).toHaveAccessibleDescription(
      '기존 문제 다시 풀기',
    )
    const menu = page.getByRole('button', { name: '교재 메뉴' })
    await menu.press('Enter')
    await page.locator('.menu').getByRole('button', { name }).press('Enter')
    await page.getByRole('button', { name: '취소' }).press('Enter')
    await expect(menu).toBeFocused()
    await create.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('총합과 산술평균')
    await expect(dialog).toContainText('최대 3회')
    if (provider === 'cloud') await expect(dialog).toContainText('DeepSeek V4.1 Flash')
    await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(create).toBeFocused()
    await page.locator('.review-order summary').press('Enter')
    await page.locator('.review-order li').last().getByRole('button', { name }).press('Enter')
    await expect(dialog).toContainText('두 집단의 평균 합치기')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    expect(requests).toEqual([])
    await dialog.getByRole('button', { name: '만들기' }).press('Enter')
    await expect
      .poll(() => requests)
      .toEqual([
        { lesson: 'averages', concept: 'combine', provider, confirmed: true, confirmedRequests: 3 },
      ])
  })
}
