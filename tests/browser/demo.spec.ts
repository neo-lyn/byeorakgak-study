import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const file = pathToFileURL(resolve('site/index.html')).href
const steps = [
  '예시 교재 열기',
  '풀어 보기',
  '시험 시작',
  'B 3개',
  '제출하기',
  '제출 확정',
  '바뀐 설명 보기',
  '교재에 넣기',
  '새 사례 풀기',
  'C 4개',
  '제출하기',
  '제출 확정',
  '벼락각 서재',
  '자료 가져오기',
  'PDF, TXT, Markdown 파일을 놓거나 고르세요',
  '문제 6개를 옮기기',
  '교재 만들기',
]
const parts = ['첫 문제 풀기', '오답 고치기', '새 문제 풀기', '내 노트 넣기']
const partOf = [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]
// The bubble must leave the text a step asks the reader to check uncovered.
const reading: Record<number, string> = {
  3: '#prompt',
  6: '.change p',
  7: '.comparison mark',
  8: '.chapter .addition',
  9: '#prompt',
}
function covered(page: Page, selector: string) {
  return page.evaluate((css) => {
    const tip = document.querySelector('.coach')!.getBoundingClientRect()
    return [...document.querySelectorAll(css)].reduce((sum, element) => {
      const box = element.getBoundingClientRect()
      const width = Math.min(box.right, tip.right) - Math.max(box.left, tip.left)
      const height = Math.min(box.bottom, tip.bottom) - Math.max(box.top, tip.top)
      return sum + Math.round(Math.max(0, width) * Math.max(0, height))
    }, 0)
  }, selector)
}
async function visibleTarget(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true }).first()
  await expect(button).toHaveAttribute('aria-describedby', /guide-detail/)
  await expect(button).toBeInViewport({ ratio: 0.98 })
  await expect(page.locator('#guide-detail')).toBeInViewport({ ratio: 0.98 })
  await expect
    .poll(
      () =>
        button.evaluate((element) => {
          const box = element.getBoundingClientRect()
          const tip = document.querySelector('.coach')!.getBoundingClientRect()
          const width = Math.min(box.right, tip.right) - Math.max(box.left, tip.left)
          const height = Math.min(box.bottom, tip.bottom) - Math.max(box.top, tip.top)
          const overflow = Math.max(0, document.documentElement.scrollWidth - innerWidth)
          return {
            overlap: Math.max(0, width) * Math.max(0, height),
            overflow,
            outside: overflow
              ? [...document.querySelectorAll('body *')]
                  .filter((el) => el.getBoundingClientRect().right > innerWidth)
                  .map((el) => el.tagName + '.' + [...el.classList].join('.'))
              : [],
          }
        }),
      { message: name },
    )
    .toEqual({ overlap: 0, overflow: 0, outside: [] })
  return button
}

for (const [width, height, colorScheme] of [
  [1440, 900, 'light'],
  [390, 844, 'dark'],
  [320, 640, 'light'],
] as const) {
  test('follow the highlighted app controls offline at ' + width, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('requestfailed', (r) => errors.push(r.url().slice(0, 80)))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url())
    })
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.goto(file)
    await page.evaluate(() => document.fonts.ready)
    await expect(page.locator('.demo')).toContainText('고등학교 화학')
    for (const [i, name] of steps.entries()) {
      const target = await visibleTarget(page, name)
      const part = partOf[i]!
      await expect(page.locator('.coach header')).toContainText(parts[part]!)
      await expect(page.locator('.coach header')).toContainText(part + 1 + ' / 4')
      if (reading[i]) await expect.poll(() => covered(page, reading[i]!), { message: name }).toBe(0)
      if (i === 1) await expect(page.locator('.chapter h1')).toHaveText('반응식으로 분자 수 세기')
      if (i === 3) {
        await expect(page.locator('.exam')).toContainText('수소 분자 4개')
        await expect(page.locator('.topbar')).toContainText('기록 안 함')
      }
      if (i === 6) await expect(page.locator('.change')).toContainText('3개를 골랐어요')
      if (i === 7) await expect(page.locator('.comparison mark').first()).toBeVisible()
      if (i === 8) await expect(page.locator('.chapter .addition')).toBeVisible()
      if (i === 9) await expect(page.locator('#prompt')).toContainText('암모니아')
      if (i === 12) await expect(page.locator('.summary')).toContainText('다음 날')
      if (i === 13) await expect(page.locator('.volume')).toContainText('반응식으로 분자 수 세기')
      if (i === 15)
        await expect(page.locator('#detected-count')).toContainText('정답이 있는 문제는 6개')
      if (i === 16) await expect(page.locator('.make-book')).toContainText('문제 6개')
      if (width === 320) await target.press('Enter')
      else await target.click()
    }
    await expect(page.getByRole('heading', { name: '내 노트로 시작하기' })).toBeVisible()
    await expect(page.locator('a[download="chemistry.md"]')).toBeVisible()
    await page.getByRole('button', { name: '처음부터 다시 보기' }).click()
    await visibleTarget(page, steps[0]!)
    expect(errors).toEqual([])
  })
}
test('the guide follows the first button when the introduction wraps onto another line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(file)
  await page.evaluate(() => document.fonts.ready)
  const button = await visibleTarget(page, '예시 교재 열기')
  const top = () => button.evaluate((el) => el.getBoundingClientRect().top)
  const before = await top()
  await page.addStyleTag({ content: '.intro p { max-width: 65% }' })
  await expect.poll(top).toBeGreaterThan(before)
  await visibleTarget(page, '예시 교재 열기')
})

