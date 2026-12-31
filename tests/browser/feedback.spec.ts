import { test, expect } from './fixture.ts'
import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { fixtureModel, sample } from '../import-fixture.ts'
import { buildLesson } from '../../core/build.ts'
import { buildDirect } from '../../core/direct.ts'
test('a slow or lost revision never hides the grade and explicit retry publishes the verified preview once', async ({
  page,
}) => {
  const lesson = await buildLesson(
    { ...sample, workbook: [{ ...sample.workbook[0]!, prompt: '점수의 합은 얼마입니까?' }] },
    fixtureModel(),
  )
  if (lesson.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  store.install(lesson.lesson)
  let writes = 0
  const gate = Promise.withResolvers<void>()
  const server = await serve(store, 0, {
    name: 'editor',
    async generate(req) {
      if (req.stage === 'audit') return { supported: 'yes', useful: 'yes' }
      if (++writes === 1) {
        await gate.promise
        throw Error('private model failure')
      }
      return {
        anchor: '총점은 평균에 사람 수를 곱해 구한다.',
        paragraph:
          '종이에 사람마다 칸을 하나씩 그리세요. 각 칸에 평균을 적어 모두 더하면 총점입니다.',
      }
    },
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
  try {
    await page.goto(server.url)
    await page.getByRole('button', { name: /평균과 총점/ }).click()
    await button('풀어 보기').click()
    await button('시험 시작').click()
    await page.locator('.exam').waitFor()
    await page.keyboard.press('a')
    await button('제출하기').click()
    await button('제출 확정').click()
    await expect(page.getByRole('heading', { name: '1문항 중 0문항을 맞혔어요' })).toBeVisible()
    await expect(page.locator('.problem')).toHaveCount(1)
    await expect(page.locator('.change')).toContainText('준비하고', { timeout: 1200 })
    await expect(button('바뀐 설명 보기')).toHaveCount(0)
    await expect(page.locator('.change')).toContainText('채점 결과는 저장됐어요')
    await page.route('**/api/review', (route) => route.abort(), { times: 1 })
    await expect(button('다시 확인')).toBeVisible()
    gate.resolve()
    await button('다시 확인').click()
    await button('설명 다시 준비').click({ timeout: 3000 })
    await button('바뀐 설명 보기').click()
    await expect(page.locator('.comparison')).toContainText(
      '로컬 AI가 썼어요. 원문과 비교해 주세요.',
    )
    await expect(page.locator('.comparison')).toContainText('원문 근거')
    await expect(page.locator('.addition')).toContainText('각 칸')
    expect(store.book(lesson.lesson.id)[0]!.version).toBe(1)
    await button('교재에 넣기').click()
    await expect(page.locator('.passage')).toContainText('각 칸')
    await expect(page.locator('.chapter .addition')).toContainText('헷갈린 곳 때문에 추가됐어요')
    await expect(page.locator('.passage')).toContainText('2번째 설명')
    expect(writes).toBe(2)
  } finally {
    gate.resolve()
    await page.context().close()
    await server.close()
    store.close()
  }
})

test('a reader can retry a failed explanation and see the verified comparison', async ({
  page,
}) => {
  const lesson = await buildLesson(
    { ...sample, workbook: [{ ...sample.workbook[0]!, prompt: '점수의 합은 얼마입니까?' }] },
    fixtureModel(),
  )
  if (lesson.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  store.install(lesson.lesson)
  const draft = store.start(lesson.lesson.id)
  store.save(draft.id, 0, {
    cursor: 0,
    questionId: draft.items[0]!.id,
    answer: { kind: 'unknown' },
  })
  store.submit(draft.id, 1, draft.id)
  await store.prepareRevisions(draft.id, {
    name: 'editor',
    async generate() {
      throw Error('offline')
    },
  })
  const gate = Promise.withResolvers<void>()
  const server = await serve(store, 0, {
    name: 'editor',
    async generate(req) {
      if (req.stage === 'audit') return { supported: 'yes', useful: 'yes' }
      await gate.promise
      return {
        anchor: '총점은 평균에 사람 수를 곱해 구한다.',
        paragraph:
          '종이에 사람마다 칸을 하나씩 그리세요. 각 칸에 평균을 적어 모두 더하면 총점입니다.',
      }
    },
  })
  try {
    await page.goto(server.url + '/#/book/' + lesson.lesson.id)
    const note = page.getByRole('note')
    await note.getByRole('button', { name: '설명 다시 준비' }).click()
    await expect(note.getByRole('status')).toContainText(
      '이 부분을 풀어서 설명하는 글을 준비하고 있어요',
    )
    gate.resolve()
    await note.getByRole('button', { name: '바뀐 설명 보기' }).click()
    await expect(page.locator('.comparison')).toContainText('각 칸')
    expect(store.book(lesson.lesson.id)[0]!.version).toBe(1)
  } finally {
    gate.resolve()
    await page.context().close()
    await server.close()
    store.close()
  }
})

for (const configured of [false, true]) {
  test('direct book offers an editor only if configured: ' + configured, async ({ page }) => {
    const built = buildDirect({ ...sample, workbook: [{ ...sample.workbook[0]!, key: 'C' }] })
    if (built.status !== 'ready') throw Error('fixture')
    const store = new StudyStore(':memory:')
    store.install(built.lesson)
    const server = await serve(store, 0)
    try {
      if (configured)
        await page.route('**/api/localAI', (route) => route.fulfill({ json: { configured } }))
      const draft = store.start(built.lesson.id)
      const item = draft.items[0]!
      const saved = store.save(draft.id, draft.revision, {
        cursor: 0,
        questionId: item.id,
        answer: { kind: 'choice', optionId: item.options[0]!.id, guessed: false },
      })
      store.submit(saved.id, saved.revision, saved.id)
      const status = page.waitForResponse('**/api/localAI')
      await page.goto(server.url + '/#/result/' + saved.id)
      await status
      await expect(page.locator('.change')).toContainText(store.review(saved.id).changes[0]!.reason)
      const editor = page.getByRole('button', { name: '로컬 AI로 설명 만들기' })
      if (configured) {
        const request = page.waitForRequest('**/api/prepareRevisions')
        await editor.click()
        expect((await request).postDataJSON()).toEqual({ id: saved.id })
      } else {
        await expect(editor).toHaveCount(0)
        await expect(page.getByRole('button', { name: '설명 다시 준비' })).toHaveCount(0)
      }
      await page.getByRole('button', { name: '교재에서 읽기' }).click()
      await expect(page.locator('.passage.current')).toBeVisible()
    } finally {
      await server.close()
      store.close()
    }
  })
}
