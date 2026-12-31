import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StudyStore } from '../adapters/study-store.ts'
import { previewBackup } from '../adapters/backup.ts'
import { averages, loans } from '../examples/lessons.ts'
import { buildLesson } from '../core/build.ts'
import { sample, fixtureModel } from './import-fixture.ts'
import { grade, type Answer } from '../core/assessment.ts'

function setup(t: TestContext) {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(averages)
  return store
}
const pick = (optionId: string, guessed = false): Answer => ({ kind: 'choice', optionId, guessed })
const unknown = { kind: 'unknown' } as const
function submit(store: StudyStore, draft: ReturnType<StudyStore['start']>, answers: Answer[]) {
  const { id, items } = draft
  for (const [cursor, item] of items.entries())
    store.save(id, cursor, { cursor, questionId: item.id, answer: answers[cursor]! })
  store.submit(id, items.length, id)
  return id
}

test('review dates advance once per concept on or after the local due day and cap at 30 days', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 23, 59) })
  const store = setup(t)
  const correct = () =>
    submit(store, store.start('averages', 'combine'), [pick('a80'), pick('equal')])
  const review = () => store.library()[0]!.sections[1]!.review
  assert.equal(review(), null)
  correct()
  correct()
  assert.deepEqual(review(), { due: '2027-01-03', days: 3, interval: 3 })
  assert.deepEqual(store.book('averages')[1]?.review, review())
  assert.equal(store.book('averages')[0]?.review, null)
  t.mock.timers.setTime(new Date(2027, 0, 1).getTime())
  correct()
  assert.deepEqual(review(), { due: '2027-01-03', days: 2, interval: 3 })
  for (const [day, interval, answer] of [
    [3, 7, '6천 원'],
    [10, 14, '7분'],
    [24, 30, '14장'],
    [54, 30, null],
  ] as const) {
    t.mock.timers.setTime(new Date(2027, 0, day).getTime())
    assert.equal(review()?.days, 0)
    if (answer) {
      const d = store.startReview('averages', 'combine', true)
      submit(store, d, [pick(d.items[0]!.options.find((o) => o.text === answer)!.id)])
    } else correct()
    assert.equal(review()?.interval, interval)
  }
  t.mock.timers.setTime(new Date(2027, 0, 86).getTime())
  assert.equal(review()?.days, -2)
  const mistake = submit(store, store.start('averages', 'combine'), [pick('a75'), pick('equal')])
  assert.equal(review()?.interval, 1)
  store.invalidate(mistake, '실수')
  assert.equal(review()?.days, -2)
  correct()
  assert.equal(review()?.days, 30)
})

test('unknowns and guesses need a day even after an immediate correction or a new case', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2028, 1, 28) })
  const store = setup(t)
  const id = submit(store, store.start('averages'), [pick('a80'), unknown, pick('t60', true)])
  const tomorrow = { due: '2028-02-29', days: 1, interval: 1 }
  assert.deepEqual(
    store.book('averages').map((s) => s.review),
    [tomorrow, tomorrow],
  )
  submit(store, store.retake(id), [pick('equal'), pick('t60')])
  assert.deepEqual(
    store.book('averages').map((s) => s.review),
    [tomorrow, tomorrow],
  )
  t.mock.timers.setTime(new Date(2028, 1, 29).getTime())
  submit(store, store.followUp(id, 'combine'), [pick('p6')])
  assert.deepEqual(
    store.book('averages').map((s) => s.review),
    [
      { ...tomorrow, days: 0 },
      { due: '2028-03-03', days: 3, interval: 3 },
    ],
  )
})

test('a timezone change preserves the submission days used to earn a longer interval', (t) => {
  const zone = process.env.TZ
  t.after(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  process.env.TZ = 'Asia/Seoul'
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1, 23) })
  const store = setup(t)
  submit(store, store.start('averages', 'total'), [pick('t60')])
  t.mock.timers.setTime(new Date(2027, 0, 4, 1).getTime())
  submit(store, store.startReview('averages', 'total', true), [pick('v56')])
  assert.equal(store.book('averages')[0]?.review?.interval, 7)
  process.env.TZ = 'UTC'
  assert.deepEqual(store.library()[0]?.sections[0]?.review, {
    due: '2027-01-11',
    days: 8,
    interval: 7,
  })
})

