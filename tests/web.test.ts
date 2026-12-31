import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'

test('local page serves only the compiled reader, never the server source or stored answers', async (t) => {
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0)
  t.after(async () => {
    await app.close()
    store.close()
  })
  const home = await fetch(app.url)
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
  assert.match(home.headers.get('content-security-policy') ?? '', /script-src 'self'/)
  assert.match(await home.text(), /lang="ko"/)
  for (const [path, type] of [
    ['/main.js', 'javascript'],
    ['/main.css', 'css'],
  ] as const) {
    const r = await fetch(app.url + path)
    assert.equal(r.status, 200)
    assert.ok(r.headers.get('content-type')?.includes(type))
    // Explanations read the server's .correctId field. No asset may define keys or include answer data.
    const source = await r.text()
    assert.equal(
      /correctId["']?\s*:|\ba75\b|\ba80\b|node:sqlite|total-next|p6-next/.test(source),
      false,
    )
  }
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    const notice = await fetch(app.url + '/' + file)
    assert.equal(notice.status, 200)
    assert.equal(notice.headers.get('content-type'), 'text/plain; charset=utf-8')
    assert.equal(await notice.text(), readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  }
  for (const path of [
    '/data/notes.sqlite',
    '/package.json',
    '/apps/local/server.ts',
    '/main.js.map',
    '/fonts/%2e%2e%2fpackage.json',
    '/.env',
  ]) {
    assert.equal((await fetch(app.url + path)).status, 404)
  }
})
test('a fresh store is empty and explicit demo loading is same-origin, repeatable and survives restart', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'shelf-'))
  const file = join(root, 'book.sqlite')
  let store = new StudyStore(file)
  const app = await serve(store, 0)
  t.after(async () => {
    await app.close()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const load = (origin: string) =>
    fetch(app.url + '/api/demo', {
      method: 'POST',
      headers: { origin, 'x-study-client': 'local', 'content-type': 'application/json' },
      body: '{}',
    })
  assert.equal((await load('https://example.test')).status, 403)
  assert.deepEqual(store.library(), [])
  assert.equal((await load(app.url)).status, 200)
  const result = await load(app.url)
  assert.deepEqual(await result.json(), store.library())
  store.close()
  store = new StudyStore(file)
  assert.deepEqual(
    store.library().map((x) => x.id),
    ['chemistry'],
  )
})
