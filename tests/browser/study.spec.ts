import { serve } from '../../apps/local/server.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { averages } from '../../examples/lessons.ts'
import { test, expect } from './fixture.ts'
import type { Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const firstRound = (page: Page) =>
  page
    .locator('.history-list > div', { hasText: '3문항 중 1문항' })
    .getByRole('button', { name: '결과 보기' })
async function start(page: Page, url: string) {
  await page.goto(url)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  const launch = button(page, '풀어 보기')
  await expect(launch).toBeVisible({ timeout: 2000 })
  await launch.click()
  await button(page, '시험 시작').click()
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('가중평균')
  await expect(page.locator('body')).not.toContainText('120점과 360점')
}
async function key(page: Page, key: string) {
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/save'))
  await page.keyboard.press(key)
  expect((await saved).ok()).toBe(true)
  await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
}
test('the first visible exam accepts a shortcut immediately and persists it', async ({
  page,
  bookURL,
}) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('sent')) return
    const observer = new MutationObserver(() => {
      const choice = document.querySelector('.exam .pick')
      if (!choice) return
      observer.disconnect()
      sessionStorage.setItem('sent', 'true')
      // Send the key as soon as the first choices reach the DOM, before any deferred effects.
      choice.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'e', bubbles: true, cancelable: true }),
      )
    })
    observer.observe(document, { subtree: true, childList: true })
  })
  await start(page, bookURL)
  await expect(page.locator('.pick').last()).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
  await page.reload()
  await expect(page.locator('.pick').last()).toHaveAttribute('aria-pressed', 'true')
})

for (const width of [390, 1440]) {
  test(
    'save, reopen, review, apply, transfer and restore at ' + width,
    async ({ page, bookURL }) => {
      await page.setViewportSize({ width, height: 850 })
      await start(page, bookURL)
      await key(page, 'b')
      await page.reload()
      await expect(page.locator('.exam')).toBeVisible()
      await expect(page.getByRole('button', { name: /75점/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await key(page, 'ArrowRight')
      await key(page, 'a')
      await key(page, 'g')
      await key(page, 'ArrowRight')
      await expect(button(page, '제출하기')).toBeEnabled()
      await key(page, 'e')
      await button(page, '제출하기').click()
      await page.route(
        '**/api/submit',
        async (route) => {
          await route.fetch()
          await route.abort()
        },
        { times: 1 },
      )
      await button(page, '제출 확정').click()
      await expect(page.getByRole('heading', { name: '3문항 중 1문항을 맞혔어요' })).toBeVisible()
      await expect(page.locator('.summary')).toContainText(
        '찍어서 맞힌 1문항은 다시 볼 문제에 넣었어요',
      )
      await button(page, '바뀐 설명 보기').first().click()
      await expect(page.getByText(/82.5점/)).toBeVisible()
      await button(page, '지금은 두기').click()
      await button(page, '바뀐 설명 보기').first().click()
      await page.route('**/api/apply', (route) => route.abort(), { times: 1 })
      await button(page, '교재에 넣기').click()
      await expect(page.getByRole('alert')).toContainText('채점 결과')
      await button(page, '다시 저장').click()
      await expect(page.locator('.passage.current')).toContainText('82.5점')
      await expect(page.locator('.passage.current')).toContainText('2번째 설명')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await button(page, '새 사례 풀기').click()
      await expect(page.locator('.exam')).toContainText('주문')
      await key(page, 'b')
      await button(page, '제출하기').click()
      await button(page, '제출 확정').click()
      await expect(page.getByRole('heading', { name: '1문항 중 1문항을 맞혔어요' })).toBeVisible()
      await button(page, '교재로 돌아가기').click()
      await button(page, '이전 설명으로 되돌리기').click()
      const restored = page.getByRole('region', { name: '다시 넣을 설명' })
      await expect(restored).not.toBeEmpty()
      await expect(restored).not.toContainText('82.5점')
      await fits(page)
      await button(page, '되돌리기').click()
      await expect(page.locator('.passage.current')).toContainText('3번째 설명')
      await expect(page.locator('.chapter')).not.toContainText('82.5점')
    },
  )
}
test('end without grading requires confirmation and shows just the answers', async ({
  page,
  bookURL,
}) => {
  await start(page, bookURL)
  await button(page, '종료 후 해설 보기').click()
  await button(page, '계속 풀기').click()
  await expect(page.locator('body')).not.toContainText('120점과 360점')
  await button(page, '종료 후 해설 보기').click()
  await button(page, '제출 없이 끝내기').click()
  await expect(page.getByText(/120점과 360점/)).toBeVisible()
  await expect(page.locator('.summary')).toHaveCount(0)
})

test('result links during a draft show resume without answers or chapter titles', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  const prior = page.url()
  await button(page, '교재로 돌아가기').click()
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  await expect(page.locator('.exam')).toBeVisible()
  const active = page.url().replace('/exam/', '/result/')
  for (const url of [active, prior]) {
    await page.goto(url)
    await expect(page).toHaveTitle('풀이 중 · 벼락각')
    await expect(button(page, '이어서 풀기')).toBeVisible()
    await expect(page.locator('.summary,.problem,.chapter')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('가중평균')
  }
})

test('reordered results keep marks by id and render evidence as inline prose', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/review', async (route) => {
    const data = await (await route.fetch()).json()
    data.report.results.reverse()
    data.questions[0].options[1].text = '**값** ($2$)'
    await route.fulfill({ json: data })
  })
  await reachReview(page, bookURL)
  await expect(page.locator('.answer-rows button').first()).toHaveAccessibleName(
    /1번 응답함, B.*오답.*정답 C/,
  )
  await button(page, '오답 1문항').click()
  await expect(page.locator('.problem summary').first()).toBeFocused()
  await button(page, '모르겠음 1문항').click()
  await expect(page.locator('.problem summary').nth(2)).toBeFocused()
  const evidence = page.locator('.change').first()
  await expect(evidence.locator('strong')).toHaveText('값')
  await expect(evidence.locator('math')).toHaveCount(1)
  await expect(evidence).toContainText(')를 골랐어요')
  await button(page, '바뀐 설명 보기').first().click()
  await expect(page.locator('.comparison > p math')).toHaveCount(1)
  await page.route('**/api/book', async (route) => {
    const chapter = await (await route.fetch()).json()
    chapter[1].trouble.items[0].chosen = '**L**)'
    await route.fulfill({ json: chapter })
  })
  await page.goto(bookURL + '/#/book/averages')
  const note = page.locator('.reading-note').last()
  await expect(note.locator('strong')).toHaveText('L')
  await expect(note).toContainText('L)을 골랐어요')
})

