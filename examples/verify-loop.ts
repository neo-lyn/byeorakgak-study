import assert from 'node:assert/strict'
import { StudyStore } from '../adapters/study-store.ts'
import { buildChapter } from '../core/chapter.ts'
import { rule, caption, note, next, addition, scripted } from './photo-lab.ts'
import { splitNotes } from '../core/notes.ts'
import { indexText } from '../core/sources.ts'
import { StudyError } from '../core/study-error.ts'

function answer(store: StudyStore, attempt: ReturnType<StudyStore['start']>, choice: string) {
  assert.equal(attempt.items.length, 1)
  const item = attempt.items[0]!
  assert.doesNotMatch(JSON.stringify(item), /correctId|solution|reason|verification/)
  const option = item.options.find((o) => o.text === choice)
  assert.ok(option)
  const saved = store.save(attempt.id, attempt.revision, {
    cursor: 0,
    questionId: item.id,
    answer: { kind: 'choice', optionId: option.id, guessed: false },
  })
  return store.submit(attempt.id, saved.revision, attempt.id)
}

async function verify(store: StudyStore) {
  console.log('오프라인 검증 · 직접 쓴 합성 노트와 합성 응답 · 모델 호출 0회')
  const parsed = splitNotes(note)
  assert.deepEqual(parsed.problems, [])
  assert.equal(parsed.items.length, 1)
  assert.equal(parsed.items[0]!.key, 'C')
  const input = {
    course: '수학',
    chapter: '줄을 세는 곱셈',
    source: indexText('사진판.md', Buffer.from(parsed.source)),
    workbook: parsed.items,
  }
  const original = structuredClone(input)
  const model = scripted('1')
  const built = await buildChapter(input, model)
  assert.equal(built.status, 'ready')
  const { lesson } = built
  store.install(lesson)
  assert.equal(store.coverage(lesson.id)?.status, 'linked')
  console.log('교재 생성 · ' + rule)

  const first = store.start(lesson.id)
  assert.throws(() => store.solutions(lesson.id), StudyError)
  console.log(first.items[0]!.prompt)
  assert.equal(answer(store, first, '7장').counts.incorrect, 1)
  const item = store.review(first.id).questions[0]!
  assert.equal(item.options.find((o) => o.id === item.correctId)?.text, '12장')
  assert.deepEqual(item.verification?.citations[2], [rule])
  console.log('첫 풀이 · 7장은 오답입니다. ' + item.solution)

  await store.prepareRevisions(first.id, model)
  const change = store.review(first.id).changes[0]!
  assert.equal(change.preparation, 'ready')
  assert.equal(change.anchor, rule)
  assert.ok(change.after?.includes(addition))
  console.log('보강 제안 · ' + addition)
  const { conceptId, base, previewId } = change
  assert.throws(() => store.apply(first.id, conceptId, base, '다른 제안'), /변경안 검증/)
  const before = store.book(lesson.id)[0]!
  assert.equal(before.version, 1)
  assert.equal(before.explanation, change.before)
  console.log('승인 전 · v1 유지 · 미리 본 제안과 다른 요청 거절')
  store.apply(first.id, conceptId, base, previewId)
  const after = store.book(lesson.id)[0]!
  assert.equal(after.version, 2)
  assert.equal(after.explanation, change.after)
  console.log('직접 승인 재현 · 확인한 제안만 반영 · v1 → v2')

  const follow = store.followUp(first.id, conceptId)
  assert.equal(follow.items[0]!.prompt, next.prompt)
  assert.ok(follow.items[0]!.options.every((o) => Number.parseInt(o.text) !== 12))
  assert.equal(answer(store, follow, '30석').counts.correct, 1)
  console.log('새 사례 · ' + next.prompt + ' 6 × 5 = 30석 정답')
  const nextReview = store.book(lesson.id)[0]!.review
  assert.equal(nextReview?.interval, 1)
  assert.equal(nextReview.due, before.review?.due)
  console.log('당일 정답 · 다음 날 복습 유지 · ' + nextReview.due)
  assert.deepEqual(input, original)
  assert.equal(store.book(lesson.id)[0]!.source.quote, original.source.text)
  assert.deepEqual(store.solutions(lesson.id), [item])
  assert.deepEqual(lesson.evidence?.originals, original.workbook)
  console.log('원문과 문제, 정답표가 처음과 일치합니다.')

  for (const candidates of [['B', 'C'], []]) {
    const result = await buildChapter(input, scripted('1', candidates))
    assert.equal(result.status, 'held')
    assert.deepEqual(result.issues, [{ code: 'ambiguous', number: 1 }])
    assert.deepEqual(result.originals, original.workbook)
    console.log(
      (candidates.length ? '복수 후보 B, C' : '후보 없음') + ' · 풀이와 검산이 C로 일치해도 보류',
    )
  }

  const rejected = await buildChapter(input, scripted('2'))
  assert.equal(rejected.status, 'held')
  assert.deepEqual(rejected.issues, [{ code: 'malformed', number: 1 }])
  assert.deepEqual(rejected.originals, original.workbook)
  assert.equal(store.library().length, 1)
  console.log('근거 불일치 · “' + caption + '”를 계산의 근거로 제시하면 보류 · 추가 등록 0권')
}

const store = new StudyStore(':memory:')
try {
  await verify(store)
} finally {
  store.close()
}
