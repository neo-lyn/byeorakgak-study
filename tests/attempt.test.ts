import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { averages, loans } from '../examples/lessons.ts'
import { buildDirect } from '../core/direct.ts'
import { indexText } from '../core/sources.ts'
import { StudyError } from '../core/study-error.ts'
import { sample } from './import-fixture.ts'

function database(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'study-'))
  const path = join(folder, '교재.sqlite')
  const stores: StudyStore[] = []
  t.after(() => {
    for (const store of stores) store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  function open() {
    const store = new StudyStore(path)
    stores.push(store)
    return store
  }
  const store = open()
  store.install(averages)
  store.install(loans)
  return { store, open, path }
}

const choice = { kind: 'choice', optionId: 'a75', guessed: true } as const
const unknown = { kind: 'unknown' } as const

test('response and cursor persist through restart and stale windows cannot overwrite them', (t) => {
  const { store, open } = database(t)
  const attempt = store.start('averages')
  assert.deepEqual(attempt.answers, {})
  assert.ok(!JSON.stringify(attempt).includes('correctId'))
  const other = open()
  const saved = store.save(attempt.id, 0, { questionId: 'q1', answer: choice, cursor: 2 })
  assert.throws(
    () => other.save(attempt.id, 0, { questionId: 'q1', answer: unknown, cursor: 1 }),
    /최신/,
  )
  store.close()
  const again = open()
  again.install(averages)
  assert.deepEqual(again.resume(attempt.id), saved)
  assert.equal(saved.cursor, 2)
  assert.deepEqual(saved.answers, { q1: choice })
  const edited = again.save(attempt.id, 1, { questionId: 'q1', answer: unknown, cursor: 0 })
  assert.deepEqual(edited.answers, { q1: unknown })
  const cleared = again.save(attempt.id, 2, { questionId: 'q1', answer: null, cursor: 1 })
  assert.deepEqual(cleared.answers, {})
})

test('server rejects incomplete attempts, stale versions, invalid options, pages and mismatched inputs', (t) => {
  const { store } = database(t)
  const { id } = store.start('averages')
  assert.throws(() => store.submit(id, 0, 'key'), /미응답/)
  assert.throws(() => store.save(id, 0, { questionId: 'l1', answer: unknown, cursor: 1 }))
  assert.throws(() =>
    store.save(id, 0, { questionId: 'q1', answer: { ...choice, optionId: 't60' }, cursor: 1 }),
  )
  assert.throws(() => store.save(id, 0, { cursor: 3 }))
  store.save(id, 0, { questionId: 'q1', answer: unknown, cursor: 0 })
  store.save(id, 1, { questionId: 'q2', answer: unknown, cursor: 1 })
  store.save(id, 2, { questionId: 'q3', answer: unknown, cursor: 0 })
  assert.throws(() => store.submit(id, 3, 'key'), /마지막/)
  store.save(id, 3, { cursor: 2 })
  assert.throws(() => store.submit(id, 3, 'key'), /최신/)
  assert.throws(() => store.result(id))
})

test('one immutable submission and one scheduled review survive a lost response and repeated calls', (t) => {
  const { store, open, path } = database(t)
  const { id } = store.start('loans')
  store.save(id, 0, { questionId: 'l1', answer: unknown, cursor: 0 })
  const result = store.submit(id, 1, 'post-1')
  assert.deepEqual(result.score, { correct: 0, denominator: 1 })
  assert.throws(() => store.save(id, 1, { cursor: 0 }))
  store.close()
  const reopened = open()
  assert.deepEqual(reopened.submit(id, 1, 'post-1'), result)
  assert.deepEqual(reopened.submit(id, 1, 'post-2'), result)
  assert.deepEqual(reopened.result(id), result)
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT count(*) AS n FROM reviews').get()?.n, 1)
  } finally {
    db.close()
  }
})

test('a failed follow-on write rolls back submission, retaining the full draft', (t) => {
  const { store, path } = database(t)
  const { id } = store.start('loans')
  const draft = store.save(id, 0, { questionId: 'l1', answer: unknown, cursor: 0 })
  const db = new DatabaseSync(path)
  try {
    db.exec(
      "CREATE TRIGGER fail_queue BEFORE INSERT ON reviews BEGIN SELECT RAISE(ABORT,'queue unavailable'); END",
    )
    assert.throws(() => store.submit(id, 1, 'request'), /queue unavailable/)
    assert.deepEqual(store.resume(id), draft)
    assert.throws(() => store.result(id))
    db.exec('DROP TRIGGER fail_queue')
    assert.equal(store.submit(id, 1, 'request').counts.unknown, 1)
  } finally {
    db.close()
  }
})

test('opening solutions is explicit and records exposure without consuming an attempt as a grade', (t) => {
  const { store, open } = database(t)
  const { id } = store.start('averages')
  store.save(id, 0, { questionId: 'q1', answer: choice, cursor: 0 })
  assert.throws(() => store.solutions('averages'), /풀이/)
  assert.throws(() => store.start('averages'), /풀이/)
  assert.equal(store.solutions('loans').length, 1)
  const solutions = store.endForSolutions(id, 1)
  assert.equal(solutions.length, 3)
  assert.equal(solutions[0]?.correctId, 'a80')
  assert.throws(() => store.submit(id, 1, 'rejected'))
  assert.throws(() => store.result(id))
  const second = open().start('averages')
  assert.deepEqual(second.answers, {})
  assert.deepEqual(second.previouslySeen, ['q1', 'q2', 'q3'])
})

test('installing new content with the same ID cannot silently mutate a quiz or source', (t) => {
  const { store } = database(t)
  assert.throws(() => store.install({ ...loans, chapter: '교체' }))
  assert.throws(() => store.install({ ...loans, id: 'bad', sections: [] }))
  const first = store.start('loans')
  store.save(first.id, 0, {
    questionId: 'l1',
    answer: { kind: 'choice', optionId: 'next', guessed: false },
    cursor: 0,
  })
  assert.equal(store.submit(first.id, 1, 'valid').counts.correct, 1)
})

test('graded answers cannot be recovered through old result and retry routes during a retake', (t) => {
  const { store } = database(t)
  const { id } = store.start('loans')
  store.save(id, 0, {
    questionId: 'l1',
    answer: { kind: 'choice', optionId: 'next', guessed: false },
    cursor: 0,
  })
  store.submit(id, 1, 'original')
  const next = store.start('loans')
  assert.throws(() => store.result(id), /풀이/)
  assert.throws(() => store.submit(id, 1, 'original'), /풀이/)
  assert.deepEqual(next.previouslySeen, ['l1'])
  store.endForSolutions(next.id, 0)
  assert.equal(store.result(id).counts.correct, 1)
})

test('a sibling edition whose question differs only in punctuation stays closed during a quiz', (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const edition = (edit: (input: typeof sample) => void) => {
    const input = structuredClone(sample)
    edit(input)
    const built = buildDirect(input)
    assert.equal(built.status, 'ready')
    store.install(built.lesson)
    return built.lesson.id
  }
  const first = edition(() => {})
  const sibling = edition((input) => {
    input.source = indexText(
      input.source.name,
      Buffer.from(input.source.text + '\n덧붙인 줄입니다.'),
    )
    const question = input.workbook[0]!
    question.prompt = question.prompt.replace(/\?$/, ' ?')
    assert.notEqual(question.prompt, sample.workbook[0]!.prompt)
  })
  store.start(first)
  assert.throws(() => store.solutions(sibling), StudyError)
  assert.throws(() => store.book(sibling), StudyError)
})
