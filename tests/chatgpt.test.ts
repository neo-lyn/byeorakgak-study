import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LocalAI } from '../adapters/local-ai.ts'
import { StudyStore } from '../adapters/study-store.ts'
import { commands } from '../apps/local/commands.ts'
import { ImportService } from '../apps/local/imports.ts'
import { fixtureModel, sample } from './import-fixture.ts'
import type { StudyModel } from '../core/model.ts'
import { mockLogin } from './mock-login.ts'
const req = {
  stage: 'teach' as const,
  system: 'teach',
  schema: { type: 'object' },
  data: { source: '원문' },
}
const callback = 'http://127.0.0.1:4180/auth/callback'

function registration(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'plan-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'plan-registration.json')
}

test('truncated or malformed registrations are replaced on login', async (t) => {
  const file = registration(t)
  for (const broken of [
    '{"host":',
    'null',
    '{"host":"invalid"}',
    '{"host":"29f86ef7-ef66-49d5-b2dc-b4291e98f992","client":"old"}',
  ]) {
    writeFileSync(file, broken)
    const login = await mockLogin('', file)
    const { session, url } = login.begin(callback)
    assert.equal(new URL(url).searchParams.get('client_id'), 'dynamic_agent_client')
    await login.finish()
    assert.equal(login.app.status(session).state, 'ready')
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).client, 'oaiapp_testing')
    login.app.close()
  }
})

test('only a verified account change clears the registration and requires a fresh login', async (t) => {
  const file = registration(t)
  const first = await mockLogin('', file)
  first.begin(callback)
  await first.finish()
  first.app.close()
  const saved = readFileSync(file, 'utf8')
  const invalid = await mockLogin('nonce', file, 'different')
  invalid.begin(callback)
  await invalid.finish()
  assert.equal(readFileSync(file, 'utf8'), saved)
  invalid.app.close()
  const next = await mockLogin('', file, 'different')
  const { session, url } = next.begin(callback)
  assert.equal(new URL(url).searchParams.get('client_id'), 'oaiapp_testing')
  await next.finish()
  assert.deepEqual(next.app.status(session), {
    state: 'error',
    message: '전에 연결한 계정과 달라요. 이 계정으로 쓰려면 한 번 더 로그인해 주세요.',
  })
  assert.throws(() => next.app.take(session, 'gpt-test', 6))
  assert.equal(
    next.calls.some((c) => c.url.endsWith('/models')),
    false,
  )
  assert.equal(existsSync(file), false)
  const retry = next.begin(callback)
  assert.equal(new URL(retry.url).searchParams.get('client_id'), 'dynamic_agent_client')
  await next.finish()
  assert.equal(next.app.status(retry.session).state, 'ready')
  assert.notEqual(JSON.parse(readFileSync(file, 'utf8')).host, JSON.parse(saved).host)
  next.app.close()
})

for (const conflict of ['another', 'running', 'ready']) {
  test('planImport preserves login when the existing job is ' + conflict, async (t) => {
    const store = new StudyStore(':memory:')
    const imports = new ImportService(store, { ...fixtureModel(), name: 'chatgpt-gpt-test' })
    const { app: plan, begin, finish, calls } = await mockLogin('fixture')
    t.after(async () => {
      await imports.close()
      plan.close()
      store.close()
    })
    const { session } = begin(callback)
    await finish()
    const context = {
      store,
      imports,
      plan,
      callback,
      local: new LocalAI(),
      startFeedback() {},
      currentModel: () => undefined,
      signal: new AbortController().signal,
    }
    const { course, chapter, source, workbook } = sample
    const form = { course, chapter, name: source.name, text: source.text, workbook }
    const data = {
      form,
      session,
      model: 'gpt-test',
      confirmedRequests: commands.estimate(context, form).requests,
    }
    const existing = imports.start(
      conflict === 'another' ? { ...sample, chapter: '다른 단원' } : sample,
    )
    if (conflict === 'ready') await imports.idle()
    const reason =
      conflict === 'ready' ? /이미.*서재/ : conflict === 'running' ? /이미.*만들고/ : /다른 교재/
    assert.throws(() => commands.planImport(context, data), reason)
    assert.equal(plan.status(session).state, 'ready')
    assert.equal(calls.length, 3)
    if (conflict !== 'ready') imports.cancel(existing.id, existing.attempt)
    const job = commands.planImport(context, { ...data, form: { ...form, chapter: '새 단원' } })
    assert.equal(job.state, 'running')
    assert.equal(plan.status(session).state, 'error')
    assert.throws(() => commands.planImport(context, data), /로그인/)
    await imports.idle()
    assert.equal(store.imports.get(job.id).state, 'ready')
  })
}
test('a refused launch cannot reuse the model or spend the login twice', async () => {
  const { app, begin, finish, calls } = await mockLogin()
  const { session } = begin(callback)
  await finish()
  let rejected: StudyModel | undefined
  assert.throws(
    () =>
      app.take(session, 'gpt-test', 1, (model) => {
        rejected = model
        assert.throws(() => app.take(session, 'gpt-test', 1))
        throw Error('busy')
      }),
    /busy/,
  )
  await assert.rejects(rejected!.generate(req))
  assert.equal(calls.length, 3)
  assert.equal(app.status(session).state, 'ready')
  assert.deepEqual(await app.take(session, 'gpt-test', 1).generate(req), { ok: 'yes' })
})

