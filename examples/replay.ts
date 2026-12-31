import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import type { Answer } from '../core/assessment.ts'
import { averages, loans } from './lessons.ts'

const folder = mkdtempSync(join(tmpdir(), 'byeorakgak-demo-'))
const path = join(folder, 'study.sqlite')
let store = new StudyStore(path)
const unknown: Answer = { kind: 'unknown' }
const runs = [
  {
    lesson: averages,
    answers: [
      { kind: 'choice', optionId: 'a75', guessed: false },
      unknown,
      { kind: 'choice', optionId: 't60', guessed: true },
    ] satisfies Answer[],
    next: 'p6',
  },
  {
    lesson: loans,
    answers: [{ kind: 'choice', optionId: 'week', guessed: false }] satisfies Answer[],
    next: 'thu',
  },
]

console.log('벼락각 · 합성 교재 시연 / AI 호출 없이 미리 작성한 설명을 사용합니다.')
try {
  for (const { lesson, answers, next } of runs) {
    store.install(lesson)
    console.log('\n# ' + lesson.chapter)
    const attempt = store.start(lesson.id)
    for (const [cursor, answer] of answers.entries()) {
      const questionId = attempt.items[cursor]!.id
      store.save(attempt.id, cursor, { cursor, questionId, answer })
    }
    const { score, counts } = store.submit(attempt.id, answers.length, attempt.id)
    console.log(
      `점수 ${score!.correct}/${score!.denominator} · 오답 ${counts.incorrect} · 모르겠음 ${counts.unknown} · 찍은 정답 ${counts.guessedCorrect}`,
    )
    const patch = store.proposals(attempt.id).find((p) => p.action === 'revise')!
    console.log('기존 설명 — ' + patch.before)
    console.log('제안 이유 — ' + patch.reason)
    store.apply(attempt.id, patch.conceptId, patch.base)
    store.close()
    store = new StudyStore(path)
    const section = store.book(lesson.id).find((s) => s.id === patch.conceptId)!
    console.log(
      `재시작 후 확인 · v${patch.base} → v${section.version} · ${section.source.location}`,
    )
    console.log(section.explanation + '\n' + section.rule)
    const follow = store.followUp(attempt.id, section.id)
    const item = follow.items[0]!
    console.log('새 사례 — ' + item.prompt)
    store.save(follow.id, 0, {
      questionId: item.id,
      cursor: 0,
      answer: { kind: 'choice', optionId: next, guessed: false },
    })
    const result = store.submit(follow.id, 1, follow.id)
    console.log(
      '재확인 응답 — ' +
        item.options.find((o) => o.id === next)!.text +
        ' · ' +
        result.counts.correct +
        '/1',
    )
  }
} finally {
  store.close()
  rmSync(folder, { recursive: true, force: true })
}
