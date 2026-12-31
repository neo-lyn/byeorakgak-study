import {
  caseSchema,
  caseQuestions,
  saveCase,
  unseenCase,
  seenStems,
  type ReviewMode,
} from './review-cases.ts'
import { generateCase, promptIdentity } from '../core/build.ts'
import { cloudModelName } from './ollama-cloud.ts'
import { revisionAuthors } from '../core/authorship.ts'
import { readLesson } from './stored-lesson.ts'
import { snapshot } from './backup.ts'
import { sectionLabel, sectionsOf } from '../core/outline.ts'
import { revisionSchema, prepare, type PreparationOptions } from './revisions.ts'
import { readProgress, revisionChange, type AttemptKind } from './progress.ts'
import type { StudyModel } from '../core/model.ts'
import { ImportJournal } from './imports.ts'
import { StudyError } from '../core/study-error.ts'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { matchesEvidence, type Lesson } from '../core/book.ts'
import { auditCoverage, type SourceIndex } from '../core/sources.ts'
import { versionSchema, currentVersion, readSection, writeVersion } from './versions.ts'
import {
  examItems,
  grade,
  validateAnswer,
  validateQuestions,
  type Answer,
  type Answers,
  type Question,
  type Report,
} from '../core/assessment.ts'

function comparable(text: string) {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim()
}
function promptsOf(lesson: Lesson) {
  return [...lesson.questions, ...lesson.sections.flatMap((s) => s.followUp ?? [])]
}
interface Attempt {
  id: string
  lesson: string
  state: 'draft' | 'submitted' | 'ended' | 'invalidated'
  revision: number
  cursor: number
  items: Question[]
  answers: Answers
  previouslySeen: string[]
  reviewMode: ReviewMode | null
  report: Report | null
}

type Edit = { cursor: number } & (
  | { questionId: string; answer: Answer | null }
  | { questionId?: never; answer?: never }
)

const schema = `
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS lessons(id TEXT PRIMARY KEY, body TEXT NOT NULL, checksum TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS sections(
    lesson TEXT NOT NULL REFERENCES lessons, concept TEXT NOT NULL,
    current INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(lesson,concept)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS attempts(
    id TEXT PRIMARY KEY, lesson TEXT NOT NULL REFERENCES lessons,
    state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','ended','invalidated')),
    revision INTEGER NOT NULL DEFAULT 0, cursor INTEGER NOT NULL DEFAULT 0,
    items TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', seen TEXT NOT NULL,
    receipt TEXT, report TEXT, submitted_at INTEGER, invalid_reason TEXT,
    UNIQUE(lesson,receipt)
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS single_draft ON attempts(lesson) WHERE state='draft';
  CREATE TABLE IF NOT EXISTS reading_place(
    lesson TEXT PRIMARY KEY, concept TEXT NOT NULL, at INTEGER NOT NULL,
    FOREIGN KEY(lesson,concept) REFERENCES sections
  ) STRICT;
  CREATE TABLE IF NOT EXISTS exposure(
    lesson TEXT NOT NULL REFERENCES lessons, question TEXT NOT NULL,
    PRIMARY KEY(lesson,question)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS reviews(
    attempt TEXT NOT NULL REFERENCES attempts, concept TEXT NOT NULL,
    base INTEGER NOT NULL, signal TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    PRIMARY KEY(attempt,concept)
  ) STRICT;
`

function publicDraft(record: Attempt) {
  const { id, lesson, revision, cursor, answers, previouslySeen } = record
  return {
    id,
    lesson,
    revision,
    cursor,
    answers,
    previouslySeen,
    ...(record.reviewMode && { reviewMode: record.reviewMode }),
    items: examItems(record.items),
  }
}

export class StudyStore {
  #db: DatabaseSync
  #generating = new Set<string>()
  readonly imports: ImportJournal