test('model authorship follows the visible passage on apply and restore', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  await page.route('**/api/library', async (route) => {
    const shelf = await (await route.fetch()).json()
    shelf[0].provider = '원문'
    await route.fulfill({ json: shelf })
  })
  await page.route('**/api/book', async (route) => {
    const chapter = await (await route.fetch()).json()
    chapter[1].modelWritten = chapter[1].version === 2
    await route.fulfill({ json: chapter })
  })
  await page.reload()
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  await expect(page.locator('.chapter .book-facts')).toContainText('원문에 로컬 AI 설명을 더함')
  await expect(page.locator('.passage h2').last()).toContainText('2번째 설명 · 로컬 AI가 씀')
  await expect(page.locator('.passage h2').first()).not.toContainText('로컬 AI')
  await button(page, '이전 설명으로 되돌리기').click()
  await button(page, '되돌리기').click()
  await expect(page.locator('.chapter .book-facts')).toContainText('원문 그대로')
  await expect(page.locator('.passage h2').last()).not.toContainText('로컬 AI')
})

async function reachReview(page: Page, url: string) {
  await start(page, url)
  for (const k of ['b', 'ArrowRight', 'a', 'g', 'ArrowRight', 'e']) await key(page, k)
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toBeVisible()
}
test('connects response evidence to a change and separates guesses from other correct answers', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  await expect(page.locator('.summary')).toContainText('찍어서 맞힌 1문항', { timeout: 1000 })
  await expect(page.locator('.change').first()).toContainText('1번에서 75점을 골랐어요')
  await expect(page.locator('.change').first()).toContainText('2번은 찍어서 맞혔어요')
  await button(page, '바뀐 설명 보기').first().click()
  await expect(page.locator('.comparison')).toContainText('1번에서 75점을 골랐어요')
  await expect(page.locator('.comparison')).toContainText('원문 규칙으로 만든 설명이에요.')
  await expect(page.locator('mark')).toContainText('추가')
  await expect(page.locator('mark u')).toContainText('75점')
})
test('reads back a committed edit after losing the verification response', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  await button(page, '바뀐 설명 보기').first().click()
  await page.route('**/api/book', (r) => r.abort(), { times: 1 })
  await button(page, '교재에 넣기').click()
  await expect(button(page, '교재 상태 확인')).toBeVisible({ timeout: 1000 })
  await button(page, '교재 상태 확인').click()
  await expect(page.locator('.passage.current')).toContainText('2번째 설명')
  await expect(page.locator('.passage.current')).toContainText('82.5점')
})
test('a later transfer does not strand the older submission or its pending concepts', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  await button(page, '교재로 돌아가기').click()
  await button(page, '풀이 기록').click()
  await firstRound(page).click()
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  await button(page, '새 사례 풀기').click()
  await page.locator('.exam').waitFor()
  await key(page, 'b')
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await button(page, '교재로 돌아가기').click()
  await expect(button(page, '풀이 기록')).toBeVisible({ timeout: 1000 })
  await button(page, '풀이 기록').click()
  await firstRound(page).click()
  await expect(button(page, '바뀐 설명 보기')).toHaveCount(1)
  await expect(page.locator('.change').first()).toContainText('교재에 넣었어요')
})

