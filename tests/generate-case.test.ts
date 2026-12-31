import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateCase } from '../core/build.ts'
import { buildChapter } from '../core/chapter.ts'
import { buildDirect } from '../core/direct.ts'
import { validateQuestions } from '../core/assessment.ts'
import type { ModelRequest, StudyModel } from '../core/model.ts'
import { fixtureModel } from './import-fixture.ts'
import { chapterModel, multi } from './multi-fixture.ts'

function directLesson() {
  const input = structuredClone(multi)
  input.workbook[1]!.note = '비공개 해설'
  const result = buildDirect(input)
  assert.equal(result.status, 'ready')
  return result.lesson
}

function recorder(overrides: Partial<Record<ModelRequest['stage'], object>> = {}) {
  const requests: ModelRequest[] = []
  const base = fixtureModel()
  const model: StudyModel = {
    name: 'offline',
    async generate(request, signal) {
      requests.push(request)
      return Object.assign({}, await base.generate(request, signal), overrides[request.stage])
    },
  }
  return { model, requests }
}

test('direct cases use only one section, no private explanation, answer key or prior options', async () => {
  const lesson = directLesson()
  const before = structuredClone(lesson)
  const { model, requests } = recorder()
  const question = await generateCase(lesson, 'c2', [lesson.questions[0]!], model)
  validateQuestions([question])
  assert.equal(question.conceptId, 'c2')
  assert.match(question.id, /^case-/)
  assert.equal(question.origin, 'generated')
  assert.equal(question.correctId, question.options[2]!.id)
  assert.equal(question.verification?.keySource, 'generated')
  assert.deepEqual(lesson, before)
  assert.deepEqual(
    requests.map((r) => r.stage),
    ['generate', 'solve', 'verify'],
  )
  const quote = lesson.sections[1]!.source.quote
  assert.equal(requests[0]!.data.source, quote)
  assert.deepEqual(requests[0]!.data.prior, [lesson.questions[1]!.prompt])
  assert.doesNotMatch(
    JSON.stringify(requests.map((r) => r.data)),
    /비공개|범위.md|## 하나|1반|자료 해석|평균과 총점|2\.5점|"key"|"result"|"solution"/,
  )
  assert.deepEqual(Object.keys(requests[1]!.data).sort(), ['options', 'prompt', 'source'])
  assert.ok(
    Object.values(requests[2]!.data.rules as Record<string, string>).every((line) =>
      quote.includes(line),
    ),
  )
})

test('rejects repeated base, generated follow-up, older supplemental cases and number-only edits', async () => {
  const result = await buildChapter(multi, chapterModel().model)
  assert.equal(result.status, 'ready')
  const lesson = result.lesson
  const base = lesson.questions[1]!
  const follow = lesson.sections[1]!.followUp!
  const prior = [11, 12, 13, 14].map((n) => ({ ...base, prompt: n + '명이 제각각 획득한 점수는?' }))
  for (const prompt of [
    base.prompt,
    follow.prompt,
    prior[0]!.prompt,
    '평균이 8점인 선수들의 총합은?',
    '평균이 ８.０점인 선수들의 총합은?',
    base.prompt.replace('10점', '19점').replace('2반', '9반'),
  ]) {
    const { model, requests } = recorder({ generate: { prompt } })
    await assert.rejects(generateCase(lesson, 'c2', prior, model), /겹/)
    assert.equal(requests.length, 1)
  }
  const { model, requests } = recorder({
    generate: { prompt: '경기에서 선수 2명이 평균 20점을 얻었습니다. 팀 득점은?' },
  })
  const q = await generateCase(lesson, 'c2', prior, model)
  assert.equal(q.conceptId, 'c2')
  const recent = prior.slice(-3).map((p) => p.prompt)
  assert.deepEqual(requests[0]!.data.prior, recent)
  assert.deepEqual(requests[2]!.data.prior, recent)
})

test('holds conflicts, ambiguity, unsupported citations and calculation errors without retries', async () => {
  for (const change of [
    { verify: { supported: 'no' } },
    { verify: { candidates: ['A', 'C'] } },
    { verify: { B: ['999'] } },
    { solve: { solution: '5 × 8 = 41점입니다.' } },
    { generate: { result: '4점' } },
  ]) {
    const { model, requests } = recorder(change)
    await assert.rejects(generateCase(directLesson(), 'c2', [], model), /확인/)
    assert.equal(requests.length, 3)
  }
})

test('missing concept and cancellation do not call the model', async () => {
  const { model, requests } = recorder()
  await assert.rejects(generateCase(directLesson(), 'missing', [], model))
  await assert.rejects(generateCase(directLesson(), 'c2', [], model, AbortSignal.abort()))
  assert.equal(requests.length, 0)
})
