import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import type { commands } from '../apps/local/commands.ts'
import { probe, serverModel } from '../adapters/local-server.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { LocalAI } from '../adapters/local-ai.ts'
import { averages, loans } from '../examples/lessons.ts'
import { serve } from '../apps/local/server.ts'

import { fixtureModel, sample } from './import-fixture.ts'
import type { StudyModel } from '../core/model.ts'
async function setup(t: TestContext, model?: StudyModel | LocalAI) {
  const store = new StudyStore(':memory:')
  store.install(averages)
  store.install(loans)
  const app = await serve(store, 0, model)
  t.after(async () => {
    await app.close()
    store.close()
  })
  const headers = { origin: app.url, 'content-type': 'application/json', 'x-study-client': 'local' }
  async function request(
    action: string,
    body: unknown = {},
    extraHeaders: Record<string, string> = {},
  ) {
    return fetch(app.url + '/api/' + action, {
      method: 'POST',
      headers: { ...headers, ...extraHeaders },
      body: JSON.stringify(body),
    })
  }
  return { app, request, store, headers }
}

test('every JSON command rejects missing or mistyped input before doing work', async (t) => {
  const { request } = await setup(t)
  const invalid = {
    localAI: [],
    localAIScan: [],
    localAIClear: [],
    localAISelect: { base: 1, model: 'm' },
    planLogin: { quotaNotice: 'true' },
    planStatus: { session: 0 },
    planCancel: { session: [] },
    planImport: { session: 's', model: 'm', confirmedRequests: 1, form: null },
    cloudBalance: { form: 'private' },
    cloudImport: {},
    cloudRevision: {},
    imports: [],
    import: { ...payload, text: false },
    estimate: { ...payload, workbook: null },
    importDirect: { ...payload, chapter: 0 },
    removeImport: { id: 'a', attempt: '1' },
    removalSummary: {},
    removeLesson: { lesson: 'loans', attempts: 0, versions: 0, draft: 'no' },
    place: { lesson: 'loans', concept: 1 },
    importPreview: {},
    importSource: {},
    cancelImport: { id: 'a' },
    retryImport: { id: 'a' },
    demo: [],
    backup: { path: 'study.sqlite' },
    library: [],
    start: {},
    startReview: {},
    generateReview: {},
    history: {},
    book: {},
    solutions: {},
    export: {},
    resume: {},
    retake: {},
    ended: {},
    review: {},
    save: {
      id: 'a',
      revision: 0,
      cursor: 1,
      questionId: 'q',
      answer: { kind: 'choice', optionId: 'a', guessed: 1 },
    },
    prepareRevisions: {},
    submit: { id: 'a', revision: 0 },
    endForSolutions: { id: 'a', revision: false },
    apply: { id: 'a', concept: 'b', base: 0 },
    previewRestore: { lesson: 'a', concept: 'b', base: 3, target: '1' },
    restore: { lesson: 'a', concept: 'b', base: 0 },
    followUp: { id: 'a' },
    invalidate: { id: 'a', reason: 0 },
  } satisfies Record<keyof typeof commands, unknown>
  for (const [action, data] of Object.entries(invalid)) {
    for (const body of [data, null]) {
      const response = await request(action, body)
      assert.equal(response.status, 400, action)
      assert.deepEqual(await response.json(), { error: '요청 내용을 확인하세요.' }, action)
    }
  }
})

