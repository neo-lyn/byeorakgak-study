import { DatabaseSync } from 'node:sqlite'
import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { averages } from '../../examples/lessons.ts'
import { buildDirect } from '../../core/direct.ts'
import { sample, fixtureModel } from '../import-fixture.ts'

function age(path: string) {
  const db = new DatabaseSync(path)
  const past = new Date()
  past.setDate(past.getDate() - 3)
  past.setHours(12, 0, 0, 0)
  db.prepare(
    "UPDATE attempts SET submitted_at=?,answered_at=?,submitted_offset=? WHERE state='submitted'",
  ).run(past.getTime(), past.getTime(), past.getTimezoneOffset())
  db.close()
}

test('a second mistake in a delayed application lets the learner approve v3, retry and restore v2', async ({
  page,
}, info) => {
  const path = info.outputPath('transfer.sqlite')
  const seed = new StudyStore(path)
  seed.install(averages)
  const d = seed.start('averages', 'combine')
  for (const [cursor, optionId] of ['a75', 'equal'].entries())
    seed.save(d.id, cursor, {
      cursor,
      questionId: d.items[cursor]!.id,
      answer: { kind: 'choice', optionId, guessed: false },
    })
  seed.submit(d.id, 2, d.id)
  seed.apply(d.id, 'combine', 1)
  const first = seed.followUp(d.id, 'combine')
  seed.save(first.id, 0, {
    cursor: 0,
    questionId: 'q4',
    answer: { kind: 'choice', optionId: 'p6', guessed: false },
  })
  seed.submit(first.id, 1, first.id)
  const before = seed.book('averages')[1]!.explanation
  seed.close()
  age(path)
  const store = new StudyStore(path)
  const server = await serve(store, 0)
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const grade = async () => {
      await button('제출하기').click()
      await button('제출 확정').click()
      await expect(page.locator('.summary')).toBeVisible()
    }
    const expectNoOverflow = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
        await page.evaluate(() => innerWidth),
      )
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto(server.url)
    await expect(page.locator('.next-step')).toContainText('새 응용 문제')
    await expectNoOverflow()
    await button('이 절 복습하기').click()
    await expect(page.locator('.exam')).toContainText('매표소 두 곳')
    await expect(page.locator('.exam')).not.toContainText('두 집단의 평균 합치기')
    await button('A 8분').click()
    await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
    await page.reload()
    await expect(button('A 8분')).toHaveAttribute('aria-pressed', 'true')
    await expectNoOverflow()
    await grade()
    await expect(page.locator('.summary')).toContainText('새 응용 문제에서 막힌')
    await expect(page.locator('.problem').first()).toContainText('7분')
    await expectNoOverflow()
    await button('바뀐 설명 보기').click()
    await expect(page.locator('.comparison')).toContainText('한 사람에 한 칸')
    await expectNoOverflow()
    await button('교재에 넣기').click()
    await expect(page.locator('.passage.current')).toContainText('3번째 설명')
    expect(store.book('averages')[1]!.explanation).toContain(before)
    await expectNoOverflow()
    await button('새 사례 풀기').click()
    await expect(page.locator('.exam')).toContainText('사진관에서')
    await button('B 14장').click()
    await grade()
    await expect(page.locator('.summary')).toContainText('같은 날 다시 맞혀도')
    await expectNoOverflow()
    await button('교재로 돌아가기').click()
    await button('이전 설명으로 되돌리기').click()
    await button('되돌리기').click()
    await expect(page.locator('.passage.current')).toContainText('4번째 설명')
    expect(store.book('averages')[1]!.explanation).toBe(before)
    expect(store.book('averages')[1]!.review?.interval).toBe(1)
  } finally {
    await server.close()
    store.close()
  }
})

test('cancel a pending model request, then practise offline without claiming a fresh success', async ({
  page,
}, info) => {
  const path = info.outputPath('cancel.sqlite')
  const input = buildDirect(sample)
  if (input.status !== 'ready') throw Error()
  const seed = new StudyStore(path)
  seed.install(input.lesson)
  const d = seed.start(input.lesson.id)
  seed.save(d.id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-3', guessed: false },
  })
  seed.submit(d.id, 1, d.id)
  seed.close()
  age(path)
  const store = new StudyStore(path)
  let cancelled = false
  let sent = 0
  const server = await serve(store, 0, {
    ...fixtureModel(),
    async generate(_, signal) {
      sent++
      return new Promise((_, reject) =>
        signal?.addEventListener(
          'abort',
          () => {
            cancelled = true
            reject(signal.reason)
          },
          { once: true },
        ),
      )
    },
  })
  try {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.setViewportSize({ width: 320, height: 790 })
    await page.goto(server.url)
    await click('로컬 AI로 새 문제 만들기')
    await click('만들기')
    await expect.poll(() => sent).toBe(1)
    await click('중단하고 서재로')
    await expect.poll(() => cancelled).toBe(true)
    await click('이 절 복습하기')
    await click('C 40점')
    await click('제출하기')
    await click('제출 확정')
    await expect(page.locator('.summary')).toContainText('기존 문제를 다시 푼 결과')
    await expect(page.locator('.summary')).not.toContainText('새 응용 문제를 맞혔어요')
    expect(store.book(input.lesson.id)[0]!.review?.interval).toBe(3)
    expect(sent).toBe(1)
  } finally {
    await server.close()
    store.close()
  }
})
