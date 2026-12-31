import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { buildLesson } from '../core/build.ts'
import { cloudModelName, configuredCloud, OllamaCloud } from '../adapters/ollama-cloud.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'
import { buildDirect } from '../core/direct.ts'
import { cases } from '../evals/cases.ts'
import { sample, fixtureModel } from './import-fixture.ts'

const request = {
  stage: 'audit' as const,
  system: 'instructions',
  data: { source: 'synthetic' },
  schema: {
    type: 'object',
    required: ['supported'],
    properties: { supported: { type: 'string', enum: ['yes', 'no'] } },
    additionalProperties: false,
  },
}
function reply(value: unknown) {
  return Response.json({
    done: true,
    done_reason: 'stop',
    message: { role: 'assistant', content: JSON.stringify(value) },
  })
}
function folder(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cloud-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }))
  return root
}
test('only the project and process can configure the cloud provider', (t) => {
  const root = folder(t)
  const repo = join(root, 'repo')
  mkdirSync(repo)
  writeFileSync(join(root, '.env'), 'OLLAMA_API_KEY=parent\nOLLAMA_BASE_URL=https://ollama.com/v1/')
  assert.equal(configuredCloud(repo, {}), undefined)
  writeFileSync(join(repo, '.env'), 'OLLAMA_API_KEY=project')
  assert.ok(configuredCloud(repo, {}))
  writeFileSync(join(root, '.env'), 'OLLAMA_BASE_URL=https://elsewhere.invalid')
  assert.ok(configuredCloud(repo, {}))
  assert.equal(configuredCloud(repo, { OLLAMA_API_KEY: '' }), undefined)
  writeFileSync(
    join(repo, '.env'),
    'OLLAMA_API_KEY=project\nOLLAMA_BASE_URL=https://ollama.com.example',
  )
  assert.equal(configuredCloud(repo, {}), undefined)
  assert.equal(
    configuredCloud(repo, { OLLAMA_BASE_URL: 'https://ollama.com', OLLAMA_API_KEY: '' }),
    undefined,
  )
  assert.ok(
    configuredCloud(repo, { OLLAMA_BASE_URL: 'https://ollama.com', OLLAMA_API_KEY: 'explicit' }),
  )
})
test('a single approval cannot overspend, follow redirects or choose another model', async () => {
  let calls = 0
  const model = new OllamaCloud('fake', async (url, init) => {
    calls++
    assert.equal(url, 'https://ollama.com/api/chat')
    assert.equal(init?.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fake')
    const body = JSON.parse(String(init.body))
    assert.equal(body.model, 'deepseek-v4.1-flash')
    assert.equal(body.stream, false)
    assert.equal(body.format, undefined)
    assert.ok(body.messages[0].content.includes(JSON.stringify(request.schema)))
    assert.deepEqual(JSON.parse(body.messages[1].content), request.data)
    return reply({ supported: 'yes' })
  }).approve(1)
  await assert.rejects(model.generate(request, AbortSignal.abort()))
  assert.deepEqual(await model.generate(request), { supported: 'yes' })
  await assert.rejects(model.generate(request))
  assert.equal(calls, 1)
})
test('untrusted bodies, truncated and invalid JSON, oversized outputs and HTTP errors fail closed', async () => {
  for (const response of [
    reply({ supported: 'yes', extra: 1 }),
    reply({ supported: 'maybe' }),
    reply({ supported: 'yes'.repeat(200000) }),
    Response.json({ done: false, message: { content: '{}' } }),
    new Response('private', { status: 401 }),
    new Response('private', { status: 429 }),
    new Response('private'),
  ]) {
    const model = new OllamaCloud('fake', async () => response).approve(1)
    await assert.rejects(model.generate(request), (e) => !String(e).includes('private'))
  }
})
test('existing journal opens with local jobs preserved', (t) => {
  const path = join(folder(t), 'old.sqlite')
  const db = new DatabaseSync(path)
  db.exec(`CREATE TABLE imports(id TEXT PRIMARY KEY,course TEXT,chapter TEXT,body TEXT,checksum TEXT,state TEXT,attempt INTEGER,lease INTEGER,message TEXT,lesson TEXT,provider TEXT CHECK(provider IN ('local','chatgpt')));
 INSERT INTO imports VALUES ('x','a','b','','','failed',1,0,'',NULL,'local');`)
  db.close()
  const store = new StudyStore(path)
  try {
    assert.equal(store.imports.get('x').provider, 'local')
  } finally {
    store.close()
  }
})
async function setup(t: TestContext, fetcher: typeof fetch) {
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0, undefined, undefined, new OllamaCloud('fake-secret', fetcher))
  t.after(async () => {
    await app.close()
    store.close()
  })
  const post = (name: string, data: unknown = {}) =>
    fetch(app.url + '/api/' + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: app.url, 'x-study-client': 'local' },
      body: JSON.stringify(data),
    })
  return { store, post }
}
const form = {
  course: 'private-course',
  chapter: 'private-chapter',
  name: 'private.txt',
  text: sample.source.text,
  workbook: sample.workbook.map((q) => ({ ...q, note: 'private-note' })),
}
test('cloud imports require consent on each attempt, stop on cancellation and validate generated work', async (t) => {
  let calls = 0
  const stages = ['teach', 'solve', 'verify', 'generate', 'solve', 'verify'] as const
  let signal: AbortSignal | null | undefined
  const { store, post } = await setup(t, async (_, init) => {
    calls++
    if (calls === 1) {
      signal = init?.signal
      return new Response(new ReadableStream())
    }
    assert.doesNotMatch(String(init?.body), /private|fake-secret/)
    const data = JSON.parse(JSON.parse(String(init?.body)).messages[1].content)
    const value = await fixtureModel().generate({ ...request, data, stage: stages[calls - 2]! })
    return reply(value)
  })
  const status = await (await post('imports')).json()
  assert.equal(status.cloud, true)
  assert.equal(status.local.configured, false)
  assert.doesNotMatch(JSON.stringify(status), /fake-secret/)
  const approved = { form, confirmed: true, confirmedRequests: 6 }
  assert.equal((await post('cloudImport', { ...approved, confirmed: false })).status, 400)
  assert.equal((await post('cloudImport', { ...approved, confirmedRequests: 5 })).status, 400)
  assert.equal((await post('import', form)).status, 409)
  assert.equal(calls, 0)
  const job = await (await post('cloudImport', approved)).json()
  assert.equal(job.provider, 'ollama')
  assert.equal((await post('cloudImport', approved)).status, 409)
  const key = { id: job.id, attempt: 1 }
  assert.equal((await post('cancelImport', key)).status, 200)
  assert.ok(signal?.aborted)
  assert.equal((await post('retryImport', key)).status, 409)
  assert.equal(calls, 1)
  assert.equal((await (await post('cloudImport', approved)).json()).attempt, 2)
  for (let n = 0; n < 100 && store.imports.get(job.id).state === 'running'; n++)
    await new Promise((r) => setTimeout(r, 10))
  assert.equal(store.imports.get(job.id).state, 'ready')
  assert.equal((await post('cloudImport', approved)).status, 409)
  assert.equal(calls, 7)
  assert.match(store.library()[0]!.provider, /Ollama Cloud/)
})
test('result consent covers only the chosen concept and retains the author through restore', async (t) => {
  let calls = 0
  const { store, post } = await setup(t, async (_, init) => {
    assert.doesNotMatch(String(init?.body), /questionId|score|private-note/)
    return reply(
      ++calls === 1
        ? {
            paragraph:
              '반납 날짜의 조정과 대출 기간 연장을 따로 살펴보세요. 달력에서 반납일을 짚고, 문이 닫혀 있으면 다음에 문을 여는 날까지 손가락을 옮겨 보세요.',
            anchor: '다른 사람의 예약이 있는 책은 연장할 수 없다.',
          }
        : { supported: 'yes', useful: 'yes' },
    )
  })
  const result = buildDirect(cases[1]!.input)
  assert.equal(result.status, 'ready')
  const { lesson } = result
  store.install(lesson)
  const { id } = store.start(lesson.id)
  store.save(id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-3', guessed: false },
  })
  assert.equal((await post('submit', { id, revision: 1, key: id })).status, 200)
  const approval = { id, concept: 'c1', confirmed: true, confirmedRequests: 2 }
  assert.equal((await post('cloudRevision', { ...approval, confirmed: false })).status, 400)
  assert.equal((await post('cloudRevision', { ...approval, concept: 'other' })).status, 409)
  assert.equal(calls, 0)
  assert.equal((await post('cloudRevision', approval)).status, 200)
  for (let n = 0; n < 100 && store.review(id).changes[0]?.preparation === 'running'; n++)
    await new Promise((r) => setTimeout(r, 10))
  assert.equal(calls, 2)
  assert.equal(store.apply(id, 'c1', 1), 2)
  assert.match(store.library()[0]!.provider, /Ollama Cloud/)
  assert.match(store.exportMarkdown(lesson.id), /Ollama Cloud/)
  store.restore(lesson.id, 'c1', 2, 1)
  assert.equal(store.library()[0]!.provider, '원문')
  store.restore(lesson.id, 'c1', 3, 2)
  assert.match(store.library()[0]!.provider, /Ollama Cloud/)
})