test('HTTP rejects rebinding and raw traversal and sets isolation headers on success and error', async (t) => {
  const { app, request, headers } = await setup(t)
  for (const [path, host, expected] of [
    ['/api/library', 'foreign.test', 403],
    ['/fonts/../main.js', new URL(app.url).host, 404],
    ['/fonts/%2e%2e%2fpackage.json', new URL(app.url).host, 404],
  ] as const) {
    const status = await new Promise((resolve, reject) => {
      httpRequest(app.url, { path, headers: { host } }, (res) => {
        res.resume()
        resolve(res.statusCode)
      })
        .on('error', reject)
        .end()
    })
    assert.equal(status, expected)
  }
  const missing = await fetch(app.url + '/api/library', {
    method: 'POST',
    headers: { origin: app.url, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(missing.status, 403)
  const malformed = await fetch(app.url + '/api/library', { method: 'POST', headers, body: '{' })
  assert.equal(malformed.status, 400)
  assert.deepEqual(await malformed.json(), { error: '요청 내용을 확인하세요.' })
  for (const [action, status, error] of [
    ['__proto__', 404, '지원하지 않는 작업입니다.'],
    ['toString', 404, '지원하지 않는 작업입니다.'],
    ['importDirect', 413, '요청 크기를 줄여 주세요.'],
  ] as const) {
    const res = await request(
      action,
      action === 'importDirect' ? { text: 'x'.repeat(5 * 1024 * 1024) } : {},
    )
    assert.equal(res.status, status)
    assert.deepEqual(await res.json(), { error })
  }
  for (const res of [missing, malformed, await request('library'), await fetch(app.url)]) {
    assert.match(
      res.headers.get('content-security-policy') ?? '',
      /default-src 'none'.*frame-ancestors 'none'/,
    )
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin')
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin')
  }
})

test('HTTP boundary rejects foreign origins, browser form submissions, unknown actions and malformed inputs', async (t) => {
  const { app, request, store } = await setup(t)
  assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(
    (await request('start', { lesson: 'loans' }, { origin: 'https://example.test' })).status,
    403,
  )
  assert.equal(
    (await request('start', { lesson: 'loans' }, { 'content-type': 'text/plain' })).status,
    415,
  )
  assert.equal((await request('start', { lesson: 'loans' }, { 'x-study-client': '' })).status, 403)
  assert.equal((await request('constructor')).status, 404)
  assert.equal((await request('start', { lesson: 1 })).status, 400)
  assert.equal((await request('start', { lesson: 'loans', answer: 'spoof' })).status, 400)
  assert.equal((await request('start', { lesson: 'x'.repeat(70000) })).status, 413)
  assert.equal((await fetch(app.url + '/api/solutions?lesson=loans')).status, 405)
  assert.ok(store.library().every((row) => !row.draft))
})

test('HTTP study path separates pre-submit data from solutions, maintains concurrency and reopens verified text', async (t) => {
  const { request } = await setup(t)
  const res = await request('start', { lesson: 'loans' })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const draft = (await res.json()) as { id: string }
  assert.doesNotMatch(JSON.stringify(draft), /correctId|reason|solution|followUp/)
  const id = draft.id
  assert.equal((await request('book', { lesson: 'loans' })).status, 409)
  assert.equal((await request('solutions', { lesson: 'loans' })).status, 409)
  assert.equal((await request('submit', { id, revision: 0, key: 'k' })).status, 409)
  const edit = { id, revision: 0, cursor: 0, questionId: 'l1', answer: { kind: 'unknown' } }
  assert.equal((await request('save', edit)).status, 200)
  assert.equal((await request('save', edit)).status, 409)
  const submitted = await request('submit', { id, revision: 1, key: 'k' })
  assert.equal(submitted.status, 200)
  const review = (await (await request('review', { id })).json()) as {
    changes: { previewId: string }[]
    questions: { correctId: string }[]
  }
  assert.equal(review.questions[0]?.correctId, 'next')
  const change = { id, concept: 'due', base: 1, previewId: review.changes[0]!.previewId }
  assert.equal((await request('apply', { ...change, previewId: 'stale' })).status, 409)
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await (await request('apply', change)).json(), { version: 2 })
  assert.match(await (await request('export', { lesson: 'loans' })).text(), /달력/)
  assert.deepEqual(
    await (
      await request('restore', { lesson: 'loans', concept: 'due', base: 2, target: 1 })
    ).json(),
    { version: 3 },
  )
  const previous = { lesson: 'loans', concept: 'due', base: 3, target: 2 }
  const response = await request('previewRestore', previous)
  assert.equal(response.status, 200)
  assert.match((await response.json()).explanation, /달력/)
  for (const target of [0, 3, 4])
    assert.equal((await request('previewRestore', { ...previous, target })).status, 409)
  assert.equal((await request('invalidate', { id, reason: '착오' })).status, 200)
  assert.equal((await request('previewRestore', previous)).status, 409)
  assert.equal((await request('review', { id })).status, 409)
})

test('unexpected failures are not shared with clients based on message language', async (t) => {
  const { store, request } = await setup(t)
  const log = t.mock.method(console, 'error', () => {})
  store.library = () => {
    throw new TypeError('비공개 파일 이름\nSELECT * FROM study /private/file')
  }
  const result = await request('library')
  assert.equal(result.status, 500)
  assert.deepEqual(await result.json(), {
    error: '처리 결과를 확인하지 못했습니다. 저장 상태를 다시 확인하세요.',
  })
  assert.deepEqual(
    log.mock.calls.map((call) => call.arguments),
    [['library TypeError']],
  )
})

test('runtime thinking options apply to probe and generation, with one plain retry on 400', async () => {
  for (const runtime of ['ollama', 'llama-server', 'lmstudio'] as const) {
    const choice = { base: 'http://127.0.0.1:8080', model: 'small', runtime }
    const requests: Record<string, unknown>[] = []
    const fetcher: typeof fetch = async (url, init) => {
      if (String(url).endsWith('/api/tags')) return Response.json({ models: [{ name: 'small' }] })
      if (String(url).endsWith('/api/version')) return Response.json({ version: '1.0' })
      if (!init?.body) return new Response(null, { status: 404 })
      const body = JSON.parse(String(init?.body))
      requests.push(body)
      if ('reasoning_effort' in body || 'chat_template_kwargs' in body)
        return new Response(null, { status: 400 })
      return Response.json({ choices: [{ message: { content: '{"ok":"yes"}' } }] })
    }
    await probe(choice, fetcher, new AbortController().signal)
    await serverModel({ ...choice, fetch: fetcher }).generate({
      stage: 'teach',
      system: '',
      schema: {},
      data: {},
    })
    for (const max of [512, 2400]) {
      const posts = requests.filter((body) => body.max_tokens === max)
      const options =
        runtime === 'ollama'
          ? { reasoning_effort: 'none' }
          : runtime === 'llama-server'
            ? { chat_template_kwargs: { enable_thinking: false } }
            : {}
      assert.equal(posts.length, Object.keys(options).length + 1)
      const plain = posts.at(-1)!
      assert.ok(!('reasoning_effort' in plain || 'chat_template_kwargs' in plain))
      assert.deepEqual(posts[0], { ...plain, ...options })
    }
  }
})

test('reasoning-only and truncated probes explain the model limit without exposing its text', async () => {
  for (const first of [
    { message: { content: ' ', reasoning: 'private' } },
    { message: { content: null, reasoning_content: 'private' } },
    { finish_reason: 'length', message: { content: '{"ok":' } },
  ]) {
    await assert.rejects(
      probe(
        { ...choice, runtime: 'ollama' },
        async () => Response.json({ choices: [first] }),
        new AbortController().signal,
      ),
      {
        message:
          '이 모델은 답하기 전에 길게 생각해서 교재를 만들기 어려워요. 생각하지 않는 모델을 골라 주세요.',
      },
    )
  }
})

test('incompatible runtimes never retry plain requests or errors other than 400', async () => {
  for (const [runtime, status, count] of [
    ['ollama', 400, 2],
    ['llama-server', 503, 1],
    ['lmstudio', 400, 1],
  ] as const) {
    let calls = 0
    await assert.rejects(
      probe(
        { ...choice, runtime },
        async () => {
          calls++
          return new Response(null, { status })
        },
        new AbortController().signal,
      ),
      /형식/,
    )
    assert.equal(calls, count)
  }
})
const payload = {
  course: sample.course,
  chapter: sample.chapter,
  name: sample.source.name,
  text: sample.source.text,
  workbook: sample.workbook,
}
const choice = { base: 'http://127.0.0.1:8080', model: 'small' }
function localWithProbe(fallback: StudyModel, probe?: () => Promise<void>) {
  return new LocalAI({
    fallback,
    fallbackLabel: 'GGUF',
    candidates: [{ base: choice.base }],
    async fetch(url) {
      const path = new URL(String(url)).pathname
      if (path === '/v1/models')
        return Response.json({ data: [{ id: choice.model, owned_by: 'llamacpp' }] })
      if (path !== '/v1/chat/completions') return new Response(null, { status: 404 })
      await probe?.()
      return Response.json({ choices: [{ message: { content: '{"ok":"yes"}' } }] })
    },
  })
}

test('local AI commands validate input, await selection and remain available during exams', async (t) => {
  const { request } = await setup(t, localWithProbe(fixtureModel()))
  await request('start', { lesson: 'loans' })
  const cli = { configured: true, source: 'cli', label: 'GGUF' }
  assert.deepEqual(await (await request('localAI')).json(), cli)
  assert.deepEqual((await (await request('imports')).json()).local, cli)
  for (const action of ['localAI', 'localAIScan', 'localAIClear', 'localAISelect'])
    assert.equal((await request(action, { ...choice, extra: true })).status, 400)
  assert.equal((await request('localAISelect', { ...choice, model: 42 })).status, 400)
  assert.equal((await request('localAISelect', { ...choice, model: 'missing' })).status, 409)
  assert.deepEqual(await (await request('localAIScan')).json(), [
    { base: choice.base, runtime: 'llama-server', models: [{ id: 'small', remote: false }] },
  ])
  const status = await (await request('localAISelect', choice)).json()
  assert.equal(status.source, 'server')
  assert.deepEqual((await (await request('imports')).json()).local, status)
  assert.equal((await request('book', { lesson: 'loans' })).status, 409)
  assert.deepEqual(await (await request('localAIClear')).json(), cli)
  const custom = await request('localAISelect', { ...choice, base: 'http://127.0.0.1:4321' })
  assert.equal((await custom.json()).label, 'llama-server · small')
})

test('an import prevents a model switch even when it starts during the probe', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const local = localWithProbe(
    {
      name: 'cli',
      async generate(_, signal) {
        await new Promise((resolve) => signal!.addEventListener('abort', resolve, { once: true }))
        signal!.throwIfAborted()
      },
    },
    async () => {
      started.resolve()
      await release.promise
    },
  )
  const { request } = await setup(t, local)
  assert.equal((await request('localAI')).status, 200)
  const switching = request('localAISelect', choice)
  await started.promise
  const job = await (await request('import', payload)).json()
  release.resolve()
  assert.equal(job.state, 'running')
  assert.equal((await switching).status, 409)
  for (const [action, data] of [
    ['localAIClear', {}],
    ['localAISelect', choice],
  ] as const) {
    const result = await request(action, data)
    assert.equal(result.status, 409)
    assert.match((await result.json()).error, /교재/)
  }
  assert.equal(local.status().source, 'cli')
  await request('cancelImport', { id: job.id, attempt: job.attempt })
  assert.equal((await request('localAISelect', choice)).status, 200)
  const next = await (await request('import', payload)).json()
  assert.notEqual(next.id, job.id)
  assert.equal(next.provider, 'local')
})

test('feedback keeps its model for the job and later jobs share the serial queue', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const results: unknown[] = []
  const local = localWithProbe({
    name: 'cli',
    async generate() {
      started.resolve()
      await release.promise
      return 'cli'
    },
  })
  const { store, request } = await setup(t, local)
  assert.equal((await request('localAI')).status, 200)
  const done = Promise.withResolvers<void>()
  store.prepareRevisions = async (_, model) => {
    for (let i = 0; i < 2; i++) {
      const result = await model!.generate({ stage: 'revise', system: '', data: {}, schema: {} })
      results.push(result)
      if (results.length === 4) done.resolve()
    }
  }
  const { id } = await (await request('start', { lesson: 'loans' })).json()
  await request('save', {
    id,
    revision: 0,
    cursor: 0,
    questionId: 'l1',
    answer: { kind: 'unknown' },
  })
  await request('submit', { id, revision: 1, key: 'k' })
  await started.promise
  const selection = await request('localAISelect', choice)
  await request('prepareRevisions', { id })
  release.resolve()
  assert.equal(selection.status, 200)
  await done.promise
  assert.deepEqual(results, ['cli', { ok: 'yes' }, 'cli', { ok: 'yes' }])
})
test('import API is local only and rejects runtime paths, invalid data, and unsupported models', async (t) => {
  const off = await setup(t)
  assert.equal((await off.request('imports')).status, 200)
  assert.equal((await off.request('cloudBalance')).status, 409)
  assert.equal((await off.request('import', payload)).status, 409)
  const { request } = await setup(t, fixtureModel())
  assert.equal((await request('import', payload, { origin: 'https://example.org' })).status, 403)
  for (const patch of [
    { binary: 'model' },
    { name: '../notes.txt' },
    { name: 'C:\\notes.txt' },
    { workbook: [{ ...sample.workbook[0], answer: 'C' }] },
    { workbook: [{ ...sample.workbook[0], key: 'X' }] },
    { text: '\u0000' },
    { text: 'a'.repeat(6001) },
    { text: '\ud800' },
  ]) {
    assert.ok([400, 409].includes((await request('import', { ...payload, ...patch })).status))
  }
  assert.deepEqual((await (await request('imports')).json()).jobs, [])
})
test('import API supports a recoverable upload without leaking answers through the summary', async (t) => {
  const { request } = await setup(t, fixtureModel())
  const job = await (await request('import', payload)).json()
  assert.equal(job.state, 'running')
  assert.equal((await (await request('import', payload)).json()).id, job.id)
  const summary = await (await request('imports')).json()
  assert.equal(summary.local.configured, true)
  assert.equal(JSON.stringify(summary).includes(payload.text), false)
  assert.equal(JSON.stringify(summary).includes(payload.workbook[0]!.prompt), false)
  assert.equal((await request('cancelImport', { id: job.id, attempt: job.attempt })).status, 200)
  assert.deepEqual(await (await request('importSource', { id: job.id })).json(), payload)
  assert.equal((await request('retryImport', { id: job.id, attempt: job.attempt })).status, 200)
})

