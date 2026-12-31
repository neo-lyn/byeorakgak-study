import { supportedCount } from './choices.ts'
import { StudyError } from './study-error.ts'
export type Answer = { kind: 'unknown' } | { kind: 'choice'; optionId: string; guessed: boolean }
export type Answers = Record<string, Answer>
export type Option = { id: string; text: string; reason: string }
export interface Question {
  id: string
  origin: 'workbook' | 'generated' | 'adapted' | 'verified_past_exam'
  number: number
  passage?: string
  prompt: string
  conceptId: string
  options: Option[]
  correctId: string
  solution: string
  note?: string
  verification?: {
    keySource: 'provided' | 'inferred' | 'generated'
    reason: string
    citations: (string | string[])[]
  }
}

type Signal =
  | { questionId: string; kind: 'incorrect'; optionId: string }
  | { questionId: string; kind: 'unknown' | 'guessedCorrect' }
export interface Review {
  conceptId: string
  action: 'revise' | 'recheck'
  signals: Signal[]
}
type Status = 'held' | 'unanswered' | 'correct' | 'incorrect' | 'unknown'

export function validateQuestions(questions: readonly Question[], direct = false) {
  const seen = new Set<string>()
  if (!questions.length) throw new StudyError('출제할 문제가 없습니다.')
  for (const q of questions) {
    if (
      !q.id.trim() ||
      seen.has(q.id) ||
      !q.conceptId.trim() ||
      !q.prompt.trim() ||
      !q.solution.trim() ||
      !Number.isSafeInteger(q.number) ||
      q.number < 1 ||
      !['workbook', 'generated', 'adapted', 'verified_past_exam'].includes(q.origin)
    )
      throw new StudyError('문항 번호, 개념, 원문과 해설을 확인해 주세요.')
    seen.add(q.id)
    const ids = new Set(q.options.map((o) => o.id))
    if (
      !supportedCount(q.options.length) ||
      ids.size !== q.options.length ||
      !ids.has(q.correctId) ||
      new Set(q.options.map((o) => o.text.normalize().trim())).size !== q.options.length ||
      q.options.some(
        (o) =>
          !o.id.trim() ||
          !o.text.trim() ||
          (!o.reason.trim() &&
            !(direct && q.verification?.keySource === 'provided' && o.reason === '')),
      )
    )
      throw new StudyError('선지와 정답 근거를 확인해야 합니다.')
  }
}

export function examItems(questions: readonly Question[]) {
  return questions.map(({ id, origin, number, passage, prompt, options }) => ({
    id,
    origin,
    number,
    ...(typeof passage === 'string' && { passage }),
    prompt,
    options: options.map(({ id, text }) => ({ id, text })),
  }))
}

export function validateAnswer(question: Question, answer: Answer) {
  if (answer?.kind === 'unknown' && Object.keys(answer).length === 1) return
  if (
    answer?.kind === 'choice' &&
    Object.keys(answer).length === 3 &&
    typeof answer.guessed === 'boolean' &&
    question.options.some((o) => o.id === answer.optionId)
  )
    return
  throw new StudyError('이 문항의 선지 하나 또는 모르겠음을 선택하세요.')
}

function classify(question: Question, answer: Answer | undefined, held: boolean): Status {
  if (held) return 'held'
  if (!answer) return 'unanswered'
  if (answer.kind === 'unknown') return 'unknown'
  return answer.optionId === question.correctId ? 'correct' : 'incorrect'
}

/** Grade an immutable snapshot. Partial records are readable, but not submittable by learners. */
export function grade(
  questions: readonly Question[],
  answers: Answers,
  held = new Set<string>(),
  direct = false,
) {
  validateQuestions(questions, direct)
  const byId = new Map(questions.map((q) => [q.id, q]))
  for (const id of [...Object.keys(answers), ...held]) {
    const question = byId.get(id)
    if (!question) throw new StudyError('회차에 속하지 않는 문항입니다.')
    if (Object.hasOwn(answers, id)) validateAnswer(question, answers[id]!)
  }

  const counts = { correct: 0, incorrect: 0, unknown: 0, unanswered: 0, held: 0, guessedCorrect: 0 }
  const reviews = new Map<string, Review>()
  const results = questions.map((question) => {
    const { id: questionId, conceptId } = question
    const answer = Object.hasOwn(answers, questionId) ? answers[questionId] : undefined
    const status = classify(question, answer, held.has(questionId))
    counts[status]++
    let signal: Signal | undefined
    if (status === 'unknown') signal = { questionId, kind: 'unknown' }
    if (answer?.kind === 'choice') {
      if (status === 'incorrect')
        signal = { questionId, kind: 'incorrect', optionId: answer.optionId }
      if (status === 'correct' && answer.guessed) {
        counts.guessedCorrect++
        signal = { questionId, kind: 'guessedCorrect' }
      }
    }
    if (signal) {
      const review: Review = reviews.get(conceptId) ?? { conceptId, action: 'recheck', signals: [] }
      if (signal.kind !== 'guessedCorrect') review.action = 'revise'
      review.signals.push(signal)
      reviews.set(conceptId, review)
    }
    return { questionId, status, answer: answer ?? null }
  })
  const denominator = counts.correct + counts.incorrect + counts.unknown
  return {
    progress: { answered: Object.keys(answers).length, total: questions.length },
    score: denominator ? { correct: counts.correct, denominator } : null,
    counts,
    results,
    reviews: [...reviews.values()],
  }
}

export type Report = ReturnType<typeof grade>

export function revealsAnswer(text: string) {
  return (
    hasDirectV1Mark(text) ||
    /\banswer\s*:\s*\(?[A-E1-5]\)?(?=$|[\s.,;:!?()[\]])/iu.test(text.normalize('NFKC'))
  )
}

export function hasDirectV1Mark(text: string) {
  return /(?:정답|(?:^|\s)답|correct\s*answer|answer\s*key)\s*(?:[:=]|[은는]?\s*[A-E1-5](?![a-z0-9]|\s*(?:개|문항|점)))|[([]\s*(?:정답|correct)\s*[\])]|[✅✔✓]/iu.test(
    text.normalize('NFKC'),
  )
}