test('the guide follows a resize and allows backtracking without keeping a score', async ({
  page,
}) => {
  await page.goto(file)
  await (await visibleTarget(page, '예시 교재 열기')).click()
  await (await visibleTarget(page, '풀어 보기')).click()
  await page.setViewportSize({ width: 390, height: 780 })
  await visibleTarget(page, '시험 시작')
  await page.keyboard.press('Escape')
  await visibleTarget(page, '풀어 보기')
  await page.getByRole('button', { name: '이전 단계' }).click()
  await visibleTarget(page, '예시 교재 열기')
  await page.reload()
  await visibleTarget(page, '예시 교재 열기')
})

test('the preview leaves the sample question and settings clear when scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.goto(file)
  await visibleTarget(page, '예시 교재 열기')
  await page.getByRole('button', { name: '4개', exact: true }).click()
  await expect(page.locator('.demo-feedback')).toContainText('맞았어요!')
  await expect(page.locator('.coach')).toBeHidden({ timeout: 1500 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await visibleTarget(page, '예시 교재 열기')
  await page.getByRole('button', { name: '보기 설정' }).click()
  await expect(page.locator('.coach')).toBeHidden()
  await page.keyboard.press('Escape')
  await visibleTarget(page, '예시 교재 열기')
})

for (const action of ['이전 단계', 'Escape']) {
  test(action + ' returns from import to the screen that opened it', async ({ page }) => {
    const back = async () => {
      if (action === 'Escape') await page.keyboard.press('Escape')
      else await page.getByRole('button', { name: action }).click()
    }
    await page.goto(file)
    for (const openSample of [false, true]) {
      await page.getByRole('button', { name: '내 자료로 만들기' }).click()
      const note = await visibleTarget(page, steps[14]!)
      if (openSample) {
        await note.click()
        await visibleTarget(page, '문제 6개를 옮기기')
        await back()
        await visibleTarget(page, steps[14]!)
      }
      await back()
      await visibleTarget(page, '예시 교재 열기')
      await expect(page.locator('.volume')).toHaveCount(0)
    }

    for (const name of steps.slice(0, 14)) await (await visibleTarget(page, name)).click()
    await visibleTarget(page, steps[14]!)
    await back()
    await visibleTarget(page, '자료 가져오기')
    await expect(page.locator('.volume')).toContainText('반응식으로 분자 수 세기')
  })
}

test('the import shortcut uses the sample without opening a personal file', async ({ page }) => {
  let pickers = 0
  page.on('filechooser', () => pickers++)
  await page.goto(file)
  await page.getByRole('button', { name: '내 자료로 만들기' }).click()
  await expect(page.locator('main')).toContainText('예시 노트만', { timeout: 1500 })
  for (const name of steps.slice(-3)) await (await visibleTarget(page, name)).click()
  await expect(page.locator('a[download="chemistry.md"]')).toBeVisible()
  expect(pickers).toBe(0)
})