test('rapid selection changes and guess intent persist in order', async ({ page, bookURL }) => {
  await start(page, bookURL)
  await page.route(
    '**/api/save',
    async (route) => {
      await new Promise((r) => setTimeout(r, 240))
      await route.continue()
    },
    { times: 1 },
  )
  await page.keyboard.press('a')
  await page.keyboard.press('b')
  await page.keyboard.press('g')
  await expect(page.getByRole('button', { name: /75점/ })).toHaveAttribute('aria-pressed', 'true', {
    timeout: 1300,
  })
  await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
  await page.reload()
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.getByRole('button', { name: /75점/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '찍었다고 표시했어요')).toBeVisible()
})
test('recovers ended transfer explanations when the response is lost', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  await button(page, '새 사례 풀기').click()
  await page.route(
    '**/api/endForSolutions',
    async (r) => {
      await r.fetch()
      await r.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: /해설 보기/ }).click()
  await button(page, '제출 없이 끝내기').click()
  await expect(page.getByText(/주문당 평균을 구하므로/)).toBeVisible({ timeout: 1300 })
})
test('a second tab starting practice removes the open solution from the first tab', async ({
  page,
  bookURL,
  context,
}) => {
  await page.goto(bookURL)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  await button(page, '문제·해설').click()
  await expect(page.getByText(/120점과 360점/)).toBeVisible()
  const second = await context.newPage()
  await start(second, bookURL)
  await expect(page.locator('body')).not.toContainText('120점과 360점', { timeout: 1300 })
  await expect(page.locator('body')).not.toContainText('가중평균')
})

test('skipping is explicit and submission finds every blank', async ({ page, bookURL }) => {
  await start(page, bookURL)
  await expect(button(page, '다음')).toHaveCount(0)
  await button(page, '건너뛰기').click()
  await expect(page.getByRole('heading', { name: /2번/ })).toBeFocused()
  await button(page, '건너뛰기').click()
  await button(page, 'E 모르겠음').click()
  await button(page, '제출하기').click()
  await expect(page.getByText('1번, 2번이 비어 있어요')).toBeVisible()
  await expect(page.getByRole('heading', { name: /1번/ })).toBeFocused()
  await expect(page.locator('.exam')).toHaveAttribute('aria-busy', 'false')
  await page.reload()
  await expect(page.getByRole('heading', { name: /1번/ })).toBeFocused()
  await expect(page.locator('.answer-sheet svg[role=img], .solution, .summary')).toHaveCount(0)
})

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    page.viewportSize()!.width,
  )
}

