import { ModelInputLimit } from '../core/study-error.ts'
import { fixtureModel, sample } from './import-fixture.ts'
import { buildLesson } from '../core/build.ts'
import { outline } from '../core/outline.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StudyStore } from '../adapters/study-store.ts'
import { ImportService } from '../apps/local/imports.ts'
import { multi, chapterModel } from './multi-fixture.ts'
import { indexText } from '../core/sources.ts'

test('on restart only the missing section runs and preview has no answers or transfer items', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bg-multi-')),
    file = join(dir, 'work.db')
  let store = new StudyStore(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { model, events } = chapterModel(2)
  let service = new ImportService(store, model)
  const job = service.start(multi)
  await service.idle()
  const row = service.list()[0]!
  assert.equal(row.state, 'failed')
  assert.equal(row.saved, 1)
  assert.equal(store.library().length, 0)
  const preview = service.preview(job.id)
  assert.match(preview[0]!.explanation!, /인원수/)
  assert.equal(preview[1]?.explanation, undefined)
  assert.doesNotMatch(JSON.stringify(preview), /options|correctId|solution|followUp|w1-1/)
  store.close()
  store = new StudyStore(file)
  service = new ImportService(store, chapterModel(undefined, events).model)
  service.retry(job.id, 1)
  await service.idle()
  assert.equal(service.list()[0]!.state, 'ready')
  assert.deepEqual(events, [1, 2, 2])
  assert.equal(store.book(job.id).length, 2)
  assert.equal(store.solutions(job.id).length, 2)
  assert.throws(() => service.preview(job.id))
})
test('unreadable middle section is named, later text remains available and exact parts survive edits', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { events, model } = chapterModel()
  const service = new ImportService(store, model)
  const text = multi.source.text.replace('## 둘', '## 확인\n![](chart)\n## 둘')
  const first = service.start({
    ...multi,
    source: indexText(multi.source.name, Buffer.from(text)),
    workbook: multi.workbook.map((q, i) => ({ ...q, section: i ? 3 : 1 })),
  })
  await service.idle()
  const row = service.list()[0]!
  assert.equal(row.state, 'held')
  assert.match(row.message, /2절/)
  assert.equal(row.saved, 2)
  assert.match(service.preview(first.id)[1]!.issue!, /이미지/)
  const next = service.start(multi)
  await service.idle()
  assert.equal(store.book(next.id).length, 2)
  assert.deepEqual(events, [1, 2])
  store.start(next.id)
  assert.throws(() => service.preview(first.id))
})
test('a stale worker cannot attach a section and damaged progress never appears in a preview', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'bg-multi-')),
    file = join(dir, 'work.db')
  const store = new StudyStore(file),
    db = new DatabaseSync(file)
  t.after(() => {
    db.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const service = new ImportService(store, chapterModel(2).model)
  const job = service.start(multi)
  await service.idle()
  const part = JSON.parse(String(db.prepare('SELECT body FROM import_parts').get()!.body))
  assert.throws(() => store.imports.savePart(job, outline(multi.source.text)[0]!, part))
  db.exec("UPDATE import_parts SET body='{}'")
  assert.throws(() => service.preview(job.id), /검증/)
  service.retry(job.id, 1)
  await service.idle()
  assert.equal(store.library().length, 0)
  assert.equal(service.list()[0]?.state, 'failed')
})

test('a matching section blocks previews even when different workbooks have no shared prompt', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const service = new ImportService(store, chapterModel().model)
  const job = service.start(multi)
  await service.idle()
  const changed = {
    ...multi,
    source: indexText('새 원문.md', Buffer.from(multi.source.text + '\n## 첨부\n![](fig)')),
    workbook: multi.workbook.map((q) => ({ ...q, prompt: '수정한 문제 ' + q.prompt })),
  }
  const held = service.start(changed)
  await service.idle()
  assert.equal(service.preview(held.id).length, 3)
  store.start(job.id)
  assert.throws(() => service.preview(held.id))
})

test('a repeated page uses a new case instead of permanently blocking on its sibling cache', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  let generated = 0
  const fake = fixtureModel()
  const service = new ImportService(store, {
    name: 'repeat',
    async generate(req) {
      const result = (await fake.generate(req)) as Record<string, string>
      if (req.stage === 'generate')
        return { ...result, prompt: ++generated + '조 ' + result.prompt }
      return result
    },
  })
  const text = sample.source.text + '\f' + sample.source.text
  const job = service.start({
    ...sample,
    source: indexText('복습.txt', Buffer.from(text)),
    workbook: [],
  })
  await service.idle()
  assert.equal(service.list()[0]!.state, 'ready')
  assert.equal(generated, 4)
  assert.equal(store.solutions(job.id).length, 2)
})
test('old one-section edition does not alias a new segmented chapter and protects its pages on an exam', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { model } = chapterModel()
  const input = { ...multi, workbook: [multi.workbook[0]!] }
  const old = await buildLesson(input, model)
  if (old.status !== 'ready') assert.fail()
  store.install(old.lesson)
  const service = new ImportService(store, model)
  const fresh = service.start(input)
  await service.idle()
  const other = service.start({
    ...multi,
    source: indexText(
      '다른 자료.md',
      Buffer.from('## 하나\n' + sample.source.text + '\n## 그림\n![](x)'),
    ),
    workbook: [],
  })
  await service.idle()
  store.start(old.lesson.id)
  assert.throws(() => service.original(other.id))
  assert.notEqual(fresh.id, old.lesson.id)
})
test('a local input limit marks just that section and later sections remain readable', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  const { model } = chapterModel()
  const service = new ImportService(store, {
    name: 'short',
    generate(req, signal) {
      if (req.stage === 'teach' && String(req.data.source).includes('하나'))
        throw new ModelInputLimit('too long')
      return model.generate(req, signal)
    },
  })
  const job = service.start(multi)
  await service.idle()
  assert.equal(service.list()[0]!.state, 'held')
  assert.match(service.list()[0]!.message, /1절/)
  assert.ok(service.preview(job.id)[1]!.explanation)
})
