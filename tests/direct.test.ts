import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buildDirect } from '../core/direct.ts'
import { directIssueMessage } from '../core/direct-issues.ts'
import { editionId } from '../core/build.ts'
import { matchesEvidence, type Lesson } from '../core/book.ts'
import { indexText } from '../core/sources.ts'
import { grade, validateQuestions } from '../core/assessment.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { sample, fixtureModel } from './import-fixture.ts'
import { multi } from './multi-fixture.ts'
import { cases } from '../evals/cases.ts'

const source = (text: string) => indexText('원문.md', Buffer.from(text))

test('direct editions preserve outline, original order, supplied keys and notes exactly', () => {
  const input = structuredClone(multi)
  input.workbook.reverse()
  input.workbook[0]!.note = '직접 쓴 해설'
  const result = buildDirect(input)
  assert.equal(result.status, 'ready')
  assert.deepEqual(buildDirect(input), result)
  const { lesson } = result
  assert.equal(lesson.id, editionId(input, 'direct'))
  assert.equal(lesson.evidence?.policy, 'direct/1')
  assert.equal(lesson.evidence?.model, 'direct')
  assert.deepEqual(
    lesson.sections.map((s) => s.title),
    ['하나', '둘'],
  )
  assert.equal(lesson.sections.map((s) => s.rule).join(''), input.source.text)
  for (const s of lesson.sections) {
    assert.equal(s.explanation, s.rule)
    assert.equal(s.source.quote, s.rule)
    assert.equal(s.followUp, undefined)
  }
  assert.deepEqual(
    lesson.questions.map((q) => q.conceptId),
    ['c2', 'c1'],
  )
  assert.equal(lesson.questions[0]?.solution, '직접 쓴 해설')
  assert.equal(lesson.questions[1]?.solution, '정답표의 답은 C예요. 함께 넣은 해설은 없어요.')
  assert.ok(lesson.questions.every((q) => q.options.every((o) => o.reason === '')))
  assert.throws(() => validateQuestions(lesson.questions))
  assert.ok(matchesEvidence(lesson))
  for (const mutate of [
    (l: Lesson) => (l.sections[0]!.explanation += '!'),
    (l: Lesson) => (l.evidence!.source.text += '!'),
    (l: Lesson) => (l.evidence!.links[0]!.conceptId = 'c2'),
    (l: Lesson) => (l.evidence!.originals[0]!.key = 'B'),
    (l: Lesson) => (l.questions[0]!.correctId = l.questions[0]!.options[0]!.id),
    (l: Lesson) => (l.questions[0]!.prompt += '!'),
    (l: Lesson) => (l.questions[0]!.solution += '!'),
    (l: Lesson) => (l.evidence!.policy = 'other'),
  ]) {
    const copy = structuredClone(lesson)
    mutate(copy)
    assert.equal(matchesEvidence(copy), false)
  }
})

test('an intact direct/1 edition can be reinstalled even when its input would now be held', (t) => {
  const text = '큰 수를 찾는다.'
  const source = indexText('비교.txt', Buffer.from(text))
  const original = {
    number: 1,
    prompt: '2보다 큰 수는?',
    options: ['1', '2', '3', '4'],
    key: 'D' as const,
  }
  const input = { course: '숫자', chapter: '비교', source, workbook: [original] }
  const saved: Lesson = {
    id: 'b5c25fbbec55c22d724de544b5f2b80de13d2e969f217d4ae10b329245647fca',
    course: input.course,
    chapter: input.chapter,
    sections: [
      {
        id: 'c1',
        title: text,
        rule: text,
        explanation: text,
        source: { location: '비교.txt · 1쪽 1줄', quote: text },
      },
    ],
    questions: [
      {
        id: 'w1',
        number: 1,
        prompt: original.prompt,
        origin: 'workbook',
        conceptId: 'c1',
        options: original.options.map((text, i) => ({ id: 'w1-' + (i + 1), text, reason: '' })),
        correctId: 'w1-4',
        solution: '정답표의 답은 D예요. 함께 넣은 해설은 없어요.',
        verification: { keySource: 'provided', reason: '', citations: [] },
      },
    ],
    evidence: {
      model: 'direct',
      policy: 'direct/1',
      source,
      links: [{ spanId: source.spans[0]!.id, conceptId: 'c1', quote: text, excerpt: text }],
      originals: [original],
    },
  }
  const result = buildDirect(input)
  assert.equal(result.status, 'held')
  assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 1 }])
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  assert.ok(matchesEvidence(saved))
  store.install(saved)
  store.install(saved)
  assert.equal(store.library().length, 1)
  const altered = structuredClone(saved)
  altered.questions[0]!.correctId = 'w1-3'
  assert.equal(matchesEvidence(altered), false)
  assert.throws(() => store.install(altered), /원문과 교재/)
  assert.equal(store.start(saved.id).items[0]!.prompt, original.prompt)
})