test('balance is opt-in, shares one GET across tabs and returns only remaining usage', async (t) => {
  let calls = 0
  const { post } = await setup(t, async (url, init) => {
    calls++
    assert.equal(url, 'https://ollama.com/api/balance')
    assert.equal(init?.method, 'GET')
    assert.equal(init.redirect, 'error')
    assert.equal(init.body, undefined)
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer fake-secret')
    assert.ok(init.signal)
    return Response.json({
      email: 'private',
      included: {
        session: { remaining_percent: 0 },
        weekly: { remaining_percent: 42.5 },
        plan: 'private',
      },
      billing: { private: true },
    })
  })
  await post('imports')
  await post('localAI')
  await post('estimate', form)
  assert.equal((await post('cloudBalance', { form })).status, 400)
  assert.equal(calls, 0)
  const [a, b] = await Promise.all([post('cloudBalance'), post('cloudBalance')])
  const body = await a.json()
  assert.equal(a.status, 200)
  assert.equal(typeof body.checkedAt, 'number')
  assert.deepEqual(body, { session: 0, weekly: 42.5, checkedAt: body.checkedAt })
  assert.deepEqual(await b.json(), body)
  assert.equal(calls, 1)
})
test('included USD amounts can be zero and refresh after one minute', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let calls = 0
  const cloud = new OllamaCloud('fake', async () =>
    Response.json({
      included: { balance_usd: calls++ === 0 ? '0.00' : 1.23, allowance_usd: 10 },
      private: 'secret',
    }),
  )
  assert.deepEqual(await cloud.balance(), { balance: 0, allowance: 10, checkedAt: now })
  now += 59999
  await cloud.balance()
  assert.equal(calls, 1)
  now += 1
  assert.deepEqual(await cloud.balance(), { balance: 1.23, allowance: 10, checkedAt: now })
  assert.equal(calls, 2)
})
test('balance errors are bounded, scrubbed and cached independently of generation', async () => {
  for (const response of [
    Response.json({
      included: { session: { remaining_percent: 101 }, weekly: { remaining_percent: 0 } },
    }),
    Response.json({ included: { session: { remaining_percent: 90 } } }),
    Response.json({ included: { balance_usd: null, allowance_usd: 10 } }),
    Response.json({ included: { balance_usd: 1, allowance_usd: 'private' } }),
    new Response('private', { status: 429 }),
    new Response('private', { status: 401 }),
    new Response('private'.repeat(100000)),
    new Response('private'),
  ]) {
    let calls = 0
    const cloud = new OllamaCloud('fake', async (url) => {
      if (String(url).endsWith('/chat')) return reply({ supported: 'yes' })
      calls++
      return response
    })
    await assert.rejects(
      cloud.balance(),
      (e) =>
        !String(e).includes('private') && (response.status !== 429 || String(e).includes('1분')),
    )
    await assert.rejects(cloud.balance())
    assert.equal(calls, 1)
    assert.deepEqual(await cloud.approve(1).generate(request), { supported: 'yes' })
  }
})
test('a stalled balance response times out without automatic retry', async (t) => {
  const abort = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => abort.signal)
  let calls = 0
  const cloud = new OllamaCloud('fake', async () => {
    calls++
    return new Response(new ReadableStream())
  })
  const result = cloud.balance()
  abort.abort()
  await assert.rejects(result, /시간/)
  assert.equal(calls, 1)
})

