import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StudyStore } from '../adapters/study-store.ts'
import { averages, loans } from '../examples/lessons.ts'

test('workspace discovery after refresh finds a draft, result and review without exposing solution data', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(averages)
  store.install(loans)
  assert.deepEqual(
    store.library().map((item) => item.course),
    ['데이터 읽기', '가상 자료실 운영'],
  )
  const draft = store.start('loans')
  const active = store.library().find((row) => row.id === 'loans')!
  assert.equal(active.draft, draft.id)
  assert.equal(active.latest, null)
  assert.doesNotMatch(JSON.stringify(active), /correctId|next|solution|reason/)
  store.save(draft.id, 0, { cursor: 0, questionId: 'l1', answer: { kind: 'unknown' } })
  store.submit(draft.id, 1, 'submit')
  const submitted = store.library().find((row) => row.id === 'loans')!
  assert.equal(submitted.draft, null)
  assert.equal(submitted.latest, draft.id)
  const review = store.review(draft.id)
  assert.equal(review.questions[0]?.correctId, 'next')
  assert.equal(review.report.counts.unknown, 1)
  assert.equal(review.changes[0]?.action, 'revise')
  assert.equal(review.changes[0]?.available, true)
  const next = store.followUp(draft.id, 'due')
  assert.throws(() => store.review(draft.id))
  assert.deepEqual(next.previouslySeen, [])
  store.endForSolutions(next.id, 0)
  assert.equal(store.review(draft.id).changes[0]?.available, false)
  store.invalidate(draft.id, '예시')
  assert.equal(store.library().find((row) => row.id === 'loans')?.latest, null)
})

test('after grading, reviewing just the submitted questions updates exposure before the next session', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(loans)
  const draft = store.start('loans')
  store.save(draft.id, 0, { cursor: 0, questionId: 'l1', answer: { kind: 'unknown' } })
  store.submit(draft.id, 1, 'submit')
  store.review(draft.id)
  assert.deepEqual(store.start('loans').previouslySeen, ['l1'])
})

test('book export preserves the verified edition, bypasses no active quiz and contains no submission metadata', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  store.install(loans)
  const draft = store.start('loans')
  assert.throws(() => store.exportMarkdown('loans'), /풀이/)
  store.save(draft.id, 0, { cursor: 0, questionId: 'l1', answer: { kind: 'unknown' } })
  store.submit(draft.id, 1, 'submit')
  store.apply(draft.id, 'due', 1)
  const text = store.exportMarkdown('loans')
  assert.match(text, /가상 자료실 운영/)
  assert.match(text, /달력/)
  assert.match(text, /규정 · 제2조/)
  assert.match(text, /7일/)
  assert.match(text, /v2/)
  assert.doesNotMatch(text, /정답|오답|모르겠음|submit|l1|목요일/)
})

test('history and ended question details are unavailable in any active retake', (t) => {
  const db = new StudyStore(':memory:')
  t.after(() => db.close())
  db.install(averages)
  const d = db.start('averages')
  assert.throws(() => db.ended(d.id), /종료/)
  db.endForSolutions(d.id, 0)
  assert.equal(db.ended(d.id).length, 3)
  assert.equal(db.history('averages')[0]?.state, 'ended')
  db.start('averages')
  assert.throws(() => db.history('averages'), /풀이/)
  assert.throws(() => db.ended(d.id), /풀이/)
})
