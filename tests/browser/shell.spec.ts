import { test, expect } from './fixture.ts'
import type { Page } from '@playwright/test'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { sampling } from '../../examples/lessons.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
}

test('reload, Back, Forward and stale exam links follow the saved attempt', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.goto(bookURL)
  await page.locator('.volume').click()
  await expect(page).toHaveURL(/#\/book\/averages$/)
  await expect(page).toHaveTitle('평균이 대표하는 것 · 벼락각')
  await page.reload()
  await expect(page.locator('.chapter')).toBeVisible()
  await fits(page)
  await page.goBack()
  await expect(page.locator('.shelf')).toBeVisible()
  await fits(page)
  await page.goForward()
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  await expect(page).toHaveTitle('풀이 중 · 벼락각')
  await expect(page).toHaveURL(/#\/exam\/.+/)
  const exam = page.url()
  await page.reload()
  await expect(page.locator('.exam')).toBeVisible()
  await fits(page)
  await page.goBack()
  await expect(button(page, '이어서 풀기')).toBeVisible()
  await expect(page.locator('.chapter')).toHaveCount(0)
  await page.goForward()
  await expect(page.locator('.exam')).toBeVisible()
  for (let i = 0; i < 3; i++) {
    await button(page, 'E 모르겠음').click()
    if (i < 2) await button(page, '다음').click()
  }
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toBeVisible()
  await expect(page).toHaveURL(exam.replace('/exam/', '/result/'))
  await page.reload()
  await expect(page.locator('.summary')).toBeVisible()
  await fits(page)
  await page.goBack()
  await expect(page.locator('.chapter')).toBeVisible()
  await page.goForward()
  await expect(page.locator('.summary')).toBeVisible()
  await page.goto(exam)
  await expect(page).toHaveURL(exam.replace('/exam/', '/result/'))
  await expect(page.locator('.summary')).toBeVisible()
})

test('keyboard view settings persist and close on escape and outside click', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/book/averages/combine')
  await expect(page.locator('.passage.current')).toContainText('두 집단')
  const trigger = button(page, '보기 설정')
  await trigger.press('Enter')
  await expect(page.getByRole('radio', { name: '보통' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Tab')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('radio', { name: '어둡게' })).toBeChecked()
  const notices = page.getByRole('link', { name: '외부 소프트웨어·글꼴 고지' })
  await expect(notices).toBeInViewport({ ratio: 1 })
  for (const [name, text] of [
    ['벼락각 라이선스', 'MIT License'],
    ['외부 소프트웨어·글꼴 고지', 'SIL OPEN FONT LICENSE Version 1.1'],
  ] as const) {
    const opened = page.waitForEvent('popup')
    await page.getByRole('link', { name }).click()
    const sheet = await opened
    await expect(sheet.locator('body')).toContainText(text)
    await sheet.close()
  }
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('.passage p').first()).toHaveCSS('font-size', '20px')
  await trigger.click()
  await page.locator('.chapter h1').click()
  await expect(page.getByRole('radio')).toHaveCount(0)
})

test('welcome teaches both mistakes and resets with the keyboard', async ({ page, bookURL }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  await page.route('**/api/library', (route) => route.fulfill({ json: [] }))
  await page.goto(bookURL)
  await button(page, '3개').press('Enter')
  await expect(page.getByRole('img', { name: '헷갈린 곳' })).toBeVisible()
  await expect(page.locator('.demo-change')).toContainText('산소 원자')
  await expect(page.locator('.demo-change b')).toBeInViewport({ ratio: 1 })
  await fits(page)
  await button(page, '다시 해 보기').press('Enter')
  await expect(button(page, '2개')).toBeFocused()
  await button(page, '6개').press('Space')
  await expect(page.locator('.demo-change')).toContainText('6개')
  await button(page, '4개').press('Enter')
  await expect(page.getByRole('status')).toContainText('맞았어요')
  await expect(page.locator('.demo-change')).toHaveCount(0)
  await fits(page)
})

test('deletion shows storage counts, focuses cancel, then checks the shelf', async ({
  page,
  bookURL,
}) => {
  let removed = false
  await page.route('**/api/removalSummary', (route) =>
    route.fulfill({ json: { attempts: 3, versions: 4, draft: true } }),
  )
  await page.route('**/api/removeLesson', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      lesson: 'averages',
      attempts: 3,
      versions: 4,
      draft: true,
    })
    removed = true
    return route.fulfill({ json: {} })
  })
  await page.route('**/api/library', (route) =>
    removed ? route.fulfill({ json: [] }) : route.continue(),
  )
  await page.goto(bookURL)
  await button(page, '교재 메뉴').click()
  await button(page, '삭제').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(/3회.*4개/)
  await expect(dialog).toContainText('풀이 중')
  await expect(button(page, '취소')).toBeFocused()
  expect(removed).toBe(false)
  await dialog.getByRole('button', { name: '삭제' }).click()
  await expect(button(page, '내 자료로 만들기')).toBeVisible()
  expect(removed).toBe(true)
})

