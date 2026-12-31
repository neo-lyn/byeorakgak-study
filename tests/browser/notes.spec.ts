import { test, expect } from './fixture.ts'

test('mixed notes render safe details and hide the book and explanations during an exam', async ({
  page,
  bookURL,
}) => {
  const requests: string[] = []
  page.on('request', (req) => {
    if (!req.url().startsWith(bookURL)) requests.push(req.url())
  })
  const installed = await page.request.post(bookURL + '/api/importDirect', {
    headers: { origin: bookURL, 'x-study-client': 'local' },
    data: {
      name: 'note.md',
      course: '수학',
      chapter: '비 오는 날',
      text: '# 기록\n<details><summary>접어 둔 공식</summary>\n<table><tr><th>합</th></tr><tr><td>$x+y$<br>집계</td></tr></table>\n<image src="https://example.invalid/private.png">샘플</image>\n</details>',
      workbook: [
        {
          number: 1,
          prompt: '1과 2를 더하면 얼마인가요?',
          options: ['1', '2', '3', '4'],
          key: 'C',
          note: '비공개 풀이예요.',
        },
      ],
    },
  })
  expect(installed.ok()).toBeTruthy()
  const { lesson } = await installed.json()
  await page.goto(bookURL + '/#/book/' + lesson)
  await page.getByText('접어 둔 공식').first().click()
  await expect(page.locator('details[open] td math').first()).toBeVisible()
  await expect(page.locator('details[open] td br').first()).toHaveCount(1)
  await expect(page.getByText('그림: 샘플').first()).toBeVisible()
  await page.getByRole('button', { name: '풀어 보기', exact: true }).click()
  await page.getByRole('button', { name: '시험 시작', exact: true }).click()
  await expect(page.locator('.exam')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/접어 둔 공식|비공개 풀이|그림: 샘플/)
  expect(requests).toEqual([])
})
