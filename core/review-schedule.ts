import type { Question, Report } from './assessment.ts'

// A partial report records mistakes but cannot certify an unfinished concept.
export function reviewedConcepts(
  report: Report,
  questions: ReadonlyMap<string, Pick<Question, 'conceptId'>>,
) {
  const graded = new Set<string>()
  const incomplete = new Set<string>()
  for (const { questionId, status } of report.results) {
    const concept = questions.get(questionId)!.conceptId
    if (status === 'unanswered') incomplete.add(concept)
    else if (status !== 'held') graded.add(concept)
  }
  for (const concept of incomplete) graded.delete(concept)
  for (const review of report.reviews) graded.add(review.conceptId)
  return graded
}

export type ReviewSchedule = { due: string; days: number; interval: number }
export type ReviewStep = { dueDay: number; interval: number }

const intervals = [3, 7, 14, 30]
const dayMs = 86_400_000

// Use local calendar dates on a uniform scale, even across daylight saving changes.
function calendarDay(time: number, offsetMinutes = new Date(time).getTimezoneOffset()) {
  return Math.floor((time - offsetMinutes * 60_000) / dayMs)
}

export function nextReview(
  previous: ReviewStep | undefined,
  submittedAt: number,
  outcome: 'confident' | 'uncertain' | 'repeat',
  offsetMinutes?: number,
): ReviewStep {
  const submitted = calendarDay(submittedAt, offsetMinutes)
  if (outcome !== 'uncertain' && previous && submitted < previous.dueDay) return previous
  // A repeated answer can schedule practice, but it cannot earn a longer transfer interval.
  const interval =
    outcome === 'uncertain'
      ? 1
      : outcome === 'repeat'
        ? Math.max(3, previous?.interval ?? 0)
        : (intervals.find((n) => n > (previous?.interval ?? 0)) ?? 30)
  return { dueDay: submitted + interval, interval }
}

export function reviewStatus(schedule: ReviewStep | undefined, now: number): ReviewSchedule | null {
  if (!schedule) return null
  const { dueDay, interval } = schedule
  const due = new Date(dueDay * dayMs).toISOString().slice(0, 10)
  return { due, days: dueDay - calendarDay(now), interval }
}
