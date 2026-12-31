import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { StudyStore } from '../adapters/study-store.ts'
import { previewBackup } from '../adapters/backup.ts'
import { averages } from '../examples/lessons.ts'
import { buildDirect } from '../core/direct.ts'
import { sample, fixtureModel } from './import-fixture.ts'

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 28, 18) })
  const folder = mkdtempSync(join(tmpdir(), 'return-case-'))
  const path = join(folder, 'study.sqlite')
  const store = new StudyStore(path)
  t.after(() => {
    store.close()
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 })
  })
  return { store, path }
}

function submit(store: StudyStore, draft: ReturnType<StudyStore['start']>, ...answers: string[]) {
  for (const [cursor, item] of draft.items.entries()) {
    const option = item.options.find((o) => o.text === answers[cursor])
    assert.ok(option)
    store.save(draft.id, cursor, {
      cursor,
      questionId: item.id,
      answer: { kind: 'choice', optionId: option.id, guessed: false },
    })
  }
  return store.submit(draft.id, draft.items.length, draft.id)
}
test('a delayed error after immediate correction leads to a different paragraph and another fresh application', (t) => {
  const { store, path } = setup(t)
  store.install(averages)
  const first = store.start('averages', 'combine')
  submit(store, first, '75점', '인원이 같다')
  store.apply(first.id, 'combine', 1)
  const immediate = store.followUp(first.id, 'combine')
  submit(store, immediate, '6천 원')
  const reading = () => store.book('averages')[1]!
  const v2 = reading().explanation
  assert.equal(reading().review?.days, 1)
  assert.throws(() => store.startReview('averages', 'combine', true), /복습일/)
  t.mock.timers.tick(3 * 86400000)
  assert.equal(store.library()[0]?.sections[1]?.freshCase, true)
  const attempt = store.startReview('averages', 'combine', true)
  assert.equal(attempt.items.length, 1)
  assert.equal(attempt.items[0]?.id, 'case-queue')
  assert.deepEqual(attempt.previouslySeen, [])
  assert.doesNotMatch(JSON.stringify(attempt), /correctId|solution|conceptId|verification/)
  assert.deepEqual(store.library()[0]?.sections, [])
  assert.throws(() => store.review(first.id))
  submit(store, attempt, attempt.items[0]!.options[0]!.text)
  const result = store.review(attempt.id)
  assert.equal(result.reviewMode, 'transfer')
  const patch = result.changes[0]!
  assert.equal(patch.action, 'revise')
  assert.equal(patch.before, v2)
  assert.ok(patch.available)
  assert.ok(patch.after?.includes(v2))
  assert.equal(reading().review?.interval, 1)
  assert.equal(reading().version, 2)
  assert.equal(store.library()[0]?.pendingAttempt, attempt.id)
  assert.equal(store.apply(attempt.id, 'combine', 2, patch.previewId), 3)
  assert.equal(store.apply(attempt.id, 'combine', 2, patch.previewId), 3)
  const next = store.followUp(attempt.id, 'combine')
  assert.equal(next.items[0]?.id, 'case-studio')
  assert.equal(submit(store, next, '14장').counts.correct, 1)
  assert.equal(reading().review?.interval, 1)
  assert.equal(reading().trouble, null)
  assert.equal(reading().version, 3)
  assert.doesNotMatch(store.exportMarkdown('averages'), /매표소|사진관|case-queue/)
  store.close()
  assert.equal(previewBackup(path).attempts, 4)
  const reopened = new StudyStore(path)
  try {
    assert.equal(reopened.book('averages')[1]?.explanation, patch.after)
    assert.equal(reopened.review(attempt.id).changes[0]?.available, false)
    assert.equal(reopened.restore('averages', 'combine', 3, 2), 4)
    assert.equal(reopened.book('averages')[1]?.explanation, v2)
    reopened.remove('averages', reopened.removal('averages'))
    assert.deepEqual(reopened.library(), [])
  } finally {
    reopened.close()
  }
})