test('study text is inert and wide examples scroll locally', async ({ page, bookURL }) => {
  await page.setViewportSize({ width: 320, height: 800 })
  const requests: string[] = []
  page.on('request', (request) => {
    if (!request.url().startsWith(bookURL)) requests.push(request.url())
  })
  await page.route('**/api/book', async (route) => {
    const chapter = await (await route.fetch()).json()
    chapter[0].explanation = [
      '# 새 설명',
      '**강조**와 $x^2$',
      '[자료](https://example.org) ![그림](https://example.org/p.png)',
      '<img src=x onerror=alert(1)>',
      '|첫째|둘째|',
      '|---|---|',
      '|' + '단어'.repeat(50) + '|값|',
      '```',
      'a'.repeat(150),
      '```',
      '$$' + 'x+'.repeat(80) + 'x$$',
    ].join('\n')
    await route.fulfill({ json: chapter })
  })
  await page.goto(bookURL + '/#/book/averages')
  const section = page.locator('.passage').first()
  await expect(section.locator('h3')).toHaveText('새 설명')
  await expect(section.locator('strong')).toHaveText('강조')
  await expect(section.locator('math')).toHaveCount(2)
  await expect(section.locator('img,a,script')).toHaveCount(0)
  await expect(section).toContainText('<img src=x onerror=alert(1)>')
  await expect(section).toContainText('자료 그림')
  await expect(section.locator('.prose-scroll[tabindex="0"]')).toHaveCount(3)
  await fits(page)
  expect(requests).toEqual([])
})

test('the shelf prioritizes changes, trouble, and the reading place, hiding stale search', async ({
  page,
  bookURL,
}) => {
  let phase = 0
  await page.route('**/api/library', async (route) => {
    const [book] = await (await route.fetch()).json()
    const extra = {
      latest: 'done',
      pending: phase === 0 ? 1 : 0,
      score: { correct: 1, denominator: 3 },
      sections: [
        { id: 'total', title: '총합', trouble: phase < 2 },
        { id: 'combine', title: '평균', trouble: false },
      ],
      place: { concept: 'combine', at: 3 },
    }
    await route.fulfill({
      json: [
        { ...book, ...extra },
        ...Array.from({ length: phase === 0 ? 5 : 0 }, (_, i) => ({
          ...book,
          chapter: '다른 교재 ' + i,
          id: 'other-' + i,
        })),
      ],
    })
  })
  await page.goto(bookURL)
  await expect(button(page, '바뀐 설명 보기')).toBeVisible()
  await page.getByRole('searchbox').fill('평균이')
  await expect(page.locator('.volume')).toHaveCount(1)
  await expect(page.getByText('개념 2개 중 1개가 헷갈려요')).toBeVisible()
  await expect(page.getByText('3문항 중 1문항 맞힘')).toBeVisible()
  phase++
  await page.reload()
  await expect(button(page, '헷갈린 곳 다시 읽기')).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  phase++
  await page.reload()
  await button(page, '이어서 읽기').click()
  await expect(page).toHaveURL(/#\/book\/averages\/combine$/)
})

test('a missing finished attempt returns to the library even without history', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/history', (route) => route.abort())
  await page.goto(bookURL + '/#/exam/missing')
  await expect(page).toHaveURL(bookURL + '/#/')
  await expect(page.getByRole('status')).toContainText('풀이 결과')
  await expect(page.locator('.shelf')).toBeVisible()
})