test('partial reports cannot clear trouble or advance an incomplete concept', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1) })
  const dir = mkdtempSync(join(tmpdir(), 'partial-review-'))
  const file = join(dir, 'study.sqlite')
  const store = new StudyStore(file)
  const db = new DatabaseSync(file)
  t.after(() => {
    db.close()
    store.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  store.install(averages)
  const first = submit(store, store.start('averages', 'combine'), [pick('a80'), unknown])
  t.mock.timers.setTime(new Date(2027, 0, 2).getTime())
  const partial = submit(store, store.start('averages'), [pick('a80'), pick('equal'), pick('t60')])
  const update = db.prepare('UPDATE attempts SET answers=?, report=? WHERE id=?')
  function record(answer: Answer, held = false) {
    const answers = { q1: answer, q3: pick('t60') }
    const report = grade(averages.questions, answers, new Set(held ? ['q2'] : []))
    update.run(JSON.stringify(answers), JSON.stringify(report), partial)
    return store.book('averages')
  }
  const [total, combine] = record(pick('a80'))
  assert.equal(total?.review?.interval, 3)
  assert.equal(combine?.trouble?.attempt, first)
  assert.equal(combine?.review?.days, 0)
  assert.equal(store.library()[0]?.pendingAttempt, first)
  for (const answer of [pick('a75'), unknown, pick('a80', true)]) {
    const section = record(answer)[1]!
    assert.equal(section.trouble?.attempt, partial)
    assert.equal(section.review?.days, 1)
  }
  const complete = record(pick('a80'), true)[1]!
  assert.equal(complete.trouble, null)
  assert.equal(complete.review?.days, 3)
})

test('a read-only backup without submission offsets still opens and schedules old results', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 2, 1, 0, 10) })
  const dir = mkdtempSync(join(tmpdir(), 'old-review-'))
  const file = join(dir, 'study.sqlite')
  const original = new StudyStore(file)
  original.install(averages)
  submit(original, original.start('averages', 'total'), [pick('t60')])
  original.close()
  const db = new DatabaseSync(file)
  db.exec(
    'ALTER TABLE attempts DROP COLUMN submitted_offset; ALTER TABLE attempts DROP COLUMN review_mode; DROP TABLE review_cases',
  )
  db.close()
  assert.equal(previewBackup(file).attempts, 1)
  const store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  assert.deepEqual(store.book('averages')[0]?.review, { due: '2027-03-04', days: 3, interval: 3 })
})

test('legacy attempts without timestamps, held and unanswered results do not schedule review', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  const file = join(dir, 'study.sqlite')
  const original = new StudyStore(file)
  original.install(averages)
  const undated = submit(original, original.start('averages'), [
    pick('a80'),
    pick('equal'),
    pick('t60'),
  ])
  const partial = submit(original, original.start('averages'), [
    pick('a80'),
    pick('equal'),
    pick('t60'),
  ])
  original.close()
  const db = new DatabaseSync(file)
  db.prepare('UPDATE attempts SET submitted_at=NULL WHERE id=?').run(undated)
  const report = grade(averages.questions, { q3: pick('t60') }, new Set(['q3']))
  db.prepare('UPDATE attempts SET report=?,kind=NULL WHERE id=?').run(
    JSON.stringify(report),
    partial,
  )
  db.close()
  const store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  store.endForSolutions(store.start('averages').id, 0)
  assert.deepEqual(
    store.book('averages').map((s) => s.review),
    [null, null],
  )
})

test('trouble tracks only the latest valid result per concept, including guesses and cases', (t) => {
  const store = setup(t)
  const id = submit(store, store.start('averages'), [pick('a75'), unknown, pick('t60', true)])
  const retry = store.retake(id)
  assert.deepEqual(
    retry.items.map((q) => q.id),
    ['q1', 'q2', 'q3'],
  )
  store.endForSolutions(retry.id, 0)
  const [total, combine] = store.book('averages')
  assert.deepEqual(combine?.trouble, {
    attempt: id,
    round: 1,
    items: [
      { number: 1, kind: 'incorrect', chosen: '75점' },
      { number: 2, kind: 'unknown' },
    ],
  })
  assert.deepEqual(total?.trouble?.items, [{ number: 3, kind: 'guessed', chosen: '60점' }])
  assert.deepEqual(combine?.proposal, { attempt: id, state: 'ready' })
  assert.deepEqual(combine?.practice, { attempt: id })
  assert.equal(total?.proposal, null)
  assert.equal(store.library()[0]?.pending, 1)
  store.apply(id, 'combine', 1)
  assert.equal(store.library()[0]?.pending, 0)
  assert.equal(store.book('averages')[1]?.proposal, null)
  assert.ok(store.book('averages')[1]?.trouble)
  const next = submit(store, store.followUp(id, 'combine'), [pick('p6', true)])
  assert.deepEqual(store.book('averages')[1]?.trouble, {
    attempt: next,
    round: 3,
    items: [{ number: 1, kind: 'guessed', chosen: '6천 원' }],
  })
  assert.equal(store.book('averages')[1]?.practice, null)
  const clean = submit(store, store.retake(next), [pick('p6')])
  assert.deepEqual(
    store.library()[0]?.sections.map((s) => s.trouble),
    [true, false],
  )
  assert.equal(store.book('averages')[1]?.trouble, null)
  assert.deepEqual(
    store.history('averages').map((a) => a.kind),
    ['retake', 'case', 'retake', 'all'],
  )
  assert.ok(store.history('averages').every((a) => (a.state === 'ended' ? a.at === null : a.at)))
  assert.throws(() => store.retake(clean), /문제|문항/)
  store.invalidate(clean, '잘못 제출했어요.')
  assert.equal(store.book('averages')[1]?.trouble?.attempt, next)
  assert.equal(store.book('averages')[0]?.trouble?.attempt, id)
})