test('missing keys are numbered and unreadable or answer-marked material stays on hold', () => {
  const result = buildDirect({ ...multi, workbook: multi.workbook.map(({ key, ...q }) => q) })
  assert.equal(result.status, 'held')
  assert.deepEqual(
    result.issues.map((i) => i.number),
    [1, 2],
  )
  for (const text of ['쪽\f\f다음', '![그림](file)', '## 제목']) {
    assert.equal(buildDirect({ ...sample, source: source(text), workbook: [] }).status, 'held')
  }
  const q = sample.workbook[0]!
  for (const change of [
    { prompt: '정답 C' },
    { options: ['가', '가', '나', '다'] },
    { section: 2 },
  ])
    assert.equal(buildDirect({ ...sample, workbook: [{ ...q, ...change }] }).status, 'held')
})

test('an oversized line installs for reading only, while empty assessments stay invalid', (t) => {
  const result = buildDirect({ ...sample, source: source('가'.repeat(3000)), workbook: [] })
  assert.equal(result.status, 'ready')
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(result.lesson)
  assert.equal(store.book(result.lesson.id)[0]?.rule, '가'.repeat(3000))
  assert.equal(store.library()[0]?.provider, '원문')
  assert.throws(() => store.start(result.lesson.id), /문제|문항/)
  assert.throws(() => grade([], {}))
})

test('direct review falls back to rereading immediately and supports later local preparation', async (t) => {
  const result = buildDirect(sample)
  assert.equal(result.status, 'ready')
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { lesson } = result
  store.install(lesson)
  const { id, items } = store.start(lesson.id)
  assert.doesNotMatch(JSON.stringify(items), /correctId|solution|verification|reason|note/)
  store.save(id, 0, {
    questionId: items[0]!.id,
    cursor: 0,
    answer: { kind: 'choice', optionId: items[0]!.options[0]!.id, guessed: false },
  })
  assert.equal(store.submit(id, 1, id).counts.incorrect, 1)
  await store.prepareRevisions(id)
  const change = store.review(id).changes[0]!
  assert.equal(change.action, 'recheck')
  // The reader offers an explicit retry for waiting work and only polls running work.
  assert.equal(change.preparation, 'waiting')
  assert.equal(change.reason, '원문의 이 부분을 다시 읽고 틀린 문제를 다시 풀어 보세요.')
  assert.equal(change.available, false)
  assert.equal(store.book(lesson.id)[0]?.proposal, null)
  assert.equal(store.book(lesson.id)[0]?.practice, null)
  assert.throws(() => store.followUp(id, 'c1'), /새 사례/)
  await store.prepareRevisions(id, fixtureModel(), { retry: true })
  assert.equal(store.review(id).changes[0]?.preparation, 'ready')
  assert.equal(store.library()[0]?.pending, 1)
  assert.equal(store.library()[0]?.provider, '원문')
  assert.equal(store.book(lesson.id)[0]?.modelWritten, false)
  assert.equal(store.apply(id, 'c1', 1), 2)
  assert.equal(store.review(id).changes[0]?.method, 'example')
  assert.equal(store.book(lesson.id)[0]?.modelWritten, false)
  assert.equal(store.library()[0]?.pending, 0)
  const exported = store.exportMarkdown(lesson.id)
  assert.doesNotMatch(exported, /로컬 AI/)
  assert.equal(exported.split(sample.source.text.split('\n')[1]!).length, 2)
  assert.ok(!exported.includes(id))
  assert.doesNotMatch(exported, /정답표의 답|2\.5점|incorrect|guessed/)
})

