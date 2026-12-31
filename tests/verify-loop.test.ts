import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

test('offline demo verifies the learning loop and rejects a genuine but unrelated citation', () => {
  const run = spawnSync(process.execPath, ['--no-warnings', 'examples/verify-loop.ts'], {
    cwd: new URL('../', import.meta.url),
    env: {},
    encoding: 'utf8',
    timeout: 15000,
  })
  assert.equal(run.status, 0, run.error?.message ?? run.stderr)
  assert.match(run.stdout, /합성 응답.*모델 호출 0회/)
  assert.match(run.stdout, /첫 풀이.*7장.*오답.*12장/)
  assert.match(run.stdout, /승인 전.*v1.*거절/)
  assert.match(run.stdout, /승인 재현.*v1 → v2/)
  assert.match(run.stdout, /새 사례.*30석.*정답/)
  assert.match(run.stdout, /당일 정답.*다음 날/)
  assert.match(run.stdout, /복수 후보.*보류/)
  assert.match(run.stdout, /후보 없음.*보류/)
  assert.match(run.stdout, /원문.*정답표.*일치/)
  assert.match(run.stdout, /근거 불일치.*보류.*등록 0권/)
})