test('retakes filter in order and every overlapping book hides prior work during the draft', (t) => {
  const store = setup(t)
  const id = submit(store, store.start('averages'), [pick('a75'), pick('equal'), pick('t60', true)])
  store.install({ ...averages, id: 'overlap' })
  store.place('averages', 'total')
  const row = store.library()[0]!
  assert.equal(row.place?.concept, 'total')
  assert.equal(row.usedAt, row.place?.at)
  assert.deepEqual(row.score, { correct: 2, denominator: 3 })
  assert.throws(() => store.place('averages', 'missing'))
  store.review(id)
  const retry = store.retake(id)
  assert.deepEqual(
    retry.items.map((q) => q.id),
    ['q1', 'q3'],
  )
  assert.deepEqual(retry.previouslySeen, ['q1', 'q3'])
  assert.throws(() => store.retake(id))
  store.save(retry.id, 0, { cursor: 0, questionId: 'q1', answer: unknown })
  assert.deepEqual(store.library()[0]?.draftProgress, { answered: 1, total: 2 })
  assert.ok(store.library()[0]!.usedAt! >= row.place!.at)
  for (const item of store.library()) {
    assert.equal(item.blocked, true)
    assert.deepEqual(item.sections, [])
    assert.equal(item.score, null)
    assert.equal(item.pending, 0)
    assert.equal(item.pendingAttempt, null)
    assert.equal(item.place, null)
    assert.equal(item.latest, null)
    assert.throws(() => store.history(item.id))
    assert.throws(() => store.book(item.id))
    assert.throws(() => store.solutions(item.id))
    assert.throws(() => store.exportMarkdown(item.id))
    store.place(item.id, 'combine')
  }
  assert.throws(() => store.review(id))
  assert.doesNotMatch(JSON.stringify(store.library()), /총합과 산술평균|두 집단|correctId|solution/)
  store.endForSolutions(retry.id, 1)
  assert.deepEqual(store.library()[0]?.place, row.place)
  assert.equal(store.library()[1]?.place, null)
  assert.equal(store.book('averages')[1]?.trouble?.attempt, id)
  const again = store.retake(id)
  assert.deepEqual(
    again.items.map((q) => q.id),
    ['q1', 'q3'],
  )
})

test('library reads 50 books with 200 attempts within 150 ms', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  for (let n = 0; n < 50; n++) {
    const lesson = { ...loans, id: 'book' + n }
    store.install(lesson)
    for (let i = 0; i < 4; i++) submit(store, store.start(lesson.id), [unknown])
  }
  const start = performance.now()
  const library = store.library()
  const elapsed = performance.now() - start
  t.diagnostic('library ' + elapsed.toFixed(1) + ' ms')
  assert.equal(library.length, 50)
  assert.ok(library.every((b) => b.sections[0]?.trouble))
  assert.ok(elapsed < 150)
})

test('history names a section attempt and the book carries the text a restore would bring back', (t) => {
  const store = setup(t)
  const [, combine] = averages.sections
  store.endForSolutions(store.start('averages', combine!.id).id, 0)
  store.endForSolutions(store.start('averages').id, 0)
  assert.deepEqual(
    store.history('averages').map((a) => a.section),
    [null, combine!.title],
  )
  assert.equal(store.book('averages')[1]?.restoredExplanation, null)
  const id = submit(store, store.start('averages'), [pick('a75'), unknown, pick('t60', true)])
  store.apply(id, combine!.id, 1)
  const section = store.book('averages')[1]!
  assert.equal(section.version, 2)
  assert.equal(section.restoredExplanation, combine!.explanation)
  assert.notEqual(section.explanation, section.restoredExplanation)
})

