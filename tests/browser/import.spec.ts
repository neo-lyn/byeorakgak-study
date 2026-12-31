import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { sample, fixtureModel } from '../import-fixture.ts'
import { LocalAI } from '../../adapters/local-ai.ts'

test('defaults to direct and explains setup after an empty local scan', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(bookURL)
  await page.getByRole('button', { name: '자료 가져오기' }).click({ timeout: 1400 })
  await expect(page.getByRole('radio', { name: '바로 만들기' })).toBeChecked()
  await page.route('**/api/localAIScan', (route) => route.fulfill({ json: [] }))
  await page.getByRole('radio', { name: '로컬 AI로 만들기' }).check()
  await page.getByRole('button', { name: 'AI 찾기' }).click()
  await expect(page.getByText(/BG_LLAMA/)).toBeVisible()
  await expect(page.getByText(/ollama pull/)).toBeVisible()
  await expect(page.getByText(/LM Studio/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '교재 만들기' })).toBeDisabled()
  const overlap = await page.evaluate(() => {
    const field = document.querySelector('textarea')!.getBoundingClientRect()
    const bar = document.querySelector('.imports footer')!.getBoundingClientRect()
    return bar.top < field.bottom && bar.bottom > field.top
  })
  expect(overlap).toBe(false)
  await page.getByRole('button', { name: '서재로 돌아가기' }).click()
  await expect(page.getByText(sample.chapter, { exact: true })).toHaveCount(0)
})

for (const width of [320, 1440]) {
  test(
    'reads a file, restores held work, fixes a key and opens the generated textbook at ' + width,
    async ({ page }) => {
      const store = new StudyStore(':memory:')
      const server = await serve(store, 0, fixtureModel())
      try {
        await page.setViewportSize({ width, height: 820 })
        await page.goto(server.url)
        const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
        await button('내 자료로 만들기').click({ timeout: 1600 })
        await page.getByLabel('과목', { exact: true }).fill(sample.course)
        await page.getByLabel('단원', { exact: true }).fill(sample.chapter)
        const files = page.locator('input[type=file]').first()
        await files.setInputFiles({
          name: '오류.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from([0xff]),
        })
        await expect(page.getByRole('alert')).toContainText('UTF-8')
        await files.setInputFiles({
          name: sample.source.name,
          mimeType: 'text/plain',
          buffer: Buffer.from(sample.source.text),
        })
        await expect(page.getByRole('textbox', { name: '강의 원문', exact: true })).toHaveValue(
          sample.source.text,
        )
        await button('하나씩 입력').click()
        await button('문항 추가').click()
        const q = sample.workbook[0]!
        await page.getByLabel('문제 본문').fill(q.prompt)
        for (const [i, o] of q.options.entries()) await page.getByLabel('보기 ' + 'ABCD'[i]).fill(o)
        await page.getByLabel('정답표').selectOption('B')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        await button('교재 만들기').click()
        await expect(page.getByText(/1번.*정답과/)).toBeVisible()
        await page.reload()
        await expect(page).toHaveURL(/#\/import$/)
        await button('원문 다시 열기').click()
        await page.locator('.original summary').click()
        await expect(page.getByLabel('문제 본문')).toHaveValue(q.prompt)
        await page.getByLabel('정답표').selectOption('C')
        await button('교재 만들기').click()
        await button('교재 열기').click()
        await expect(page.locator('.passage')).toContainText('평균을 인원수만큼')
        await expect(page.locator('.book-facts')).toContainText('로컬 AI', { timeout: 900 })
        await button('문제·해설').click()
        await expect(page.locator('.problem').first()).toContainText('40점')
        expect(store.library()).toHaveLength(1)
      } finally {
        await server.close()
        store.close()
      }
    },
  )
}

test('mobile byte guidance and cancellation preserve the stored source', async ({ page }) => {
  const store = new StudyStore(':memory:')
  const server = await serve(store, 0, {
    name: 'pending',
    generate: (_r, signal) =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(Error('stop'))),
      ),
  })
  try {
    const button = (name: string) => page.getByRole('button', { name, exact: true }).first()
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto(server.url)
    await button('내 자료로 만들기').click()
    await page.getByLabel('과목', { exact: true }).fill(sample.course)
    await page.getByLabel('단원', { exact: true }).fill(sample.chapter)
    const source = page.getByRole('textbox', { name: '강의 원문' })
    await source.fill('가'.repeat(2001))
    await expect(page.getByText(/3바이트를 줄여/)).toBeVisible({ timeout: 900 })
    await expect(button('교재 만들기')).toBeDisabled()
    await source.fill(sample.source.text)
    await button('교재 만들기').click()
    await expect(source).toHaveValue('')
    await source.fill('작성 중인 다음 자료')
    await button('생성 취소').click()
    await expect(page.getByRole('dialog')).toContainText('원문')
    await button('취소 확정').click()
    await expect(button('원문 다시 열기')).toBeFocused()
    await expect(source).toHaveValue('작성 중인 다음 자료', { timeout: 800 })
    await button('원문 다시 열기').click()
    await button('입력 바꾸기').click()
    await expect(source).toHaveValue(sample.source.text)
    await button('지우기').click()
    await expect(button('취소')).toBeFocused()
    await button('지우기 확정').click()
    await expect(page.locator('.jobs article')).toHaveCount(0)
    expect(store.imports.list()).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  } finally {
    await server.close()
    store.close()
  }
})
test('answers in a second import tab disappear during an exam and preserve code line breaks', async ({
  page,
  context,
  bookURL,
}) => {
  await page.goto(bookURL)
  await page.getByRole('button', { name: '자료 가져오기' }).click()
  await page.getByRole('button', { name: '하나씩 입력' }).click()
  await page.getByRole('button', { name: '문항 추가' }).click()
  const option = page.getByLabel('보기 A')
  await option.fill('if ok:\n    return 42')
  await page.getByLabel('정답표').selectOption('A')
  const other = await context.newPage()
  await other.goto(bookURL)
  await other.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  await other.getByRole('button', { name: '풀어 보기' }).click()
  await other.getByRole('button', { name: '시험 시작' }).click()
  await expect(page.getByLabel('정답표')).toHaveCount(0, { timeout: 1000 })
  await other.getByRole('button', { name: '종료 후 해설 보기' }).click()
  await other.getByRole('button', { name: '제출 없이 끝내기' }).click()
  await other.locator('.problem').first().waitFor()
  await page.getByRole('button', { name: '입력 이어서 하기' }).click()
  await page.locator('.original summary').click()
  await expect(option).toHaveValue('if ok:\n    return 42')
})

