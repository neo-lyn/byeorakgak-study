import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chemistry } from '../examples/chemistry.ts'
import type { chemistryTour } from '../scripts/chemistry-tour.ts'

const root = resolve(import.meta.dirname, '..')
const folder = join(root, 'site')
const html = readFileSync(join(folder, 'index.html'), 'utf8')

function embedded(name: string) {
  const value = html.split('id="' + name + '">')[1]?.split('</script>')[0]
  assert.ok(value, name)
  return value
}

test('the Pages artifact opens as one offline file without the HTTP client', () => {
  assert.deepEqual(readdirSync(folder), ['index.html'])
  assert.ok(html.includes("default-src 'none'; connect-src 'none'; img-src data:; font-src data:"))
  assert.ok(!html.includes('x-study-client'))
  assert.ok(!html.includes('node:sqlite'))
  assert.ok(!/<script[^>]+src=|<link[^>]+stylesheet/.test(html))
})

test('the portable tour carries the original font, downloadable lesson and both notices', () => {
  const font = readFileSync(
    join(root, 'node_modules/pretendard/dist/web/variable/woff2/PretendardVariable.woff2'),
  )
  assert.ok(html.includes(font.toString('base64')))
  for (const [name, path] of [
    ['note', 'examples/chemistry.md'],
    ['license', 'LICENSE'],
    ['notices', 'THIRD_PARTY_NOTICES.md'],
  ] as const) {
    const encoded = embedded(name).split(',')[1]
    assert.ok(encoded)
    assert.deepEqual(Buffer.from(encoded, 'base64'), readFileSync(join(root, path)))
  }
})

test('the walkthrough starts with a blank book, applies the correction and schedules the same-day retest for tomorrow', () => {
  const { first, water, revised, ammonia } = JSON.parse(embedded('lesson')) as ReturnType<
    typeof chemistryTour
  >
  assert.equal(first.book.id, chemistry.id)
  assert.equal(first.book.latest, null)
  assert.deepEqual(water.blank.answers, {})
  assert.deepEqual(water.result.data.questions, chemistry.questions)
  assert.equal(water.result.data.report.counts.incorrect, 1)
  assert.equal(water.selected.answers.water?.kind, 'choice')
  assert.equal(revised.chapter[0]?.version, 2)
  assert.equal(revised.chapter[0]?.explanation, water.result.data.changes[0]?.after)
  assert.deepEqual(ammonia.result.data.questions, [chemistry.sections[0]!.followUp])
  assert.equal(ammonia.result.data.report.counts.correct, 1)
  assert.equal(ammonia.result.book.sections[0]!.review?.interval, 1)
})