test('an older attempt without a kind is not presented as a chosen section', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'history-'))
  const file = join(dir, 'study.sqlite')
  let store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })
  store.install(averages)
  store.endForSolutions(store.start('averages', averages.sections[1]!.id).id, 0)
  store.close()
  const db = new DatabaseSync(file)
  db.exec('UPDATE attempts SET kind=NULL')
  db.close()
  store = new StudyStore(file)
  assert.deepEqual(
    store.history('averages').map((a) => a.section),
    [null],
  )
})

test('the shelf targets the newest ready change independently of the last score', (t) => {
  const store = setup(t)
  const original = submit(store, store.start('averages'), [unknown, unknown, unknown])
  store.apply(original, 'combine', 1)
  const latest = submit(store, store.followUp(original, 'combine'), [pick('p6')])
  const row = store.library()[0]!
  assert.equal(row.latest, latest)
  assert.deepEqual(row.score, { correct: 1, denominator: 1 })
  assert.equal(row.pending, 1)
  assert.equal(row.pendingAttempt, original)
  store.apply(original, 'total', 1)
  assert.equal(store.library()[0]?.pendingAttempt, null)
})

test('a clean retake retires the suggestion but leaves the original review intact', (t) => {
  const store = setup(t)
  const first = submit(store, store.start('averages', 'total'), [unknown])
  assert.equal(store.library()[0]?.pendingAttempt, first)
  submit(store, store.retake(first), [pick('t60')])
  assert.equal(store.library()[0]?.sections[0]?.trouble, false)
  assert.equal(store.library()[0]?.pending, 0)
  assert.equal(store.library()[0]?.pendingAttempt, null)
  assert.equal(store.book('averages')[0]?.proposal, null)
  assert.equal(store.proposals(first)[0]?.state, 'pending')
})

test('repeated mistakes count once and a later guess keeps only the trouble marker', (t) => {
  const store = setup(t)
  const first = submit(store, store.start('averages', 'total'), [unknown])
  const second = submit(store, store.retake(first), [unknown])
  assert.equal(store.library()[0]?.pending, 1)
  assert.equal(store.library()[0]?.pendingAttempt, second)
  assert.deepEqual(store.book('averages')[0]?.proposal, { attempt: second, state: 'ready' })
  submit(store, store.retake(second), [pick('t60', true)])
  assert.equal(store.library()[0]?.sections[0]?.trouble, true)
  assert.equal(store.library()[0]?.pendingAttempt, null)
  assert.equal(store.book('averages')[0]?.proposal, null)
})

test('a new preparation or failure never links to an older ready change for the same concept', async (t) => {
  const result = await buildLesson(
    {
      ...sample,
      workbook: [{ ...sample.workbook[0]!, prompt: '사람들의 점수 합계를 계산하세요.' }],
    },
    fixtureModel(),
  )
  assert.equal(result.status, 'ready')
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { lesson } = result
  store.install(lesson)
  const first = submit(store, store.start(lesson.id), [pick('w1-1')])
  assert.equal(store.book(lesson.id)[0]?.proposal, null)
  await store.prepareRevisions(first, {
    name: 'synthetic',
    async generate(req) {
      return req.stage === 'revise'
        ? {
            anchor: '총점은 평균에 사람 수를 곱해 구한다.',
            paragraph:
              '종이에 사람마다 칸을 하나씩 그려 보세요. 각 칸에 평균을 써넣고 모두 더한 값이 바로 총점입니다.',
          }
        : { supported: 'yes', useful: 'yes' }
    },
  })
  assert.equal(store.library()[0]?.pendingAttempt, first)
  const second = submit(store, store.retake(first), [pick('w1-1')])
  assert.equal(store.library()[0]?.pendingAttempt, null)
  assert.equal(store.book(lesson.id)[0]?.proposal, null)
  const task = store.prepareRevisions(
    second,
    {
      name: 'synthetic',
      async generate() {
        throw Error('offline')
      },
    },
    { retry: true },
  )
  const preparing = store.library()[0]
  const proposal = store.book(lesson.id)[0]?.proposal
  await task
  assert.deepEqual(proposal, { attempt: second, state: 'preparing' })
  assert.deepEqual(store.book(lesson.id)[0]?.proposal, { attempt: second, state: 'failed' })
  assert.equal(preparing?.pendingAttempt, null)
  assert.equal(store.library()[0]?.pendingAttempt, null)
  assert.equal(store.library()[0]?.pending, 0)
})
