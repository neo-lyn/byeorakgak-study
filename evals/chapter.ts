import { cases, checkBaseline, checkOptions } from './cases.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { ImportService } from '../apps/local/imports.ts'
import { indexText } from '../core/sources.ts'
import { localModel } from '../adapters/llama.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'bg-chapter-'))
const file = join(dir, 'study.sqlite')
const model = localModel({
  binary: process.env.BG_LLAMA ?? '',
  weights: process.env.BG_MODEL ?? '',
})
const text = cases.map((c) => c.input.source.text).join('\f')
const source = indexText('모의고사.txt', Buffer.from(text))
const workbook = cases.map((c, i) => ({ ...c.input.workbook[0]!, number: 10 + i, section: i + 1 }))
const start = Date.now()
let store = new StudyStore(file)
try {
  const service = new ImportService(store, model)
  const job = service.start({ course: '기초 사고', chapter: '수치와 규정', source, workbook })
  await service.idle()
  const row = service.list()[0]!
  console.log({ state: row.state, saved: row.saved, message: row.message, ms: Date.now() - start })
  assert.equal(row.state, 'ready')
  const sections = store.book(job.id)
  assert.equal(sections.map((s) => s.source.quote).join(''), text)
  const questions = store.solutions(job.id)
  for (const [i, c] of cases.entries()) {
    const section = sections[i]!,
      q = questions[i]!
    assert.equal(q.conceptId, section.id)
    assert.equal(q.number, 10 + i)
    assert.deepEqual(
      checkBaseline(
        c,
        q.options.find((o) => o.id === q.correctId)!.text,
        section.explanation,
        q.solution,
      ),
      [],
    )
    assert.deepEqual(checkOptions(c, q.options), [])
    console.log({ title: section.title, source: section.source.location, solution: q.solution })
  }
  const attempt = store.start(job.id)
  store.save(attempt.id, 0, {
    questionId: questions[0]!.id,
    cursor: 1,
    answer: { kind: 'choice', optionId: questions[0]!.options[0]!.id, guessed: false },
  })
  store.save(attempt.id, 1, {
    questionId: questions[1]!.id,
    cursor: 1,
    answer: { kind: 'unknown' },
  })
  store.submit(attempt.id, 2, 'once')
  await store.prepareRevisions(attempt.id, model)
  const changes = store.review(attempt.id).changes
  assert.equal(changes.length, 2)
  for (const change of changes) {
    assert.equal(change.action, 'revise')
    store.apply(attempt.id, change.conceptId, 1, change.previewId)
  }
  store.close()
  store = new StudyStore(file)
  assert.deepEqual(
    store.book(job.id).map((s) => s.version),
    [2, 2],
  )
  store.restore(job.id, 'c1', 2, 1)
  assert.deepEqual(
    store.book(job.id).map((s) => s.version),
    [3, 2],
  )
  assert.equal(store.book(job.id)[1]!.explanation, changes.find((c) => c.conceptId === 'c2')!.after)
  const audit = store.coverage(job.id)!
  assert.equal(audit.status, 'linked')
  console.log({ coverage: audit.counts, versions: [3, 2], verified: true, ms: Date.now() - start })
} finally {
  store.close()
  rmSync(dir, { recursive: true, force: true })
}
