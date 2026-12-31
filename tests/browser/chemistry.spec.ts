import { test, expect } from '@playwright/test'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { chemistry } from '../../examples/chemistry.ts'

test('the bundled note opens as a six-question book on an installed app', async ({ page }) => {
  const store = new StudyStore(':memory:')
  const server = await serve(store, 0)
  try {
    await page.goto(server.url)
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    await button('내 자료로 만들기').click()
    await page.locator('input[type=file]').setInputFiles('examples/chemistry.md')
    await button('문제 6개를 옮기기').click()
    await page.getByLabel('과목', { exact: true }).fill('고등학교 화학')
    await button('교재 만들기').click()
    await button('풀어 보기').click()
    await button('시험 시작').click()
    await expect(page.locator('.topbar')).toContainText('0 / 6 응답')
    await expect(page.locator('#prompt')).toContainText('3H₂O')
  } finally {
    await server.close()
    store.close()
  }
})

test('a mistaken water molecule count leads to a revised lesson and an ammonia question', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  const server = await serve(store, 0)
  try {
    const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
    const submit = async () => {
      await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
      await click('제출하기')
      await click('제출 확정')
      await expect(page.locator('.summary')).toBeVisible()
    }
    await page.goto(server.url)
    await expect(page.locator('.demo')).toContainText('고등학교 화학')
    await click('예시 교재 열기')
    expect(store.library().map((book) => book.id)).toEqual([chemistry.id])
    await expect(page.locator('.chapter h1')).toHaveText(chemistry.chapter)
    await click('풀어 보기')
    await click('시험 시작')
    await click('B 3개')
    await submit()
    await click('바뀐 설명 보기')
    await expect(page.locator('.comparison')).toContainText('3개를 골랐어요')
    await expect(page.locator('.comparison')).toContainText(
      chemistry.sections[0]!.enrichment.comparison,
    )
    await click('교재에 넣기')
    await expect(page.locator('.chapter .addition')).toBeVisible()
    await click('새 사례 풀기')
    await expect(page.locator('.exam')).toContainText(chemistry.sections[0]!.followUp.prompt)
    await click('C 4개')
    await submit()
    await expect(page.locator('.summary')).toContainText('1문항 중 1문항')
    expect(store.book(chemistry.id)[0]?.review?.interval).toBe(1)
  } finally {
    await server.close()
    store.close()
  }
})
