import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StudyStore } from '../adapters/study-store.ts'
import { averages } from './lessons.ts'

const lesson = averages.id
const concept = 'combine'

function answer(store: StudyStore, draft: ReturnType<StudyStore['start']>, ...choices: string[]) {
  assert.equal(draft.items.length, choices.length)
  assert.deepEqual(draft.previouslySeen, [])
  let revision = draft.revision
  for (const [cursor, item] of draft.items.entries()) {
    const option = item.options.find((o) => o.text === choices[cursor])
    assert.ok(option)
    revision = store.save(draft.id, revision, {
      cursor,
      questionId: item.id,
      answer: { kind: 'choice', optionId: option.id, guessed: false },
    }).revision
  }
  return store.submit(draft.id, revision, draft.id).counts
}

function firstDay(path: string) {
  const store = new StudyStore(path)
  try {
    store.install(averages)
    const first = store.start(lesson, concept)
    assert.equal(answer(store, first, '75점', '인원이 같다').incorrect, 1)
    const change = store.review(first.id).changes[0]!
    assert.equal(store.apply(first.id, concept, 1, change.previewId), 2)
    const section = store.book(lesson)[1]!
    assert.equal(section.explanation, change.after)
    console.log(
      '첫 풀이 · 두 반의 평균을 75점으로 계산해 오답이었어요. 인원수에 따른 차이를 비교하는 설명을 반영했어요. v1 → v2',
    )
    const immediate = store.followUp(first.id, concept)
    assert.equal(immediate.items[0]?.id, 'q4')
    assert.equal(answer(store, immediate, '6천 원').correct, 1)
    assert.equal(store.book(lesson)[1]?.review?.days, 1)
    console.log('바로 확인 · 주문당 평균 6천 원, 정답이에요. 내일 복습 일정은 그대로예요.')
    return section.explanation
  } finally {
    store.close()
  }
}

function returnVisit(path: string, previous: string) {
  const store = new StudyStore(path)
  try {
    const recommendation = store.library()[0]!.sections.find((s) => s.id === concept)!
    assert.equal(recommendation.review?.days, -2)
    assert.equal(recommendation.freshCase, true)
    const review = store.startReview(lesson, concept, recommendation.freshCase)
    assert.equal(review.items[0]?.id, 'case-queue')
    console.log('사흘 뒤 다시 연 서재 · 복습 추천 · ' + review.items[0]!.prompt)
    assert.equal(answer(store, review, '8분').incorrect, 1)
    const result = store.review(review.id)
    assert.equal(result.reviewMode, 'transfer')
    console.log('8분은 오답이에요. ' + result.questions[0]!.solution)
    const change = result.changes[0]!
    assert.equal(change.before, previous)
    assert.ok(change.after?.includes(previous))
    assert.notEqual(change.after, previous)
    assert.equal(store.apply(review.id, concept, 2, change.previewId), 3)
    const updated = store.book(lesson)[1]!
    assert.equal(updated.explanation, change.after)
    console.log('다시 보강 · v2 → v3 · ' + updated.explanation.replace(previous, '').trim())
    const retry = store.followUp(review.id, concept)
    assert.equal(retry.items[0]?.id, 'case-studio')
    assert.equal(answer(store, retry, '14장').correct, 1)
    console.log('처음 보는 사진관 문제 · 오후 팀당 평균 14장, 정답이에요.')
    const next = store.book(lesson)[1]!.review
    assert.equal(next?.days, 1)
    assert.equal(next.interval, 1)
    console.log('다음 날 다시 복습해요. ' + next.due)
  } finally {
    store.close()
  }
}

const folder = mkdtempSync(join(tmpdir(), 'byeorakgak-transfer-'))
try {
  console.log('오프라인 실습 · 임시 서재의 합성 자료만 사용해요.')
  const path = join(folder, 'study.sqlite')
  const previous = firstDay(path)
  const db = new DatabaseSync(path)
  try {
    const past = new Date()
    past.setHours(12, 0, 0, 0)
    past.setDate(past.getDate() - 3)
    const moved = db
      .prepare(
        "UPDATE attempts SET answered_at=?, submitted_at=?, submitted_offset=? WHERE lesson=? AND state='submitted'",
      )
      .run(past.getTime(), past.getTime(), past.getTimezoneOffset(), lesson)
    assert.equal(moved.changes, 2)
  } finally {
    db.close()
  }
  returnVisit(path, previous)
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10 })
}
