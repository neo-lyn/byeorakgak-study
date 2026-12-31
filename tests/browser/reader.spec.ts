import { test, expect } from './fixture.ts'
import { StudyStore } from '../../adapters/study-store.ts'
import { serve } from '../../apps/local/server.ts'
import { buildDirect } from '../../core/direct.ts'
import { averages } from '../../examples/lessons.ts'
import { multi } from '../multi-fixture.ts'

for (const width of [320, 390, 768, 1024, 1440]) {
  test('reading notes and the single toolbar at ' + width, async ({ page }) => {
    const store = new StudyStore(':memory:')
    store.install(averages)
    const { id } = store.start(averages.id)
    store.save(id, 0, {
      cursor: 0,
      questionId: 'q1',
      answer: { kind: 'choice', optionId: 'a75', guessed: false },
    })
    store.save(id, 1, { cursor: 1, questionId: 'q2', answer: { kind: 'unknown' } })
    store.save(id, 2, {
      cursor: 2,
      questionId: 'q3',
      answer: { kind: 'choice', optionId: 't60', guessed: true },
    })
    store.submit(id, 3, id)
    const server = await serve(store, 0)
    try {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(server.url + '/#/book/averages')
      const bar = page.getByRole('banner')
      await expect(bar).toHaveCount(1)
      for (const name of ['문제·해설', '풀이 기록', '보기 설정', '풀어 보기'])
        await expect(bar.getByRole('button', { name, exact: true })).toBeVisible()
      await expect(bar.getByRole('button', { name: '목차' })).toHaveCount(width < 1200 ? 1 : 0)
      await expect(page.locator('.passage > .trouble-mark')).toHaveCount(2)
      const notes = page.getByRole('note')
      await expect(notes.first()).toContainText('3번은 찍어서 맞혔어요')
      await expect(notes.first().getByRole('button')).toHaveText('새 사례 풀기')
      await expect(notes.last()).toContainText('1번에서 75점을 골랐어요')
      await expect(notes.last()).toContainText('2번은 모르겠다고 했어요')
      const sizes = await notes.last().evaluate((note) => {
        const chosen = note.querySelector('.prose')!
        return [chosen, chosen.parentElement!].map((node) => getComputedStyle(node).fontSize)
      })
      expect(sizes[0]).toBe(sizes[1])
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        const sheet = (await page.locator('.chapter').boundingBox())!
        const note = (await notes.first().boundingBox())!
        const heading = (await page.locator('.passage h2').first().boundingBox())!
        if (width >= 1024) expect(note.x).toBeGreaterThanOrEqual(sheet.x + sheet.width)
        else {
          expect(note.y).toBeGreaterThanOrEqual(heading.y + heading.height)
          const body = (await page.locator('.passage-body').first().boundingBox())!
          expect(body.y).toBeGreaterThanOrEqual(note.y + note.height)
        }
        const mark = (await page.locator('.passage > .trouble-mark').first().boundingBox())!
        expect(Math.abs(mark.y - heading.y)).toBeLessThan(8)
        expect(Math.abs(mark.x + mark.width - heading.x - heading.width)).toBeLessThan(2)
        expect(mark.x + mark.width).toBeLessThan(sheet.x + sheet.width)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      }
      await page.emulateMedia({ media: 'print' })
      await expect(notes.first()).toBeHidden()
      await expect(bar).toBeHidden()
      await page.emulateMedia({ media: 'screen' })
      await notes.last().getByRole('button', { name: '바뀐 설명 보기' }).click()
      await expect(page.locator('.comparison')).toContainText('82.5점')
      await page.getByRole('button', { name: '교재에 넣기' }).click()
      await expect(page.locator('.chapter .addition')).toContainText('헷갈린 곳 때문에 추가됐어요')
      await expect(page.locator('.chapter .addition')).toBeInViewport()
      await expect(page.locator('.passage.current')).toContainText('2번째 설명')
      await expect(notes.last().getByRole('button')).toHaveText('새 사례 풀기')
      await page.getByRole('button', { name: '풀이 기록' }).click()
      const history = page.locator('.history-list')
      await expect(history).toContainText(/\d+월 \d+일.*전체 풀이.*3문항 중 1문항 맞힘/)
      await history.getByRole('button', { name: '결과 보기' }).click()
      await expect(page.locator('.problem .my-answer').first()).toHaveText('내 답')
    } finally {
      await page.context().close()
      await server.close()
      store.close()
    }
  })
}

