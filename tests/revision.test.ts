import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { averages, loans } from '../examples/lessons.ts'
import { propose } from '../core/revision.ts'

function session(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'book-'))
  const path = join(folder, 'notes.sqlite')
  const store = new StudyStore(path)
  store.install(averages)
  store.install(loans)
  t.after(() => {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  return { store, path }
}

function practice(store: StudyStore, first: string | null = 'a75', guessed = false) {
  const { id } = store.start('averages')
  store.save(id, 0, {
    questionId: 'q1',
    answer: first === null ? { kind: 'unknown' } : { kind: 'choice', optionId: first, guessed },
    cursor: 1,
  })
  store.save(id, 1, {
    questionId: 'q2',
    answer: { kind: 'choice', optionId: 'equal', guessed: false },
    cursor: 2,
  })
  store.save(id, 2, {
    questionId: 'q3',
    answer: { kind: 'choice', optionId: 't60', guessed: false },
    cursor: 2,
  })
  store.submit(id, 3, id)
  return id
}

test('one approved change preserves the rule, citation and neighbouring sections after restart', (t) => {
  const { store, path } = session(t)
  const original = store.book('averages')
  const id = practice(store)
  const [proposal] = store.proposals(id)
  assert.equal(proposal?.action, 'revise')
  assert.equal(proposal?.base, 1)
  assert.match(proposal!.after!, /82.5/)
  const content = ({
    trouble,
    proposal,
    practice,
    review,
    ...section
  }: (typeof original)[number]) => section
  const graded = store.book('averages')
  assert.deepEqual(graded.map(content), original.map(content))
  assert.equal(graded[0]!.review?.interval, 3)
  assert.equal(store.apply(id, 'combine', 1), 2)
  assert.equal(store.apply(id, 'combine', 1), 2)
  store.close()
  const reopened = new StudyStore(path)
  try {
    const current = reopened.book('averages')
    assert.deepEqual(graded[0], current[0])
    assert.equal(current[1]!.version, 2)
    assert.equal(current[1]!.rule, original[1]!.rule)
    assert.deepEqual(current[1]!.source, original[1]!.source)
    assert.doesNotMatch(JSON.stringify(current.map(content)), /q1|오답|정답|회차|a75|correctId/)
    assert.equal(current[1]!.explanation, proposal!.after)
    assert.equal(reopened.proposals(id)[0]!.state, 'applied')
    const next = reopened.followUp(id, 'combine')
    assert.match(next.items[0]!.prompt, /주문/)
    assert.equal(next.items.length, 1)
    reopened.save(next.id, 0, {
      questionId: 'q4',
      answer: { kind: 'choice', optionId: 'p6', guessed: false },
      cursor: 0,
    })
    assert.equal(reopened.submit(next.id, 1, 'fresh').counts.correct, 1)
  } finally {
    reopened.close()
  }
})

test('guessed success, explicit unknown and no submission do not share a diagnosis', (t) => {
  const { store } = session(t)
  const correct = practice(store, 'a80')
  assert.deepEqual(store.proposals(correct), [])
  const id = practice(store, 'a80', true)
  assert.equal(store.proposals(id)[0]?.action, 'recheck')
  assert.throws(() => store.apply(id, 'combine', 1))
  assert.equal(store.book('averages')[1]?.version, 1)
  const draft = store.start('loans')
  assert.throws(() => store.proposals(draft.id))
  store.save(draft.id, 0, { cursor: 0, questionId: 'l1', answer: { kind: 'unknown' } })
  store.submit(draft.id, 1, 'unknown')
  assert.match(store.proposals(draft.id)[0]?.after ?? '', /달력/)
  store.apply(draft.id, 'due', 1)
  assert.match(store.book('loans')[0]!.rule, /7일/)
})

test('stale pending changes do not overwrite another application, duplicate prose triggers practice only', (t) => {
  const { store } = session(t)
  const first = practice(store)
  const second = practice(store)
  store.apply(first, 'combine', 1)
  assert.equal(store.proposals(second)[0]?.state, 'conflict')
  assert.throws(() => store.apply(second, 'combine', 1), /최신/)
  const third = practice(store)
  assert.equal(store.proposals(third)[0]?.action, 'recheck')
  assert.throws(() => store.apply(third, 'combine', 2))
  assert.equal(store.book('averages')[1]?.version, 2)
})

test('invalidating an attempt cancels pending changes and flags applied changes without erasing history', (t) => {
  const { store } = session(t)
  const id = practice(store)
  store.apply(id, 'combine', 1)
  store.invalidate(id, '실수로 제출')
  assert.throws(() => store.result(id))
  assert.throws(() => store.apply(id, 'combine', 1))
  assert.equal(store.book('averages')[1]?.needsReview, true)
  assert.equal(store.restore('averages', 'combine', 2, 1), 3)
  assert.equal(store.book('averages')[1]?.needsReview, false)
  assert.equal(store.book('averages')[1]?.explanation, averages.sections[1]?.explanation)
  assert.throws(() => store.restore('averages', 'combine', 2, 1))
  const other = practice(store)
  store.invalidate(other, '실수로 제출')
  assert.throws(() => store.apply(other, 'combine', 3))
  assert.equal(store.book('averages')[1]?.version, 3)
})

test('read-back failure rolls back only the chapter change and retry succeeds once', (t) => {
  const { store, path } = session(t)
  const id = practice(store)
  const db = new DatabaseSync(path)
  try {
    db.exec(`CREATE TRIGGER corruption AFTER INSERT ON versions BEGIN
      UPDATE versions SET explanation='broken' WHERE rowid=NEW.rowid;
    END`)
    assert.throws(() => store.apply(id, 'combine', 1), /검증/)
    assert.equal(store.result(id).counts.incorrect, 1)
    assert.equal(store.book('averages')[1]?.version, 1)
    db.exec('DROP TRIGGER corruption')
    assert.equal(store.apply(id, 'combine', 1), 2)
    db.exec("UPDATE versions SET explanation='silently modified' WHERE concept='combine'")
    assert.throws(() => store.book('averages'), /검증/)
  } finally {
    db.close()
  }
})

test('empty explanations, assessment history and source mutations are not eligible patches', () => {
  const section = averages.sections[1]!
  const review = {
    conceptId: 'combine',
    action: 'revise',
    signals: [{ questionId: 'q1', kind: 'incorrect', optionId: 'a75' }],
  } as const
  for (const comparison of [
    '',
    '3회차 5번 정답 A, 내 점수 1/3',
    '오답 기록',
    '선택한 답은 B입니다.',
  ]) {
    assert.throws(() =>
      propose(
        { ...section, enrichment: { ...section.enrichment, comparison } },
        section.explanation,
        structuredClone({ ...review, signals: [...review.signals] }),
      ),
    )
  }
})

test('restoration inherits the original diagnosis even through several restored versions', (t) => {
  const { store } = session(t)
  const id = practice(store)
  store.apply(id, 'combine', 1)
  store.restore('averages', 'combine', 2, 1)
  store.restore('averages', 'combine', 3, 2)
  store.restore('averages', 'combine', 4, 3)
  store.restore('averages', 'combine', 5, 4)
  store.invalidate(id, '잘못 제출')
  assert.equal(store.book('averages')[1]?.needsReview, true)
  store.restore('averages', 'combine', 6, 1)
  assert.throws(() => store.restore('averages', 'combine', 7, 4))
  assert.equal(store.book('averages')[1]?.version, 7)
})

test('corrupt provenance, missing ancestors and modified original content fail closed', (t) => {
  for (const statement of [
    'UPDATE versions SET restored_from=4 WHERE version=4',
    'UPDATE versions SET restored_from=1 WHERE version=4',
    'DELETE FROM versions WHERE version=2',
    "UPDATE lessons SET body=replace(body,'60점','61점') WHERE id='averages'",
  ]) {
    const { store, path } = session(t)
    const id = practice(store)
    store.apply(id, 'combine', 1)
    store.restore('averages', 'combine', 2, 1)
    store.restore('averages', 'combine', 3, 2)
    const db = new DatabaseSync(path)
    try {
      db.exec(statement)
      assert.throws(() => store.book('averages'), /검증/)
    } finally {
      db.close()
    }
  }
})

test('a used transfer question is never offered as a new one', (t) => {
  const { store } = session(t)
  const first = practice(store)
  const next = store.followUp(first, 'combine')
  store.save(next.id, 0, { cursor: 0, questionId: 'q4', answer: { kind: 'unknown' } })
  store.submit(next.id, 1, 'unknown')
  assert.throws(() => store.followUp(next.id, 'combine'), /새 사례/)
  assert.throws(() => store.followUp(first, 'combine'), /새 사례/)
})

test('a question-only introduction keeps the explanation it asks the reader to use', () => {
  const original = loans.sections[0]!
  const intro = '언제 연장할 수 있나요? 반납일이 휴관일이면 어떻게 하나요?'
  const section = { ...original, enrichment: { ...original.enrichment, introduction: intro } }
  const review = {
    conceptId: section.id,
    action: 'revise' as const,
    signals: [{ kind: 'unknown' as const, questionId: 'test' }],
  }
  const first = propose(section, original.explanation, review)
  assert.equal(first.action, 'revise')
  assert.ok(first.after.includes(original.explanation))
  assert.ok(first.after?.includes(intro))
  assert.equal(propose(section, first.after, review).action, 'recheck')
})

test('a later addition retains all earlier dependencies until a restore bypasses them', (t) => {
  const { store } = session(t)
  const first = practice(store)
  store.apply(first, 'combine', 1)
  const { id } = store.start('averages')
  store.save(id, 0, { cursor: 1, questionId: 'q1', answer: { kind: 'unknown' } })
  store.save(id, 1, {
    cursor: 2,
    questionId: 'q2',
    answer: { kind: 'choice', optionId: 'equal', guessed: false },
  })
  store.save(id, 2, {
    cursor: 2,
    questionId: 'q3',
    answer: { kind: 'choice', optionId: 't60', guessed: false },
  })
  store.submit(id, 3, id)
  store.apply(id, 'combine', 2)
  assert.equal(store.book('averages')[1]!.version, 3)
  store.invalidate(first, '근거 철회')
  assert.equal(store.book('averages')[1]!.needsReview, true)
  assert.equal(store.book('averages')[1]!.restoreTarget, 1)
  assert.throws(() => store.restore('averages', 'combine', 3, 2))
  store.restore('averages', 'combine', 3, 1)
  assert.equal(store.book('averages')[1]!.needsReview, false)
})

test('earlier explanations on disk are read one at a time with draft protection and origin checks', (t) => {
  const { store, path } = session(t)
  const id = practice(store)
  store.apply(id, 'combine', 1)
  const v2 = store.book('averages')[1]!.explanation
  store.restore('averages', 'combine', 2, 1)
  store.restore('averages', 'combine', 3, 2)
  store.close()
  const reopened = new StudyStore(path)
  try {
    const preview = (target: number) => reopened.previewRestore('averages', 'combine', 4, target)
    assert.equal(reopened.book('averages')[1]?.restoredExplanation, null)
    assert.equal(preview(1).explanation, averages.sections[1]!.explanation)
    assert.equal(preview(2).explanation, v2)
    assert.equal(preview(3).restoredFrom, 1)
    assert.equal(preview(3).explanation, preview(1).explanation)
    assert.doesNotMatch(JSON.stringify(preview(2)), /source_attempt|correctId|source|rule/)
    const draft = reopened.start('averages')
    assert.throws(() => preview(1), /진행 중/)
    reopened.endForSolutions(draft.id, 0)
    reopened.restore('averages', 'combine', 4, 1)
    assert.throws(() => preview(2), /최신/)
    assert.throws(() => reopened.restore('averages', 'combine', 4, 2), /최신/)
    const db = new DatabaseSync(path)
    try {
      db.exec("UPDATE versions SET explanation='broken' WHERE version=4")
      const current = reopened.book('averages')[1]!
      assert.equal(current.version, 5)
      assert.equal(current.restoreTarget, 1)
      assert.throws(() => reopened.previewRestore('averages', 'combine', 5, 4), /검증/)
      assert.throws(() => reopened.restore('averages', 'combine', 5, 4), /검증/)
      assert.equal(reopened.previewRestore('averages', 'combine', 5, 2).explanation, v2)
    } finally {
      db.close()
    }
  } finally {
    reopened.close()
  }
})

test('a restored section skips a previous version invalidated after restoration', (t) => {
  const { store } = session(t)
  const first = practice(store)
  store.apply(first, 'combine', 1)
  store.restore('averages', 'combine', 2, 1)
  assert.equal(store.book('averages')[1]?.restoreTarget, 2)
  store.invalidate(first, '제출 취소')
  const current = store.book('averages')[1]!
  assert.equal(current.needsReview, false)
  assert.equal(current.restoreTarget, 1)
  assert.equal(
    store.previewRestore('averages', 'combine', 3, current.restoreTarget).explanation,
    averages.sections[1]!.explanation,
  )
})

test('restoring a valid second explanation bypasses an invalid third explanation by default', (t) => {
  const { store } = session(t)
  store.apply(practice(store), 'combine', 1)
  const second = practice(store, null)
  store.apply(second, 'combine', 2)
  store.invalidate(second, '제출 취소')
  store.restore('averages', 'combine', 3, 2)
  const current = store.book('averages')[1]!
  assert.equal(current.needsReview, false)
  assert.equal(current.restoreTarget, 1)
  assert.throws(() => store.previewRestore('averages', 'combine', 4, 3), /무효화/)
})
