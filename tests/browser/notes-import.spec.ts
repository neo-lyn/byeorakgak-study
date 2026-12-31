import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, expect } from './fixture.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const question = (n: number) => n + '. 두 수의 합은 얼마인가요? ① 1 ② 2 ③ 3 ④ 4 정답 ③'

test.beforeEach(async ({ page, bookURL }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(bookURL + '/#/import')
})

test('moves a Markdown file by keyboard, undoes and builds a five-question book', async ({
  page,
}) => {
  const raw = readFileSync('examples/note.md', 'utf8').replace(/\r?\n/g, '\r\n')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /PDF, TXT/ }).press('Enter')
  await (
    await chooser
  ).setFiles({ name: '속력.md', mimeType: 'text/markdown', buffer: Buffer.from(raw) })
  const lecture = page.getByLabel('강의 원문')
  const move = button(page, '문제 5개를 옮기기')
  await expect(page.getByText('문제 5개가 섞여 있어요. 정답이 있는 문제는 5개예요.')).toBeVisible()
  await expect(lecture).toHaveValue(raw.replaceAll('\r', ''))
  await expect(page.locator('.original')).toHaveCount(0)
  await lecture.press('Tab')
  await expect(move).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: '넣은 문제 5개' })).toBeFocused()
  await expect(page.getByText('문제 5개를 옮겼어요.')).toBeVisible()
  await expect(page.locator('.original[open]')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(button(page, '되돌리기')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(lecture).toHaveValue(raw.replaceAll('\r', ''))
  await expect(page.locator('.original')).toHaveCount(0)
  await expect(move).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByLabel('과목', { exact: true }).fill('수학')
  await expect(button(page, '되돌리기')).toBeVisible()
  await expect(page.getByRole('radio', { name: '바로 만들기' })).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  const upload = page.waitForRequest('**/api/importDirect')
  await button(page, '교재 만들기').press('Enter')
  expect((await upload).postDataJSON().text).toContain('속력\r\n\r\n집에서')
  const chapter = page.locator('.chapter')
  await expect(chapter).toContainText('오르막에서는 천천히')
  await expect(chapter).not.toContainText(/15분을 시간 단위로|지우|수아|정답 ②/)
  await button(page, '풀어 보기').press('Enter')
  await button(page, '시험 시작').press('Enter')
  await expect(page.locator('.topbar')).toContainText('0 / 5 응답')
  await expect(page.locator('body')).not.toContainText(/오르막에서는|한 시간의 4분의 1/)
})

test('blocks duplicate numbers and overfull moves without changing either field', async ({
  page,
}) => {
  const lecture = page.getByLabel('강의 원문')
  await page.getByLabel('문제 원문').fill(question(1))
  await button(page, '문제 1개 넣기').click()
  await lecture.fill('덧셈\n' + question(1))
  await expect(page.getByText(/1번은 이미 넣었어요/)).toBeVisible()
  await expect(button(page, '문제 1개를 옮기기')).toBeDisabled()
  const many = Array.from({ length: 100 }, (_, i) => question(i + 2)).join('\n')
  await lecture.fill(many)
  await expect(page.getByText(/모두 100개까지/)).toBeVisible()
  await expect(button(page, '문제 100개를 옮기기')).toBeDisabled()
  await expect(lecture).toHaveValue(many)
  await expect(page.locator('.original')).toHaveCount(1)
  await lecture.fill('가'.repeat(40000) + '\n' + question(2))
  await expect(page.getByText(/섞여 있어요/)).toHaveCount(0)
})

test('does not partially move a note with 101 questions', async ({ page }) => {
  const raw = Array.from({ length: 101 }, (_, i) => question(i + 1)).join('\n')
  await page.getByLabel('강의 원문').fill(raw)
  await expect(button(page, '문제 100개를 옮기기')).toBeDisabled()
  await expect(page.getByLabel('강의 원문')).toHaveValue(raw)
})

