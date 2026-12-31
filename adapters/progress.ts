import { caseQuestions } from './review-cases.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Lesson, Section } from '../core/book.ts'
import type { Report, Review } from '../core/assessment.ts'
import { propose } from '../core/revision.ts'
import {
  nextReview,
  reviewedConcepts,
  reviewStatus,
  type ReviewStep,
} from '../core/review-schedule.ts'
import { preview } from './revisions.ts'
import { readSection } from './versions.ts'

export type AttemptKind = 'all' | 'retake' | 'case'
type TroubleItem = { number: number; kind: 'incorrect' | 'unknown' | 'guessed'; chosen?: string }
type Trouble = { attempt: string; round: number; items: TroubleItem[] }
type Proposal = { attempt: string; state: 'ready' | 'preparing' | 'failed' }

export function revisionChange(
  db: DatabaseSync,
  key: { attempt: string; concept: string; base: number },
  section: Section,
  before: string,
  review: Review,
  adaptive: boolean,
  direct: boolean,
  transfer = false,
) {
  const prepared = preview(
    db,
    key,
    before,
    !review.signals.some((s) => s.kind === 'incorrect'),
    adaptive,
  )
  // The reader offers a retry for waiting work. No model is running yet.
  if (direct && prepared?.preparation === 'waiting')
    return { ...prepared, ...propose(section, before, review, transfer) }
  if (prepared) return prepared
  return {
    ...propose(section, before, review, transfer),
    preparation: 'authored' as const,
    anchor: undefined,
    method: undefined,
  }
}

export function readProgress(db: DatabaseSync, lesson: Lesson, now = Date.now()) {
  const questions = new Map(lesson.questions.map((q) => [q.id, q]))
  const sections = new Map(lesson.sections.map((s) => [s.id, s]))
  for (const s of lesson.sections) if (s.followUp) questions.set(s.followUp.id, s.followUp)
  for (const q of caseQuestions(db, lesson)) questions.set(q.id, q)
  const trouble = new Map<string, Trouble>()
  const schedule = new Map<string, ReviewStep>()
  const multiConceptRetakes = new Set<string>()
  const practice = new Map<string, { attempt: string }>()
  const proposals = new Map<string, Proposal>()
  let score: Report['score'] = null
  let latest: string | null = null
  let round = 0
  // Read-only backups can predate the submission offset migration.
  const columns = new Set(
    db
      .prepare('PRAGMA table_info(attempts)')
      .all()
      .map((c) => c.name),
  )
  const attempts = db
    .prepare(
      `SELECT id,state,report,submitted_at,
              ${columns.has('submitted_offset') ? 'submitted_offset' : 'NULL'} AS submitted_offset,
              ${columns.has('review_mode') ? 'review_mode' : 'NULL'} AS review_mode
       FROM attempts WHERE lesson=? AND state IN ('submitted','ended') ORDER BY rowid`,
    )
    .all(lesson.id)
  for (const row of attempts) {
    round++
    if (row.state !== 'submitted' || !row.report) continue
    const report: Report = JSON.parse(String(row.report))
    latest = String(row.id)
    score = report.score
    if (report.reviews.length > 1) multiConceptRetakes.add(latest)
    const graded = reviewedConcepts(report, questions)
    for (const concept of graded) trouble.delete(concept)
    for (const review of report.reviews) {
      const items = review.signals.map((signal): TroubleItem => {
        const question = questions.get(signal.questionId)!
        const number = question.number
        if (signal.kind === 'unknown') return { number, kind: 'unknown' }
        const optionId = signal.kind === 'incorrect' ? signal.optionId : question.correctId
        const chosen = question.options.find((o) => o.id === optionId)!.text
        return { number, kind: signal.kind === 'incorrect' ? 'incorrect' : 'guessed', chosen }
      })
      trouble.set(review.conceptId, { attempt: latest, round, items })
      practice.set(review.conceptId, { attempt: latest })
    }
    if (typeof row.submitted_at === 'number') {
      const offset = typeof row.submitted_offset === 'number' ? row.submitted_offset : undefined
      for (const concept of graded) {
        const outcome = trouble.has(concept)
          ? 'uncertain'
          : row.review_mode === 'repeat'
            ? 'repeat'
            : 'confident'
        schedule.set(concept, nextReview(schedule.get(concept), row.submitted_at, outcome, offset))
      }
    }
  }
  let pending = 0
  let pendingAttempt: string | null = null
  const reviews = db
    .prepare(
      `SELECT r.attempt,r.concept,r.base,r.signal FROM reviews r
       JOIN attempts a ON a.id=r.attempt
       JOIN sections s ON s.lesson=a.lesson AND s.concept=r.concept AND s.current=r.base
       WHERE a.lesson=? AND a.state='submitted' AND r.state='pending' ORDER BY a.rowid DESC`,
    )
    .all(lesson.id)
  const direct = lesson.evidence?.model === 'direct'
  for (const row of reviews) {
    const concept = String(row.concept)
    const attempt = String(row.attempt)
    // 지난 제안은 풀이 기록에 남기고 서재와 교재에는 개념별 마지막 진단만 표시한다.
    if (trouble.get(concept)?.attempt !== attempt) continue
    const review: Review & { adaptive?: boolean; transfer?: boolean } = JSON.parse(
      String(row.signal),
    )
    if (review.action !== 'revise') continue
    const base = Number(row.base)
    const section = sections.get(concept)!
    const current = readSection(db, lesson.id, section, base)
    if (current.needsReview) continue
    const change = revisionChange(
      db,
      { attempt, concept, base },
      section,
      current.explanation,
      review,
      review.adaptive === true,
      direct,
      review.transfer,
    )
    if (change.preparation === 'waiting') continue
    let state: Proposal['state']
    if (change.action === 'revise') {
      state = 'ready'
      pendingAttempt ??= attempt
      pending++
    } else if (change.preparation === 'running') state = 'preparing'
    else if (change.preparation === 'failed' || change.preparation === 'damaged') state = 'failed'
    else continue
    proposals.set(concept, { attempt, state })
  }
  return {
    trouble,
    reviewFor: (concept: string) => reviewStatus(schedule.get(concept), now),
    practice,
    proposals,
    latest,
    score,
    pending,
    pendingAttempt,
    multiConceptRetakes,
  }
}