test('regular starts and retries cannot extend a review by replaying known answers', (t) => {
  const { store } = setup(t)
  store.install(averages)
  const first = store.start('averages', 'combine')
  submit(store, first, '75점', '인원이 같다')
  const every = store.start('averages')
  submit(store, every, '80점', '인원이 같다', '60점')
  t.mock.timers.tick(3 * 86400000)
  submit(store, store.start('averages'), '80점', '인원이 같다', '60점')
  assert.deepEqual(
    store.book('averages').map((s) => s.review?.interval),
    [3, 3],
  )
  t.mock.timers.tick(3 * 86400000)
  submit(store, store.retake(first.id), '80점')
  assert.equal(store.book('averages')[1]!.review?.interval, 3)
  t.mock.timers.tick(3 * 86400000)
  submit(store, store.start('averages', 'combine'), '80점', '인원이 같다')
  assert.equal(store.book('averages')[1]!.review?.interval, 3)
})

test('a numeric reskin and a solution opened in another book are both ineligible for transfer', (t) => {
  const { store } = setup(t)
  const other = structuredClone(averages)
  other.id = 'another'
  other.questions[0]!.prompt = averages.sections[1]!.followUp.prompt
  other.sections[0]!.followUp.prompt = '다섯 명의 평균이 7점입니다. 총점은?'
  store.install(other)
  store.install(averages)
  store.solutions('another')
  submit(store, store.start('averages', 'combine'), '80점', '인원이 같다')
  submit(store, store.start('another', 'total'), '60점')
  t.mock.timers.tick(3 * 86400000)
  assert.equal(store.library().find((b) => b.id === 'another')!.sections[0]!.freshCase, false)
  assert.equal(store.startReview('averages', 'combine', true).items[0]?.id, 'case-queue')
})

test('a scheduled application is consumed by early exit and never replayed as fresh', (t) => {
  const { store } = setup(t)
  store.install(averages)
  submit(store, store.start('averages', 'combine'), '80점', '인원이 같다')
  t.mock.timers.tick(3 * 86400000)
  for (const id of ['q4', 'case-queue', 'case-studio']) {
    const attempt = store.startReview('averages', 'combine', true)
    assert.equal(attempt.items[0]?.id, id)
    store.endForSolutions(attempt.id, 0)
  }
  assert.equal(store.library()[0]?.sections[1]?.freshCase, false)
  assert.throws(() => store.startReview('averages', 'combine', true), /변경|달라/)
  const repeat = store.startReview('averages', 'combine', false)
  assert.equal(repeat.items.length, 2)
  submit(store, repeat, '80점', '인원이 같다')
  assert.equal(store.review(repeat.id).reviewMode, 'repeat')
  assert.equal(store.book('averages')[1]?.review?.interval, 3)
})

test('direct import gets a verified application only on request; previously attempted stems cannot be sold twice', async (t) => {
  const { store, path } = setup(t)
  const direct = buildDirect(sample)
  assert.equal(direct.status, 'ready')
  const id = direct.lesson.id
  store.install(direct.lesson)
  submit(store, store.start(id), '40점')
  const model = fixtureModel()
  await assert.rejects(store.generateReview(id, 'c1', model), /복습일/)
  t.mock.timers.tick(3 * 86400000)
  const first = store.generateReview(id, 'c1', model)
  await assert.rejects(store.generateReview(id, 'c1', model), /준비/)
  const d = await first
  assert.match(d.items[0]!.prompt, /다섯 명/)
  assert.equal(d.items.length, 1)
  assert.equal(submit(store, d, '40점').counts.correct, 1)
  assert.equal(store.review(d.id).reviewMode, 'transfer')
  assert.equal(store.book(id)[0]?.review?.interval, 7)
  t.mock.timers.tick(7 * 86400000)
  await assert.rejects(store.generateReview(id, 'c1', model))
  assert.equal(store.library()[0]?.draft, null)
  assert.equal(store.history(id).length, 2)
  store.close()
  assert.equal(previewBackup(path).attempts, 2)
  const db = new DatabaseSync(path)
  db.exec("UPDATE review_cases SET body=json_set(body,'$.correctId','bad')")
  db.close()
  assert.throws(() => previewBackup(path))
})
