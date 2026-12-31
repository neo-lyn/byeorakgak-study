import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { previewBackup, restoreBackup } from '../adapters/backup.ts'
import { buildDirect } from '../core/direct.ts'
import { sample } from './import-fixture.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { averages } from '../examples/lessons.ts'
import { serve } from '../apps/local/server.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'bg-snapshot-'))
  const path = join(root, 'study.sqlite')
  const store = new StudyStore(path)
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  store.install(averages)
  return { root, store, path, backups: join(root, 'backups') }
}
const cli = (...args: string[]) =>
  spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', 'scripts/restore.ts', ...args],
    { encoding: 'utf8' },
  )

test('a backup captures a live draft, restores independently and never replaces files', async (t) => {
  const { root, store, path, backups } = fixture(t)
  const writer = new DatabaseSync(path)
  writer.exec('PRAGMA journal_mode=WAL')
  writer.close()
  const { id } = store.start('averages')
  const draft = store.save(id, 0, { cursor: 0, questionId: 'q1', answer: { kind: 'unknown' } })
  const app = await serve(store, 0)
  t.after(() => app.close())
  const request = (data: unknown) =>
    fetch(app.url + '/api/backup', {
      method: 'POST',
      headers: { origin: app.url, 'content-type': 'application/json', 'x-study-client': 'local' },
      body: JSON.stringify(data),
    })
  assert.equal((await request({ path })).status, 400)
  assert.equal(existsSync(backups), false)
  const response = await request({})
  assert.equal(response.status, 200)
  const receipt = await response.json()
  assert.deepEqual(Object.keys(receipt), ['filename'])
  assert.match(receipt.filename, /^study-[0-9T-]+-[a-zA-Z0-9]+\/study\.sqlite$/)
  const source = join(backups, receipt.filename)
  const original = readFileSync(source)
  store.endForSolutions(id, 1)
  await store.backup()
  assert.equal(readdirSync(backups).length, 2)
  const preview = cli('preview', source)
  assert.equal(preview.status, 0, preview.stderr)
  assert.deepEqual(JSON.parse(preview.stdout), { lessons: 1, attempts: 1, drafts: 1 })
  const destination = join(root, 'restored')
  assert.notEqual(cli('restore', source, root).status, 0)
  const restored = cli('restore', source, destination)
  assert.equal(restored.status, 0, restored.stderr)
  assert.notEqual(cli('restore', source, destination).status, 0)
  const reopened = new StudyStore(join(destination, 'study.sqlite'))
  try {
    assert.deepEqual(reopened.resume(id), draft)
  } finally {
    reopened.close()
  }
  assert.deepEqual(readFileSync(source), original)
  assert.equal(store.library()[0]?.draft, null)
})

test('invalid SQLite and mismatched checksums never become usable backups or restores', async (t) => {
  const { store, root, backups, path } = fixture(t)
  const source = join(root, 'bad.sqlite')
  writeFileSync(source, 'not a database')
  const destination = join(root, 'restored')
  assert.notEqual(cli('preview', source).status, 0)
  assert.notEqual(cli('restore', source, destination).status, 0)
  assert.equal(existsSync(destination), false)
  const db = new DatabaseSync(path)
  db.exec("UPDATE lessons SET checksum='invalid'")
  db.close()
  await assert.rejects(store.backup(), /백업/)
  assert.deepEqual(readdirSync(backups), [])
  assert.notEqual(cli('restore', path, destination).status, 0)
  assert.equal(existsSync(destination), false)
})
test('in-memory databases reject backup without writing to the working directory', async () => {
  const store = new StudyStore(':memory:')
  try {
    await assert.rejects(store.backup(), /백업/)
  } finally {
    store.close()
  }
})

test('well-formed JSON cannot hide unusable draft items, answers or navigation', async (t) => {
  const { store, root, path, backups } = fixture(t)
  store.start('averages')
  const db = new DatabaseSync(path)
  try {
    for (const change of [
      "items='null'",
      "items='[]'",
      "items=json_set(items,'$[0].id','missing')",
      "items=json_set(items,'$[0].options',null)",
      "items=json_set(items,'$[0].correctId','a75')",
      "answers='[]'",
      `answers='{"missing":{"kind":"unknown"}}'`,
      `answers='{"q1":{"kind":"choice","optionId":"t60","guessed":false}}'`,
      'cursor=-1',
      'cursor=3',
      'revision=-1',
      "seen='{}'",
      `seen='["q1","q1"]'`,
      `seen='["missing"]'`,
      "report='{}'",
    ]) {
      db.exec('UPDATE attempts SET ' + change)
      assert.throws(() => previewBackup(path), change)
      db.exec(
        "UPDATE attempts SET answers='{}',cursor=0,revision=0,seen='[]',report=NULL,items=(SELECT json_extract(body,'$.questions') FROM lessons)",
      )
    }
    db.exec("UPDATE attempts SET items='null'")
  } finally {
    db.close()
  }
  await assert.rejects(store.backup(), /백업/)
  assert.deepEqual(readdirSync(backups), [])
  const output = join(root, 'broken')
  await assert.rejects(restoreBackup(path, output))
  assert.equal(existsSync(output), false)
})

test('invalidated reports still need intact grading data and consistent question ids', (t) => {
  const { store, path } = fixture(t)
  const { id } = store.start('averages', 'total')
  store.save(id, 0, { cursor: 0, questionId: 'q3', answer: { kind: 'unknown' } })
  store.submit(id, 1, id)
  store.invalidate(id, '모의 검증')
  assert.equal(previewBackup(path).attempts, 1)
  const db = new DatabaseSync(path)
  try {
    const original = db.prepare('SELECT report FROM attempts').get()!.report!
    for (const field of [
      'score',
      'counts',
      'progress',
      'results',
      'reviews',
      'results[0].questionId',
      'reviews[0].signals',
    ]) {
      db.prepare("UPDATE attempts SET report=json_set(?, ?, 'wrong')").run(original, '$.' + field)
      assert.throws(() => previewBackup(path), field)
    }
    db.exec('UPDATE attempts SET report=NULL')
    assert.throws(() => previewBackup(path))
  } finally {
    db.close()
  }
})

test('backup accepts partial and ended rounds, follow-ups, direct questions and reading-only lessons', async (t) => {
  const { store, path, backups } = fixture(t)
  const first = store.start('averages', 'total')
  store.save(first.id, 0, { cursor: 0, questionId: 'q3', answer: { kind: 'unknown' } })
  store.submit(first.id, 1, first.id)
  store.endForSolutions(store.followUp(first.id, 'total').id, 0)
  const draft = store.start('averages')
  store.save(draft.id, 0, { cursor: 2, questionId: 'q3', answer: { kind: 'unknown' } })
  const db = new DatabaseSync(path)
  db.exec('UPDATE attempts SET kind=NULL')
  db.close()
  for (const workbook of [[], sample.workbook]) {
    const result = buildDirect({ ...sample, workbook })
    assert.equal(result.status, 'ready')
    store.install(result.lesson)
    if (workbook.length) store.start(result.lesson.id)
  }
  const { filename } = await store.backup()
  assert.deepEqual(previewBackup(join(backups, filename)), { lessons: 3, attempts: 4, drafts: 2 })
})