test('scrolling saves the reading place, restores it only on a bare address and follows brackets', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 600 })
  const url = bookURL + '/#/book/averages'
  await page.goto(url)
  const current = page.locator('.toc [aria-current="location"]')
  await expect(current).toContainText('총합')
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/place') && r.request().postDataJSON().concept === 'combine',
  )
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await expect(current).toContainText('두 집단')
  expect((await saved).ok()).toBe(true)
  await page.reload()
  await expect(page.getByText('지난번에 읽던 곳이에요')).toBeInViewport()
  await expect(current).toContainText('두 집단')
  await page.getByRole('button', { name: '처음부터 보기' }).click()
  await expect(page.locator('.chapter h1')).toBeInViewport()
  await page.keyboard.press(']')
  await expect(current).toContainText('두 집단')
  await page.keyboard.press('[')
  await expect(current).toContainText('총합')
  await page.goto(url + '/combine')
  await expect(current).toContainText('두 집단')
  await expect(page.getByText('지난번에 읽던 곳이에요')).toHaveCount(0)
  await page.keyboard.press('Control+Backslash')
  await expect(page.locator('.panel blockquote')).toContainText('서로 겹치지 않는')
  await page.keyboard.press('Control+Backslash')
  await expect(page.locator('.panel')).toHaveCount(0)
})

for (const both of [false, true]) {
  test(
    'direct text appears once and retake matches its scope, multiple concepts: ' + both,
    async ({ page }) => {
      const result = buildDirect(multi)
      if (result.status !== 'ready') throw Error('fixture')
      const store = new StudyStore(':memory:')
      const lesson = result.lesson.id
      store.install(result.lesson)
      const { id } = store.start(lesson)
      store.save(id, 0, { cursor: 0, questionId: 'w1', answer: { kind: 'unknown' } })
      store.save(id, 1, {
        cursor: 1,
        questionId: 'w2',
        answer: both ? { kind: 'unknown' } : { kind: 'choice', optionId: 'w2-3', guessed: false },
      })
      store.submit(id, 2, id)
      if (both) {
        // A later section round clears one flag, but the earlier retake still has two concepts.
        const clean = store.start(lesson, 'c2')
        store.save(clean.id, 0, {
          cursor: 0,
          questionId: 'w2',
          answer: { kind: 'choice', optionId: 'w2-3', guessed: false },
        })
        store.submit(clean.id, 1, clean.id)
      }
      const server = await serve(store, 0)
      try {
        await page.goto(server.url + '/#/book/' + lesson)
        await expect(page.locator('.chapter')).toContainText('원문 그대로')
        await expect(
          page.locator('.passage').first().getByRole('heading', { name: /하나/ }),
        ).toHaveCount(1)
        await expect(
          page
            .locator('.passage')
            .first()
            .getByText(/산술평균은 점수의 총합/),
        ).toHaveCount(1)
        await page.getByRole('button', { name: '문제·해설' }).click()
        await expect(page.locator('.problem')).toHaveCount(2)
        await expect(page.locator('.problem li .prose:not(span)')).toHaveCount(0)
        await page.keyboard.press('Escape')
        const retake = page.waitForRequest('**/api/retake')
        await page
          .getByRole('button', { name: both ? '틀린 문제 다시 풀기' : '이 개념만 다시 풀기' })
          .first()
          .click()
        expect((await retake).postDataJSON()).toEqual({ id })
        await expect(page.locator('.exam')).toBeVisible()
        await expect(page.locator('.chapter,.problem')).toHaveCount(0)
        expect(store.resume(store.library()[0]!.draft!).items).toHaveLength(both ? 2 : 1)
      } finally {
        await page.context().close()
        await server.close()
        store.close()
      }
    },
  )
}