test('protects a flagged answer table that would disappear during a move', async ({ page }) => {
  const lecture = page.getByLabel('강의 원문')
  const raw = '더하기\n' + question(1) + '\n정답표 1③2②'
  await lecture.fill(raw)
  await expect(button(page, '문제 1개를 옮기기')).toBeDisabled()
  await expect(button(page, '3번째 줄로 가기')).toBeVisible()
  await expect(lecture).toHaveValue(raw)
})

test('keeps all 39 questions when switching between direct and AI methods', async ({ page }) => {
  await page.getByLabel('과목', { exact: true }).fill('수학')
  await page.getByLabel('단원', { exact: true }).fill('덧셈')
  await page
    .getByLabel('강의 원문')
    .fill('덧셈이에요.\n' + Array.from({ length: 39 }, (_, i) => question(i + 1)).join('\n'))
  await button(page, '문제 39개를 옮기기').click()
  const submit = button(page, '교재 만들기')
  for (const name of ['로컬 AI로 만들기', 'ChatGPT 플랜으로 만들기']) {
    await page.getByRole('radio', { name }).check()
    await expect(page.getByText('39 / 30개')).toBeVisible()
    await expect(
      page.getByText(
        'AI로 만들 때는 문제를 30개까지 넣을 수 있어요. 지금은 39개예요. ‘바로 만들기’를 고르거나 문제를 나눠 주세요.',
      ),
    ).toBeVisible()
    await expect(submit).toBeDisabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  }
  await page.getByRole('radio', { name: '바로 만들기' }).check()
  await expect(page.getByText('39 / 100개')).toBeVisible()
  await expect(page.locator('.original')).toHaveCount(39)
  await expect(page.locator('.original[open]')).toHaveCount(0)
  await expect(submit).toBeEnabled()
})

test('locks the PDF range even after editing and restores it on undo', async ({ page }) => {
  const text = '덧셈\n' + question(1)
  await page.route('**/api/pdf', (route) => route.fulfill({ json: { pages: ['앞쪽', text] } }))
  await page.locator('input[type=file]').setInputFiles({
    name: '수학.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('pdf'),
  })
  const from = page.getByLabel('시작 쪽')
  await from.fill('2')
  const move = button(page, '문제 1개를 옮기기')
  await move.click()
  await expect(from).toHaveCount(0)
  await expect(page.getByText(/쪽 범위를 바꿀 수 없어요/)).toBeVisible()
  await button(page, '되돌리기').click()
  await expect(from).toHaveValue('2')
  const lecture = page.getByLabel('강의 원문')
  await expect(lecture).toHaveValue('\f' + text)
  await move.click()
  await lecture.fill('수정한 덧셈')
  await expect(button(page, '되돌리기')).toHaveCount(0)
  await expect(from).toHaveCount(0)
  await expect(page.locator('.original')).toHaveCount(1)
})

