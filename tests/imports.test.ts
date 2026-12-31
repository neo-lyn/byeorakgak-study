import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StudyStore } from '../adapters/study-store.ts'
import { ImportService } from '../apps/local/imports.ts'
import { sample, fixtureModel } from './import-fixture.ts'

test('originals survive interruption, duplicate submission, restart and active exam gating', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'bg-import-'))
  const file = join(folder, 'study.sqlite')
  let store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const first = new ImportService(store, fixtureModel())
  const job = first.start(sample)
  assert.equal(first.start(sample).id, job.id)
  assert.throws(() => first.start({ ...sample, chapter: '동시 요청' }))
  assert.equal(JSON.stringify(first.list()).includes(sample.source.text), false)
  await first.close()
  store.close()
  store = new StudyStore(file)
  const next = new ImportService(store, fixtureModel())
  const saved = next.list()[0]!
  assert.equal(saved.state, 'interrupted')
  assert.deepEqual(next.original(job.id), sample)
  next.retry(saved.id, saved.attempt)
  await next.idle()
  const ready = next.list()[0]!
  assert.equal(ready.state, 'ready')
  assert.equal(ready.attempt, 2)
  assert.equal(next.start(sample).id, job.id)
  assert.equal(store.library().length, 1)
  assert.equal(store.book(ready.lesson!)[0]?.source.quote, sample.source.text)
  assert.equal(store.solutions(ready.lesson!)[0]?.verification?.keySource, 'provided')
  assert.throws(() => next.original(job.id))
  store.start(ready.lesson!)
  assert.throws(() => next.original(job.id))
  assert.equal(JSON.stringify(next.list()).includes(sample.workbook[0]!.prompt), false)
})

test('a conflicting answer key identifies the original item, and no fabricated lesson is visible', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, fixtureModel())
  const input = { ...sample, workbook: [{ ...sample.workbook[0]!, key: 'B' as const }] }
  const job = service.start(input)
  await service.idle()
  assert.equal(service.list()[0]?.state, 'held')
  assert.match(service.list()[0]!.message, /1번.*정답/)
  assert.deepEqual(service.original(job.id), input)
  assert.deepEqual(store.library(), [])
})

test('cancellation fences delayed completion, retry and late cancel requests', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, fixtureModel())
  const job = service.start(sample)
  service.cancel(job.id, job.attempt)
  await service.idle()
  assert.equal(service.list()[0]?.state, 'cancelled')
  assert.deepEqual(store.library(), [])
  service.retry(job.id, job.attempt)
  assert.throws(() => service.cancel(job.id, job.attempt))
  await service.idle()
  assert.equal(service.list()[0]?.state, 'ready')
  assert.equal(store.library().length, 1)
})

test('crash recovery and atomic install survive a storage failure; modified input cannot run', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'bg-failure-'))
  const file = join(folder, 'study.sqlite')
  const store = new StudyStore(file)
  const db = new DatabaseSync(file)
  t.after(() => {
    db.close()
    store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const service = new ImportService(store, fixtureModel())
  db.exec(
    "CREATE TRIGGER stop_install BEFORE UPDATE OF state ON imports WHEN NEW.state='ready' BEGIN SELECT RAISE(ABORT,'disk'); END",
  )
  const job = service.start(sample)
  await service.idle()
  assert.equal(service.list()[0]?.state, 'failed')
  assert.deepEqual(store.library(), [])
  db.exec("UPDATE imports SET state='running', lease=0")
  assert.equal(service.list()[0]?.state, 'interrupted')
  db.exec("UPDATE imports SET body=replace(body,'평균','수정')")
  assert.throws(() => service.retry(job.id, job.attempt))
  assert.deepEqual(store.library(), [])
})

test('a changed policy or model must start a distinct edition instead of overwriting the interrupted one', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, fixtureModel())
  const job = service.start(sample)
  await service.close()
  const other = new ImportService(store, { ...fixtureModel(), name: 'new-model' })
  try {
    assert.throws(() => other.retry(job.id, job.attempt))
  } finally {
    await other.close()
  }
})

test('renaming an input preserves its own source and does not reset exam protection or exposure', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, fixtureModel())
  const first = service.start(sample)
  await service.idle()
  const renamed = service.start({ ...sample, source: { ...sample.source, name: '다른 파일.md' } })
  await service.idle()
  const copy = service.start({ ...sample, chapter: '다른 단원' })
  await service.idle()
  store.solutions(first.id)
  const active = store.start(first.id)
  assert.throws(() => store.solutions(copy.id))
  assert.throws(() => store.book(copy.id))
  assert.throws(() => store.start(copy.id))
  assert.throws(() => store.exportMarkdown(copy.id))
  assert.notEqual(renamed.id, first.id)
  store.endForSolutions(active.id, 0)
  assert.match(store.book(renamed.id)[0]!.source.location, /다른 파일/)
  assert.deepEqual(store.start(copy.id).previouslySeen, ['w1'])
})

test('answer marks in prompts or options are held before inference with the original intact', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, fixtureModel())
  const question = sample.workbook[0]!
  for (const q of [
    { ...question, prompt: question.prompt + '\n정답: C' },
    { ...question, options: question.options.map((o, i) => (i === 2 ? o + ' (정답)' : o)) },
  ]) {
    const job = service.start({ ...sample, workbook: [q] })
    await service.idle()
    const row = service.list().find((j) => j.id === job.id)!
    assert.equal(row.state, 'held')
    assert.match(row.message, /1번.*정답.*분리/)
    assert.deepEqual(service.original(job.id).workbook, [q])
  }
  assert.deepEqual(store.library(), [])
})
test('expanded prompt limits retain input and offer a specific split instruction', async (t) => {
  const { chatPrompt } = await import('../adapters/llama.ts')
  const { indexText } = await import('../core/sources.ts')
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const model = fixtureModel()
  const service = new ImportService(store, {
    ...model,
    generate(req, signal) {
      chatPrompt(req)
      return model.generate(req, signal)
    },
  })
  const source = indexText('long.txt', Buffer.from('A. '.repeat(1900) + '1'))
  const job = service.start({ ...sample, source })
  await service.idle()
  const row = service.list()[0]!
  assert.equal(row.state, 'held')
  assert.match(row.message, /나누/)
  assert.equal(service.original(job.id).source.hash, source.hash)
})

test('a held AI question does not blame the learner’s original question or answer key', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const model = fixtureModel()
  for (const issue of ['conflict', 'unrelated', 'duplicate']) {
    const service = new ImportService(store, {
      ...model,
      async generate(req, signal) {
        const output = await model.generate(req, signal)
        if (req.stage === 'generate' && issue === 'duplicate')
          return { ...(output as object), prompt: sample.workbook[0]!.prompt + '  ' }
        if (req.stage === 'verify' && req.data.prompt !== sample.workbook[0]!.prompt)
          return {
            ...(output as object),
            ...(issue === 'conflict' ? { key: 'B' } : { C: ['HOLD'] }),
          }
        return output
      },
    })
    const input = { ...sample, chapter: issue }
    const job = service.start(input)
    await service.idle()
    const row = service.list().find((j) => j.id === job.id)!
    assert.equal(row.state, 'held')
    assert.match(row.message, /새 사례/)
    assert.match(
      row.message,
      issue === 'conflict' ? /정답/ : issue === 'duplicate' ? /구별/ : /근거/,
    )
    assert.doesNotMatch(row.message, /1번|정답표를 수정/)
    assert.deepEqual(service.original(job.id), input)
    assert.deepEqual(store.library(), [])
    await service.close()
  }
})
