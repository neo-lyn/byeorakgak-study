import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { loans } from '../examples/lessons.ts'
import { buildLesson } from '../core/build.ts'
import { outline } from '../core/outline.ts'
import { sample, fixtureModel } from './import-fixture.ts'

function database(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'study-remove-'))
  const path = join(dir, 'study.sqlite')
  const db = new DatabaseSync(path)
  const stores: StudyStore[] = []
  t.after(() => {
    db.close()
    for (const s of stores) s.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    db,
    open() {
      const store = new StudyStore(path)
      stores.push(store)
      return store
    },
  }
}

test('a pre-progress database reopens with its old lesson, attempt and checksum unchanged', (t) => {
  const { db, open } = database(t)
  db.exec(`
 CREATE TABLE lessons(id TEXT PRIMARY KEY, body TEXT NOT NULL, checksum TEXT NOT NULL) STRICT;
 CREATE TABLE sections(lesson TEXT NOT NULL REFERENCES lessons, concept TEXT NOT NULL,
 current INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(lesson,concept)) STRICT;
 CREATE TABLE attempts(
 id TEXT PRIMARY KEY, lesson TEXT NOT NULL REFERENCES lessons,
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','submitted','ended','invalidated')),
 revision INTEGER NOT NULL DEFAULT 0, cursor INTEGER NOT NULL DEFAULT 0,
 items TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', seen TEXT NOT NULL,
 receipt TEXT, report TEXT, submitted_at INTEGER, invalid_reason TEXT,
 UNIQUE(lesson,receipt)) STRICT;
 `)
  const body = JSON.stringify(loans)
  db.prepare('INSERT INTO lessons VALUES(?,?,?)').run(
    loans.id,
    body,
    createHash('sha256').update(body).digest('hex'),
  )
  db.exec("INSERT INTO sections VALUES('loans','due',1)")
  db.prepare("INSERT INTO attempts(id,lesson,items,seen) VALUES('old','loans',?,'[]')").run(
    JSON.stringify(loans.questions),
  )
  const store = open()
  assert.deepEqual(store.library()[0]?.draftProgress, { answered: 0, total: 1 })
  store.save('old', 0, { questionId: 'l1', cursor: 0, answer: { kind: 'unknown' } })
  store.submit('old', 1, 'key')
  store.place(loans.id, 'due')
  store.close()
  const again = open()
  assert.equal(again.history(loans.id)[0]?.kind, 'all')
  assert.equal(again.book(loans.id)[0]?.trouble?.attempt, 'old')
  assert.equal(again.library()[0]?.place?.concept, 'due')
  assert.equal(db.prepare('SELECT body FROM lessons').get()?.body, body)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('removing a lesson rolls back on failure and clears all dependencies including an active draft', async (t) => {
  const { db, open } = database(t)
  const store = open()
  const model = fixtureModel()
  const result = await buildLesson(sample, model)
  assert.equal(result.status, 'ready')
  const lesson = result.lesson.id
  store.install(loans)
  const { job } = store.imports.begin(sample, model.name)
  store.imports.savePart(job, outline(sample.source.text)[0]!, result.lesson)
  store.imports.complete(job, result.lesson)
  assert.throws(() => store.imports.remove(job.id, job.attempt))
  store.place(lesson, 'c1')
  const { id } = store.start(lesson)
  store.save(id, 0, { cursor: 0, questionId: 'w1', answer: { kind: 'unknown' } })
  store.submit(id, 1, id)
  await store.prepareRevisions(id, model)
  store.review(id)
  store.apply(id, 'c1', 1)
  store.start(lesson)
  const summary = { attempts: 2, versions: 1, draft: true }
  assert.deepEqual(store.removal(lesson), summary)
  db.exec("CREATE TRIGGER fail BEFORE DELETE ON lessons BEGIN SELECT RAISE(ABORT,'busy'); END")
  assert.throws(() => store.remove(lesson, store.removal(lesson)), /busy/)
  assert.deepEqual(store.removal(lesson), summary)
  db.exec('DROP TRIGGER fail')
  store.remove(lesson, store.removal(lesson))
  assert.throws(() => store.removal(lesson))
  assert.deepEqual(
    open()
      .library()
      .map((b) => b.id),
    [loans.id],
  )
  for (const name of [
    'attempts',
    'versions',
    'revisions',
    'reviews',
    'imports',
    'import_parts',
    'exposure',
    'reading_place',
  ])
    assert.equal(db.prepare('SELECT count(*) AS n FROM ' + name).get()?.n, 0, name)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('running jobs protect the lesson and only the current stopped attempt and its parts can be deleted', (t) => {
  const { db, open } = database(t)
  const store = open()
  const { job } = store.imports.begin(sample, 'fixture')
  store.install({ ...loans, id: job.id })
  store.imports.savePart(job, outline(sample.source.text)[0]!, loans)
  assert.throws(() => store.remove(job.id, store.removal(job.id)))
  assert.throws(() => store.imports.remove(job.id, job.attempt))
  store.imports.stop(job, 'cancelled', '취소했어요.')
  assert.throws(() => store.imports.remove(job.id, job.attempt + 1))
  assert.equal(store.imports.get(job.id).saved, 1)
  store.imports.remove(job.id, job.attempt)
  assert.deepEqual(store.imports.list(), [])
  assert.equal(db.prepare('SELECT count(*) AS n FROM import_parts').get()?.n, 0)
  assert.equal(store.library().length, 1)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})