test('the chapter API bounds work, rejects unresolved questions, and validates the multi-section budget before login consumption', async (t) => {
  const { multi } = await import('./multi-fixture.ts')
  const { request } = await setup(t, fixtureModel())
  const form = { ...payload, text: multi.source.text, workbook: multi.workbook }
  for (const body of [
    { ...form, workbook: payload.workbook },
    { ...form, text: '## 단원\n자료\n'.repeat(31) },
    { ...form, workbook: [{ ...form.workbook[0], section: 3 }] },
  ]) {
    assert.equal((await request('import', body)).status, 409)
  }
  const cloud = { form, session: 'fake', model: 'fake', confirmedRequests: 8 }
  assert.equal((await request('planImport', cloud)).status, 400)
  assert.equal((await request('planImport', { ...cloud, confirmedRequests: 12 })).status, 409)
  assert.equal((await request('import', form)).status, 200)
})

test('an ephemeral port blocked by browsers is released before advertising the local URL', async (t) => {
  const { Server } = await import('node:http')
  const address = t.mock.method(Server.prototype, 'address')
  for (const [call, port] of [6000, 10080].entries())
    address.mock.mockImplementationOnce(
      () => ({ address: '127.0.0.1', family: 'IPv4', port }),
      call,
    )
  const { app, request } = await setup(t)
  assert.ok(!['6000', '10080'].includes(new URL(app.url).port))
  assert.equal((await request('library')).status, 200)
})

