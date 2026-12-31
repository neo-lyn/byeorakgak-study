import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Lesson } from '../core/book.ts'
import { StudyError } from '../core/study-error.ts'

export function readLesson(db: DatabaseSync, id: string): Lesson {
  const row = db.prepare('SELECT body,checksum FROM lessons WHERE id=?').get(id)
  if (!row) throw new StudyError('단원을 찾지 못했습니다.')
  const body = String(row.body)
  if (createHash('sha256').update(body).digest('hex') !== row.checksum)
    throw new StudyError('원본 교재 검증에 실패했습니다.')
  const lesson: Lesson = JSON.parse(body)
  if (lesson.id !== id) throw new StudyError('단원 검증에 실패했습니다.')
  return lesson
}
