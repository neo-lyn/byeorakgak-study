import { test, expect } from './fixture.ts'
import { grade } from '../../core/assessment.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { averages } from '../../examples/lessons.ts'

test('the first review is still tomorrow after correcting an error today', async ({ page }) => {
  const store = new StudyStore(':memory:')
  store.install(averages)
  const { id } = store.start(averages.id)
  for (const [cursor, optionId] of ['a75', 'equal', 't60'].entries()) {
    store.save(id, cursor, {
      cursor,
      questionId: averages.questions[cursor]!.id,
      answer: { kind: 'choice', optionId, guessed: false },
    })
  }
  store.submit(id, 3, id)
  const due = store.book(averages.id).find((s) => s.id === 'combine')!.review!
  expect(due.interval).toBe(1)
  const app = await serve(store, 0)
  try {
    await page.setViewportSize({ width: 320, height: 800 })
    const url = app.url + '/#/result/' + id
    await page.goto(url)
    const summary = page.locator('.summary')
    const date = summary.locator('time')
    await expect(date).toHaveAttribute('datetime', due.due)
    await expect(summary).toContainText('두 집단의 평균 합치기')
    await expect(summary).toContainText('헷갈린 개념은 하루 뒤')
    await page.getByRole('button', { name: '틀린 문제만 다시 풀기' }).click()
    await page.getByRole('button', { name: 'C 80점' }).click()
    await page.getByRole('button', { name: '제출하기' }).click()
    await page.getByRole('button', { name: '제출 확정' }).click()
    await expect(summary).toContainText('같은 날 다시 맞혀도')
    await expect(date).toHaveAttribute('datetime', due.due)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await page.goto(url)
    await expect(summary).toContainText('3문항 중 2문항')
    await expect(date).toHaveCount(0)
  } finally {
    await app.close()
    store.close()
  }
})

test('an incomplete concept does not claim a successful interval from a previous grade', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  store.install(averages)
  const { id } = store.start('averages', 'combine')
  for (const [cursor, optionId] of ['a80', 'equal'].entries()) {
    store.save(id, cursor, {
      cursor,
      questionId: averages.questions[cursor]!.id,
      answer: { kind: 'choice', optionId, guessed: false },
    })
  }
  store.submit(id, 2, id)
  const app = await serve(store, 0)
  try {
    await page.route('**/api/review', async (route) => {
      const result = store.review(id)
      result.report = grade(result.questions, {
        q1: { kind: 'choice', optionId: 'a80', guessed: false },
      })
      await route.fulfill({ json: result })
    })
    await page.goto(app.url + '/#/result/' + id)
    await expect(page.locator('.summary')).toBeVisible()
    expect(await page.locator('.summary time').count()).toBe(0)
  } finally {
    await app.close()
    store.close()
  }
})

test('only a graded answer gets the three-day review in the latest result', async ({ page }) => {
  const store = new StudyStore(':memory:')
  store.install(averages)
  const { id } = store.start(averages.id, 'total')
  store.save(id, 0, {
    cursor: 0,
    questionId: 'q3',
    answer: { kind: 'choice', optionId: 't60', guessed: false },
  })
  store.submit(id, 1, id)
  const due = store.book(averages.id)[0]!.review!
  expect(due.interval).toBe(3)
  const app = await serve(store, 0)
  try {
    await page.goto(app.url + '/#/result/' + id)
    const summary = page.locator('.summary')
    await expect(summary.locator('time')).toHaveAttribute('datetime', due.due)
    await expect(summary).toContainText('확실히 맞혀서 3일 간격')
    for (const held of [new Set<string>(), new Set(['q3'])]) {
      await page.route(
        '**/api/review',
        async (route) => {
          const result = store.review(id)
          result.report = grade(result.questions, {}, held)
          await route.fulfill({ json: result })
        },
        { times: 1 },
      )
      await page.reload()
      await expect(summary).toContainText('채점할 문항이 없어요')
      await expect(summary.locator('time')).toHaveCount(0)
    }
  } finally {
    await app.close()
    store.close()
  }
})