test('direct commands validate notes, require every key, guard drafts and verify deletion', async (t) => {
  const { request } = await setup(t)
  const q = sample.workbook[0]!
  const form = { ...payload, workbook: [{ ...q, note: '  내 해설  ' }] }
  const five = { ...q, options: [...q.options, '추가'], key: 'E' }
  assert.equal((await request('estimate', { ...payload, workbook: [five] })).status, 200)
  for (const item of [
    { ...q, key: 'E' },
    { ...five, key: 'F' },
    { ...five, options: [...five.options, '여섯'] },
  ]) {
    for (const action of ['estimate', 'import', 'importDirect'])
      assert.equal((await request(action, { ...payload, workbook: [item] })).status, 400)
  }
  for (const note of [3, null, '가'.repeat(4001), '\0']) {
    for (const action of ['estimate', 'import', 'importDirect'])
      assert.equal((await request(action, { ...payload, workbook: [{ ...q, note }] })).status, 400)
  }
  assert.equal((await request('estimate', form)).status, 200)
  const { key, ...noKey } = q
  const held = await request('importDirect', {
    ...payload,
    workbook: [noKey, { ...noKey, number: 7 }],
  })
  assert.equal(held.status, 409)
  assert.match((await held.json()).error, /1번.*7번.*정답표가 있어야 바로 채점할 수 있어요/)
  const { lesson } = await (await request('importDirect', form)).json()
  assert.ok(lesson)
  assert.deepEqual(await (await request('importDirect', form)).json(), { lesson })
  assert.equal((await (await request('solutions', { lesson })).json())[0].solution, '내 해설')
  assert.equal((await request('place', { lesson, concept: 'c1' })).status, 200)
  const { id } = await (await request('start', { lesson })).json()
  assert.equal(
    (await request('importDirect', { ...form, chapter: '다른 제목', workbook: [] })).status,
    409,
  )
  assert.equal(
    (
      await request('save', {
        id,
        revision: 0,
        cursor: 0,
        questionId: 'w1',
        answer: { kind: 'unknown' },
      })
    ).status,
    200,
  )
  assert.equal((await request('submit', { id, revision: 1, key: id })).status, 200)
  assert.equal((await request('retake', { id })).status, 200)
  assert.deepEqual(await (await request('removalSummary', { lesson })).json(), {
    attempts: 2,
    versions: 0,
    draft: true,
  })
  const announced = { lesson, attempts: 2, versions: 0, draft: true }
  assert.equal((await request('removeLesson', { ...announced, attempts: 1 })).status, 409)
  assert.equal((await request('removeLesson', announced)).status, 200)
  assert.equal((await request('book', { lesson })).status, 409)
  assert.equal(
    (await request('importDirect', { ...payload, text: '가'.repeat(24000), workbook: [] })).status,
    200,
  )
})

