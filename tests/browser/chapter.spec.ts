import { test, expect } from './fixture.ts'
import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { chapterModel, multi } from '../multi-fixture.ts'
test('the section picker preserves order, links questions, previews saved explanations and resumes at 360px', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  const { model, events } = chapterModel()
  let down = true
  const server = await serve(store, 0, {
    name: model.name,
    async generate(request, signal) {
      if (down && request.stage === 'teach' && String(request.data.source).includes('## 둘')) {
        down = false
        throw Error('interrupt')
      }
      return model.generate(request, signal)
    },
  })
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    await page.setViewportSize({ width: 360, height: 815 })
    await page.goto(server.url)
    await button('내 자료로 만들기').click()
    await page.getByLabel('과목', { exact: true }).fill(multi.course)
    await page.getByLabel('단원', { exact: true }).fill(multi.chapter)
    const source = multi.source.text
      .replace('## 하나', '## 하나\n' + '원문을 모두 읽습니다.\n'.repeat(110))
      .replace('## 둘', '## 둘\n' + '원문을 모두 읽습니다.\n'.repeat(110))
    expect(Buffer.byteLength(source)).toBeGreaterThan(6000)
    await page.getByLabel('강의 원문').fill(source)
    await expect(page.getByText(/2개 절로/)).toBeVisible({ timeout: 1200 })
    await page.locator('.outline summary').click()
    await expect(page.locator('.outline li')).toHaveCount(2)
    await expect(page.locator('.outline li button').last()).toBeVisible({ timeout: 1500 })
    await page.locator('.outline').evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await page.locator('.outline li button').last().click()
    const highlighted = await page
      .getByLabel('강의 원문')
      .evaluate((node: HTMLTextAreaElement) =>
        node.value.slice(node.selectionStart, node.selectionEnd),
      )
    expect(highlighted).toBe(source.slice(source.indexOf('## 둘')))
    await button('하나씩 입력').click()
    for (const [i, q] of multi.workbook.entries()) {
      await button('문항 추가').click()
      await page.getByLabel('문제 본문').nth(i).fill(q.prompt)
      await page
        .getByLabel('근거 절')
        .nth(i)
        .selectOption(String(i + 1))
      for (const [k, value] of q.options.entries())
        await page
          .getByLabel('보기 ' + 'ABCD'[k])
          .nth(i)
          .fill(value)
    }
    await page.getByLabel('강의 원문').fill(source.replace('모두', '전부'))
    await expect(page.getByLabel('근거 절').last()).toHaveValue('2', { timeout: 800 })
    await page.getByLabel('강의 원문').fill(source)
    await button('교재 만들기').click()
    await expect(page.locator('.jobs')).toContainText('실패')
    await expect(page.locator('.jobs')).toContainText('1 / 2절')
    await expect(page.locator('.jobs')).toContainText('2절에서 중단')
    await button('완성된 절 읽기').click()
    await expect(page.locator('.partial')).toContainText('인원수')
    await expect(page.locator('.partial')).toContainText('2절')
    await expect(button('시험 시작')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    await page.reload()
    await expect(page).toHaveURL(/#\/import$/)
    await button('이어서 만들기').click()
    await button('교재 열기').click()
    await expect(page.locator('.passage')).toHaveCount(2)
    expect(events).toEqual([1, 2])
    const book = store.book(store.library()[0]!.id)
    expect(book.map((s) => s.source.quote).join('')).toBe(source)
  } finally {
    await server.close()
    store.close()
  }
})
