import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { fixtureModel, sample } from '../import-fixture.ts'
import { test, expect } from './fixture.ts'

test('AI workbook keeps five explanations through review and switches to four choices for practice', async ({
  page,
}) => {
  const model = fixtureModel()
  const prompt = sample.workbook[0]!.prompt
  const note = '네 명의 점수를 모두 더한 값이 총점이에요.'
  const paragraph =
    '종이에 사람마다 칸을 하나씩 그려 보세요. 각 칸에 평균을 적고 모두 더하면 전체 총점을 구할 수 있어요.'
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0, {
    ...model,
    async generate(req, signal) {
      if (req.stage === 'revise')
        return { anchor: '총점은 평균에 사람 수를 곱해 구한다.', paragraph }
      if (req.stage === 'audit') return { supported: 'yes', useful: 'yes' }
      if (req.data.prompt === prompt) {
        if (req.stage === 'solve')
          return {
            key: 'E',
            solution: '평균에 사람 수를 곱하면 총점은 10 × 4 = 40점이에요.',
            A: '평균보다 작아요.',
            B: '인원수를 더했어요.',
            C: '한 사람의 평균이에요.',
            D: '총점보다 작아요.',
            E: '네 명의 총점이에요.',
          }
        if (req.stage === 'verify')
          return {
            key: 'E',
            reason: '총점 40점을 인원으로 나누면 문제에 나온 평균 10점이에요.',
            candidates: ['E'],
            supported: 'yes',
            A: ['3'],
            B: ['3'],
            C: ['3'],
            D: ['3'],
            E: ['3'],
          }
      }
      return model.generate(req, signal)
    },
  })
  try {
    await page.setViewportSize({ width: 320, height: 800 })
    await page.emulateMedia({ colorScheme: 'dark' })
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    const picks = page.locator('.exam .pick')
    const answer = async (key: string) => {
      const saved = page.waitForResponse((r) => r.url().endsWith('/api/save'))
      await page.keyboard.press(key)
      expect((await saved).ok()).toBe(true)
      await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
    }
    const submit = async () => {
      await expect(button('제출하기')).toBeEnabled()
      await button('제출하기').press('Enter')
      await button('제출 확정').press('Enter')
      await expect(page.locator('.summary')).toBeVisible()
    }
    await page.goto(app.url)
    await button('내 자료로 만들기').click()
    await page.getByLabel('과목', { exact: true }).fill(sample.course)
    await page.getByLabel('단원', { exact: true }).fill(sample.chapter)
    await page.getByLabel('강의 원문', { exact: true }).fill(sample.source.text)
    await button('하나씩 입력').click()
    await button('문항 추가').click()
    await button('다섯 번째 보기 추가').click()
    await page.getByLabel('문제 본문').fill(prompt)
    for (const [i, text] of ['2.5점', '14점', '10점', '30점', '40점'].entries())
      await page.getByLabel('보기 ' + 'ABCDE'[i]).fill(text)
    await page.getByLabel('정답표').selectOption('E')
    await page.getByLabel('해설', { exact: true }).fill(note)
    await fits()
    await button('교재 만들기').click()
    await button('교재 열기').click()
    await expect(page.locator('.book-facts')).toContainText('로컬 AI')
    await button('풀어 보기').click()
    await button('시험 시작').click()
    await expect(picks).toHaveCount(6)
    await expect(picks.last()).toContainText(/F.*모르겠음/)
    await answer('e')
    await expect(picks.nth(4)).toHaveAttribute('aria-pressed', 'true')
    await answer('d')
    await page.reload()
    await expect(picks.nth(3)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('body')).not.toContainText(note)
    await expect(page.locator('.verification,.solution,.correct,.problem')).toHaveCount(0)
    await fits()
    await submit()
    const options = page.locator('.problem[open] > ol > li')
    await expect(options).toHaveText([
      /A.*2\.5점.*37\.5점만큼 작습니다/,
      /B.*14점.*26점만큼 작습니다/,
      /C.*10점.*30점만큼 작습니다/,
      /D.*30점.*내 답.*10점만큼 작습니다/,
      /E.*40점.*정답.*계산 결과는 40점입니다/,
    ])
    await expect(page.locator('.verification figcaption span')).toHaveText([
      'A',
      'B',
      'C',
      'D 내 답',
      'E 정답',
    ])
    await page.locator('.verification blockquote').scrollIntoViewIfNeeded()
    await expect(page.locator('.verification blockquote')).toBeInViewport()
    await expect(page.locator('.learner-note')).toContainText(note)
    await expect(page.locator('.solution')).toContainText('10 × 4 = 40점')
    await expect(page.locator('.verification')).toContainText(
      '총점은 평균에 사람 수를 곱해 구한다.',
    )
    await fits()
    await button('바뀐 설명 보기').click()
    await expect(page.locator('.comparison')).toContainText(paragraph)
    await fits()
    await button('교재에 넣기').click()
    await expect(page.locator('.passage.current')).toContainText(paragraph)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.reload()
    await expect(page.locator('.passage')).toContainText(paragraph)
    await button('새 사례 풀기').click()
    await expect(picks).toHaveCount(5)
    await expect(picks.last()).toContainText(/E.*모르겠음/)
    await expect(page.locator('.exam')).toContainText('다섯 명의 평균')
    await answer('e')
    await expect(picks.last()).toHaveAttribute('aria-pressed', 'true')
    await answer('c')
    await fits()
    await submit()
    await page.reload()
    await expect(page.locator('.summary')).toContainText('1문항 중 1문항을 맞혔어요')
    await page.locator('.problem summary').click()
    await expect(options).toHaveCount(4)
    await expect(options.nth(2)).toContainText(/C.*40점.*정답.*내 답/)
    await expect(page.locator('.learner-note')).toHaveCount(0)
    await fits()
  } finally {
    await app.close()
    store.close()
  }
})