test('100 direct questions survive storage, grading and retake while AI stays at 30', async (t) => {
  const { request } = await setup(t)
  const workbook = Array.from({ length: 100 }, (_, i) => ({
    number: i + 1,
    prompt: '비가 온 날은 며칠인가요?',
    options: ['하루', '이틀', '사흘', '나흘'],
    key: 'B',
    note: '비공개 해설' + '가'.repeat(1900),
  }))
  const form = { ...payload, workbook }
  assert.ok(Buffer.byteLength(JSON.stringify(form)) > 512 * 1024)
  const aiForm = { ...form, workbook: workbook.map((q) => ({ ...q, note: '' })) }
  for (const action of ['estimate', 'import'])
    assert.equal((await request(action, aiForm)).status, 400)
  assert.equal(
    (
      await request('planImport', {
        form: aiForm,
        session: 'fake',
        model: 'fake',
        confirmedRequests: 204,
      })
    ).status,
    400,
  )
  assert.deepEqual(
    await (await request('estimate', { ...form, workbook: workbook.slice(0, 30) })).json(),
    { requests: 64 },
  )
  assert.equal(
    (
      await request('importDirect', {
        ...form,
        workbook: [...workbook, { ...workbook[0], number: 101 }],
      })
    ).status,
    400,
  )
  const installed = await request('importDirect', form)
  assert.equal(installed.status, 200)
  const { lesson } = await installed.json()
  assert.equal((await (await request('solutions', { lesson })).json()).length, 100)
  const draft = await (await request('start', { lesson })).json()
  assert.equal(draft.items.length, 100)
  assert.doesNotMatch(JSON.stringify(draft), /correctId|비공개 해설|solution/)
  const { id } = draft
  for (let i = 0; i < 100; i++) {
    const saved = await request('save', {
      id,
      revision: i,
      cursor: i,
      questionId: 'w' + (i + 1),
      answer: { kind: 'unknown' },
    })
    assert.equal(saved.status, 200)
    await saved.json()
  }
  const graded = await request('submit', { id, revision: 100, key: id })
  assert.equal(graded.status, 200)
  const review = await (await request('review', { id })).json()
  assert.deepEqual(review.report.score, { correct: 0, denominator: 100 })
  assert.equal(review.questions.length, 100)
  assert.equal(review.questions[99].correctId, 'w100-2')
  const retry = await (await request('retake', { id })).json()
  assert.equal(retry.items.length, 100)
  assert.doesNotMatch(JSON.stringify(retry), /correctId|비공개 해설|solution/)
  for (const action of ['book', 'history', 'solutions', 'export'])
    assert.equal((await request(action, { lesson })).status, 409)
  assert.equal((await request('review', { id })).status, 409)
})