test('section practice starts only that concept without exposing answers', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL + '/#/book/averages')
  const start = page.waitForResponse('**/api/start')
  await page.locator('.passage').first().getByRole('button', { name: '직접 풀기' }).click()
  const draft = await (await start).json()
  expect(draft.items.map((q: { id: string }) => q.id)).toEqual(['q3'])
  expect(JSON.stringify(draft)).not.toMatch(/correctId|solution|verification|reason|note/)
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.locator('.chapter')).toHaveCount(0)
})

for (const width of [320, 390, 768, 1024, 1440]) {
  test('source and full explanations before an exam at ' + width, async ({ page, bookURL }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (req) => {
      if (
        req.url().startsWith(bookURL + '/api/start') ||
        req.url().startsWith(bookURL + '/api/submit') ||
        !req.url().startsWith(bookURL)
      )
        errors.push(req.url())
    })
    await page.setViewportSize({ width, height: 840 })
    await page.goto(bookURL)
    await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
    const source = page.getByRole('button', { name: '자료 S1 · 2쪽' })
    await expect(source).toBeVisible({ timeout: 2500 })
    await source.click()
    await expect(page.getByText(/서로 겹치지 않는 두 집단의 전체 평균은/)).toBeVisible()
    await expect(page.getByText(/120점과 360점/)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(source).toBeFocused()
    await page.getByRole('button', { name: '문제·해설', exact: true }).click()
    await expect(page.getByText(/120점과 360점/)).toBeVisible()
    await expect(page.locator('details.problem')).toHaveCount(3)
    await expect(page.locator('details.problem li')).toHaveCount(12)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.keyboard.press('Escape')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '교재 내려받기' }).click()
    expect((await download).suggestedFilename()).toMatch(/\.md$/)
    expect(errors).toEqual([])
  })
}

test('reading panel has a keyboard width control without changing the text selection', async ({
  page,
  bookURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(bookURL)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  const before = await page.locator('.chapter').boundingBox()
  await page.getByRole('button', { name: '자료 S1 · 2쪽' }).click()
  const panel = page.getByRole('complementary', { name: '원문' })
  const select = page.getByRole('combobox', { name: '패널 너비' })
  await expect(select).toBeVisible({ timeout: 1700 })
  for (const width of [480, 360, 400]) {
    await select.selectOption(String(width))
    await expect(panel).toHaveCSS('width', width + 'px')
    expect((await page.locator('.chapter').boundingBox())!.width).toBe(before!.width)
    await expect(panel.getByText(/서로 겹치지 않는 두 집단의 전체 평균은/)).toBeVisible()
  }
})

test('explanations distinguish notes, solutions, quotes and all-open state', async ({
  page,
  bookURL,
}) => {
  await page.route('**/api/solutions', async (route) => {
    const questions = await (await route.fetch()).json()
    questions[0].note = '직접 적어 둔 풀이'
    questions[0].verification = {
      keySource: 'provided',
      reason: '',
      citations: ['첫 근거', ['둘째 근거', '셋째 근거']],
    }
    questions[1].note = questions[1].solution
    await route.fulfill({ json: questions })
  })
  await page.goto(bookURL + '/#/book/averages')
  await page.getByRole('button', { name: '문제·해설' }).click()
  await expect(page.locator('.problem[open]')).toHaveCount(1)
  await expect(page.locator('.problem').first()).toContainText(
    /함께 넣은 해설.*직접 적어 둔 풀이.*120점.*70점/s,
  )
  await expect(page.getByText('함께 넣은 해설')).toHaveCount(1)
  await expect(page.locator('.problem blockquote')).toHaveText([
    '첫 근거',
    '둘째 근거',
    '셋째 근거',
  ])
  await page.getByRole('button', { name: '모두 펼치기' }).click()
  await expect(page.locator('.problem[open]')).toHaveCount(3)
  await page.getByRole('button', { name: '모두 접기' }).click()
  await expect(page.locator('.problem[open]')).toHaveCount(0)
})

test('directly opens the relevant source from each explanation', async ({ page, bookURL }) => {
  await page.goto(bookURL)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  await page.getByRole('button', { name: '문제·해설' }).click()
  const source = page.getByRole('button', { name: /근거.*두 집단의 평균 합치기/ }).first()
  await expect(source).toBeVisible({ timeout: 1000 })
  await source.click()
  await expect(page.getByText(/서로 겹치지 않는 두 집단의 전체 평균은/)).toBeVisible()
})

test('Pretendard loads locally and typesets both the reader and controls', async ({
  page,
  bookURL,
}) => {
  const fonts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'font') fonts.push(r.url())
  })
  await page.goto(bookURL)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  await page.getByRole('button', { name: '문제·해설', exact: true }).click()
  await page.locator('.solution').first().waitFor()
  const faces = await page.evaluate(async () => {
    await document.fonts.ready
    return [
      ...new Set(
        [...document.querySelectorAll('.chapter p,.chapter h2, .solution, button, select')].map(
          (node) => getComputedStyle(node).fontFamily.split(',')[0],
        ),
      ),
    ]
  })
  expect(faces).toEqual(['Pretendard'])
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((face) => face.family === 'Pretendard').map((face) => face.status),
  )
  expect(loaded).toEqual(['loaded'])
  expect(fonts).toHaveLength(1)
  expect(fonts[0]).toMatch(/\/fonts\/PretendardVariable-[\w-]+\.woff2$/)
  const preload = page.locator('link[rel="preload"][as="font"]')
  expect(
    await preload.evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href)),
  ).toEqual(fonts)
  expect(fonts[0]?.startsWith(bookURL + '/fonts/')).toBe(true)
})

