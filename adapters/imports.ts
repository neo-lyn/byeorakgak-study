import { cloudModelName } from './ollama-cloud.ts'
import { sectionLabel, sectionsOf, type Part } from '../core/outline.ts'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { chapterId } from '../core/chapter.ts'
import type { StudyInput } from '../core/build.ts'
import type { Lesson } from '../core/book.ts'
import { StudyError } from '../core/study-error.ts'

type State = 'running' | 'held' | 'failed' | 'interrupted' | 'cancelled' | 'ready'
export interface ImportJob {
  id: string
  course: string
  chapter: string
  state: State
  attempt: number
  message: string
  lesson: string | null
  saved: number
  provider: 'local' | 'chatgpt' | 'ollama'
}
const headers =
  'id,course,chapter,state,attempt,message,lesson,coalesce(remote_provider,provider) AS provider,(SELECT count(*) FROM import_parts WHERE job=imports.id) AS saved'
const lost = () => new StudyError('작업 상태가 바뀌었어요. 목록을 다시 확인하세요.')
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const lease = () => Date.now() + 30000

export class ImportJournal {
  #db: DatabaseSync
  #install: (lesson: Lesson) => void
  #guard: (input: StudyInput) => void
  constructor(
    db: DatabaseSync,
    install: (lesson: Lesson) => void,
    guard: (input: StudyInput) => void,
  ) {
    this.#guard = guard
    this.#db = db
    this.#install = install
    db.exec(`
 CREATE TABLE IF NOT EXISTS imports(
 id TEXT PRIMARY KEY, course TEXT NOT NULL, chapter TEXT NOT NULL, body TEXT NOT NULL, checksum TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('running','held','failed','interrupted','cancelled','ready')),
 attempt INTEGER NOT NULL DEFAULT 1, lease INTEGER NOT NULL,
 message TEXT NOT NULL DEFAULT '', lesson TEXT REFERENCES lessons,
 CHECK((state='ready')=(lesson IS NOT NULL))
 ) STRICT;
 CREATE TABLE IF NOT EXISTS import_parts(
 job TEXT NOT NULL REFERENCES imports, ordinal INTEGER NOT NULL, unit TEXT NOT NULL,
 body TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(job,ordinal)
 ) STRICT;
 CREATE INDEX IF NOT EXISTS reusable_unit ON import_parts(unit);
 CREATE UNIQUE INDEX IF NOT EXISTS one_import ON imports(state) WHERE state='running';`)
    const columns = db
      .prepare('PRAGMA table_info(imports)')
      .all()
      .map((col) => col.name)
    if (!columns.includes('provider'))
      db.exec(
        "ALTER TABLE imports ADD COLUMN provider TEXT NOT NULL DEFAULT 'local' CHECK(provider IN ('local','chatgpt'))",
      )
    // 기존 provider 열의 CHECK 제약을 유지하면서 새 제공자를 기록한다.
    if (!columns.includes('remote_provider'))
      db.exec("ALTER TABLE imports ADD COLUMN remote_provider TEXT CHECK(remote_provider='ollama')")
  }
  #expire() {
    this.#db
      .prepare(
        "UPDATE imports SET state='interrupted', message='연결이 끊겨 생성이 멈췄어요. 원문은 저장돼 있어요.' WHERE state='running' AND lease<=?",
      )
      .run(Date.now())
  }
  list() {
    this.#expire()
    return this.#db
      .prepare('SELECT ' + headers + ' FROM imports ORDER BY rowid DESC')
      .all() as unknown as ImportJob[]
  }
  get(id: string) {
    this.#expire()
    const row = this.#db.prepare('SELECT ' + headers + ' FROM imports WHERE id=?').get(id)
    if (!row) throw lost()
    return row as unknown as ImportJob
  }
  remove(id: string, attempt: number) {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const job = this.get(id)
      if (job.attempt !== attempt || job.state === 'running' || job.state === 'ready') throw lost()
      this.#db.prepare('DELETE FROM import_parts WHERE job=?').run(id)
      this.#db.prepare('DELETE FROM imports WHERE id=?').run(id)
      if (this.#db.prepare('SELECT 1 FROM imports WHERE id=?').get(id)) throw lost()
      this.#db.exec('COMMIT')
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }
  original(id: string): StudyInput {
    const row = this.#db
      .prepare("SELECT body,checksum FROM imports WHERE id=? AND state<>'ready'")
      .get(id)
    if (!row)
      throw new StudyError(
        '완료한 교재는 서재에서 열어 주세요. 풀이 중에는 원문을 다시 가져올 수 없어요.',
      )
    if (typeof row.body !== 'string' || hash(row.body) !== row.checksum)
      throw new StudyError('저장한 원문이 달라졌어요. 파일을 다시 확인하세요.')
    const input = JSON.parse(row.body)
    this.#guard(input)
    return input
  }
  begin(input: StudyInput, model: string) {
    const { course, chapter } = input
    this.#guard(input)
    const id = chapterId(input, model)
    const body = JSON.stringify(input)
    this.#expire()
    const inserted = this.#db
      .prepare(
        "INSERT OR IGNORE INTO imports(id,course,chapter,body,checksum,state,lease,message,provider,remote_provider) VALUES(?,?,?,?,?,'running',?,'원문을 확인하고 있어요.',?,?)",
      )
      .run(
        id,
        course,
        chapter,
        body,
        hash(body),
        lease(),
        model.startsWith('chatgpt-') ? 'chatgpt' : 'local',
        model === cloudModelName ? 'ollama' : null,
      )
    if (!inserted.changes && !this.#db.prepare('SELECT 1 FROM imports WHERE id=?').get(id))
      throw new StudyError('다른 교재를 만들고 있어요. 완료 후 다시 시도하세요.')
    return { job: this.get(id), created: !!inserted.changes }
  }
  retry(id: string, attempt: number) {
    this.#expire()
    const res = this.#db
      .prepare(
        "UPDATE OR IGNORE imports SET state='running',attempt=attempt+1,lease=?,message='원문을 다시 확인하고 있어요.' WHERE id=? AND attempt=? AND state NOT IN ('running','ready')",
      )
      .run(lease(), id, attempt)
    if (!res.changes) throw lost()
    return this.get(id)
  }
  renew(job: ImportJob, message: string) {
    const result = this.#db
      .prepare("UPDATE imports SET lease=?,message=? WHERE id=? AND attempt=? AND state='running'")
      .run(lease(), message, job.id, job.attempt)
    if (!result.changes) throw lost()
  }
  stop(
    job: Pick<ImportJob, 'id' | 'attempt'>,
    state: Exclude<State, 'ready' | 'running'>,
    message: string,
  ) {
    const res = this.#db
      .prepare("UPDATE imports SET state=?,message=? WHERE id=? AND attempt=? AND state='running'")
      .run(state, message, job.id, job.attempt)
    if (!res.changes) throw lost()
  }
  #readPart(row: Record<string, unknown>) {
    if (
      typeof row.body !== 'string' ||
      hash(JSON.stringify([row.job, row.ordinal, row.unit, row.body])) !== row.digest
    )
      throw new StudyError('저장한 절 검증에 실패했어요. 원문을 확인하세요.')
    const lesson: Lesson = JSON.parse(row.body)
    if (lesson.id !== row.unit) throw new StudyError('저장한 절 검증에 실패했어요.')
    return lesson
  }
  preview(id: string) {
    const input = this.original(id)
    const rows = this.#db.prepare('SELECT * FROM import_parts WHERE job=? ORDER BY ordinal').all(id)
    const pieces = new Map(rows.map((row) => [Number(row.ordinal), this.#readPart(row)]))
    return sectionsOf(input.source).map(({ ordinal, location, title, issue, text }) => {
      const unit = pieces.get(ordinal)
      if (!unit)
        return {
          ordinal,
          location,
          title: sectionLabel(title, text),
          issue,
          explanation: undefined,
        }
      const section = unit.sections[0]!
      if (section.source.quote !== text.replace(/\f\s*$/, ''))
        throw new StudyError('절과 원문을 검증하지 못했어요.')
      return {
        ordinal,
        location,
        title: sectionLabel(section.title, text),
        explanation: section.explanation,
        issue: undefined,
      }
    })
  }
  cached(unit: string, job: string, ordinal: number) {
    const row = this.#db
      .prepare(
        'SELECT * FROM import_parts WHERE unit=? ORDER BY (job=? AND ordinal=?) DESC, (ordinal=?) DESC, rowid DESC LIMIT 1',
      )
      .get(unit, job, ordinal, ordinal)
    return row ? this.#readPart(row) : undefined
  }
  savePart(job: ImportJob, part: Part, lesson: Lesson) {
    const body = JSON.stringify(lesson)
    const digest = hash(JSON.stringify([job.id, part.ordinal, lesson.id, body]))
    const saved = this.#db
      .prepare(
        `INSERT INTO import_parts(job,ordinal,unit,body,digest)
      SELECT id,?,?,?,? FROM imports WHERE id=? AND attempt=? AND state='running' AND lease>?
      ON CONFLICT(job,ordinal) DO UPDATE SET digest=excluded.digest WHERE import_parts.digest=excluded.digest`,
      )
      .run(part.ordinal, lesson.id, body, digest, job.id, job.attempt, Date.now())
    if (!saved.changes) throw lost()
  }
  complete(job: ImportJob, lesson: Lesson) {
    if (job.id !== lesson.id) throw lost()
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      this.#install(lesson)
      const result = this.#db
        .prepare(
          "UPDATE imports SET state='ready',lesson=?,message='교재와 해설을 저장했어요.' WHERE id=? AND attempt=? AND state='running'",
        )
        .run(lesson.id, job.id, job.attempt)
      if (!result.changes) throw lost()
      this.#db.exec('COMMIT')
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }
}