test('AI upload keeps trimmed notes, omits blank ones and allows removing a cancelled job', async (t) => {
  const { request } = await setup(t, fixtureModel())
  const q = sample.workbook[0]!
  const { id, attempt } = await (
    await request('import', {
      ...payload,
      workbook: [
        { ...q, note: '  해설  ' },
        { ...q, number: 2, note: '   ' },
      ],
    })
  ).json()
  assert.equal((await request('cancelImport', { id, attempt })).status, 200)
  const original = await (await request('importSource', { id })).json()
  assert.deepEqual(original.workbook, [
    { ...q, note: '해설' },
    { ...q, number: 2 },
  ])
  assert.equal((await request('removeImport', { id, attempt })).status, 200)
  assert.equal((await request('importSource', { id })).status, 409)
})

test('an AI import of material being solved is refused before a job can report on its key', async (t) => {
  const { request } = await setup(t, fixtureModel())
  const { lesson } = await (await request('importDirect', payload)).json()
  await request('start', { lesson })
  for (const key of ['A', 'C']) {
    const guess = {
      ...payload,
      chapter: key,
      workbook: payload.workbook.map((q) => ({ ...q, key })),
    }
    assert.equal((await request('import', guess)).status, 409)
  }
  assert.deepEqual((await (await request('imports')).json()).jobs, [])
})