test('limits line warnings, selects the problem and leaves it in the lecture', async ({ page }) => {
  const lecture = page.getByLabel('강의 원문')
  const invalid = Array.from({ length: 7 }, (_, i) => i + 2 + '. 어느 쪽인가요? ① 가 ② 나')
  await lecture.fill(['글', question(1), ...invalid].join('\n'))
  await expect(page.getByRole('button', { name: /번째 줄로 가기/ })).toHaveCount(5)
  await button(page, '나머지 2개 더 보기').press('Enter')
  await button(page, '9번째 줄로 가기').press('Enter')
  await expect(lecture).toBeFocused()
  expect(
    await lecture.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe(invalid.at(-1))
  await button(page, '문제 1개를 옮기기').click()
  await expect(lecture).toHaveValue(['글', ...invalid].join('\n'))
  await expect(page.getByText(/원문에 그대로/)).toBeVisible()
})

test('jumps to missing answers and sections and preserves existing manual choices', async ({
  page,
}) => {
  const lecture = page.getByLabel('강의 원문')
  const raw = '# 봄\n따뜻해요.\n# 겨울\n추워요.\n' + question(2).split(' 정답')[0]
  await lecture.fill(raw)
  await page
    .getByLabel('문제 원문')
    .fill('1. 다음 계절은 무엇인가요? ① 봄 ② 여름 ③ 가을 ④ 겨울 정답 ①')
  await button(page, '문제 1개 넣기').click()
  await button(page, '근거 절을 고르지 않은 문제 1개').press('Enter')
  const first = page.locator('#question-0 select[name=section]')
  await expect(first).toBeFocused()
  await first.selectOption('2')
  await button(page, '문제 1개를 옮기기').click()
  await expect(first).toHaveValue('2')
  await button(page, '되돌리기').click()
  await expect(first).toHaveValue('2')
  await expect(lecture).toHaveValue(raw)
  await button(page, '문제 1개를 옮기기').click()
  await page.getByRole('radio', { name: '로컬 AI로 만들기' }).check()
  await expect(button(page, '정답이 없는 문제 1개')).toHaveCount(0)
  await button(page, '근거 절을 고르지 않은 문제 1개').press('Enter')
  await expect(page.locator('#question-1 select[name=section]')).toBeFocused()
  await page.getByRole('radio', { name: '바로 만들기' }).check()
  await button(page, '정답이 없는 문제 1개').press('Enter')
  const key = page.locator('#question-1 select[name=key]')
  await expect(key).toBeFocused()
  await key.selectOption('C')
  await expect(button(page, '되돌리기')).toHaveCount(0)
})

test('the keyboard-accessible format example parses as two questions', async ({ page }) => {
  const example = page.locator('details').filter({ hasText: '형식 예시 보기' })
  await example.locator('summary').press('Enter')
  await expect(example).toContainText(/노션.*Markdown.*압축/)
  const text = await example.locator('pre').innerText()
  await page.getByLabel('문제 원문').fill(text)
  await expect(example).toHaveCount(0)
  await expect(button(page, '문제 2개 넣기')).toBeEnabled()
  await expect(page.locator('.recognized').first()).toContainText('정답 C')
  await expect(page.locator('.recognized').last()).toContainText('해설 있음')
})

test('names the question whose options repeat or show the answer', async ({ page }) => {
  await page.getByLabel('강의 원문').fill('무게는 빈 상자와 내용물을 더해 구한다.')
  await page.getByLabel('과목', { exact: true }).fill('물리')
  await page.getByLabel('단원', { exact: true }).fill('무게')
  await page.getByRole('radio', { name: /바로 만들기/ }).check()
  await page
    .getByLabel('문제 원문')
    .fill(
      '1. 전체는 몇 g인가?\n① 3\n② 9\n③ 6\n④ 9.0\n정답 ②\n\n2. 무엇을 더하나?\n① 상자 ✅\n② 끈\n③ 자\n④ 풀\n정답 ①',
    )
  await button(page, '문제 2개 넣기').click()
  await expect(button(page, '교재 만들기')).toBeDisabled()
  await button(page, '1번 같은 보기 고치기').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('12')
  await expect(button(page, '1번 같은 보기 고치기')).toHaveCount(0)
  await button(page, '2번 정답 표시 지우기').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('상자')
  await button(page, '교재 만들기').click()
  await expect(page.locator('.chapter')).toBeVisible()
})

test('mixed 4 and 5 choices preserve E, F and unknown through reload and review', async ({
  page,
}) => {
  await page.getByLabel('과목', { exact: true }).fill('수학')
  await page.getByLabel('단원', { exact: true }).fill('덧셈')
  await page.getByLabel('강의 원문').fill('손가락으로 셉니다.')
  await page
    .getByLabel('문제 원문')
    .fill(
      [
        question(1),
        question(2),
        '3. 셋과 둘의 합은? ① 1 ② 2 ③ 3 ④ 4 ⑤ 5 정답 ⑤ 해설: 손가락 다섯 개',
      ].join('\n'),
    )
  await button(page, '문제 3개 넣기').click()
  const row = page.locator('#question-1')
  await row.locator('summary').click()
  await button(page, '다섯 번째 보기 추가').click()
  await row.getByLabel('정답표').selectOption('E')
  await button(page, '다섯 번째 보기 빼기').click()
  await expect(row.getByLabel('정답표')).toHaveValue('')
  await button(page, '다섯 번째 보기 추가').click()
  await row.getByLabel('보기 E').fill('5')
  await row.getByLabel('정답표').selectOption('E')
  await button(page, '교재 만들기').click()
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  await expect(page.locator('.shortcuts')).toContainText('E 모르겠음')
  await page.keyboard.press('e')
  await expect(page.locator('.pick').last()).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.shortcuts')).toContainText('F 모르겠음')
  await expect(page.locator('body')).not.toContainText('손가락 다섯 개')
  await page.keyboard.press('e')
  await expect(page.locator('.pick').nth(4)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 840 })
    const strip = page.locator('.answer-strip')
    if ((await strip.isVisible()) && (await strip.getAttribute('aria-expanded')) === 'false')
      await strip.click()
    const sheet = page.locator('.answer-rows')
    await expect(sheet.locator('button').nth(0).locator('span')).toHaveCount(5)
    await expect(sheet.locator('button').nth(1).locator('span')).toHaveCount(6)
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await page.reload()
  await expect(page.locator('.pick').nth(4)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('#prompt')).toContainText('셋과 둘의 합')
  await page.keyboard.press('f')
  await expect(page.locator('.pick').nth(5)).toHaveAttribute('aria-pressed', 'true')
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toContainText('3문항 중 1문항을 맞혔어요')
  await expect(button(page, '2번 응답함, E, 정답')).toBeVisible()
  await button(page, '3번 모르겠음, 정답 E').click()
  await expect(
    page.locator('details[open]').filter({ hasText: '셋과 둘의 합' }).locator('.pen-ring'),
  ).toHaveText('E')
  await expect(page.locator('details[open] li').last()).toContainText('F 모르겠음')
  expect(await page.locator('.answer-rows').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
    0,
  )
})