function lecturePdf() {
  const stream = 'BT /F1 12 Tf 40 700 Td (Two plus two is four.) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = ['0000000000 65535 f ']
  for (const [i, object] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n ')
    pdf += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }
  return Buffer.from(
    pdf +
      'xref\n0 6\n' +
      offsets.join('\n') +
      '\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  )
}

test('real PDF, preview with an unusable line, keyboard correction and direct grading', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '덧셈.pdf', mimeType: 'application/pdf', buffer: lecturePdf() })
  await expect(page.getByLabel('강의 원문')).toHaveValue('Two plus two is four.')
  await expect(page.getByLabel('단원', { exact: true })).toHaveValue('덧셈')
  await page.getByLabel('과목', { exact: true }).fill('수학')
  const input = page.getByLabel('문제 원문')
  const invalid = '8. 잘못된 문항 ① 하나 ② 둘'
  await input.fill('7. 2 + 2는? ① 1 ② 2 ③ 3 ④ 4\n해설: 두 쌍이에요.\n' + invalid)
  await expect(page.locator('.original')).toHaveCount(0)
  await expect(page.locator('.recognized')).toContainText('해설 있음')
  await button('3번째 줄로 가기').press('Enter')
  await expect(input).toBeFocused()
  expect(
    await input.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe(invalid)
  await button('문제 1개 넣기').press('Enter')
  await expect(button('교재 만들기')).toBeDisabled()
  await button('7번 정답표 입력').press('Enter')
  await expect(page.getByRole('combobox', { name: '정답표', exact: true })).toBeFocused()
  await page.keyboard.press('End')
  await expect(page.getByRole('combobox', { name: '정답표' })).toHaveValue('D')
  await expect(page.getByRole('textbox', { name: '해설', exact: true })).toHaveValue('두 쌍이에요.')
  await button('교재 만들기').press('Enter')
  await expect(page.locator('.passage')).toContainText('Two plus two is four.')
  await button('풀어 보기').click()
  await button('시험 시작').click()
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('두 쌍이에요.')
  await page.keyboard.press('d')
  await button('제출하기').click()
  await button('제출 확정').click()
  await expect(page.getByRole('heading', { name: '1문항 중 1문항을 맞혔어요' })).toBeVisible()
})