test('only applied model text on the current version path changes the direct book label', async (t) => {
  const result = buildDirect(cases[1]!.input)
  assert.equal(result.status, 'ready')
  const { lesson } = result
  const dir = mkdtempSync(join(tmpdir(), 'label-'))
  const file = join(dir, 'study.sqlite')
  const store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  store.install(lesson)
  const { id } = store.start(lesson.id)
  store.save(id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-3', guessed: false },
  })
  store.submit(id, 1, id)
  await store.prepareRevisions(
    id,
    {
      name: 'synthetic',
      async generate(req) {
        return req.stage === 'revise'
          ? {
              paragraph:
                '반납 날짜의 조정과 대출 기간 연장을 따로 살펴보세요. 달력에서 반납일을 짚고, 문이 닫혀 있으면 다음에 문을 여는 날까지 손가락을 옮겨 보세요.',
              anchor: '다른 사람의 예약이 있는 책은 연장할 수 없다.',
            }
          : { supported: 'yes', useful: 'yes' }
      },
    },
    { retry: true },
  )
  assert.equal(store.review(id).changes[0]?.method, 'model')
  assert.equal(store.library()[0]?.provider, '원문')
  assert.equal(store.apply(id, 'c1', 1), 2)
  assert.equal(store.book(lesson.id)[0]?.modelWritten, true)
  assert.equal(store.library()[0]?.provider, '원문에 로컬 AI 설명을 더함')
  assert.match(store.exportMarkdown(lesson.id), /## .* · v2 · 로컬 AI가 씀/)
  assert.equal(store.restore(lesson.id, 'c1', 2, 1), 3)
  assert.equal(store.library()[0]?.provider, '원문')
  assert.equal(store.book(lesson.id)[0]?.modelWritten, false)
  assert.doesNotMatch(store.exportMarkdown(lesson.id), /로컬 AI/)
  assert.equal(store.restore(lesson.id, 'c1', 3, 2), 4)
  assert.equal(store.book(lesson.id)[0]?.modelWritten, true)
  assert.match(store.exportMarkdown(lesson.id), /## .* · v4 · 로컬 AI가 씀/)
  assert.equal(store.library()[0]?.provider, '원문에 로컬 AI 설명을 더함')
  // A record that does not say who wrote the text is never shown as the original.
  const db = new DatabaseSync(file)
  db.exec("UPDATE revisions SET body=json_remove(body,'$.method')")
  db.close()
  assert.equal(store.book(lesson.id)[0]?.modelWritten, true)
})

test('a local model writes for a direct book only on request and never sees the learner note', async (t) => {
  const input = structuredClone(sample)
  input.workbook[0]!.prompt = '이 사람들의 점수를 모두 합하면 얼마인가요?'
  input.workbook[0]!.note = '보내지 않을 해설'
  const result = buildDirect(input)
  assert.equal(result.status, 'ready')
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { lesson } = result
  store.install(lesson)
  const { id } = store.start(lesson.id)
  store.save(id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-1', guessed: false },
  })
  store.submit(id, 1, id)
  const requests: string[] = []
  const model = {
    name: 'fixture',
    async generate(req: { data: unknown }) {
      requests.push(JSON.stringify(req.data))
      throw Error('offline')
    },
  }
  await store.prepareRevisions(id, model)
  assert.equal(requests.length, 0)
  assert.equal(store.review(id).changes[0]?.action, 'recheck')
  const task = store.prepareRevisions(id, model, { retry: true })
  assert.deepEqual(store.book(lesson.id)[0]?.proposal, { attempt: id, state: 'preparing' })
  await task
  assert.equal(requests.length, 1)
  assert.doesNotMatch(requests[0]!, /보내지 않을 해설/)
  assert.deepEqual(store.book(lesson.id)[0]?.proposal, { attempt: id, state: 'failed' })
  assert.equal(store.library()[0]?.pending, 0)
  assert.equal(store.review(id).questions[0]?.solution, '보내지 않을 해설')
})

test('a refusal names the questions to correct', () => {
  assert.match(
    directIssueMessage([
      { code: 'malformed', number: 3 },
      { code: 'malformed', number: 7 },
    ]),
    /^3번, 7번 · .*같은 보기/,
  )
  assert.match(directIssueMessage([{ code: 'answer_mark', number: 2 }]), /^2번 · .*정답 표시/)
  assert.match(directIssueMessage([{ code: 'key_conflict', number: 1 }]), /^1번 · 정답표/)
  assert.match(directIssueMessage([{ code: 'malformed' }]), /^원문과 문제/)
})

test('direct import validates the key against each question and keeps all five choices', () => {
  const input = structuredClone(multi)
  const first = input.workbook[0]!
  first.key = 'E'
  assert.equal(buildDirect(input).status, 'held')
  for (const value of [first.options[0]!, '', '정답 E', '정답 5번']) {
    first.options[4] = value
    assert.equal(buildDirect(input).status, 'held')
  }
  first.options[4] = '추가 보기'
  const result = buildDirect(input)
  assert.equal(result.status, 'ready')
  assert.ok(matchesEvidence(result.lesson))
  validateQuestions(result.lesson.questions, true)
  const q = result.lesson.questions[0]!
  assert.equal(q.correctId, q.options[4]?.id)
  first.options.push('여섯째')
  assert.equal(buildDirect(input).status, 'held')
})

test('an inline English answer label must not appear in a new exam', () => {
  const input = structuredClone(sample)
  const options = input.workbook[0]!.options
  options[3] = '겨울 Answer: B라는 문구'
  const saved = buildDirect(input)
  assert.equal(saved.status, 'ready')
  options[3] = '겨울 Answer: B'
  saved.lesson.evidence!.originals[0]!.options[3] = options[3]
  saved.lesson.questions[0]!.options[3]!.text = options[3]
  saved.lesson.id = editionId(input, 'direct')
  assert.ok(matchesEvidence(saved.lesson))
  for (const value of ['겨울 Answer: B', 'Answer: (a)', '겨울 ANSWER: ②.']) {
    options[3] = value
    const result = buildDirect(input)
    assert.equal(result.status, 'held', value)
    assert.equal(result.issues[0]?.code, 'answer_mark')
  }
})

test('a count or score after the word 정답 is not an answer mark', () => {
  const build = (prompt: string) =>
    buildDirect({
      course: '수학',
      chapter: '점수',
      source: source('# 점수\n정답 1개당 5점을 받는다.'),
      workbook: [{ number: 1, prompt, options: ['20점', '30점', '40점', '50점'], key: 'C' }],
    })
  assert.equal(build('정답 1개당 5점을 받는다. 8개를 맞히면 몇 점인가?').status, 'ready')
  assert.equal(build('정답 3문항을 맞히면 몇 점인가?').status, 'ready')
  const marked = build('8개를 맞히면 몇 점인가? 정답 3')
  assert.equal(marked.status, 'held')
})