for (const width of [1440, 390]) {
  for (const keyboard of [false, true]) {
    test(`solve and compare at ${width} with ${keyboard ? 'keyboard' : 'mouse'}`, async ({
      page,
      bookURL,
    }) => {
      await page.setViewportSize({ width, height: 850 })
      async function activate(name: string | RegExp) {
        const target = page.getByRole('button', { name, exact: true }).first()
        await expect(target).toBeVisible()
        if (!keyboard) return target.click()
        for (
          let i = 0;
          i < 40 && !(await target.evaluate((node) => node === document.activeElement));
          i++
        )
          await page.keyboard.press('Tab')
        await expect(target).toBeFocused()
        await page.keyboard.press('Enter')
      }
      await page.goto(bookURL)
      await activate(/평균이 대표하는 것/)
      await activate('풀어 보기')
      await activate('시험 시작')
      await expect(page.locator('.exam')).toBeVisible()
      await expect(page.locator('.topbar')).toContainText('0 / 3 응답')
      await page.evaluate(() => document.fonts.ready)
      const next = button(page, 'C 80점')
      const top = () => next.evaluate((node) => node.getBoundingClientRect().top + scrollY)
      const before = await top()
      await activate('B 75점')
      await expect(button(page, '찍었어요')).toBeVisible()
      expect(await top()).toBe(before)
      await activate('찍었어요')
      await expect(button(page, '찍었다고 표시했어요')).toHaveAttribute('aria-pressed', 'true')
      expect(await top()).toBe(before)
      if (width === 390) await activate(/답안지/)
      await expect(button(page, '1번 찍음, B')).toBeVisible()
      await activate('2번 미응답')
      await activate('A 인원이 같다')
      await activate('찍었어요')
      await activate('다음')
      await activate('E 모르겠음')
      await expect(button(page, '제출하기')).toBeEnabled()
      await activate('제출하기')
      await activate('제출 확정')
      const sheet = page.getByRole('navigation', { name: '답안지' })
      await expect(sheet.getByRole('img', { name: '오답', exact: true })).toBeVisible()
      await expect(sheet.getByRole('img', { name: '정답', exact: true })).toBeVisible()
      await expect(sheet.getByRole('img', { name: '모르겠음', exact: true })).toBeVisible()
      await expect(sheet.getByRole('button', { name: /1번 찍음, B.*오답.*정답 C/ })).toBeVisible()
      await expect(page.locator('.problem[open]')).toHaveCount(3)
      await expect(page.locator('.problem').first().getByText(/내 답/).first()).toBeVisible()
      await activate(/3번 모르겠음/)
      await expect(page.locator('.problem summary').last()).toBeFocused()
      await activate('바뀐 설명 보기')
      await expect(page.locator('.addition')).toContainText('82.5점')
      if (width === 390) {
        await expect(page.getByRole('heading', { name: '지금 설명' })).toBeHidden()
        await activate('지금 설명과 비교')
      }
      await expect(page.getByRole('heading', { name: '지금 설명' })).toBeVisible()
      await activate('교재에 넣기')
      await expect(page.locator('.passage.current')).toContainText('82.5점')
      await expect(page).toHaveURL(/book\/averages\/combine$/)
      await fits(page)
    })
  }
}

test('320px sheet, explanation navigation and retake protect prior results', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await start(page, bookURL)
  await fits(page)
  await page.getByRole('button', { name: /답안지/ }).click()
  await fits(page)
  await button(page, '1번 미응답').click()
  for (const k of ['c', 'ArrowRight', 'a', 'g', 'ArrowRight', 'e']) await key(page, k)
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toBeVisible()
  await fits(page)
  await expect(page.locator('.problem[open]')).toHaveCount(2)
  await page.getByRole('button', { name: /1번 응답함/ }).click()
  await expect(page.locator('.problem[open]')).toHaveCount(3)
  await button(page, '바뀐 설명 보기').click()
  await expect(page.locator('.comparison')).toBeVisible()
  await fits(page)
  await button(page, '지금은 두기').click()
  const result = page.url()
  await button(page, '틀린 문제만 다시 풀기').click()
  await expect(page.locator('.exam')).toContainText('두 집단의 평균값')
  await expect(page.locator('.topbar')).toContainText('0 / 2 응답')
  await expect(page.locator('.problem, .summary, .solution, .change, .correct')).toHaveCount(0)
  await key(page, 'a')
  await key(page, 'ArrowRight')
  await expect(page.locator('.exam')).toContainText('다섯 명의 평균')
  await page.goto(result)
  await expect(button(page, '이어서 풀기')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('120점과 360점')
})

test('invalidation is confirmed and verified even if its response is lost', async ({
  page,
  bookURL,
}) => {
  await reachReview(page, bookURL)
  const result = page.url()
  await button(page, '기록에서 빼기').click()
  await expect(button(page, '취소')).toBeFocused()
  await expect(page.getByRole('dialog')).toContainText('답안은 이 기기에 남아요')
  await button(page, '취소').click()
  await button(page, '기록에서 빼기').click()
  await page.route(
    '**/api/invalidate',
    async (r) => {
      await r.fetch()
      await r.abort()
    },
    { times: 1 },
  )
  await page.getByRole('dialog').getByRole('button', { name: '기록에서 빼기' }).click()
  await expect(page.locator('.chapter')).toBeVisible()
  await page.goto(result)
  await expect(page.locator('.shelf')).toBeVisible()
  await expect(page.locator('.summary')).toHaveCount(0)
})

