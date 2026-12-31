import {
  chmodSync,
  renameSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { grade, type Question } from '../core/assessment.ts'
import type { Lesson } from '../core/book.ts'
import { StudyError } from '../core/study-error.ts'
import { caseQuestions } from './review-cases.ts'
import { readLesson } from './stored-lesson.ts'
import { currentVersion, readSection } from './versions.ts'
import { readProgress } from './progress.ts'

const invalid = () =>
  new StudyError('검증을 통과하지 못한 백업이에요. 다른 백업 파일을 선택해 주세요.')

function verifyAttempts(db: DatabaseSync, lesson: Lesson) {
  const questions = new Map(lesson.questions.map((question) => [question.id, question]))
  for (const section of lesson.sections) {
    const next = section.followUp
    if (next) questions.set(next.id, next)
  }
  for (const q of caseQuestions(db, lesson)) questions.set(q.id, q)
  const attempts = db.prepare(
    'SELECT id,state,revision,cursor,items,answers,seen,report FROM attempts WHERE lesson=?',
  )
  let total = 0
  let drafts = 0
  // 한 회차씩 원본 문항과 대조하고 기존 채점 규칙으로 답안과 결과를 함께 검증한다.
  for (const row of attempts.iterate(lesson.id)) {
    const items: Question[] = JSON.parse(String(row.items))
    const answers = JSON.parse(String(row.answers))
    const seen = JSON.parse(String(row.seen))
    if (
      typeof row.id !== 'string' ||
      !row.id.trim() ||
      !Array.isArray(items) ||
      !items.length ||
      !Number.isSafeInteger(row.revision) ||
      Number(row.revision) < 0 ||
      !Number.isSafeInteger(row.cursor) ||
      Number(row.cursor) < 0 ||
      Number(row.cursor) >= items.length ||
      !answers ||
      typeof answers !== 'object' ||
      Array.isArray(answers) ||
      !Array.isArray(seen) ||
      new Set(seen).size !== seen.length
    )
      throw invalid()
    const ids = new Set<string>()
    for (const question of items) {
      if (!question || !isDeepStrictEqual(questions.get(question.id), question)) throw invalid()
      ids.add(question.id)
    }
    if (seen.some((id) => !ids.has(id))) throw invalid()
    const expected = grade(items, answers, undefined, lesson.evidence?.model === 'direct')
    if (row.state === 'submitted' || row.state === 'invalidated') {
      if (!isDeepStrictEqual(expected, JSON.parse(String(row.report)))) throw invalid()
    } else if (row.report !== null || (row.state !== 'draft' && row.state !== 'ended'))
      throw invalid()
    total++
    if (row.state === 'draft') drafts++
  }
  return { total, drafts }
}

function verify(db: DatabaseSync) {
  db.exec('PRAGMA trusted_schema = OFF; BEGIN')
  try {
    if (
      db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw invalid()
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((row) => row.name),
    )
    for (const name of [
      'lessons',
      'sections',
      'attempts',
      'reviews',
      'reading_place',
      'exposure',
      'versions',
      'revisions',
      'imports',
      'import_parts',
    ]) {
      if (!tables.has(name)) throw invalid()
    }
    const lessons = db.prepare('SELECT id FROM lessons').all()
    let attempts = 0
    let drafts = 0
    for (const row of lessons) {
      const lesson = readLesson(db, String(row.id))
      for (const section of lesson.sections)
        readSection(db, lesson.id, section, currentVersion(db, lesson.id, section.id))
      const counts = verifyAttempts(db, lesson)
      attempts += counts.total
      drafts += counts.drafts
      readProgress(db, lesson)
    }
    return { lessons: lessons.length, attempts, drafts }
  } finally {
    db.exec('ROLLBACK')
  }
}

export function previewBackup(path: string) {
  if (!lstatSync(path).isFile()) throw invalid()
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return verify(db)
  } finally {
    db.close()
  }
}

// 앱이 방금 전용으로 만든 빈 폴더 안에서만 검증한 파일에 최종 이름을 붙인다.
async function publish(source: DatabaseSync, directory: string) {
  const file = join(directory, '.snapshot.tmp')
  const target = join(directory, 'study.sqlite')
  try {
    await backup(source, file)
    chmodSync(file, 0o600)
    // 원본이 WAL을 쓰더라도 백업은 부속 파일이 없는 단일 DB로 보관한다.
    const copy = new DatabaseSync(file)
    try {
      if (copy.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode !== 'delete')
        throw invalid()
    } finally {
      copy.close()
    }
    const counts = previewBackup(file)
    if (lstatSync(target, { throwIfNoEntry: false })) throw invalid()
    renameSync(file, target)
    return counts
  } catch (error) {
    if (lstatSync(file, { throwIfNoEntry: false })) unlinkSync(file)
    rmdirSync(directory)
    throw error
  }
}

export async function snapshot(db: DatabaseSync) {
  const location = db.location()
  if (!location) throw new StudyError('파일에 저장된 서재만 백업할 수 있어요.')
  try {
    const folder = join(dirname(location), 'backups')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    if (!lstatSync(folder).isDirectory()) throw invalid()
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
    const directory = mkdtempSync(join(folder, 'study-' + stamp + '-'))
    await publish(db, directory)
    return { filename: basename(directory) + '/study.sqlite' }
  } catch {
    throw new StudyError('백업을 확인하지 못했어요. 저장 공간과 폴더 권한을 확인해 주세요.')
  }
}

export async function restoreBackup(source: string, destination: string) {
  if (!lstatSync(source).isFile()) throw invalid()
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    verify(db)
    mkdirSync(destination, { mode: 0o700 })
    return await publish(db, destination)
  } finally {
    db.close()
  }
}