test('drop preserves original bytes across navigation and warns before unloading', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  const raw = '  # 실습\r\n첫 줄  \r\n# 다음\r\n둘째 줄  '
  await page.getByLabel('과목', { exact: true }).evaluate((el, text) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([text], '노트.md'))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  }, raw)
  const field = page.getByLabel('강의 원문')
  await expect(field).toHaveValue(raw.replaceAll('\r', ''))
  await field.press('Control+End')
  await page.keyboard.insertText('추가')
  await page.getByLabel('과목', { exact: true }).fill('노트')
  await page.getByLabel('문제 원문').fill('편집 중')
  await page.getByRole('button', { name: '서재로 돌아가기' }).click()
  await expect(page.getByRole('button', { name: '자료 가져오기' })).toBeVisible()
  expect(
    await page.evaluate(
      () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(true)
  await page.getByRole('button', { name: '자료 가져오기' }).click()
  await expect(page.getByLabel('문제 원문')).toHaveValue('편집 중')
  await page.getByLabel('문제 원문').clear()
  await expect(page.locator('datalist option').first()).toHaveCount(1)
  const request = page.waitForRequest('**/api/importDirect')
  await page.getByRole('button', { name: '교재 만들기' }).click()
  expect((await request).postDataJSON().text).toBe(raw + '추가')
  await expect(page.locator('.passage').first()).toBeVisible()
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(true)
})

test('PDF range counts page breaks, names empty pages and keeps corrected text', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/pdf', (route) =>
    route.fulfill({ json: { pages: ['가'.repeat(39997), '', '끝', '마지막'] } }),
  )
  await page.goto(bookURL + '/#/import')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '장.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pdf') })
  await expect(page.getByLabel('끝 쪽')).toHaveValue('3')
  await expect(page.getByText(/2쪽에는 글자가 없어요/)).toBeVisible()
  await expect(page.getByText(/40,000 \/ 40,000자/)).toBeVisible()
  await page.getByLabel('시작 쪽').fill('3')
  await page.getByLabel('끝 쪽').fill('4')
  await expect(page.getByLabel('강의 원문')).toHaveValue('\f\f끝\f마지막')
  await page.getByLabel('강의 원문').fill('\f\f수정\f마지막')
  await page.getByLabel('과목', { exact: true }).fill('실험')
  const request = page.waitForRequest('**/api/importDirect')
  await page.getByRole('button', { name: '교재 만들기' }).click()
  expect((await request).postDataJSON().text).toBe('\f\f수정\f마지막')
})