test('lost save response requires a read-back before continuing', async ({ page, bookURL }) => {
  await start(page, bookURL)
  await page.route(
    '**/api/save',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await button(page, 'B 75점').click()
  await expect(page.locator('.topbar')).toContainText('확인 필요')
  await button(page, '다시 불러오기').click()
  await expect(button(page, 'B 75점')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.topbar')).toContainText('저장됨')
})

test('a long sheet scrolls independently and arrow keys scroll a wide table without changing questions', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  const prompt =
    '다음 표를 보고 평균을 구하세요.\n\n| 조건 | 대상 |\n| --- | --- |\n| ' +
    '학생'.repeat(48) +
    ' | 3명 |'
  store.install({
    ...averages,
    questions: Array.from({ length: 36 }, (_, i) => ({
      ...averages.questions[0]!,
      number: i + 1,
      id: 'table-' + i,
      prompt,
    })),
  })
  const server = await serve(store, 0)
  try {
    const draft = store.start(averages.id)
    await page.setViewportSize({ width: 1024, height: 680 })
    await page.goto(server.url + '/#/exam/' + draft.id)
    const list = page.locator('.answer-rows')
    await expect(list).toBeVisible()
    expect(
      await list.evaluate(
        (n) => n.scrollHeight > n.clientHeight && n.scrollWidth === n.clientWidth,
      ),
    ).toBe(true)
    await button(page, '35번 미응답').click()
    await expect(page.getByRole('heading', { name: '35번' })).toBeFocused()
    await key(page, 'c')
    await page.setViewportSize({ width: 320, height: 720 })
    await fits(page)
    const table = page.getByRole('region', { name: '표' })
    await table.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => table.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0)
    await expect(page.getByRole('heading', { name: '35번' })).toBeVisible()
    await page.getByRole('button', { name: /답안지/ }).click()
    await expect(button(page, '35번 응답함, C')).toBeInViewport()
    await fits(page)
  } finally {
    await server.close()
    store.close()
  }
})

test('earlier explanation previews recover, preserve focus and verify a lost restore response', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await reachReview(page, bookURL)
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  const open = button(page, '이전 설명으로 되돌리기')
  await open.click()
  await button(page, '되돌리기').click()
  await expect(page.locator('.passage.current')).toContainText('3번째 설명')
  await open.click()
  const select = page.getByRole('combobox', { name: '다시 넣을 설명' })
  const preview = page.getByRole('region', { name: '다시 넣을 설명' })
  await expect(preview).toContainText('82.5점')
  await select.selectOption('1')
  await expect(preview).toBeVisible()
  await expect(preview).not.toContainText('82.5점')
  await fits(page)
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await page.route('**/api/previewRestore', (r) => r.abort(), { times: 1 })
  await open.click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  await expect(button(page, '되돌리기')).toBeDisabled()
  await button(page, '다시 불러오기').click()
  await expect(preview).toContainText('82.5점')
  await button(page, '되돌리기').click()
  await expect(page.locator('.passage.current')).toContainText('4번째 설명')
  await open.click()
  await expect(preview).not.toContainText('82.5점')
  await expect(page.getByRole('dialog')).toContainText('처음 설명을 복원')
  await select.selectOption('1')
  await expect(preview).toBeVisible()
  await page.route(
    '**/api/restore',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await button(page, '되돌리기').click()
  await expect(page.locator('.passage.current')).toContainText('5번째 설명')
  await expect(page.locator('.chapter')).not.toContainText('82.5점')
})

test('a stale dialog cannot claim another tab’s same-text restore or overwrite it', async ({
  page,
  bookURL,
  context,
}) => {
  await reachReview(page, bookURL)
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  const open = button(page, '이전 설명으로 되돌리기')
  for (const version of [3, 4]) {
    await open.click()
    await button(page, '되돌리기').click()
    await expect(page.locator('.chapter')).toContainText(version + '번째 설명')
  }
  await open.click()
  await expect(page.getByRole('dialog')).toContainText('처음 설명을 복원')
  const other = await context.newPage()
  await other.goto(page.url())
  await button(other, '이전 설명으로 되돌리기').click()
  await other.getByRole('combobox', { name: '다시 넣을 설명' }).selectOption('1')
  await button(other, '되돌리기').click()
  await expect(other.locator('.chapter')).toContainText('5번째 설명')
  await button(page, '되돌리기').click()
  await expect(page.getByRole('alert')).toContainText('최신 설명')
  await page.reload()
  await expect(page.locator('.chapter')).toContainText('5번째 설명')
})