  constructor(filename: string) {
    this.#db = new DatabaseSync(filename, { timeout: 3000, enableForeignKeyConstraints: true })
    this.#db.exec(schema + versionSchema + revisionSchema + caseSchema)
    const columns = new Set(
      this.#db
        .prepare('PRAGMA table_info(attempts)')
        .all()
        .map((c) => c.name),
    )
    if (!columns.has('kind'))
      this.#db.exec(
        "ALTER TABLE attempts ADD COLUMN kind TEXT CHECK(kind IN ('all','case','retake'))",
      )
    if (!columns.has('answered_at'))
      this.#db.exec('ALTER TABLE attempts ADD COLUMN answered_at INTEGER')
    if (!columns.has('submitted_offset'))
      this.#db.exec('ALTER TABLE attempts ADD COLUMN submitted_offset INTEGER')
    if (!columns.has('review_mode'))
      this.#db.exec(
        "ALTER TABLE attempts ADD COLUMN review_mode TEXT CHECK(review_mode IN ('transfer','repeat'))",
      )
    this.imports = new ImportJournal(
      this.#db,
      (lesson) => this.#install(lesson),
      (input) => {
        if (this.#overlaps(input.source, input.workbook))
          throw new StudyError('이 자료를 사용한 풀이를 먼저 제출하거나 종료해 주세요.')
      },
    )
  }

  backup() {
    return snapshot(this.#db)
  }

  close() {
    if (this.#db.isOpen) this.#db.close()
  }

  #write<T>(change: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const result = change()
      this.#db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw error
    }
  }

  install(lesson: Lesson) {
    this.#write(() => {
      if (lesson.evidence?.model === 'direct' && this.#blocked(lesson))
        throw new StudyError('이 자료를 사용한 풀이를 먼저 제출하거나 종료해 주세요.')
      this.#install(lesson)
    })
  }
  #install(lesson: Lesson) {
    const questions = promptsOf(lesson)
    if (questions.length) validateQuestions(questions, lesson.evidence?.model === 'direct')
    if (!matchesEvidence(lesson)) throw new StudyError('원문과 교재의 연결을 확인해 주세요.')
    const concepts = new Set(lesson.sections.map((section) => section.id))
    if (
      !lesson.id.trim() ||
      !lesson.course.trim() ||
      !lesson.chapter.trim() ||
      !concepts.size ||
      concepts.size !== lesson.sections.length ||
      lesson.questions.some((q) => !concepts.has(q.conceptId))
    )
      throw new StudyError('단원과 개념 연결을 확인하세요.')
    for (const section of lesson.sections) {
      if (
        (section.followUp && section.followUp.conceptId !== section.id) ||
        !section.source.quote.trim() ||
        !section.source.location.trim() ||
        !section.title.trim() ||
        !section.rule.trim() ||
        !section.explanation.trim()
      )
        throw new StudyError('교재 근거와 재확인 문제를 확인하세요.')
    }
    const body = JSON.stringify(lesson)
    const old = this.#db.prepare('SELECT 1 FROM lessons WHERE id=?').get(lesson.id)
    if (old) {
      if (JSON.stringify(this.#lesson(lesson.id)) !== body)
        throw new StudyError('같은 ID에 다른 자료가 있습니다. 새 버전으로 등록하세요.')
      return
    }
    const checksum = createHash('sha256').update(body).digest('hex')
    this.#db
      .prepare('INSERT INTO lessons(id,body,checksum) VALUES(?,?,?)')
      .run(lesson.id, body, checksum)
    const insert = this.#db.prepare('INSERT INTO sections(lesson,concept) VALUES(?,?)')
    for (const concept of concepts) insert.run(lesson.id, concept)
    if (JSON.stringify(this.#lesson(lesson.id)) !== body)
      throw new StudyError('저장한 교재를 확인할 수 없어요.')
  }

  #lesson(id: string): Lesson {
    return readLesson(this.#db, id)
  }

  #attempt(id: string): Attempt {
    const row = this.#db.prepare('SELECT * FROM attempts WHERE id=?').get(id)
    if (!row) throw new StudyError('풀이 기록을 찾지 못했습니다.')
    return {
      id,
      lesson: String(row.lesson),
      state: row.state as Attempt['state'],
      revision: Number(row.revision),
      cursor: Number(row.cursor),
      items: JSON.parse(String(row.items)),
      answers: JSON.parse(String(row.answers)),
      previouslySeen: JSON.parse(String(row.seen)),
      reviewMode: row.review_mode as Attempt['reviewMode'],
      report: JSON.parse(String(row.report)),
    }
  }

  #draftLessons() {
    return this.#db
      .prepare("SELECT lesson FROM attempts WHERE state='draft'")
      .all()
      .map((row) => {
        const lesson = this.#lesson(String(row.lesson))
        return { ...lesson, questions: [...lesson.questions, ...caseQuestions(this.#db, lesson)] }
      })
  }
  #overlaps(
    source: SourceIndex | undefined,
    questions: { prompt: string }[],
    id?: string,
    drafts = this.#draftLessons(),
  ) {
    if (!drafts.length) return false
    const prompts = new Set(questions.map((q) => promptIdentity(q.prompt)))
    // A selected PDF page can belong to different sections in two editions.
    function excerpts(doc: SourceIndex) {
      return [...sectionsOf(doc).map((p) => p.text), ...doc.text.split('\f')]
        .map(comparable)
        .filter(Boolean)
    }
    const fragments = new Set(source && excerpts(source))
    return drafts.some((active) => {
      if (active.id === id) return true
      if (
        source &&
        active.evidence &&
        (comparable(active.evidence.source.text) === comparable(source.text) ||
          excerpts(active.evidence.source).some((part) => fragments.has(part)))
      )
        return true
      return promptsOf(active).some((q) => prompts.has(promptIdentity(q.prompt)))
    })
  }
  #blocked(lesson: Lesson, drafts = this.#draftLessons()) {
    if (!drafts.length) return false
    return this.#overlaps(
      lesson.evidence?.source,
      [...promptsOf(lesson), ...caseQuestions(this.#db, lesson)],
      lesson.id,
      drafts,
    )
  }
  #ensureIdle(id: string) {
    const lesson = this.#lesson(id)
    if (this.#blocked(lesson))
      throw new StudyError('진행 중인 풀이를 먼저 제출하거나 종료해 주세요.')
    return lesson
  }

  #begin(lesson: string, items: Question[], kind: AttemptKind, reviewMode?: ReviewMode) {
    this.#ensureIdle(lesson)
    if (!items.length) throw new StudyError('이 교재에는 풀 문제가 없어요.')
    const id = randomUUID()
    const seen = new Set<string>()
    for (const group of this.#db
      .prepare('SELECT lesson,json_group_array(question) AS items FROM exposure GROUP BY lesson')
      .all()) {
      const ids = new Set<string>(JSON.parse(String(group.items)))
      const original = this.#lesson(String(group.lesson))
      for (const q of [...promptsOf(original), ...caseQuestions(this.#db, original)])
        if (ids.has(q.id)) seen.add(promptIdentity(q.prompt))
    }
    const previouslySeen = items
      .filter((item) => seen.has(promptIdentity(item.prompt)))
      .map((item) => item.id)
    this.#db
      .prepare('INSERT INTO attempts(id,lesson,items,seen,kind,review_mode) VALUES(?,?,?,?,?,?)')
      .run(
        id,
        lesson,
        JSON.stringify(items),
        JSON.stringify(previouslySeen),
        kind,
        reviewMode ?? (previouslySeen.length ? 'repeat' : null),
      )
    return publicDraft(this.#attempt(id))
  }

  start(lesson: string, concept?: string) {
    return this.#write(() => {
      const { questions } = this.#lesson(lesson)
      const items =
        concept === undefined ? questions : questions.filter((q) => q.conceptId === concept)
      return this.#begin(lesson, items, 'all')
    })
  }

  #scheduled(lesson: string, concept: string) {
    const original = this.#ensureIdle(lesson)
    const progress = readProgress(this.#db, original)
    const review = progress.reviewFor(concept)
    if (!review || review.days > 0)
      throw new StudyError('아직 이 절의 복습일이 아니에요. 서재에서 일정을 확인해 주세요.')
    const seen = seenStems(this.#db)
    return {
      original,
      seen,
      next: unseenCase(original, concept, seen, true),
      latest: progress.latest,
    }
  }

  #beginCase(original: Lesson, next: Question, mode?: ReviewMode) {
    const prepared = original.sections.some((s) => s.followUp?.id === next.id)
    const question = prepared ? next : saveCase(this.#db, original, next)
    return this.#begin(original.id, [question], 'case', mode)
  }

  startReview(lesson: string, concept: string, fresh: boolean) {
    return this.#write(() => {
      const { original, next } = this.#scheduled(lesson, concept)
      if (!!next !== fresh)
        throw new StudyError('복습할 문제가 달라졌어요. 서재를 다시 열어 주세요.')
      if (next) return this.#beginCase(original, next, 'transfer')
      return this.#begin(
        lesson,
        original.questions.filter((q) => q.conceptId === concept),
        'all',
        'repeat',
      )
    })
  }

  async generateReview(lesson: string, concept: string, model: StudyModel, signal?: AbortSignal) {
    if (this.#generating.has(lesson))
      throw new StudyError('이 교재의 응용 문제를 이미 준비하고 있어요.')
    const { original, next, latest } = this.#scheduled(lesson, concept)
    if (next)
      throw new StudyError('이 절에는 아직 풀지 않은 응용 문제가 있어요. 서재를 다시 열어 주세요.')
    const prior = caseQuestions(this.#db, original)
    const version = currentVersion(this.#db, lesson, concept)
    this.#generating.add(lesson)
    try {
      const question = await generateCase(original, concept, prior, model, signal)
      signal?.throwIfAborted()
      return this.#write(() => {
        const current = this.#scheduled(lesson, concept)
        if (
          current.latest !== latest ||
          current.next ||
          currentVersion(this.#db, lesson, concept) !== version
        )
          throw new StudyError(
            '준비하는 동안 풀이 기록이나 설명이 달라졌어요. 서재를 다시 열어 주세요.',
          )
        if (current.seen.has(promptIdentity(question.prompt)))
          throw new StudyError('이미 본 문제여서 보류했어요. 기존 문제로 복습할 수 있어요.')
        return this.#beginCase(original, question, 'transfer')
      })
    } finally {
      this.#generating.delete(lesson)
    }
  }

  retake(id: string) {
    return this.#write(() => {
      const { lesson, items } = this.#attempt(id)
      const ids = new Set(
        this.result(id).reviews.flatMap((r) => r.signals.map((s) => s.questionId)),
      )
      if (!ids.size) throw new StudyError('다시 풀 문제가 없어요.')
      return this.#begin(
        lesson,
        items.filter((q) => ids.has(q.id)),
        'retake',
        'repeat',
      )
    })
  }

  #draft(id: string, expected: number) {
    const record = this.#attempt(id)
    if (record.state !== 'draft') throw new StudyError('이미 종료된 풀이입니다.')
    if (record.revision !== expected) throw new StudyError('최신 답안을 다시 불러와 주세요.')
    return record
  }

  resume(id: string) {
    const record = this.#attempt(id)
    if (record.state !== 'draft') throw new StudyError('이미 종료된 풀이입니다.')
    return publicDraft(record)
  }

  save(id: string, expected: number, edit: Edit) {
    return this.#write(() => {
      const { items, answers } = this.#draft(id, expected)
      if (!Number.isInteger(edit.cursor) || edit.cursor < 0 || edit.cursor >= items.length)
        throw new StudyError('문항 위치를 확인하세요.')
      if ('questionId' in edit || 'answer' in edit) {
        const question = items.find((q) => q.id === edit.questionId)
        if (!question || edit.answer === undefined)
          throw new StudyError('응답할 문항을 확인하세요.')
        if (edit.answer === null) delete answers[question.id]
        else {
          validateAnswer(question, edit.answer)
          Object.defineProperty(answers, question.id, {
            value: edit.answer,
            enumerable: true,
            configurable: true,
          })
        }
      }
      this.#db
        .prepare(
          'UPDATE attempts SET answers=?,cursor=?,revision=revision+1,answered_at=coalesce(?,answered_at) WHERE id=?',
        )
        .run(JSON.stringify(answers), edit.cursor, 'questionId' in edit ? Date.now() : null, id)
      return publicDraft(this.#attempt(id))
    })
  }

  #expose(lesson: string, items: Question[]) {
    const insert = this.#db.prepare('INSERT OR IGNORE INTO exposure(lesson,question) VALUES(?,?)')
    for (const item of items) insert.run(lesson, item.id)
    return items
  }

  solutions(lesson: string) {
    return this.#write(() => {
      return this.#expose(lesson, this.#ensureIdle(lesson).questions)
    })
  }

  endForSolutions(id: string, expected: number) {
    return this.#write(() => {
      const record = this.#draft(id, expected)
      this.#db.prepare("UPDATE attempts SET state='ended' WHERE id=?").run(id)
      return this.#expose(record.lesson, record.items)
    })
  }

  submit(id: string, expected: number, receipt: string): Report {
    return this.#write(() => {
      const record = this.#attempt(id)
      if (!receipt.trim()) throw new StudyError('제출 키가 없습니다.')
      if (record.state === 'submitted' && record.report) return this.result(id)
      const { items, answers, cursor, lesson } = this.#draft(id, expected)
      if (items.some((q) => !Object.hasOwn(answers, q.id)))
        throw new StudyError('미응답 문항이 있습니다.')
      if (cursor !== items.length - 1) throw new StudyError('마지막 문항에서 제출해 주세요.')
      const evidence = this.#lesson(lesson).evidence
      const report = grade(items, answers, undefined, evidence?.model === 'direct')
      const revealed = new Set(
        report.results.filter((row) => row.status === 'correct').map((row) => row.questionId),
      )
      this.#expose(
        lesson,
        items.filter((q) => revealed.has(q.id)),
      )
      const submitted = new Date()
      this.#db
        .prepare(
          `UPDATE attempts SET state='submitted', receipt=?, report=?,
           submitted_at=?, submitted_offset=? WHERE id=?`,
        )
        .run(
          receipt,
          JSON.stringify(report),
          submitted.getTime(),
          submitted.getTimezoneOffset(),
          id,
        )
      const enqueue = this.#db.prepare(`INSERT INTO reviews(attempt,concept,base,signal)
        VALUES(?,?,(SELECT current FROM sections WHERE lesson=? AND concept=?),?)`)
      const imported = !!evidence
      for (const review of report.reviews) {
        enqueue.run(
          id,
          review.conceptId,
          lesson,
          review.conceptId,
          JSON.stringify({
            ...review,
            adaptive: imported && review.action === 'revise',
            ...(record.reviewMode === 'transfer' && { transfer: true }),
          }),
        )
        if (imported && review.action === 'revise')
          this.#db
            .prepare('INSERT INTO revisions(attempt,concept) VALUES(?,?)')
            .run(id, review.conceptId)
      }
      return this.result(id)
    })
  }

  result(id: string): Report {
    const { state, report, lesson } = this.#attempt(id)
    if (state !== 'submitted' || !report) throw new StudyError('유효한 채점 결과가 없습니다.')
    this.#ensureIdle(lesson)
    return report
  }

  coverage(lesson: string) {
    const { evidence } = this.#ensureIdle(lesson)
    if (!evidence) return null
    return auditCoverage(evidence.source, this.book(lesson), evidence.links)
  }

  book(lesson: string) {
    const original = this.#ensureIdle(lesson)
    const progress = readProgress(this.#db, original)
    let seen: ReadonlySet<string> | undefined
    return original.sections.map((section) => {
      const current = readSection(
        this.#db,
        lesson,
        section,
        currentVersion(this.#db, lesson, section.id),
      )
      let restoreTarget = current.needsReview ? 1 : current.version - 1
      // Only a restore can skip the previous version during the current section's validation.
      if (current.restoredFrom !== null && current.restoredFrom < restoreTarget) {
        try {
          if (readSection(this.#db, lesson, section, restoreTarget).needsReview) restoreTarget = 1
        } catch (error) {
          if (!(error instanceof StudyError)) throw error
          restoreTarget = 1
        }
      }
      const practice = progress.practice.get(section.id)
      const trouble = progress.trouble.get(section.id) ?? null
      return {
        ...current,
        title: sectionLabel(current.title, current.source.quote),
        questionCount: original.questions.filter((q) => q.conceptId === section.id).length,
        restoreTarget,
        restoredExplanation: current.version === 2 ? section.explanation : null,
        trouble,
        review: progress.reviewFor(section.id),
        retakeIncludesOthers: trouble !== null && progress.multiConceptRetakes.has(trouble.attempt),
        proposal: progress.proposals.get(section.id) ?? null,
        practice:
          practice &&
          unseenCase(
            original,
            section.id,
            (seen ??= seenStems(this.#db)),
            this.#attempt(practice.attempt).reviewMode === 'transfer',
          )
            ? practice
            : null,
      }
    })
  }

  #section(lesson: string, concept: string) {
    const section = this.#lesson(lesson).sections.find((s) => s.id === concept)
    if (!section) throw new StudyError('개념을 찾지 못했습니다.')
    return section
  }

  async prepareRevisions(id: string, model?: StudyModel, options: PreparationOptions = {}) {
    const { lesson, items, reviewMode } = this.#attempt(id)
    const report = this.result(id)
    const original = this.#lesson(lesson)
    // 바로 만든 교재에는 학습자가 직접 요청할 때만 AI가 글을 쓴다.
    if (original.evidence?.model === 'direct' && !(model && options.retry)) return
    for (const review of report.reviews) {
      const concept = review.conceptId
      if (options.concept && concept !== options.concept) continue
      const entry = this.#db
        .prepare("SELECT base FROM reviews WHERE attempt=? AND concept=? AND state='pending'")
        .get(id, concept)
      if (!entry || review.action !== 'revise') continue
      const section = original.sections.find((s) => s.id === concept)!
      const base = Number(entry.base)
      if (currentVersion(this.#db, lesson, concept) !== base) continue
      const current = readSection(this.#db, lesson, section, base)
      if (current.needsReview) continue
      await prepare(
        this.#db,
        { attempt: id, concept, base },
        {
          title: section.title,
          source: section.source.quote,
          before: current.explanation,
          transfer: reviewMode === 'transfer',
          questions: items,
          reserved: [...promptsOf(original), ...caseQuestions(this.#db, original)]
            .flatMap((q) => [q.prompt, ...q.options.map((o) => o.text)])
            .join(' '),
          review,
        },
        model,
        options,
      )
    }
  }
  proposals(id: string) {
    const { lesson, reviewMode } = this.#attempt(id)
    const report = this.result(id)
    const original = this.#lesson(lesson)
    return report.reviews.map((review) => {
      const { conceptId } = review
      const section = original.sections.find((s) => s.id === conceptId)!
      const entry = this.#db
        .prepare('SELECT base,state,signal FROM reviews WHERE attempt=? AND concept=?')
        .get(id, conceptId)
      if (!entry) throw new StudyError('교재 검토 기록이 없습니다.')
      const base = Number(entry.base)
      const { explanation: before, needsReview } = readSection(this.#db, lesson, section, base)
      const conflict =
        entry.state === 'pending' &&
        (needsReview || base !== currentVersion(this.#db, lesson, conceptId))
      const change = {
        conceptId,
        base,
        state: conflict ? 'conflict' : String(entry.state),
        ...revisionChange(
          this.#db,
          { attempt: id, concept: conceptId, base },
          section,
          before,
          review,
          JSON.parse(String(entry.signal)).adaptive === true,
          original.evidence?.model === 'direct',
          reviewMode === 'transfer',
        ),
      }
      return {
        ...change,
        previewId: createHash('sha256')
          .update(JSON.stringify([id, conceptId, base, before, change.after, change.anchor]))
          .digest('hex'),
      }
    })
  }

  apply(id: string, concept: string, expected: number, previewId?: string) {
    const { lesson } = this.#attempt(id)
    const section = this.#section(lesson, concept)
    const version = this.#write(() => {
      const patch = this.proposals(id).find((p) => p.conceptId === concept)
      if (
        patch?.preparation === 'damaged' ||
        (previewId !== undefined && patch?.previewId !== previewId)
      )
        throw new StudyError('변경안 검증에 실패했어요. 다시 비교해 주세요.')
      if (!patch || patch.action !== 'revise' || !patch.after)
        throw new StudyError('적용할 변경이 없습니다.')
      if (patch.base !== expected || patch.state === 'conflict')
        throw new StudyError('최신 교재로 다시 비교해 주세요.')
      if (patch.state === 'applied') {
        if (currentVersion(this.#db, lesson, concept) !== patch.base + 1)
          throw new StudyError('최신 교재로 다시 비교해 주세요.')
        return patch.base + 1
      }
      if (patch.state !== 'pending') throw new StudyError('적용할 수 없는 진단입니다.')
      const next = writeVersion(this.#db, lesson, section, expected, patch.after, { attempt: id })
      this.#db
        .prepare("UPDATE reviews SET state='applied' WHERE attempt=? AND concept=?")
        .run(id, concept)
      return next
    })
    readSection(this.#db, lesson, section, version)
    return version
  }

  invalidate(id: string, reason: string) {
    this.#write(() => {
      if (!reason.trim()) throw new StudyError('무효 사유를 알려 주세요.')
      const record = this.#attempt(id)
      if (record.state === 'invalidated') return
      if (record.state !== 'submitted') throw new StudyError('제출된 풀이만 무효화할 수 있습니다.')
      this.#db
        .prepare("UPDATE attempts SET state='invalidated',invalid_reason=? WHERE id=?")
        .run(reason, id)
      this.#db
        .prepare("UPDATE reviews SET state='cancelled' WHERE attempt=? AND state='pending'")
        .run(id)
    })
  }

  previewRestore(lesson: string, concept: string, expected: number, target: number) {
    const section = this.#ensureIdle(lesson).sections.find((s) => s.id === concept)
    if (!section) throw new StudyError('개념을 찾지 못했습니다.')
    if (currentVersion(this.#db, lesson, concept) !== expected || target >= expected || target < 1)
      throw new StudyError('최신 교재와 이전 버전을 다시 확인하세요.')
    const previous = readSection(this.#db, lesson, section, target)
    if (previous.needsReview) throw new StudyError('무효화된 근거를 먼저 검토하세요.')
    const { version, explanation, restoredFrom, modelWritten, cloudWritten, localWritten } =
      previous
    return { version, explanation, restoredFrom, modelWritten, cloudWritten, localWritten }
  }

  restore(lesson: string, concept: string, expected: number, target: number) {
    const { section, version, explanation } = this.#write(() => {
      const { explanation } = this.previewRestore(lesson, concept, expected, target)
      const section = this.#section(lesson, concept)
      const version = writeVersion(this.#db, lesson, section, expected, explanation, {
        restoredFrom: target,
      })
      return { section, version, explanation }
    })
    const saved = readSection(this.#db, lesson, section, version)
    if (saved.explanation !== explanation || saved.restoredFrom !== target)
      throw new StudyError('복원한 설명을 확인하지 못했어요.')
    return version
  }

  history(lesson: string) {
    const { sections, questions } = this.#ensureIdle(lesson)
    const cases = new Set(sections.map((s) => s.followUp?.id))
    return this.#db
      .prepare(
        `SELECT id,state,report,submitted_at,kind,review_mode,json_extract(items,'$[0].id') AS first,
        json_extract(items,'$[0].conceptId') AS concept,json_array_length(items) AS total
        FROM attempts WHERE lesson=? AND state IN ('submitted','ended') ORDER BY rowid`,
      )
      .all(lesson)
      .map((row, i) => {
        const kind = (row.kind ?? (cases.has(String(row.first)) ? 'case' : 'all')) as AttemptKind
        // Older records have no kind, and their partial attempts were retakes.
        const partial = row.kind === 'all' && Number(row.total) < questions.length
        const section = partial && sections.find((s) => s.id === row.concept)
        return {
          id: String(row.id),
          round: i + 1,
          at: row.submitted_at === null ? null : Number(row.submitted_at),
          kind,
          ...(row.review_mode ? { reviewMode: row.review_mode as ReviewMode } : {}),
          section: section ? sectionLabel(section.title, section.source.quote) : null,
          state: String(row.state),
          score: row.report ? (JSON.parse(String(row.report)) as Report).score : null,
        }
      })
      .reverse()
  }

  ended(id: string) {
    const record = this.#attempt(id)
    this.#ensureIdle(record.lesson)
    if (record.state !== 'ended')
      throw new StudyError('제출 없이 종료된 풀이에서만 해설을 확인할 수 있어요.')
    return record.items
  }

  library() {
    const now = Date.now()
    const rows = this.#db
      .prepare(
        `SELECT l.id,d.id AS draft, d.answers, json_array_length(d.items) AS total,
        p.concept,p.at,
        (SELECT max(max(coalesce(answered_at,0),coalesce(submitted_at,0))) FROM attempts WHERE lesson=l.id) AS used
        FROM lessons l LEFT JOIN attempts d ON d.lesson=l.id AND d.state='draft'
        LEFT JOIN reading_place p ON p.lesson=l.id ORDER BY l.rowid`,
      )
      .all()
      .map((row) => ({ row, lesson: this.#lesson(String(row.id)) }))
    let seen: ReadonlySet<string> | undefined
    const drafts = this.#draftLessons()
    return rows.map(({ row, lesson }) => {
      const { id, course, chapter, questions, sections } = lesson
      const blocked = this.#blocked(lesson, drafts)
      const progress = blocked ? null : readProgress(this.#db, lesson, now)
      const direct = lesson.evidence?.model === 'direct'
      const addedExplanation = direct
        ? revisionAuthors(
            sections.flatMap((section) => {
              const version = currentVersion(this.#db, id, section.id)
              return version === 1 ? [] : [readSection(this.#db, id, section, version)]
            }),
          )
        : ''
      return {
        id,
        course,
        chapter,
        provider: !lesson.evidence
          ? '예시'
          : direct
            ? addedExplanation
              ? '원문에 ' + addedExplanation + ' 설명을 더함'
              : '원문'
            : lesson.evidence.model.startsWith('chatgpt-')
              ? 'ChatGPT'
              : lesson.evidence.model === cloudModelName
                ? 'Ollama Cloud'
                : '로컬 AI',
        questionCount: questions.length,
        blocked,
        draft: row.draft === null ? null : String(row.draft),
        draftProgress:
          row.draft === null
            ? null
            : {
                answered: Object.keys(JSON.parse(String(row.answers))).length,
                total: Number(row.total),
              },
        latest: progress?.latest ?? null,
        score: progress?.score ?? null,
        sections: progress
          ? sections.map(({ id, title, source }) => ({
              id,
              title: sectionLabel(title, source.quote),
              trouble: progress.trouble.has(id),
              review: progress.reviewFor(id),
              freshCase:
                (progress.reviewFor(id)?.days ?? 1) <= 0 &&
                !!unseenCase(lesson, id, (seen ??= seenStems(this.#db)), true),
            }))
          : [],
        pending: progress?.pending ?? 0,
        pendingAttempt: progress?.pendingAttempt ?? null,
        place:
          blocked || row.concept === null
            ? null
            : { concept: String(row.concept), at: Number(row.at) },
        usedAt: Math.max(Number(row.used), Number(row.at)) || null,
      }
    })
  }

  place(lesson: string, concept: string) {
    return this.#write(() => {
      if (
        !this.#db
          .prepare('SELECT 1 FROM sections WHERE lesson=? AND concept=?')
          .get(lesson, concept)
      )
        throw new StudyError('교재와 절을 찾을 수 없어요.')
      const drafts = this.#draftLessons()
      if (drafts.length && this.#blocked(this.#lesson(lesson), drafts)) return null
      const at = Date.now()
      this.#db
        .prepare(
          `INSERT INTO reading_place(lesson,concept,at) VALUES(?,?,?)
        ON CONFLICT(lesson) DO UPDATE SET concept=excluded.concept,at=excluded.at`,
        )
        .run(lesson, concept, at)
      const saved = this.#db
        .prepare('SELECT concept,at FROM reading_place WHERE lesson=?')
        .get(lesson)
      if (saved?.concept !== concept || saved.at !== at)
        throw new StudyError('읽던 곳을 저장하지 못했어요.')
      return { concept, at }
    })
  }

  removal(lesson: string) {
    const row = this.#db
      .prepare(
        `SELECT
      (SELECT count(*) FROM attempts WHERE lesson=l.id) AS attempts,
      (SELECT count(*) FROM versions WHERE lesson=l.id) AS versions,
      EXISTS(SELECT 1 FROM attempts WHERE lesson=l.id AND state='draft') AS draft
      FROM lessons l WHERE l.id=?`,
      )
      .get(lesson)
    if (!row) throw new StudyError('교재를 찾을 수 없어요.')
    return {
      attempts: Number(row.attempts),
      versions: Number(row.versions),
      draft: Boolean(row.draft),
    }
  }

  /** 학습자가 확인한 양과 지금 지울 양이 같을 때만 지운다. */
  remove(lesson: string, announced: ReturnType<StudyStore['removal']>) {
    this.#write(() => {
      const { attempts, versions, draft } = this.removal(lesson)
      if (
        attempts !== announced.attempts ||
        versions !== announced.versions ||
        draft !== announced.draft
      )
        throw new StudyError('확인하는 사이에 풀이나 교재가 바뀌었어요. 다시 확인해 주세요.')
      if (
        this.#db
          .prepare("SELECT 1 FROM imports WHERE id=? AND state='running' AND lease>?")
          .get(lesson, Date.now())
      )
        throw new StudyError('교재를 만들고 있어요. 작업을 마친 뒤 삭제해 주세요.')
      this.#db
        .prepare('DELETE FROM import_parts WHERE job IN (SELECT id FROM imports WHERE lesson=?)')
        .run(lesson)
      this.#db.prepare('DELETE FROM imports WHERE lesson=?').run(lesson)
      this.#db
        .prepare('DELETE FROM revisions WHERE attempt IN (SELECT id FROM attempts WHERE lesson=?)')
        .run(lesson)
      this.#db
        .prepare('DELETE FROM reviews WHERE attempt IN (SELECT id FROM attempts WHERE lesson=?)')
        .run(lesson)
      for (const table of [
        'versions',
        'attempts',
        'review_cases',
        'exposure',
        'reading_place',
        'sections',
      ])
        this.#db.prepare('DELETE FROM ' + table + ' WHERE lesson=?').run(lesson)
      this.#db.prepare('DELETE FROM lessons WHERE id=?').run(lesson)
      if (this.#db.prepare('SELECT 1 FROM lessons WHERE id=?').get(lesson))
        throw new StudyError('교재가 삭제됐는지 확인할 수 없어요.')
    })
  }

  review(id: string) {
    return this.#write(() => {
      const report = this.result(id)
      const { items, lesson, reviewMode } = this.#attempt(id)
      const original = this.#lesson(lesson)
      let seen: ReadonlySet<string> | undefined
      const changes = this.proposals(id).map((p) => ({
        ...p,
        available: !!unseenCase(
          original,
          p.conceptId,
          (seen ??= seenStems(this.#db)),
          reviewMode === 'transfer',
        ),
      }))
      return { id, lesson, report, changes, reviewMode, questions: this.#expose(lesson, items) }
    })
  }

  exportMarkdown(lesson: string) {
    const { course, chapter, evidence } = this.#ensureIdle(lesson)
    const lines = ['# ' + course + ' · ' + chapter]
    if (evidence?.model === cloudModelName) lines.push('**처음 설명** Ollama Cloud')
    for (const section of this.book(lesson)) {
      const authors = revisionAuthors([section])
      lines.push(
        '## ' +
          section.title +
          ' · v' +
          section.version +
          (authors ? ' · ' + authors + '가 씀' : ''),
      )
      if (section.needsReview) lines.push('> 이 설명의 근거를 다시 확인해 주세요.')
      if (evidence?.model === 'direct') {
        lines.push(section.explanation, '**출처** ' + section.source.location)
        continue
      }
      lines.push(
        section.explanation,
        section.rule,
        '**출처** ' + section.source.location,
        section.source.quote
          .split(/\r?\n/)
          .map((s) => '> ' + s)
          .join('\n'),
      )
    }
    return lines.join('\n\n') + '\n'
  }

  followUp(id: string, concept: string) {
    return this.#write(() => {
      const { lesson } = this.#attempt(id)
      if (!this.result(id).reviews.some((r) => r.conceptId === concept))
        throw new StudyError('재확인할 개념이 아닙니다.')
      const original = this.#lesson(lesson)
      const transfer = this.#attempt(id).reviewMode === 'transfer'
      const next = unseenCase(original, concept, seenStems(this.#db), transfer)
      if (!next)
        throw new StudyError('준비한 새 사례를 모두 풀었습니다. 추가 문제를 준비해 주세요.')
      return this.#beginCase(original, next, transfer ? 'transfer' : undefined)
    })
  }
}
