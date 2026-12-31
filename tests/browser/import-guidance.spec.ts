import { test, expect } from './fixture.ts'

const prompt = '과수원에 사과가 몇 개 있나요?'
const question = '1. ' + prompt + ' ① 1 ② 2 ③ 3 ④ 4 정답 ③'

for (const width of [1440, 390, 320]) {
  test(
    'extracted questions and missing fields stay reachable at ' + width,
    async ({ page, bookURL }) => {
      await page.setViewportSize({ width, height: 850 })
      await page.goto(bookURL + '/#/import')
      const button = (name: string) => page.getByRole('button', { name, exact: true })
      const source = page.getByLabel('강의 원문')
      await source.fill('과수원에 사과 세 개가 있어요.\n' + question)
      await expect(button('문제 1개를 옮기기')).toBeEnabled()
      await button('문제 1개를 옮기기').press('Enter')
      await expect(page.locator('.original summary')).toContainText(prompt)
      await button('과목과 단원을 입력해 주세요.').press('Enter')
      const course = page.getByLabel('과목', { exact: true })
      await expect(course).toBeFocused()
      await course.fill('수학')
      await course.press('Tab')
      const chapter = page.getByLabel('단원', { exact: true })
      await expect(chapter).toBeFocused()
      await chapter.fill('사과 세기')
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      }
      await button('교재 만들기').press('Enter')
      await expect(page.locator('.chapter')).toContainText('사과 세 개')
      await expect(page.locator('.chapter')).not.toContainText(prompt)
    },
  )
}

test('the creation footer returns to unfinished pasted text even from manual mode', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  const paste = page.getByLabel('문제 원문')
  await paste.fill(question)
  await page.getByRole('button', { name: '하나씩 입력' }).click()
  await expect(paste).toHaveCount(0)
  const jump = page.locator('#import-guidance button').filter({ hasText: '문제 붙여넣기' })
  await expect(jump).toBeVisible()
  await jump.press('Enter')
  await expect(paste).toBeFocused()
  await expect(paste).toHaveValue(question)
})

test('a missing key stays visible on narrow screens until the learner fixes it', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto(bookURL + '/#/import')
  await page
    .getByLabel('강의 원문')
    .fill('사과 세 개가 있어요.\n1. ' + '사과'.repeat(80) + '는 몇 개인가요? ① 1 ② 2 ③ 3 ④ 4')
  await page.getByRole('button', { name: '문제 1개를 옮기기' }).click()
  const row = page.locator('.original summary')
  await expect(row).toContainText('확인 필요')
  await page.getByRole('button', { name: '1번 정답표 입력' }).press('Enter')
  const key = page.getByRole('combobox', { name: '정답표', exact: true })
  await expect(key).toBeFocused()
  await key.selectOption('C')
  await expect(row).not.toContainText('확인 필요')
  await expect(row).toContainText('정답 C')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