test('local runtime lists remote tags but only checks a local selection', async ({ page }) => {
  const store = new StudyStore(':memory:')
  let checks = 0
  const local = new LocalAI({
    candidates: [{ base: 'http://127.0.0.1:11434' }, { base: 'http://127.0.0.1:8080' }],
    fetch: async (url) => {
      const { port, pathname } = new URL(String(url))
      if (port === '8080' && pathname === '/v1/models')
        return Response.json({
          data: [{ id: 'D:\\models\\sample\\test.gguf', owned_by: 'llamacpp' }],
        })
      if (port === '11434' && pathname === '/api/version') return Response.json({ version: '1' })
      if (port === '11434' && pathname === '/api/tags')
        return Response.json({ models: [{ name: 'tiny' }, { name: 'big:cloud' }] })
      if (pathname !== '/v1/chat/completions') return new Response(null, { status: 404 })
      checks++
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '{"ok":"yes"}' } }],
      })
    },
  })
  const server = await serve(store, 0, local)
  try {
    await page.goto(server.url + '/#/import')
    await page.getByRole('radio', { name: '로컬 AI로 만들기' }).check()
    await page.getByRole('button', { name: 'AI 찾기' }).click()
    await expect(page.getByRole('button', { name: /big:cloud/ })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'test.gguf', exact: true })).toBeVisible()
    await page.getByRole('button', { name: /tiny/ }).click()
    await expect(page.getByText(/Ollama · tiny/)).toBeVisible()
    expect(checks).toBe(1)
    await page.getByRole('button', { name: '연결 해제' }).click()
    await expect(page.getByRole('radio', { name: '로컬 AI로 만들기' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'AI 찾기' })).toBeVisible()
    expect(local.status().configured).toBe(false)
    await page.getByRole('button', { name: 'AI 찾기' }).click()
    const release = Promise.withResolvers<void>()
    await page.route('**/api/localAISelect', async (route) => {
      await release.promise
      await route.continue()
    })
    await page.getByRole('button', { name: 'test.gguf', exact: true }).click()
    try {
      await expect(
        page.getByText('test.gguf 모델을 확인하고 있어요.', { exact: true }),
      ).toBeVisible()
    } finally {
      release.resolve()
    }
    await expect(page.getByText('llama-server · test.gguf 연결됨', { exact: true })).toBeVisible()
    expect(checks).toBe(2)
  } finally {
    await server.close()
    store.close()
  }
})

for (const width of [320, 390, 1440]) {
  test('sheet fits narrow viewports and both themes at ' + width, async ({ page, bookURL }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(bookURL + '/#/import')
    await page.getByLabel('강의 원문').fill(sample.source.text)
    await page.getByLabel('과목', { exact: true }).fill(sample.course)
    await page.getByLabel('단원', { exact: true }).fill(sample.chapter)
    await page
      .getByLabel('문제 원문')
      .fill(
        '3. 평균은 얼마인가요? ① 40점 ② 50점 ③ 60점 ④ 70점 정답 C\n해설: 총점을 인원수로 나눠요.',
      )
    for (const theme of ['light', 'dark']) {
      await page.locator('html').evaluate((root, value) => (root.dataset.theme = value), theme)
      await page.evaluate(async () => {
        await document.fonts.ready
        document.querySelector<HTMLElement>(':focus')?.blur()
        window.scrollTo(0, 0)
      })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  })
}

test('cancelled PDF and failed storage checks leave the draft intact', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  const source = page.getByLabel('강의 원문')
  await source.fill('유지할 자료')
  await page.getByLabel('과목', { exact: true }).fill('예시')
  await page.getByLabel('단원', { exact: true }).fill('저장 확인')
  const paused = Promise.withResolvers<void>()
  await page.route('**/api/pdf', async (route) => {
    await paused.promise
    await route.fulfill({ json: { pages: ['취소한 파일'] } })
  })
  const uploaded = page.waitForRequest('**/api/pdf')
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '취소.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
  await uploaded
  await page.getByRole('button', { name: '읽기 취소' }).click()
  paused.resolve()
  await expect(source).toBeEnabled()
  await expect(source).toHaveValue('유지할 자료')
  await page.route('**/api/importDirect', (route) =>
    route.fulfill({ json: { lesson: 'not-saved' } }),
  )
  await page.getByRole('button', { name: '교재 만들기' }).click()
  await expect(page.getByRole('alert')).toBeFocused()
  await expect(source).toHaveValue('유지할 자료')
})