test('the chemistry sample can be opened alongside an existing book', async ({ page, bookURL }) => {
  await page.goto(bookURL)
  await button(page, '화학 예시 열기').click()
  await expect(page.locator('.chapter h1')).toHaveText('반응식으로 분자 수 세기')
  await page.goBack()
  await expect(page.locator('.volume')).toHaveCount(2)
  await expect(button(page, '화학 예시 열기')).toHaveCount(0)
})

test('sampling keeps tables and math in the reader and shared passage in the exam', async ({
  page,
}) => {
  const store = new StudyStore(':memory:')
  store.install(sampling)
  const app = await serve(store, 0)
  try {
    await page.goto(app.url)
    await page.getByRole('button', { name: /전체를 대신할 표본 뽑기/ }).click()
    await expect(page.locator('.chapter table').first()).toBeVisible()
    await expect(page.locator('.chapter math').first()).toBeVisible()
    await button(page, '풀어 보기').click()
    await button(page, '시험 시작').click()
    await button(page, '3번 미응답').click()
    const table = page.locator('.exam table')
    await expect(table).toContainText('배달')
    const passage = await table.innerText()
    await button(page, '4번 미응답').click()
    await expect(page.locator('#prompt')).toContainText('계산 실수')
    await expect(table).toHaveText(passage, { useInnerText: true })
    await expect(page.locator('body')).not.toContainText('묶음의 크기로 가중하기')
    await expect(page.locator('.solution, .correct, .chapter')).toHaveCount(0)
  } finally {
    await app.close()
    store.close()
  }
})

test('pending navigation preserves the page and a later navigation wins', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL)
  const gate = Promise.withResolvers<void>()
  await page.route('**/api/book', async (route) => {
    await gate.promise
    await route.continue()
  })
  await page.locator('.volume').click()
  try {
    await expect(page.getByRole('progressbar')).toBeVisible()
    await expect(page.locator('.volume')).toBeVisible()
    await button(page, '자료 가져오기').click()
    await expect(page.locator('.imports')).toBeVisible()
  } finally {
    gate.resolve()
  }
  await page.waitForLoadState('networkidle')
  await expect(page).toHaveURL(/#\/import$/)
})
test('the sample shows products only after a choice and replaces the explanation on retry', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/library', (route) => route.fulfill({ json: [] }))
  await page.goto(bookURL)
  const sample = page.getByRole('region', { name: '교재 미리보기' })
  await expect(sample).toContainText('수소 2개')
  await expect(sample).toContainText('산소 1개')
  await expect(sample).not.toContainText('반응 후 보기')
  await button(page, '3개').click()
  await expect(page.getByRole('status')).toContainText('정답 4개')
  await expect(page.getByRole('status')).toContainText('3개')
  await expect(sample).toContainText('물 2개')
  await button(page, '반응 전과 비교').click()
  await expect(sample).toContainText('산소 1개')
  await button(page, '6개').click()
  await expect(page.getByRole('status')).not.toContainText('3개')
  await button(page, '다시 해 보기').click()
  await expect(sample.locator('.molecules')).toContainText('반응 전')
})
test('the shelf filters by trouble without exposing blocked section data', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/library', async (route) => {
    const [book] = await (await route.fetch()).json()
    const sections = [{ id: 'total', title: '총합', trouble: true }]
    await route.fulfill({
      json: [
        { ...book, sections },
        { ...book, id: 'blocked', chapter: '다른 교재', sections, blocked: true },
      ],
    })
  })
  await page.setViewportSize({ width: 320, height: 750 })
  await page.goto(bookURL)
  await expect(page.locator('.volume')).toHaveCount(2)
  const toggle = button(page, '헷갈린 교재만')
  await expect(toggle.locator('.lucide-list-filter')).toBeVisible()
  await expect(page.locator('.shelf-row .trouble')).toHaveCount(1)
  await expect(page.locator('.shelf-row .trouble')).toContainText('개념 1개 중 1개가 헷갈려요')
  await expect(page.locator('.shelf-row .strip, .shelf-row .flag')).toHaveCount(0)
  await toggle.press('Space')
  await expect(toggle.locator('.lucide-check')).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.volume')).toHaveCount(1)
  await expect(page.locator('.volume')).toContainText('평균이 대표하는 것')
  await fits(page)
  await toggle.click()
  await expect(page.locator('.volume')).toHaveCount(2)
})

