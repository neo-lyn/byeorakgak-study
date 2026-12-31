import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { buildLesson } from '../../core/build.ts'
import { buildDirect } from '../../core/direct.ts'
import { indexText } from '../../core/sources.ts'
import { fixtureModel, sample } from '../import-fixture.ts'

const check = '총점 40점을 네 명으로 나누면 문제에 나온 평균 10점이 돼요.'
const quoted = '총점은 평균에 사람 수를 곱해 구한다.'

test('graded evidence connects the chosen option and key to distinct source passages', async ({
  page,
}) => {
  const model = fixtureModel()
  const result = await buildLesson(sample, {
    ...model,
    async generate(req, signal) {
      const base = await model.generate(req, signal)
      if (req.data.prompt !== sample.workbook[0]!.prompt) return base
      if (req.stage === 'solve')
        return {
          ...(base as object),
          solution: '평균에 인원수를 곱해요. 10 × 4 = 40점이에요.',
        }
      if (req.stage === 'verify')
        return { ...(base as object), reason: check, A: ['1', '3'], B: ['3'], C: ['3'], D: ['1'] }
      return base
    },
  })
  if (result.status !== 'ready') throw Error(JSON.stringify(result.issues))
  const store = new StudyStore(':memory:')
  store.install(result.lesson)
  const app = await serve(store, 0)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(app.url + '/#/book/' + result.lesson.id)
    await button('풀어 보기').click()
    await button('시험 시작').click()
    await expect(page.locator('.exam')).toBeVisible()
    await page.keyboard.press('a')
    await expect(page.locator('body')).not.toContainText(check)
    await expect(page.locator('body')).not.toContainText(quoted)
    await expect(page.locator('.problem,.verification,.solution')).toHaveCount(0)
    await button('제출하기').click()
    await button('제출 확정').click()
    const problem = page.locator('.problem[open]')
    await expect(problem).toContainText(check)
    await expect(problem).toContainText('평균.txt')
    const citations = problem.locator('figure')
    await expect(citations).toHaveCount(2)
    await expect(citations.first().locator('figcaption')).toContainText('A 내 답')
    await expect(citations.first().locator('figcaption')).not.toContainText('정답')
    await expect(citations.last().locator('figcaption')).toContainText('C 정답')
    await expect(problem.locator('blockquote').filter({ hasText: quoted })).toHaveCount(1)
    await page.evaluate(() => document.fonts.ready)
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 })
      await page.getByRole('button', { name: /1번 응답함/ }).click()
      await expect(problem.locator(':scope > summary')).toBeFocused()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      if (width !== 320) {
        await expect(problem.locator('figure').last()).toBeInViewport({ ratio: 1 })
        await page.emulateMedia({ colorScheme: 'dark' })
        await expect(citations.last()).toBeInViewport({ ratio: 1 })
        await page.emulateMedia({ colorScheme: 'light' })
      }
    }
  } finally {
    await app.close()
    store.close()
  }
})

test('a direct answer key does not claim an AI check or source citations', async ({ page }) => {
  const result = buildDirect(sample)
  if (result.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  store.install(result.lesson)
  const app = await serve(store, 0)
  try {
    await page.goto(app.url + '/#/book/' + result.lesson.id)
    await page.getByRole('button', { name: '문제·해설' }).click()
    const problem = page.locator('.problem[open]')
    await expect(problem).toContainText('제공한 정답표')
    await expect(problem).not.toContainText('대조했어요')
    await expect(problem.locator('.verification, blockquote')).toHaveCount(0)
  } finally {
    await app.close()
    store.close()
  }
})

test('shared citations, table rows and repeated conclusions render once in a narrow reader', async ({
  page,
  bookURL,
}) => {
  const row = '| 반 | 총점 | 학생 수 | 평균 |'
  const note = '서로 겹치지 않는 두 집단의 전체 평균은 총점을 전체 인원수로 나눠요.'
  const conclusion = '이 사례에서 자료로 뒷받침되는 결론은 ‘80점’이에요.'
  await page.route('**/api/solutions', async (route) => {
    const questions = await (await route.fetch()).json()
    const q = questions[0]
    q.verification = {
      keySource: 'inferred',
      reason: '두 반의 총점을 합쳐 전체 인원수로 나눠요.',
      citations: [[row, note], note, [row, note], note],
    }
    q.options.forEach((o: { reason: string; id: string }, i: number) => {
      o.reason =
        (i % 2 === 0 ? '“' + row + '” ' : '') +
        '“' +
        note +
        '” ' +
        (o.id === q.correctId
          ? '계산 결과와 같아요.'
          : (i === 0 ? '인원을 확인하세요. ' : '') + conclusion)
    })
    await route.fulfill({ json: questions })
  })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(bookURL + '/#/book/averages')
  await page.getByRole('button', { name: '문제·해설' }).click()
  const item = page.locator('.problem').first()
  await expect(item.locator('blockquote')).toHaveCount(2)
  await expect(item.locator('blockquote td')).toHaveText(['반', '총점', '학생 수', '평균'])
  await expect(item).toContainText('인원을 확인하세요.')
  await expect(item).toContainText('정답표가 없어')
  for (const t of [note, conclusion]) expect((await item.innerText()).split(t)).toHaveLength(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('one different item is identified only for a wrong choice after submission', async ({
  page,
}) => {
  const result = buildDirect({
    course: '모의 실습',
    chapter: '신청 서류',
    source: indexText(
      '서류.md',
      Buffer.from('행사 신청 서류는 신청서, 안내문, 명부 순서로 제출한다.'),
    ),
    workbook: [
      {
        number: 1,
        prompt: '제출할 세 가지 서류를 순서대로 고르세요.',
        options: [
          '신청서 – 안내문 – 보고서',
          '안내문 – 신청서 – 보고서',
          '신청서 – 안내문 – 명부',
          '명부 – 보고서 – 신청서',
        ],
        key: 'C',
        note: '<toggle>\n첨부 서류 확인\n명부를 마지막에 붙여요.\n</toggle>',
      },
      {
        number: 2,
        prompt: '처음에 놓을 서류는 무엇인가요?',
        options: ['신청서', '안내문', '명부', '계획서'],
        key: 'A',
      },
    ],
  })
  if (result.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  store.install(result.lesson)
  const app = await serve(store, 0)
  try {
    await page.setViewportSize({ width: 320, height: 800 })
    const { id } = store.start(result.lesson.id)
    await page.goto(app.url + '/#/exam/' + id)
    await page.locator('.exam').waitFor()
    await page.keyboard.press('a')
    const difference = page.getByRole('group', { name: '내 답과 정답의 차이' })
    await expect(difference).toHaveCount(0)
    await page.getByRole('button', { name: '다음', exact: true }).click()
    await page.keyboard.press('a')
    await page.getByRole('button', { name: '제출하기' }).click()
    await page.getByRole('button', { name: '제출 확정' }).click()
    await expect(difference).toContainText(/3번째 항목.*내 답.*보고서.*정답.*명부/)
    await expect(difference).not.toContainText('신청서')
    await expect(page.locator('.problem .solution details')).toHaveCount(1)
    await page.getByRole('button', { name: /2번 응답함/ }).click()
    await expect(page.locator('.problem > summary').nth(1)).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  } finally {
    await app.close()
    store.close()
  }
})