test('pasted question limit, duplicate prevention and removal', async ({ page, bookURL }) => {
  await page.goto(bookURL + '/#/import')
  const input = page.getByLabel('문제 원문')
  const row = (n: number) => n + '. 문항 ① 가 ② 나 ③ 다 ④ 라 정답 B'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await input.fill(Array.from({ length: 100 }, (_, i) => row(i + 1)).join('\n'))
  await button('문제 100개 넣기').click()
  await expect(page.locator('.original')).toHaveCount(100)
  await input.fill(row(101))
  await expect(button('문제 1개 넣기')).toBeDisabled()
  await page.locator('.original summary').last().click()
  await button('이 문항 빼기').click()
  await expect(button('문제 1개 넣기')).toBeEnabled()
  await page.locator('#question-0 summary').click()
  await page.locator('#question-2 summary').click()
  await button('이 문항 빼기').first().press('Enter')
  await expect(page.getByRole('heading', { name: '넣은 문제 98개' })).toBeFocused()
  await expect(page.locator('.original[open]')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.locator('.original')).toHaveCount(98)
  await input.fill(row(1))
  await expect(button('문제 1개 넣기')).toBeEnabled()
  await button('문제 1개 넣기').click()
  await input.fill(row(1))
  await expect(button('문제 1개 넣기')).toBeDisabled()
  await button('모두 빼기').click()
  await expect(page.getByRole('dialog')).toContainText('99개')
  await page.getByRole('dialog').getByRole('button', { name: '모두 빼기' }).click()
  await expect(page.locator('.original')).toHaveCount(0)
})

test('renaming a heading keeps the chosen section, and adding one asks again', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  const lecture = page.getByLabel('강의 원문')
  await lecture.fill('# 평균\n\n더해서 나눈다.\n\n# 가중\n\n수를 곱한다.')
  await page.getByLabel('문제 원문').fill('1. 무엇을 곱하나?\n① 수\n② 색\n③ 날\n④ 끈\n정답 ①')
  await page.getByRole('button', { name: '문제 1개 넣기' }).click()
  await page.locator('.original summary').click()
  const section = page.getByLabel('근거 절')
  await section.selectOption('2')
  await lecture.fill('# 평균\n\n더해서 나눈다.\n\n# 가중 평균\n\n수를 곱한다.')
  await expect(section).toHaveValue('2')
  await lecture.fill('# 평균\n\n더해서 나눈다.\n\n# 표본\n\n일부를 뽑는다.')
  await expect(section).not.toHaveValue('2')
  await section.selectOption('2')
  await lecture.fill('# 처음\n\n읽는다.\n\n# 평균\n\n더해서 나눈다.\n\n# 가중\n\n수를 곱한다.')
  await expect(section).not.toHaveValue('2')
})

test('a lost connection is not reported as an exam, and the draft survives', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  await page.getByLabel('강의 원문').fill('남겨 둘 원문')
  await page.route('**/api/library', (route) => route.abort())
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
  await expect(page.getByRole('alert')).toContainText('연결이 끊겼어요')
  await expect(page.getByText(/풀이 중에는/)).toHaveCount(0)
  await page.unroute('**/api/library')
  await page.getByRole('button', { name: '다시 연결하기' }).click()
  await expect(page.getByLabel('강의 원문')).toHaveValue('남겨 둘 원문')
})

test('a book finished behind the exam mask does not leave its draft to be sent twice', async ({
  page,
  context,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/import')
  await page.getByLabel('강의 원문').fill('무게는 상자와 내용물을 더해 구한다.')
  await page.getByLabel('과목', { exact: true }).fill('물리')
  await page.getByLabel('단원', { exact: true }).fill('무게')
  let release = () => {}
  await page.route('**/api/importDirect', async (route) => {
    await new Promise<void>((resolve) => (release = resolve))
    await route.continue()
  })
  const saved = page.waitForResponse('**/api/importDirect')
  await page.getByRole('button', { name: '교재 만들기' }).click()
  const other = await context.newPage()
  await other.goto(bookURL)
  await other.evaluate(() => new BroadcastChannel('bg.activity.v1').postMessage('exam'))
  release()
  await saved
  await other.close()
  await page.getByRole('button', { name: '서재로 돌아가기' }).click()
  await expect(page.getByText('무게', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '자료 가져오기' }).click()
  await expect(page.getByLabel('강의 원문')).toHaveValue('')
})
