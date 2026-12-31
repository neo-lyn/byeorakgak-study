import { test, expect } from './fixture.ts'
import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { mockLogin } from '../mock-login.ts'
import { sample, fixtureModel } from '../import-fixture.ts'
test('local by default, pre-login quota disclosure, separate permission before a single ChatGPT upload', async ({
  page,
  context,
}) => {
  test.setTimeout(45000)
  const { app, calls, authorize } = await mockLogin('fixture')
  const store = new StudyStore(':memory:')
  const server = await serve(store, 0, fixtureModel(), app)
  let authorizations = 0
  await context.route('https://auth.openai.com/**', async (route) => {
    authorizations++
    const q = new URL(route.request().url()).searchParams
    authorize(q)
    const url = new URL(q.get('redirect_uri')!)
    url.search = new URLSearchParams({
      code: 'abc',
      state: q.get('state')!,
      client_id: 'oaiapp_testing',
    }).toString()
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<a href="' + url + '">테스트 승인</a>',
    })
  })
  try {
    await page.setViewportSize({ width: 360, height: 760 })
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    await page.goto(server.url)
    await button('내 자료로 만들기').click()
    await expect(page.getByRole('radio', { name: /로컬 AI/ })).toBeChecked({ timeout: 2000 })
    await page.getByLabel('과목', { exact: true }).fill('private-course')
    await page.getByLabel('단원', { exact: true }).fill('시험')
    await page.locator('input[type=file]').setInputFiles({
      name: 'private-name.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(sample.source.text),
    })
    await page.getByRole('radio', { name: /ChatGPT/ }).check()
    await button('하나씩 입력').click()
    await button('문항 추가').click()
    const q = sample.workbook[0]!
    await page.getByLabel('문제 본문').fill(q.prompt)
    for (const [i, value] of q.options.entries())
      await page.getByLabel('보기 ' + 'ABCD'[i]).fill(value)
    await page.getByLabel('정답표').selectOption('C')
    await button('ChatGPT 연결').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('공용 한도')
    await expect(dialog).toContainText('크레딧')
    await expect(button('취소')).toBeFocused()
    await page.locator('html').evaluate((node) => node.setAttribute('data-theme', 'dark'))
    await expect(button('취소')).toBeInViewport()
    await page.locator('html').evaluate((node) => node.setAttribute('data-theme', 'light'))
    await page.keyboard.press('Escape')
    expect(authorizations).toBe(0)
    expect(calls).toHaveLength(0)
    await button('ChatGPT 연결').click()
    const pending = context.waitForEvent('page')
    await button('Continue with ChatGPT').click()
    const login = await pending
    await expect.poll(() => authorizations).toBe(1)
    await login.locator('a').click({ timeout: 3000 })
    await expect(page.getByLabel('ChatGPT 모델')).toBeVisible()
    app.close()
    await expect(button('ChatGPT 연결')).toBeVisible({ timeout: 3800 })
    await button('ChatGPT 연결').click()
    const again = context.waitForEvent('page')
    await button('Continue with ChatGPT').click()
    await (await again).locator('a').click()
    await expect(page.getByLabel('ChatGPT 모델')).toBeVisible()
    await button('교재 만들기').click()
    await expect(dialog).toContainText('최대 6회')
    await expect(dialog).toContainText('차감량은 요청 수와 달라요', { timeout: 800 })
    await expect(dialog).toContainText('설정에 따라 크레딧')
    await expect(dialog).toContainText('되돌아오지 않을 수 있어요')
    await expect(button('취소')).toBeFocused()
    await expect(dialog).toContainText('정답표')
    await button('취소').click()
    expect(calls.filter((c) => c.url.endsWith('/responses'))).toHaveLength(0)
    await expect(page.getByLabel('강의 원문')).toHaveValue(sample.source.text)
    // 거절당해도 로그인은 남는다. 보낼 때는 다시 확인받는다.
    await page.route(
      '**/api/planImport',
      (route) => route.fulfill({ status: 409, json: { error: '다른 교재를 만들고 있어요.' } }),
      { times: 1 },
    )
    await button('교재 만들기').click()
    await button('보내고 만들기').click()
    await expect(page.getByRole('alert')).toContainText('다른 교재를 만들고 있어요')
    await expect(page.getByLabel('ChatGPT 모델')).toBeVisible()
    await button('교재 만들기').click()
    await button('보내고 만들기').click()
    await expect(page.locator('.jobs')).toContainText(/완료/)
    const sent = calls.filter((c) => c.url.endsWith('/responses'))
    expect(sent.length).toBe(6)
    for (const call of sent)
      expect(JSON.parse(JSON.parse(call.body).input[0].content)).not.toHaveProperty('key')
    expect(JSON.stringify(sent)).not.toMatch(/private-name|private-course/)
    await expect(page.getByLabel('강의 원문')).toHaveValue('')
    await expect(page.getByRole('radio', { name: /로컬 AI/ })).toBeChecked()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    await button('교재 열기').click()
    await expect(page.locator('.passage').first()).toBeVisible()
    await expect(page.locator('.book-facts')).toContainText('ChatGPT', { timeout: 1000 })
    await button('풀어 보기').click()
    await button('시험 시작').click()
    await page.locator('.exam').waitFor()
    await page.keyboard.press('a')
    await button('제출하기').click()
    await button('제출 확정').click()
    await expect(button('바뀐 설명 보기')).toBeVisible()
    expect(calls.filter((c) => c.url.endsWith('/responses'))).toHaveLength(6)
  } finally {
    await server.close()
    store.close()
  }
})
