import { test, expect } from './fixture.ts'
import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { buildLesson } from '../../core/build.ts'
import { cloudModelName, OllamaCloud } from '../../adapters/ollama-cloud.ts'
import { buildDirect } from '../../core/direct.ts'
import { cases } from '../../evals/cases.ts'
import { fixtureModel, sample } from '../import-fixture.ts'

test('a cloud key never selects cloud, and only confirmation sends data', async ({ page }) => {
  const store = new StudyStore(':memory:')
  let calls = 0
  const app = await serve(
    store,
    0,
    undefined,
    undefined,
    new OllamaCloud('synthetic-secret', async () => {
      calls++
      return new Response('synthetic-secret', { status: 401 })
    }),
  )
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    await page.goto(app.url)
    await button('내 자료로 만들기').click()
    await expect(page.getByRole('radio', { name: '바로 만들기' })).toBeChecked()
    await page.getByLabel('과목', { exact: true }).fill('테스트 과목')
    await page.getByLabel('단원', { exact: true }).fill('테스트 단원')
    await page.locator('input[type=file]').setInputFiles({
      name: 'sample.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(sample.source.text),
    })
    await page.getByRole('radio', { name: /Ollama Cloud/ }).check()
    await button('교재 만들기').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('최대 7회')
    await expect(dialog).toContainText('DeepSeek')
    await expect(button('취소')).toBeFocused()
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 820 })
      for (const theme of ['light', 'dark']) {
        await page
          .locator('html')
          .evaluate((node, value) => node.setAttribute('data-theme', value), theme)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        )
      }
    }
    await page.keyboard.press('Escape')
    expect(calls).toBe(0)
    await button('교재 만들기').click()
    await button('이 교재만 전송').click()
    await expect.poll(() => calls).toBe(1)
    await expect(page.getByText(/API 키를 확인/)).toBeVisible()
    await expect(page.locator('body')).not.toContainText('synthetic-secret')
  } finally {
    await app.close()
    store.close()
  }
})

test('a result requires fresh consent for a single concept', async ({ page }) => {
  const result = buildDirect(cases[1]!.input)
  if (result.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  let calls = 0
  const app = await serve(
    store,
    0,
    undefined,
    undefined,
    new OllamaCloud('fake', async () => {
      calls++
      return new Response('unavailable', { status: 429 })
    }),
  )
  try {
    store.install(result.lesson)
    const { id } = store.start(result.lesson.id)
    store.save(id, 0, {
      cursor: 0,
      questionId: 'w1',
      answer: { kind: 'choice', optionId: 'w1-3', guessed: false },
    })
    store.submit(id, 1, id)
    await page.goto(app.url + '/#/result/' + id)
    const editor = page.getByRole('button', { name: 'Ollama Cloud로 설명 만들기' })
    await editor.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('최대 2회')
    await expect(dialog).toContainText('고른 보기')
    await dialog.getByRole('button', { name: '취소' }).click()
    expect(calls).toBe(0)
    await editor.click()
    await dialog.getByRole('button', { name: '이 개념만 전송' }).click()
    await expect.poll(() => calls).toBe(1)
    await expect(editor).toBeVisible()
    await expect(page.locator('.change')).toContainText('채점은 저장됐어요')
    expect(calls).toBe(1)
  } finally {
    await app.close()
    store.close()
  }
})

for (const limited of [false, true])
  test(
    'checking usage is optional and independent of creation, throttled=' + limited,
    async ({ page }) => {
      const store = new StudyStore(':memory:')
      let calls = 0
      const app = await serve(
        store,
        0,
        undefined,
        undefined,
        new OllamaCloud('fake', async () => {
          calls++
          return limited
            ? new Response('private', { status: 429 })
            : Response.json({ included: { balance_usd: 0, allowance_usd: 5 }, billing: 'private' })
        }),
      )
      try {
        await page.setViewportSize({ width: 320, height: 780 })
        await page.goto(app.url)
        await page.getByRole('button', { name: '내 자료로 만들기' }).first().click()
        await page.getByLabel('과목', { exact: true }).fill('테스트 과목')
        await page.getByLabel('단원', { exact: true }).fill('테스트 단원')
        await page.locator('input[type=file]').setInputFiles({
          name: 'sample.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from(sample.source.text),
        })
        await page.getByRole('radio', { name: /Ollama Cloud/ }).check()
        const check = page.getByRole('button', { name: '남은 사용량 확인' })
        await expect(check).toBeVisible()
        expect(calls).toBe(0)
        await check.click()
        await expect(page.getByText(limited ? /1분 뒤/ : /잔액 0 USD/)).toBeVisible()
        if (!limited) await expect(page.getByText(/확인 시각/)).toBeVisible()
        await expect(page.getByRole('button', { name: '교재 만들기' })).toBeEnabled()
        await expect(page.locator('body')).not.toContainText('private')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          320,
        )
        expect(calls).toBe(1)
      } finally {
        await app.close()
        store.close()
      }
    },
  )

test('cloud-only books keep practice accessible without a local retry button', async ({ page }) => {
  const built = await buildLesson(
    { ...sample, workbook: [{ ...sample.workbook[0]!, prompt: '점수의 합은 얼마입니까?' }] },
    { ...fixtureModel(), name: cloudModelName },
  )
  if (built.status !== 'ready') throw Error('fixture')
  const store = new StudyStore(':memory:')
  store.install(built.lesson)
  let calls = 0
  const app = await serve(
    store,
    0,
    undefined,
    undefined,
    new OllamaCloud('fake', async () => {
      calls++
      return new Response('blocked', { status: 429 })
    }),
  )
  try {
    const { id } = store.start(built.lesson.id)
    store.save(id, 0, {
      cursor: 0,
      questionId: 'w1',
      answer: { kind: 'choice', optionId: 'w1-1', guessed: false },
    })
    store.submit(id, 1, id)
    await page.goto(app.url + '/#/result/' + id)
    const change = page.locator('.change')
    await expect(change.getByRole('button', { name: 'Ollama Cloud로 설명 만들기' })).toBeVisible()
    await expect(change.getByRole('button', { name: '설명 다시 준비' })).toHaveCount(0)
    await expect(change.getByRole('button', { name: '새 사례 풀기' })).toBeVisible()
    await expect(change).not.toContainText('준비하고 있어요')
    await store.prepareRevisions(id, {
      name: 'synthetic',
      async generate() {
        throw Error('offline')
      },
    })
    expect(store.review(id).changes[0]?.preparation).toBe('failed')
    await page.goto(app.url + '/#/book/' + built.lesson.id)
    const note = page.getByRole('note')
    await expect(note.getByRole('button', { name: '새 사례 풀기' })).toBeVisible()
    await expect(note.getByRole('button', { name: '설명 다시 준비' })).toHaveCount(0)
    expect(calls).toBe(0)
  } finally {
    await app.close()
    store.close()
  }
})
