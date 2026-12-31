import { StudyError } from './study-error.ts'
import type { Review } from './assessment.ts'
import type { Section } from './book.ts'

/** The local demo uses teacher-authored alternative explanations.
 * The immutable source and rule are never included in a writable patch. */
export function propose(section: Section, before: string, review: Review, transfer = false) {
  if (review.conceptId !== section.id) throw new StudyError('개념 연결을 확인하세요.')
  if (!section.enrichment)
    return {
      action: 'recheck',
      before,
      after: null,
      reason: '원문의 이 부분을 다시 읽고 틀린 문제를 다시 풀어 보세요.',
    } as const
  if (review.action === 'recheck')
    return {
      action: 'recheck',
      before,
      after: null,
      reason: '다른 사례에서도 같은 원리를 적용해 보세요.',
    } as const
  const { comparison, introduction } = section.enrichment
  let compare = review.signals.some((s) => s.kind === 'incorrect')
  const current = before.normalize()
  const preferred = (compare ? comparison : introduction).trim()
  if (transfer && preferred && current.includes(preferred.normalize())) compare = !compare
  const addition = (compare ? comparison : introduction).trim()
  if (
    !addition ||
    /회차|오답\s*기록|내\s*점수|선택한\s*답|정답\s*[:은는]?\s*[A-E]\b/i.test(addition)
  )
    throw new StudyError('교재에 넣을 독립적인 설명이 필요합니다.')
  if (current.includes(addition.normalize()))
    return {
      action: 'recheck',
      before,
      after: null,
      reason: '같은 설명이 이미 있어 새 사례로 확인합니다.',
    } as const
  return {
    action: 'revise',
    before,
    after: compare ? before.trim() + '\n\n' + addition : addition + '\n\n' + before.trim(),
    reason: compare
      ? '두 상황을 나란히 비교해 적용 조건을 확인합니다.'
      : '처음 판단할 기준을 차례로 짚어 봅니다.',
  } as const
}