test('yellow bookmark and actions keep legible text, outlines and focus in both themes', async ({
  page,
  bookURL,
}) => {
  await page.goto(bookURL)
  await page.getByRole('button', { name: /평균이 대표하는 것/ }).click()
  const action = page.getByRole('button', { name: '풀어 보기' })
  await action.waitFor()
  for (const label of ['밝게', '어둡게']) {
    await page.getByRole('button', { name: '보기 설정' }).click()
    await page.getByRole('radio', { name: label }).check()
    await page.keyboard.press('Escape')
    const palette = await action.evaluate((el) => {
      const css = getComputedStyle(el)
      const token = (k: string) => css.getPropertyValue('--' + k).trim()
      return {
        fill: css.backgroundColor,
        text: css.color,
        border: css.borderTopColor,
        borderWidth: css.borderTopWidth,
        link: token('action'),
        paper: token('sheet'),
        bg: token('desk'),
        focus: token('ink'),
        warn: token('warn'),
        quiet: token('desk'),
        ink: token('ink'),
        mark: getComputedStyle(document.querySelector('.brand path')!).fill,
      }
    })
    expect(palette.fill).toBe(label === '밝게' ? 'rgb(28, 31, 36)' : 'rgb(232, 234, 237)')
    expect(palette.mark).toBe('rgb(255, 206, 31)')
    expect(palette.borderWidth).toBe('1px')
    const light = (color: string) => {
      const rgb = (
        color.startsWith('#')
          ? (color.length === 4 ? color.replace(/[^#]/g, '$&$&') : color)
              .slice(1)
              .match(/../g)!
              .map((v) => parseInt(v, 16))
          : color.match(/\d+/g)!.map(Number)
      )
        .map((n) => n / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]! + 0.05
    }
    function check(a: string, b: string, min = 4.5) {
      const ratio = light(a) / light(b)
      expect(Math.max(ratio, 1 / ratio), a + ' on ' + b).toBeGreaterThanOrEqual(min)
    }
    check(palette.text, palette.fill)
    check(palette.ink, palette.quiet)
    for (const base of [palette.bg, palette.paper]) {
      check(palette.link, base)
      check(palette.warn, base)
      check(palette.focus, base, 3)
      check(palette.border, base, 3)
      check(palette.fill, base, 3)
    }
  }
})
