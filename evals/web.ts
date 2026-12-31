import { chromium, expect, type Browser, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Question } from '../core/assessment.ts'
import { choiceLabels, examKeys } from '../core/choices.ts'
import { serve } from '../apps/local/server.ts'
import { StudyStore } from '../adapters/study-store.ts'
import type { StudyModel } from '../core/model.ts'
import { localModel } from '../adapters/llama.ts'
import {
  cases,
  checkBaseline,
  checkDisplayedOptions,
  checkOptions,
  transferAnswer,
} from './cases.ts'

const selectors = {
  file: 'input[type=file]',
  jobs: '.jobs',
  outcome: '.jobs article small',
  passage: '.passage',
  problem: '.problem',
  summary: ':scope > summary',
  solution: ':scope > .solution',
  rows: ':scope > ol > li',
  heading: ':scope > strong',
  reason: ':scope > .prose',
  exam: '.exam',
  result: '.summary',
  addition: '.passage .addition',
  change: '.change',
}

type Scenario = (typeof cases)[number]

async function importLesson(page: Page, { input }: Scenario) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('내 자료로 만들기').click()
  await page.getByLabel('과목', { exact: true }).fill(input.course)
  await page.getByLabel('단원', { exact: true }).fill(input.chapter)
  await page.locator(selectors.file).setInputFiles({
    name: input.source.name,
    mimeType: 'text/plain',
    buffer: Buffer.from(input.source.text),
  })
  await expect(page.getByRole('textbox', { name: '강의 원문' })).toHaveValue(input.source.text)
  await button('하나씩 입력').click()
  for (const [n, q] of input.workbook.entries()) {
    await button('문항 추가').click()
    const row = page.locator('#question-' + n)
    await row.getByLabel('원래 번호').fill(String(q.number))
    await row.getByLabel('문제 본문').fill(q.prompt)
    if (q.options.length === 5)
      await row.getByRole('button', { name: '다섯 번째 보기 추가' }).click()
    for (const [i, o] of q.options.entries())
      await row.getByLabel('보기 ' + choiceLabels[i]).fill(o)
    if (q.key) await row.getByLabel('정답표').selectOption(q.key)
  }
  await expect(page.getByRole('radio', { name: '로컬 AI로 만들기' })).toBeChecked()
  await button('교재 만들기').click()
  const jobs = page.locator(selectors.jobs)
  const outcome = page.locator(selectors.outcome)
  await jobs.waitFor()
  const running = (await outcome.innerText()).trim() === '생성 중'
  if (running) {
    await page.reload()
    await page.getByLabel('강의 원문').waitFor()
    // Jobs completed before the first poll are only shown in the library.
    if (!(await jobs.isVisible())) {
      await button('서재로 돌아가기').click()
      await page
        .getByRole('group', { name: input.chapter, exact: true })
        .getByRole('button', { name: input.chapter })
        .click()
      return
    }
  }
  await expect(outcome).not.toHaveText('생성 중', { timeout: 900000 })
  if ((await outcome.innerText()).trim() !== '완료') throw Error(await jobs.innerText())
  await button('교재 열기').click()
  if (!running) {
    await page.locator(selectors.passage).first().waitFor()
    await page.reload()
  }
}

async function checkEvidence(problem: Locator, question: Question) {
  const solution = problem.locator(selectors.solution)
  await expect(solution).toBeVisible()
  const paragraphs = solution.locator(':scope > .prose')
  await expect(paragraphs.first()).toHaveText(question.solution, { useInnerText: true })
  const conclusion = (await paragraphs.count()) > 1 ? paragraphs.last() : undefined
  if (conclusion) await expect(conclusion).toBeVisible()
  const shared = await conclusion?.innerText()
  const citations = new Map<string, string[]>()
  for (const figure of await problem.locator('.verification figure').all()) {
    const quote = figure.locator('blockquote')
    await expect(quote).toBeVisible()
    const text = await quote.innerText()
    for (const badge of await figure.locator('figcaption span').all()) {
      await expect(badge).toBeVisible()
      const label = (await badge.innerText()).trim()[0]!
      citations.set(label, [...(citations.get(label) ?? []), text])
    }
  }
  const rows = problem.locator(selectors.rows)
  await expect(rows).toHaveCount(question.options.length)
  const displayed = await Promise.all(
    (await rows.all()).map(async (row, i) => {
      const heading = row.locator(selectors.heading)
      // Rebuild each option's evidence from visible text, including shared passages.
      const label = choiceLabels[i]!
      const entry = question.verification?.citations[i]
      const refs = Array.isArray(entry) ? entry : entry ? [entry] : []
      const quotes = citations.get(label) ?? []
      expect([...quotes].sort()).toEqual([...refs].sort())
      const prefix = quotes
        .sort((a, b) => refs.indexOf(a) - refs.indexOf(b))
        .map((q) => '“' + q + '”')
      const line = row.locator(selectors.reason)
      const detail = (await line.count()) ? await line.innerText() : ''
      const ending = question.options[i]!.id === question.correctId ? '' : shared
      return {
        // The panel separates the letter with a space. The rubric uses a period.
        heading: (await heading.innerText()).replace(/^([A-E])\s+/, '$1. '),
        reason: [...prefix, detail, ending].filter(Boolean).join(' '),
        visible:
          (await row.isVisible()) &&
          (await heading.isVisible()) &&
          (!detail || (await line.isVisible())),
      }
    }),
  )
  expect(checkDisplayedOptions(question, displayed)).toEqual([])
}

