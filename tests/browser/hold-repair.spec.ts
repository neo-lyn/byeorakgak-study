import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { fixtureModel, sample } from '../import-fixture.ts'

test('a blocked multiple choice request and a held verification can be corrected in place', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  const fixture = fixtureModel()
  const unclear = '학생 네 명의 평균 점수가 10점입니다. 점수는 몇 점인가요?'
  const calls: string[] = []
  const server = await serve(store, 0, {
    name: fixture.name,
    async generate(request, signal) {
      calls.push(request.stage)
      const response = await fixture.generate(request, signal)
      if (request.stage === 'verify' && request.data.prompt === unclear)
        return { ...(response as object), candidates: ['C', 'D'] }
      return response
    },
  })
  try {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(server.url)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const course = page.getByLabel('과목', { exact: true })
    const chapter = page.getByLabel('단원', { exact: true })
    const source = page.getByRole('textbox', { name: '강의 원문', exact: true })
    const prompt = page.getByLabel('문제 본문')
    const option = (index: number) => page.getByLabel('보기 ' + 'ABCD'[index])
    const key = page.getByLabel('정답표')
    const question = sample.workbook[0]!
    await button('내 자료로 만들기').click()
    await course.fill(sample.course)
    await chapter.fill(sample.chapter)
    await source.fill(sample.source.text)
    await button('하나씩 입력').click()
    await button('문항 추가').click()
    await prompt.fill('학생 네 명의 평균 점수가 10점입니다. 가능한 점수를 모두 고르시오.')
    for (const [i, value] of question.options.entries()) await option(i).fill(value)
    await key.selectOption('C')
    await expect(button('교재 만들기')).toBeDisabled()
    await button('1번 하나만 고르는 질문으로 수정').click()
    await expect(prompt).toBeFocused()
    expect(calls).toEqual([])
    await prompt.fill(unclear)
    await button('교재 만들기').click()
    await expect(page.getByText(/1번.*정답을 하나로 확정할 수 없어 보류/)).toBeVisible()
    expect(calls).toEqual(['teach', 'solve', 'verify'])
    expect(store.library()).toHaveLength(0)

    await page.reload()
    await button('원문 다시 열기').click()
    await page.locator('.original summary').click()
    await expect(course).toHaveValue(sample.course)
    await expect(chapter).toHaveValue(sample.chapter)
    await expect(source).toHaveValue(sample.source.text)
    await expect(prompt).toHaveValue(unclear)
    for (const [i, value] of question.options.entries()) await expect(option(i)).toHaveValue(value)
    await expect(key).toHaveValue('C')
    await prompt.fill(question.prompt)
    await button('교재 만들기').click()
    await button('교재 열기').click()
    await button('문제·해설').click()
    await expect(page.locator('.problem').first()).toContainText(question.prompt)
    expect(store.library()).toHaveLength(1)
  } finally {
    await server.close()
    store.close()
  }
})
