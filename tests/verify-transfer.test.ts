import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('offline transfer demo reopens only its synthetic library and removes it after the retry', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'transfer-test-'))
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10 }))
  const run = spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', 'examples/transfer.ts'],
    {
      cwd: new URL('../', import.meta.url),
      env: { TEMP: folder, TMP: folder, TMPDIR: folder },
      encoding: 'utf8',
      timeout: 15000,
    },
  )
  assert.equal(run.status, 0, run.error?.message ?? run.stderr)
  assert.match(run.stdout, /75점.*오답.*v1 → v2/)
  assert.match(run.stdout, /주문.*6천 원.*정답/)
  assert.match(run.stdout, /사흘 뒤.*복습.*매표소/)
  assert.match(run.stdout, /8분.*오답.*30분.*33분.*7분/)
  assert.match(run.stdout, /v2 → v3/)
  assert.match(run.stdout, /사진관.*14장.*정답/)
  assert.match(run.stdout, /다음 날.*\d{4}-\d{2}-\d{2}/)
  assert.deepEqual(readdirSync(folder), [])
})
