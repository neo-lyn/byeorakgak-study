import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const read = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const normalize = (license: string) => license.trim().replace(/\s+/g, ' ')

test('the web build carries the project license and the complete third-party notices', () => {
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.private, true)
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.equal(read('dist/' + file), read(file))
  }
})

test('redistribution notices cover the bundled libraries and typeface', () => {
  const notices = normalize(read('THIRD_PARTY_NOTICES.md'))
  // The build records which packages esbuild put in the bundle, so a new one cannot ship without its notice.
  const bundled: string[] = JSON.parse(read('dist/bundled-packages.json'))
  assert.ok(bundled.includes('react') && bundled.includes('pretendard'))
  for (const dependency of bundled) {
    const filename = dependency === 'pretendard' ? 'dist/LICENSE.txt' : 'LICENSE'
    const license = normalize(read('node_modules/' + dependency + '/' + filename))
    assert.ok(license && notices.includes(license), 'check the installed license for ' + dependency)
  }
})
