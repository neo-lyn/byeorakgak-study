import { cloudModelName } from './ollama-cloud.ts'
import { StudyError } from '../core/study-error.ts'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Section } from '../core/book.ts'

export const versionSchema = `
  CREATE TABLE IF NOT EXISTS versions(
    lesson TEXT NOT NULL, concept TEXT NOT NULL, version INTEGER NOT NULL,
    explanation TEXT NOT NULL, fingerprint TEXT NOT NULL,
    source_attempt TEXT REFERENCES attempts, restored_from INTEGER,
    PRIMARY KEY(lesson,concept,version),
    FOREIGN KEY(lesson,concept) REFERENCES sections,
    UNIQUE(source_attempt,concept),
    CHECK ((source_attempt IS NULL) != (restored_from IS NULL))
  ) STRICT;
`

type Origin = { attempt: string } | { restoredFrom: number }

function digest(
  lesson: string,
  section: Section,
  version: number,
  explanation: string,
  origin: Origin,
) {
  const { id, title, source, rule } = section
  return createHash('sha256')
    .update(JSON.stringify({ lesson, id, title, source, rule, version, explanation, origin }))
    .digest('hex')
}

export function currentVersion(db: DatabaseSync, lesson: string, concept: string) {
  const head = db
    .prepare('SELECT current FROM sections WHERE lesson=? AND concept=?')
    .get(lesson, concept)
  if (!head) throw new StudyError('개념을 찾지 못했습니다.')
  return Number(head.current)
}

export function readSection(db: DatabaseSync, lesson: string, section: Section, version: number) {
  const { id, title, source, rule } = section
  const original = {
    id,
    title,
    source,
    rule,
    version,
    explanation: section.explanation,
    needsReview: false,
  }
  const failure = new StudyError('저장한 교재의 검증에 실패했습니다.')
  if (!Number.isSafeInteger(version) || version < 1) throw failure
  const select =
    db.prepare(`SELECT v.explanation,v.fingerprint,v.source_attempt,v.restored_from,a.state,
      CASE WHEN r.body IS NULL THEN 0 WHEN NOT json_valid(r.body) THEN 1
        ELSE coalesce(json_extract(r.body,'$.method'),'model')<>'example' END AS model,
      CASE WHEN json_valid(r.body) THEN json_extract(r.body,'$.model') END AS author
    FROM versions v LEFT JOIN attempts a ON v.source_attempt=a.id AND a.lesson=v.lesson
    LEFT JOIN revisions r ON r.attempt=v.source_attempt AND r.concept=v.concept
    WHERE v.lesson=? AND v.concept=? AND v.version=?`)
  let cursor = version
  let restoredFrom: number | null = null
  let restoredText: string | undefined
  let visible: string | undefined
  let needsReview = false
  let localWritten = false
  let cloudWritten = false
  // Restores must point backwards and retain the exact text of their ancestor.
  while (cursor > 1) {
    const row = select.get(lesson, id, cursor)
    if (!row) throw failure
    const explanation = String(row.explanation)
    visible ??= explanation
    const origin: Origin =
      row.source_attempt === null
        ? { restoredFrom: Number(row.restored_from) }
        : { attempt: String(row.source_attempt) }
    if (
      digest(lesson, section, cursor, explanation, origin) !== row.fingerprint ||
      (restoredText !== undefined && restoredText !== explanation)
    )
      throw failure
    if ('attempt' in origin) {
      if (row.state !== 'submitted' && row.state !== 'invalidated') throw failure
      needsReview ||= row.state === 'invalidated'
      // Each explanation is added to the previous one, so earlier AI text is still in it.
      localWritten ||= !!row.model && row.author !== cloudModelName
      cloudWritten ||= !!row.model && row.author === cloudModelName
      restoredText = undefined
      cursor--
      continue
    }
    if (origin.restoredFrom < 1 || origin.restoredFrom >= cursor) throw failure
    if (cursor === version) restoredFrom = origin.restoredFrom
    restoredText = explanation
    cursor = origin.restoredFrom
  }
  if (restoredText !== undefined && restoredText !== section.explanation) throw failure
  return {
    ...original,
    restoredFrom,
    explanation: visible ?? original.explanation,
    needsReview,
    modelWritten: localWritten || cloudWritten,
    localWritten,
    ...(cloudWritten ? { cloudWritten: true } : {}),
  }
}

/** Called inside the caller's transaction. Verify the candidate before publishing the head. */
export function writeVersion(
  db: DatabaseSync,
  lesson: string,
  section: Section,
  expected: number,
  explanation: string,
  origin: Origin,
) {
  const version = expected + 1
  const fingerprint = digest(lesson, section, version, explanation, origin)
  db.prepare(
    `INSERT INTO versions(lesson,concept,version,explanation,fingerprint,source_attempt,restored_from)
    VALUES(?,?,?,?,?,?,?)`,
  ).run(
    lesson,
    section.id,
    version,
    explanation,
    fingerprint,
    'attempt' in origin ? origin.attempt : null,
    'restoredFrom' in origin ? origin.restoredFrom : null,
  )
  const check = readSection(db, lesson, section, version)
  if (check.explanation !== explanation) throw new StudyError('교재 본문 검증에 실패했습니다.')
  const updated = db
    .prepare('UPDATE sections SET current=? WHERE lesson=? AND concept=? AND current=?')
    .run(version, lesson, section.id, expected)
  if (updated.changes !== 1 || currentVersion(db, lesson, section.id) !== version)
    throw new StudyError('최신 교재를 확인하세요.')
  return version
}
