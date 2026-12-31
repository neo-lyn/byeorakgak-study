import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

test('the offline demo shows actual results, restored passages and transfer tasks for both chapters', () => {
  const output = execFileSync(process.execPath, ['examples/replay.ts'], { encoding: 'utf8' })
  assert.match(output, /합성/)
  assert.match(output, /1\/3/)
  assert.match(output, /82\.5점/)
  assert.match(output, /주문/)
  assert.match(output, /휴관일/)
  assert.match(output, /목요일/)
  assert.equal(output.match(/v1 → v2/g)?.length, 2)
})