test('the shelf opens the unfinished explanation after a successful follow-up', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/book/averages')
  await button(page, '풀어 보기').click()
  await button(page, '시험 시작').click()
  for (let i = 0; i < 3; i++) {
    await button(page, 'E 모르겠음').click()
    if (i < 2) await button(page, '다음').click()
  }
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toBeVisible()
  const original = page.url()
  await button(page, '바뀐 설명 보기').first().click()
  await button(page, '교재에 넣기').click()
  await button(page, '새 사례 풀기').click()
  await page.getByRole('button', { name: /^[A-D] 6천 원$/ }).click()
  await button(page, '제출하기').click()
  await button(page, '제출 확정').click()
  await expect(page.locator('.summary')).toBeVisible()
  await button(page, '벼락각 서재').click()
  await expect(page.locator('.volume')).toContainText('1문항 중 1문항 맞힘')
  await button(page, '바뀐 설명 보기').click()
  await expect(page).toHaveURL(original)
  await expect(button(page, '바뀐 설명 보기')).toHaveCount(1)
})

test('a pending hash change survives the first library response', async ({ page, bookURL }) => {
  const pending = Promise.withResolvers<void>()
  const started = page.waitForRequest('**/api/library')
  await page.route(
    '**/api/library',
    async (route) => {
      await pending.promise
      await route.continue()
    },
    { times: 1 },
  )
  await page.goto(bookURL)
  await started
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true')
  // Simulate the interval after the address changes but before hashchange is dispatched.
  await page.evaluate(() => history.pushState(null, '', '#/book/averages/combine'))
  pending.resolve()
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false')
  expect(await page.evaluate(() => location.hash)).toBe('#/book/averages/combine')
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent('hashchange')))
  await expect(page.locator('.passage.current')).toContainText('두 집단')
})

test('the open book keeps its ink, paper and yellow bolt in both themes', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL)
  const mark = page.locator('.brand svg')
  await expect(mark).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    const logo = await mark.evaluate((svg) => {
      const link = document.querySelector<HTMLLinkElement>('link[rel=icon]')!
      const xml = new DOMParser().parseFromString(
        decodeURIComponent(link.href.split(',').slice(1).join(',')),
        'image/svg+xml',
      )
      const icon = document.importNode(xml.documentElement, true)
      document.body.append(icon)
      const paint = (s: Element) =>
        [...s.querySelectorAll('path')].map((p) => {
          const { fill, stroke, strokeWidth, strokeLinejoin } = getComputedStyle(p)
          return [fill, stroke, strokeWidth, strokeLinejoin]
        })
      const actual = paint(svg),
        expected = paint(icon)
      icon.remove()
      return { actual, expected, width: svg.getBoundingClientRect().width }
    })
    expect(logo.actual).toEqual(logo.expected)
    expect(logo.actual.map(([fill]) => fill)).toEqual([
      'rgb(255, 206, 31)',
      'rgb(28, 31, 36)',
      'rgb(255, 206, 31)',
    ])
    expect(logo.width).toBe(32)
  }
})

test('the tab icon and the header logo draw the same open book', async ({ page, bookURL }) => {
  await page.goto(bookURL)
  await page.locator('.brand svg').waitFor()
  const marks = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href
    const image = new Image()
    image.src = href
    await image.decode()
    const icon = new DOMParser().parseFromString(
      decodeURIComponent(href.slice(href.indexOf(',') + 1)),
      'image/svg+xml',
    )
    const logo = document.querySelector('.brand svg')!
    const shape = (svg: Element) => [
      svg.getAttribute('viewBox'),
      ...[...svg.querySelectorAll('path')].map((path) => path.getAttribute('d')),
    ]
    return { icon: shape(icon.documentElement), logo: shape(logo) }
  })
  expect(marks.icon).toHaveLength(4)
  expect(marks.logo).toEqual(marks.icon)
})