const reviewInput = {
  ...sample,
  workbook: [{ ...sample.workbook[0]!, prompt: '사람들의 점수 합계를 계산하세요.' }],
}

test('cloud-only submissions leave revisions waiting for consent and never claim local work', async (t) => {
  let calls = 0
  const { store, post } = await setup(t, async () => {
    calls++
    return new Response('blocked', { status: 429 })
  })
  const built = await buildLesson(reviewInput, { ...fixtureModel(), name: cloudModelName })
  assert.equal(built.status, 'ready')
  store.install(built.lesson)
  const { id } = store.start(built.lesson.id)
  store.save(id, 0, {
    cursor: 0,
    questionId: 'w1',
    answer: { kind: 'choice', optionId: 'w1-1', guessed: false },
  })
  assert.equal((await post('submit', { id, revision: 1, key: id })).status, 200)
  assert.equal(store.review(id).changes[0]?.preparation, 'waiting')
  assert.notEqual(store.book(built.lesson.id)[0]?.proposal?.state, 'preparing')
  assert.equal((await post('prepareRevisions', { id })).status, 409)
  assert.equal(store.review(id).changes[0]?.preparation, 'waiting')
  assert.equal(calls, 0)
})

for (const direct of [true, false])
  test('visible authors reflect additions and restores, direct=' + direct, async (t) => {
    const store = new StudyStore(':memory:')
    t.after(() => store.close())
    const built = direct
      ? buildDirect(reviewInput)
      : await buildLesson(reviewInput, { ...fixtureModel(), name: cloudModelName })
    assert.equal(built.status, 'ready')
    store.install(built.lesson)
    const lesson = built.lesson.id
    async function append(name: string, paragraph: string, base: number) {
      const { id } = store.start(lesson)
      store.save(id, 0, {
        cursor: 0,
        questionId: 'w1',
        answer: { kind: 'choice', optionId: 'w1-1', guessed: false },
      })
      store.submit(id, 1, id)
      await store.prepareRevisions(
        id,
        {
          name,
          async generate({ stage }) {
            return stage === 'revise'
              ? { anchor: '총점은 평균에 사람 수를 곱해 구한다.', paragraph }
              : { supported: 'yes', useful: 'yes' }
          },
        },
        { retry: true },
      )
      assert.equal(store.review(id).changes[0]?.method, 'model')
      store.apply(id, 'c1', base)
    }
    await append(
      'synthetic',
      '종이에 사람마다 칸을 하나씩 그려 보세요. 각 칸에 평균을 써넣고 모두 더한 값이 바로 총점입니다.',
      1,
    )
    assert.match(store.exportMarkdown(lesson), /v2 · 로컬 AI가 씀/)
    await append(
      cloudModelName,
      '평균을 같은 크기의 묶음으로 생각해 보세요. 인원만큼 묶음을 모아 합치면 총점과 같아집니다.',
      2,
    )
    assert.match(store.exportMarkdown(lesson), /v3 · 로컬 AI · Ollama Cloud가 씀/)
    if (direct)
      assert.equal(store.library()[0]?.provider, '원문에 로컬 AI · Ollama Cloud 설명을 더함')
    store.restore(lesson, 'c1', 3, 2)
    assert.match(store.exportMarkdown(lesson), /v4 · 로컬 AI가 씀/)
    if (direct) assert.equal(store.library()[0]?.provider, '원문에 로컬 AI 설명을 더함')
  })