async function runScenario(browser: Browser, model: StudyModel, scenario: Scenario) {
  const { input, response } = scenario
  const folder = mkdtempSync(join(tmpdir(), 'bg-web-eval-'))
  const path = join(folder, 'study.sqlite')
  let store = new StudyStore(path)
  let app: Awaited<ReturnType<typeof serve>> | undefined
  let tab: Page | undefined
  try {
    app = await serve(store, 0, model)
    const page = await browser.newPage({
      viewport: { width: response === 'unknown' ? 390 : 1440, height: 910 },
      locale: 'ko-KR',
    })
    tab = page
    page.setDefaultTimeout(5000)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const started = Date.now()
    await page.goto(app.url)
    await importLesson(page, scenario)
    await page.locator(selectors.passage).first().waitFor()
    expect(store.imports.list()[0]?.state).toBe('ready')
    const lesson = store.library()[0]!
    const section = store.book(lesson.id)[0]!
    expect(section.source.quote).toBe(input.source.text)
    await button('문제·해설').click()
    const problems = page.locator(selectors.problem)
    const questions = store.solutions(lesson.id)
    expect(questions).toHaveLength(input.workbook.length)
    await expect(problems).toHaveCount(questions.length)
    const q = questions[0]!
    expect(
      checkBaseline(
        scenario,
        q.options.find((o) => o.id === q.correctId)!.text,
        section.explanation,
        q.solution,
      ),
    ).toEqual([])
    expect(checkOptions(scenario, q.options)).toEqual([])
    for (const [index, question] of questions.entries()) {
      const problem = problems.nth(index)
      if ((await problem.getAttribute('open')) === null)
        await problem.locator(selectors.summary).click()
      await checkEvidence(problem, question)
    }
    await page.keyboard.press('Escape')
    await button('풀어 보기').click()
    await button('시험 시작').click()
    const submit = async (index: number, count = q.options.length) => {
      await page.locator(selectors.exam).waitFor()
      await page.keyboard.press(examKeys(count)[index]!.toLowerCase())
      await button('제출하기').click()
      await button('제출 확정').click()
      await page.locator(selectors.result).waitFor()
    }
    const restore = async (version: number) => {
      await button('이전 설명으로 되돌리기').click()
      await page.getByRole('dialog').getByRole('button', { name: '되돌리기', exact: true }).click()
      await expect(
        page.locator(selectors.passage).getByRole('heading', { level: 2 }),
      ).toContainText(version + '번째 설명')
      expect(store.book(lesson.id)[0]!.explanation).toBe(section.explanation)
    }
    await submit(response === 'unknown' ? q.options.length : 0)
    await button('바뀐 설명 보기').click()
    await button('교재에 넣기').click()
    await page.locator(selectors.addition).waitFor()
    const revised = store.book(lesson.id)[0]!
    expect(revised.version).toBe(2)
    await button('새 사례 풀기').click()
    await page.locator(selectors.exam).waitFor()
    const item = store.resume(store.library()[0]!.draft!).items[0]!
    const option = transferAnswer(item)
    if (!option) throw Error('새 사례를 독립적으로 검증하지 못했습니다.')
    await submit(
      item.options.findIndex((o) => o.id === option),
      item.options.length,
    )
    await expect(
      page.getByRole('heading', { name: '1문항 중 1문항을 맞혔어요', exact: true }),
    ).toBeVisible()
    await button('교재로 돌아가기').click()
    await restore(3)
    if (response === 'unknown') {
      await button('풀어 보기').click()
      await button('시험 시작').click()
      await submit(2)
      const change = page.locator(selectors.change)
      // Ready, held and failed revisions all expose an action once preparation ends.
      await change.getByRole('button').first().waitFor({ timeout: 380000 })
      const draft = store.review(store.library()[0]!.latest!).changes[0]!
      console.log(
        JSON.stringify({
          proposal: draft.after?.replace(section.explanation, ''),
          reason: draft.reason,
        }),
      )
      expect('method' in draft && draft.method).toBe('model')
      expect(draft.after).toContain('연장')
      expect(draft.after).not.toMatch(/7일 연장 신청|평일/)
      await expect(change.getByRole('status')).toHaveText('바뀐 설명이 준비됐어요.')
      await button('바뀐 설명 보기').click()
      await expect(
        page.getByText('로컬 AI가 썼어요. 원문과 비교해 주세요.', { exact: true }),
      ).toBeVisible()
      await button('교재에 넣기').click()
      await expect(page.locator(selectors.passage)).toContainText('4번째 설명')
      await restore(5)
    }
    await app.close()
    app = undefined
    store.close()
    store = new StudyStore(path)
    const restored = store.book(lesson.id)[0]!
    expect(restored.explanation).toBe(section.explanation)
    expect(restored.version).toBe(response === 'unknown' ? 5 : 3)
    console.log(
      JSON.stringify({
        chapter: input.chapter,
        elapsed: Date.now() - started,
        response,
        reopened: restored.version,
        verified: true,
      }),
    )
  } finally {
    await tab?.close()
    await app?.close()
    store.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

export async function runWebEvaluation(model: StudyModel) {
  const browser = await chromium.launch({ channel: process.env.BG_BROWSER || 'chrome' })
  const failures: unknown[] = []
  try {
    for (const scenario of cases) {
      try {
        await runScenario(browser, model, scenario)
      } catch (error) {
        failures.push(error)
      }
    }
  } finally {
    await browser.close()
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length) throw new AggregateError(failures, '브라우저 평가에 실패했어요.')
}

if (import.meta.main) {
  const model = localModel({
    binary: process.env.BG_LLAMA ?? '',
    weights: process.env.BG_MODEL ?? '',
  })
  await runWebEvaluation(model)
}
