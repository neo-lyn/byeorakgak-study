import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { OllamaCloud } from '../adapters/ollama-cloud.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'
import { buildDirect } from '../core/direct.ts'
import { fixtureModel, sample } from './import-fixture.ts'

const threeDays = 3 * 86400000
async function setup(t: TestContext, supported = true, onGenerate?: () => Promise<void>) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 1, 10, 17) })
  const store = new StudyStore(':memory:')
  const input = structuredClone(sample)
  input.workbook[0]!.note = 'private-note'
  const result = buildDirect(input)
  assert.equal(result.status, 'ready')
  store.install(result.lesson)
  const lesson = result.lesson.id
  const first = store.start(lesson)
  store.save(first.id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-3', guessed: false },
  })
  store.submit(first.id, 1, first.id)

  const sent: Record<string, unknown>[] = []
  const stages = ['generate', 'solve', 'verify'] as const
  const cloud = new OllamaCloud('fake', async (_, init) => {
    const data = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
    const stage = stages[sent.length]
    sent.push(data)
    if (stage === 'generate') await onGenerate?.()
    let value: unknown
    if (stage) {
      value = await fixtureModel().generate({ stage, system: '', schema: {}, data })
      if (stage === 'verify' && !supported) Object.assign(value as object, { supported: 'no' })
    } else if (sent.length === 4) {
      value = {
        anchor: '총점은 평균에 사람 수를 곱해 구한다.',
        paragraph:
          '종이에 사람마다 칸을 하나씩 그려 보세요. 각 칸에 평균을 써넣고 모두 더한 값이 바로 총점입니다.',
      }
    } else value = { supported: 'yes', useful: 'yes' }
    return Response.json({
      done: true,
      done_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify(value) },
    })
  })
  const app = await serve(store, 0, undefined, undefined, cloud)
  t.after(async () => {
    await app.close()
    store.close()
  })
  const post = (action: string, body: unknown) =>
    fetch(app.url + '/api/' + action, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: app.url, 'x-study-client': 'local' },
      body: JSON.stringify(body),
    })
  const target = { lesson, concept: 'c1' }
  const approval = { ...target, provider: 'cloud', confirmed: true, confirmedRequests: 3 }
  return { post, store, sent, target, approval, first }
}

test('due review checks approval and availability before spending, then keeps the draft blind', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { post, store, sent, target, approval, first } = await setup(t, true, () => {
    started.resolve()
    return release.promise
  })
  assert.equal((await post('generateReview', approval)).status, 409)
  t.mock.timers.tick(threeDays)
  for (const invalid of [
    { confirmed: false },
    { confirmedRequests: 2 },
    { confirmedRequests: 4 },
    { provider: 'other' },
    { history: [] },
  ]) {
    assert.equal((await post('generateReview', { ...approval, ...invalid })).status, 400)
  }
  assert.equal((await post('generateReview', { ...approval, provider: 'local' })).status, 409)
  assert.equal(sent.length, 0)
  const pending = post('generateReview', approval)
  try {
    assert.equal(await Promise.race([started.promise, pending]), undefined)
    assert.equal((await post('generateReview', approval)).status, 409)
    assert.equal(sent.length, 1)
  } finally {
    release.resolve()
  }
  const response = await pending
  assert.equal(response.status, 200)
  const draft: ReturnType<StudyStore['start']> = await response.json()
  assert.equal(sent.length, 3)
  assert.doesNotMatch(
    JSON.stringify(sent),
    /private-note|평균.txt|자료 해석|평균과 총점|2\.5점|w1-3|questionId|score|guessed|"key"|"result"/,
  )
  assert.deepEqual(sent[0]!.prior, [sample.workbook[0]!.prompt])
  assert.equal(draft.items.length, 1)
  const item = draft.items[0]!
  assert.match(item.prompt, /다섯 명/)
  assert.doesNotMatch(
    JSON.stringify(draft),
    /solution|correctId|verification|conceptId|private-note/,
  )
  for (const action of ['book', 'history', 'solutions', 'export']) {
    assert.equal((await post(action, { lesson: target.lesson })).status, 409, action)
  }
  assert.equal((await post('review', { id: first.id })).status, 409)
  assert.equal((await post('generateReview', approval)).status, 409)
  const id = draft.id
  const answer = {
    kind: 'choice',
    optionId: item.options.find((o) => o.text === '4점')!.id,
    guessed: false,
  }
  assert.equal(
    (await post('save', { id, revision: 0, cursor: 0, questionId: item.id, answer })).status,
    200,
  )
  const report = await (await post('submit', { id, revision: 1, key: id })).json()
  assert.equal(report.counts.incorrect, 1)
  const review = await (await post('review', { id })).json()
  assert.equal(review.reviewMode, 'transfer')
  assert.equal(review.changes[0].preparation, 'waiting')
  assert.equal(sent.length, 3)
  const revision = { id, concept: target.concept, confirmed: true, confirmedRequests: 2 }
  assert.equal((await post('cloudRevision', revision)).status, 200)
  for (let n = 0; n < 100 && store.review(id).changes[0]?.preparation === 'running'; n++)
    await new Promise((r) => setTimeout(r, 10))
  assert.equal(sent.length, 5)
  const change = store.review(id).changes[0]!
  assert.equal(change.preparation, 'ready')
  const applied = await post('apply', {
    id,
    concept: target.concept,
    base: 1,
    previewId: change.previewId,
  })
  assert.deepEqual(await applied.json(), { version: 2 })
  assert.match(store.book(target.lesson)[0]!.explanation, /종이에/)
})

test('a failed verification leaves the due review available for an explicit offline repeat', async (t) => {
  const { post, store, sent, target, approval } = await setup(t, false)
  t.mock.timers.tick(threeDays)
  assert.equal((await post('generateReview', approval)).status, 409)
  assert.equal(sent.length, 3)
  assert.equal(store.library()[0]?.draft, null)
  assert.equal(store.history(target.lesson).length, 1)
  assert.equal((await post('startReview', { ...target, fresh: 'false' })).status, 400)
  assert.equal((await post('startReview', { ...target, fresh: true })).status, 409)
  const response = await post('startReview', { ...target, fresh: false })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).items[0].id, 'w1')
  assert.equal(sent.length, 3)
})