test('query-lab.md shows the shared table twice and hides solutions until grading at 320px', async ({
  page,
}) => {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /PDF, TXT/ }).click()
  await (await chooser).setFiles('examples/query-lab.md')
  await button(page, '문제 2개를 옮기기').click()
  await page.getByLabel('과목', { exact: true }).fill('SQL')
  await expect(page.getByRole('radio', { name: '바로 만들기' })).toBeChecked()
  await button(page, '교재 만들기').click()
  await expect(page.locator('.chapter table').filter({ hasText: '과학' })).toBeVisible()
  await expect(page.locator('.chapter pre code').filter({ hasText: 'GROUP BY club' })).toBeVisible()
  const codeFonts = await page
    .locator('.chapter pre, .chapter code')
    .evaluateAll((nodes) => [
      ...new Set(nodes.map((node) => getComputedStyle(node).fontFamily.split(',')[0])),
    ])
  expect(codeFonts).toEqual(['Pretendard'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  const notes = ['0번 좌석도 배정된 자리', '영화 모임의 신청 번호는 1과 3']
  for (const [i, key] of ['e', 'b'].entries()) {
    await expect(page.locator('.question h1')).toHaveText(i + 1 + '번')
    const table = page.locator('#prompt table')
    await expect(table).toBeVisible()
    await expect(table.locator('tbody tr')).toHaveCount(5)
    await expect(table.locator('tbody tr').nth(1).locator('td')).toHaveText(['2', '사진', '0'])
    for (const note of notes) await expect(page.locator('body')).not.toContainText(note)
    await expect(page.locator('#prompt')).not.toContainText(/정답|해설/)
    await expect(page.locator('.solution, .correct, .pen-ring')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await page.keyboard.press(key)
    await button(page, i === 0 ? '다음' : '제출하기').click()
  }
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toContainText('2문항 중 2문항을 맞혔어요')
  await expect(button(page, '1번 응답함, E, 정답')).toBeVisible()
  await expect(button(page, '2번 응답함, B, 정답')).toBeVisible()
  for (const [i, note] of notes.entries()) {
    const item = page.locator('.problem').nth(i)
    await item.locator('summary').click()
    await expect(item.locator('.solution')).toBeVisible()
    await expect(item.locator('.solution')).toContainText(note)
  }
})

test('bulk section assignment only links checked unresolved questions by keyboard', async ({
  page,
}) => {
  const lecture = page.getByLabel('강의 원문')
  await lecture.fill('# 곱셈\n같은 수를 더해요.\n# 나눗셈\n똑같이 나눠요.')
  await page.getByLabel('과목', { exact: true }).fill('수학')
  await page.getByLabel('단원', { exact: true }).fill('연산')
  await page
    .getByLabel('문제 원문')
    .fill(
      [
        question(1).replace('두 수의 합은', '곱셈 결과는'),
        question(2),
        question(3),
        question(4),
        question(5),
      ].join('\n'),
    )
  await button(page, '문제 5개 넣기').click()
  await button(page, '근거 절을 고르지 않은 문제 4개').press('Enter')
  const manual = page.locator('#question-1 select[name=section]')
  await manual.selectOption('2')
  const summary = page.getByText('여러 문제에 같은 근거 절 지정', { exact: true })
  await summary.press('Enter', { timeout: 2500 })
  const group = page.getByRole('group', { name: '연결할 문제' })
  await expect(group.getByRole('checkbox')).toHaveCount(3)
  await expect(group.getByRole('checkbox', { name: /^[12]번/ })).toHaveCount(0)
  const third = group.getByRole('checkbox', { name: /3번 두 수의 합은/ })
  await page.keyboard.press('Tab')
  await expect(third).toBeFocused()
  await page.keyboard.press('Space')
  await group.getByRole('checkbox', { name: /5번/ }).press('Space')
  const apply = button(page, '선택한 2개 연결')
  await expect(apply).toBeDisabled()
  await page.getByLabel('함께 연결할 절').selectOption('1')
  await expect(button(page, '교재 만들기')).toBeDisabled()
  await apply.press('Enter')
  await expect(summary).toHaveCount(0)
  await expect(page.locator('#added-questions')).toBeFocused()
  await expect(manual).toHaveValue('2')
  await expect(page.locator('#question-0 select[name=section]')).toHaveValue('auto')
  await button(page, '근거 절을 고르지 않은 문제 1개').click()
  await page.locator('#question-3 select[name=section]').selectOption('2')
  const upload = page.waitForRequest('**/api/importDirect')
  await button(page, '교재 만들기').click()
  expect(
    (await upload).postDataJSON().workbook.map((q: { section?: number }) => q.section),
  ).toEqual([undefined, 2, 1, 2, 1])
})

test('bulk section selection resets on cancel, source change, deletion or individual override', async ({
  page,
}) => {
  const lecture = page.getByLabel('강의 원문')
  const source = Array.from(
    { length: 8 },
    (_, i) => '# 주제 ' + (i + 1) + '\n단원 설명입니다.',
  ).join('\n')
  await lecture.fill(source)
  await page
    .getByLabel('문제 원문')
    .fill(
      Array.from({ length: 32 }, (_, i) =>
        i === 3 ? question(4).replace('두 수의 합은', '아주긴문장'.repeat(28)) : question(i + 1),
      ).join('\n'),
    )
  await button(page, '문제 32개 넣기').click()
  const summary = page.getByText('여러 문제에 같은 근거 절 지정', { exact: true })
  await summary.press('Enter', { timeout: 2500 })
  const checks = page.getByRole('group', { name: '연결할 문제' }).getByRole('checkbox')
  const select = page.getByLabel('함께 연결할 절')
  await expect(checks).toHaveCount(32)
  await expect(checks.nth(3)).toHaveAccessibleName(/^4번 .{60}…$/)
  await expect(select.locator('option')).toHaveCount(9)
  // Closing and reopening in one task can coalesce the native details toggle events.
  for (const close of [button(page, '선택 취소'), summary]) {
    await checks.first().check()
    await select.selectOption('1')
    await close.evaluate((node: HTMLElement) => {
      const reopen = node.closest('details')!.querySelector('summary')!
      node.click()
      reopen.click()
    })
    await expect(checks.first()).not.toBeChecked()
    await expect(select).toHaveValue('')
  }
  await checks.first().check()
  await select.selectOption('1')
  await button(page, '선택 취소').press('Enter')
  await expect(summary).toBeFocused()
  await summary.press('Enter')
  await expect(checks.first()).not.toBeChecked()
  await expect(select).toHaveValue('')
  await checks.first().check()
  await select.selectOption('1')
  await lecture.fill(source + '\n원문을 수정해요.')
  await expect(checks.first()).not.toBeChecked()
  await expect(select).toHaveValue('')
  await checks.first().check()
  await page.locator('#question-0 summary').click()
  await button(page, '이 문항 빼기').click()
  await expect(checks).toHaveCount(31)
  await expect(checks.first()).not.toBeChecked()
  await checks.first().check()
  await page.locator('#question-0 summary').click()
  await page.locator('#question-0 select[name=section]').selectOption('2')
  await expect(checks).toHaveCount(30)
  await expect(checks.first()).not.toBeChecked()
  await checks.last().check()
  await select.selectOption('8')
  await button(page, '선택한 1개 연결').click()
  await expect(page.locator('#question-0 select[name=section]')).toHaveValue('2')
  await expect(page.locator('#question-30 select[name=section]')).toHaveValue('8')
  await expect(checks).toHaveCount(29)
  await expect(checks.first()).toBeFocused()
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('animation-lab.md identifies the single changed argument only after submission', async ({
  page,
}) => {
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: /PDF, TXT/ }).click()
  await (await chooser).setFiles('examples/animation-lab.md')
  await button(page, '문제 4개를 옮기기').click()
  await page.getByLabel('과목', { exact: true }).fill('촬영')
  await expect(page.getByRole('radio', { name: '바로 만들기' })).toBeChecked()
  await button(page, '교재 만들기').click()
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  const diff = page.getByRole('group', { name: '내 답과 정답의 차이' })
  for (const [i, key] of ['b', 'e', 'c', 'b'].entries()) {
    await expect(page.locator('.question h1')).toHaveText(i + 1 + '번')
    await expect(diff).toHaveCount(0)
    const prompt = page.locator('#prompt')
    if (i === 1) {
      await expect(prompt).toContainText('모래 18장, 파도 30장, 구름 21장, 달 16장, 별 28장')
      await expect(prompt).toContainText('중복 사진 4장')
    }
    if (i === 3) await expect(prompt).toContainText('clip(시작 번호, 장수)')
    await expect(page.locator('.exam')).not.toContainText(
      /별이 28장으로 가장 많다|두 번째 인수에는/,
    )
    await page.keyboard.press(key)
    await button(page, i === 3 ? '제출하기' : '다음').click()
  }
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toContainText('4문항 중 3문항을 맞혔어요')
  await expect(button(page, '2번 응답함, E, 정답')).toBeVisible()
  await expect(diff).toBeVisible()
  await expect(diff).toContainText('함수의 2번째 인수가 달라요.')
  await expect(diff.locator('dd')).toHaveText(['4', '5'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
