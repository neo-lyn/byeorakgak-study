import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { validateQuestions, type Question } from '../core/assessment.ts'
import type { Lesson } from '../core/book.ts'
import { promptIdentity, similarStem } from '../core/build.ts'
import { StudyError } from '../core/study-error.ts'
import { authoredCases } from '../examples/review-cases.ts'

export type ReviewMode = 'transfer' | 'repeat'

export const caseSchema = `
CREATE TABLE IF NOT EXISTS review_cases(
 lesson TEXT NOT NULL, concept TEXT NOT NULL, id TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(lesson,id),
 FOREIGN KEY(lesson,concept) REFERENCES sections
) STRICT;`

function fingerprint(lesson: string, body: string) {
  return createHash('sha256')
    .update(JSON.stringify([lesson, body]))
    .digest('hex')
}

// Supplemental cases are pinned when first served. The imported edition and original keys stay immutable.
export function saveCase(db: DatabaseSync, lesson: Lesson, question: Question) {
  validateQuestions([question])
  const body = JSON.stringify(question)
  db.prepare('INSERT INTO review_cases(lesson,concept,id,body,digest) VALUES(?,?,?,?,?)').run(
    lesson.id,
    question.conceptId,
    question.id,
    body,
    fingerprint(lesson.id, body),
  )
  const saved = caseQuestions(db, lesson).find((q) => q.id === question.id)
  if (!saved || JSON.stringify(saved) !== body)
    throw new StudyError('응용 문제 저장을 확인하지 못했어요.')
  return saved
}

export function caseQuestions(db: DatabaseSync, lesson: Lesson): Question[] {
  // Older read-only backup files have neither the new table nor any supplemental cases.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='review_cases'").get())
    return []
  const rows = db
    .prepare('SELECT concept,id,body,digest FROM review_cases WHERE lesson=? ORDER BY rowid')
    .all(lesson.id)
  if (!rows.length) return []
  const reserved = new Set([
    ...lesson.questions.map((q) => q.id),
    ...lesson.sections.map((s) => s.followUp?.id),
  ])
  return rows.map((row) => {
    const invalid = new StudyError('저장한 응용 문제를 검증하지 못했어요.')
    const body = String(row.body)
    if (fingerprint(lesson.id, body) !== row.digest) throw invalid
    const q: Question = JSON.parse(body)
    const section = lesson.sections.find((s) => s.id === row.concept)
    if (
      !section ||
      reserved.has(q.id) ||
      q.id !== row.id ||
      q.conceptId !== section.id ||
      q.origin !== 'generated'
    )
      throw invalid
    validateQuestions([q])
    if (
      q.verification &&
      (q.verification.keySource !== 'generated' ||
        q.verification.citations.length !== q.options.length ||
        q.verification.citations.some(
          (entry) =>
            !(Array.isArray(entry) ? entry : [entry]).every(
              (line) => line.trim() && section.source.quote.includes(line),
            ),
        ))
    )
      throw invalid
    return q
  })
}

// An ended, invalidated or unanswered attempt still revealed the stem. Also exclude solutions
// opened without starting a quiz, including the same stem in another local edition.
export function seenStems(db: DatabaseSync) {
  const rows = db
    .prepare(
      `
 SELECT DISTINCT json_extract(item.value,'$.prompt') AS prompt
 FROM attempts a,json_each(a.items) item
 UNION
 SELECT json_extract(q.value,'$.prompt') FROM lessons l,json_each(l.body,'$.questions') q
 JOIN exposure e ON e.lesson=l.id AND e.question=json_extract(q.value,'$.id')`,
    )
    .all()
  return new Set(rows.map((r) => promptIdentity(String(r.prompt))))
}

export function unseenCase(
  lesson: Lesson,
  concept: string,
  seen: ReadonlySet<string>,
  supplement = false,
) {
  const section = lesson.sections.find((s) => s.id === concept)
  if (!section) return
  const original = section.followUp
  const fresh = (q: Question) => !seen.has(promptIdentity(q.prompt))
  if (
    original &&
    fresh(original) &&
    (!supplement ||
      !lesson.questions.some(
        (q) => q.conceptId === concept && similarStem(q.prompt, original.prompt),
      ))
  )
    return original
  if (supplement) return authoredCases(lesson, concept).find(fresh)
  return undefined
}