test('OAuth consumes state once, validates PKCE, signature, plan permission and binds each short connection to one upload', async () => {
  const { app, calls, finish, begin } = await mockLogin()
  const { session, url } = begin(callback)
  const query = new URL(url).searchParams
  assert.equal(calls.length, 0)
  assert.equal(query.get('client_id'), 'dynamic_agent_client')
  assert.equal(query.get('code_challenge_method'), 'S256')
  assert.throws(() => app.take(session, 'gpt-test', 7))
  await finish('wrong')
  assert.equal(calls.length, 0)
  await finish()
  assert.equal(app.status(session).state, 'ready')
  await finish()
  assert.equal(calls.length, 3)
  assert.equal(
    createHash('sha256')
      .update(new URLSearchParams(calls[0]!.body).get('code_verifier')!)
      .digest('base64url'),
    query.get('code_challenge'),
  )
  assert.equal(JSON.stringify(app.status(session)).includes('access-secret'), false)
  assert.throws(() => app.take(session, 'fake', 7))
  const model = app.take(session, 'gpt-test', 1)
  assert.throws(() => app.take(session, 'gpt-test', 1))
  assert.deepEqual(await model.generate(req), { ok: 'yes' })
  await assert.rejects(model.generate(req))
  assert.equal(calls.length, 4)
  const body = JSON.parse(calls.at(-1)!.body)
  assert.equal(body.store, false)
  assert.equal(body.stream, true)
  assert.equal(body.instructions, 'teach')
  assert.deepEqual(JSON.parse(body.input[0].content), req.data)
})
for (const fail of ['scope', 'nonce', 'signature', 'denied', 'issuer', 'audience', 'expired']) {
  test('no inference on invalid sign-in · ' + fail, async () => {
    const { app, calls, begin, finish } = await mockLogin(fail)
    const { session } = begin(callback)
    await finish()
    assert.equal(app.status(session).state, 'error')
    assert.throws(() => app.take(session, 'gpt-test', 1))
    assert.ok(!calls.some((c) => c.url.includes('/v1/')))
  })
}
for (const fail of ['limit', 'truncated', 'failed']) {
  test('never retries or accepts incomplete results · ' + fail, async () => {
    const { app, calls, begin, finish } = await mockLogin(fail)
    const { session } = begin(callback)
    await finish()
    const model = app.take(session, 'gpt-test', 7)
    await assert.rejects(model.generate(req), fail === 'limit' ? /한도/ : /완료/)
    assert.equal(calls.length, 4)
  })
}

test('a fresh plan confirmation can retry the same failed upload once after quota recovery', async () => {
  const store = new StudyStore(':memory:')
  const imports = new ImportService(store)
  try {
    const { app, calls, begin, finish } = await mockLogin('limit')
    for (const attempt of [1, 2]) {
      const { session } = begin(callback)
      await finish()
      const job = imports.start(sample, app.take(session, 'gpt-test', 6))
      await imports.idle()
      assert.equal(job.attempt, attempt)
      assert.equal(imports.list()[0]?.state, 'failed')
      assert.equal(calls.filter((c) => c.url.endsWith('/responses')).length, attempt)
      assert.throws(() => app.take(session, 'gpt-test', 6))
      assert.throws(() => imports.retry(job.id, attempt))
    }
  } finally {
    await imports.close()
    store.close()
  }
})
