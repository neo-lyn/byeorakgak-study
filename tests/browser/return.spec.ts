import { DatabaseSync } from 'node:sqlite'
import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { averages } from '../../examples/lessons.ts'

test('return to a closed library three days later, recover a draft and space each section independently', async ({
  page,
}, info) => {
  const path = info.outputPath('three-days.sqlite')
  const seed = new StudyStore(path)
  seed.install(averages)
  const { id } = seed.start(averages.id)
  for (const [cursor, optionId] of ['a80', 'equal', 't60'].entries()) {
    seed.save(id, cursor, {
      cursor,
      questionId: averages.questions[cursor]!.id,
      answer: { kind: 'choice', optionId, guessed: cursor === 0 },
    })
  }
  seed.submit(id, 3, id)
  expect(seed.book(averages.id).map((s) => s.review?.interval)).toEqual([3, 1])
  seed.close()

  // Change just this synthetic submission. Keep the host clock, HTTP responses and UI real.
  const past = new Date()
  past.setDate(past.getDate() - 3)
  past.setHours(12, 0, 0, 0)
  const db = new DatabaseSync(path)
  db.prepare('UPDATE attempts SET answered_at=?,submitted_at=?,submitted_offset=? WHERE id=?').run(
    past.getTime(),
    past.getTime(),
    past.getTimezoneOffset(),
    id,
  )
  db.close()

  const store = new StudyStore(path)
  const app = await serve(store, 0)
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const grade = async (correct: number, interval: number) => {
      await button('제출하기').click()
      await button('제출 확정').click()
      await expect(page.locator('.summary')).toContainText(correct + '문항 중 ' + correct + '문항')
      await expect(page.locator('.summary')).toContainText(interval + '일 간격')
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(app.url)
    await expect(page.locator('.next-step')).toContainText('2일 밀린 복습 / 두 집단의 평균 합치기')
    await expect(page.locator('.volume')).toContainText('2일 밀린 복습 외 1개')
    await button('이 절 복습하기').click()
    await expect(page.locator('.exam')).toBeVisible()
    await expect(page.locator('.exam')).not.toContainText('총점 480점')
    await expect(page.locator('.exam')).toContainText('첫 주 주문')
    await page.keyboard.press('b')
    await expect(page.locator('.exam[aria-busy="false"] .pick[aria-pressed="true"]')).toContainText(
      '6천 원',
    )
    await page.goto(app.url)
    await button('이어서 풀기').click()
    await expect(button('B 6천 원')).toHaveAttribute('aria-pressed', 'true')
    await grade(1, 3)
    await expect(page.locator('.summary')).toContainText('새 응용 문제를 맞혔어요')
    await button('벼락각 서재').click()
    await expect(page.locator('.next-step')).toContainText('오늘 복습 / 총합과 산술평균')
    await button('이 절 복습하기').click()
    await button('C 56명').click()
    await grade(1, 7)
    await button('벼락각 서재').click()
    await expect(page.locator('.volume time')).toContainText('다음 복습')
    await expect(button('이 절 복습하기')).toHaveCount(0)
  } finally {
    await app.close()
    store.close()
  }
  const reopened = new StudyStore(path)
  try {
    expect(reopened.book(averages.id).map((s) => s.review?.days)).toEqual([7, 3])
  } finally {
    reopened.close()
  }
})
