import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { buildLesson } from '../core/build.ts'
import { fixtureModel, sample } from './import-fixture.ts'
import type { StudyModel } from '../core/model.ts'

async function session(t: TestContext, calculation = true) {
  const dir = mkdtempSync(join(tmpdir(), 'bg-patch-'))
  const file = join(dir, 'study.sqlite')
  const store = new StudyStore(file)
  const db = new DatabaseSync(file)
  t.after(() => {
    db.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const result = await buildLesson(
    calculation
      ? sample
      : {
          ...sample,
          workbook: [{ ...sample.workbook[0]!, prompt: '사람들의 점수 합계를 계산하세요.' }],
        },
    fixtureModel(),
  )
  if (result.status !== 'ready') throw Error('fixture')
  const lesson = result.lesson.id
  store.install(result.lesson)
  const draft = store.start(lesson)
  const id = draft.id
  store.save(id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-1', guessed: false },
  })
  store.submit(id, 1, id)
  return { store, db, file, id, lesson }
}
function writer() {
  let calls = 0
  const model: StudyModel = {
    name: 'fixture',
    async generate(req) {
      calls++
      await new Promise((resolve) => setTimeout(resolve, 20))
      return req.stage === 'revise'
        ? {
            anchor: '총점은 평균에 사람 수를 곱해 구한다.',
            paragraph:
              '종이에 사람마다 칸을 하나씩 그려 보세요. 각 칸에 평균을 써넣고 모두 더한 값이 바로 총점입니다.',
          }
        : { supported: 'yes', useful: 'yes' }
    },
  }
  return { model, count: () => calls }
}
test('a queued revision cannot be applied early, survives reboot and persists its exact preview after approval', async (t) => {
  const { store, file, id, lesson } = await session(t)
  assert.equal(store.proposals(id)[0]!.preparation, 'waiting')
  assert.throws(() => store.apply(id, 'c1', 1))
  store.close()
  const next = new StudyStore(file)
  try {
    await next.prepareRevisions(id, fixtureModel())
    const patch = next.review(id).changes[0]!
    assert.equal(patch.preparation, 'ready')
    assert.equal(patch.method, 'example')
    assert.match(patch.after!, /나누/)
    assert.equal(next.book(lesson)[0]?.version, 1)
    next.apply(id, 'c1', 1)
    assert.equal(next.book(lesson)[0]?.explanation, patch.after)
    assert.equal(next.review(id).changes[0]?.after, patch.after)
  } finally {
    next.close()
  }
})
test('parallel work and submit retries spend one response pair; changed stored output fails closed', async (t) => {
  const { store, db, id } = await session(t, false)
  const { model, count } = writer()
  await Promise.all([store.prepareRevisions(id, model), store.prepareRevisions(id, model)])
  store.submit(id, 1, id)
  await store.prepareRevisions(id, model)
  assert.equal(count(), 2)
  assert.match(store.proposals(id)[0]!.after!, /각 칸/)
  db.exec("UPDATE revisions SET body=replace(body,'각 칸','손상')")
  assert.throws(() => store.apply(id, 'c1', 1), /검증/)
  assert.equal(store.result(id).counts.incorrect, 1)
})
test('failed editing never erases the grade and only explicit recovery restarts a failed request', async (t) => {
  const { store, id } = await session(t, false)
  const { model, count } = writer()
  await store.prepareRevisions(id, {
    name: 'bad',
    async generate() {
      throw Error('private')
    },
  })
  assert.equal(store.review(id).changes[0]?.preparation, 'failed')
  assert.doesNotMatch(JSON.stringify(store.review(id)), /private/)
  assert.equal(store.result(id).counts.incorrect, 1)
  await store.prepareRevisions(id, model)
  assert.equal(count(), 0)
  await store.prepareRevisions(id, model, { retry: true })
  assert.equal(store.review(id).changes[0]?.preparation, 'ready')
})
test('invalidated work cannot publish late and a stopped process cannot overwrite a recovered request', async (t) => {
  const { store, db, id } = await session(t, false)
  const { model } = writer()
  const delayed = store.prepareRevisions(id, model)
  db.exec('UPDATE revisions SET lease=0')
  assert.equal(store.review(id).changes[0]?.preparation, 'failed')
  await store.prepareRevisions(
    id,
    {
      name: 'next',
      async generate() {
        return {}
      },
    },
    { retry: true },
  )
  await delayed
  assert.equal(store.review(id).changes[0]?.preparation, 'held')
  const other = await session(t, false)
  const inFlight = other.store.prepareRevisions(other.id, model)
  other.store.invalidate(other.id, '정답표 변경')
  await inFlight
  assert.throws(() => other.store.apply(other.id, 'c1', 1))
  assert.equal(other.db.prepare('SELECT body FROM revisions').get()?.body, null)
})

test('a missing or damaged draft cannot silently fall back to a different patch or hide solutions', async (t) => {
  const { store, db, id } = await session(t)
  await store.prepareRevisions(id, fixtureModel())
  assert.equal(store.review(id).changes[0]?.action, 'revise')
  for (const sql of ["UPDATE revisions SET body='{}'", 'DELETE FROM revisions']) {
    db.exec(sql)
    const review = store.review(id)
    assert.equal(review.questions.length, 1)
    assert.equal(review.changes[0]?.action, 'recheck')
    assert.throws(() => store.apply(id, 'c1', 1), /검증/)
  }
})
