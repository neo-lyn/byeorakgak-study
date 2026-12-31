import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'
import { importNotes } from '../scripts/import.ts'
import { installSkill } from '../scripts/skill.ts'

const root = resolve(import.meta.dirname, '..')

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), '벼락각 노트 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function sampleNote(t: TestContext) {
  const file = join(folder(t), '평균 속력.md')
  copyFileSync(join(root, 'examples/note.md'), file)
  return file
}

async function running(t: TestContext) {
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0)
  t.after(async () => {
    await app.close()
    store.close()
  })
  return { store, url: app.url }
}

const circle = [
  '# 원의 넓이',
  '',
  '원의 넓이는 반지름을 두 번 곱한 값에 원주율을 곱해요.',
  '',
  '### 1. 반지름이 2인 원의 넓이는 얼마인가요?',
  '',
  '① 2π ② 4π ③ 6π ④ 8π',
  '',
  '정답 ②',
  '',
  '### 2. 반지름이 3인 원의 넓이는 얼마인가요?',
  '',
  '① 3π ② 6π ③ 9π ④ 12π',
  '',
]

test('a note file becomes a book in the running app and the result names its address', async (t) => {
  const { store, url } = await running(t)
  const file = sampleNote(t)
  const before = readFileSync(file)
  const result = await importNotes({ file, course: '물리', url })
  assert.equal(result.ok, true, result.lines.join('\n'))
  const [book] = store.library()
  assert.ok(book)
  assert.deepEqual([book.course, book.chapter], ['물리', '평균 속력'])
  assert.equal(book.questionCount, 5)
  assert.match(result.lines[0]!, /물리 · 평균 속력 · 문제 5개/)
  assert.equal(result.address, url + '/#/book/' + encodeURIComponent(book.id))
  assert.ok(result.lines.includes(result.address))
  assert.deepEqual(readFileSync(file), before)
})

test('a check reports what would be made without a running app', async (t) => {
  const result = await importNotes({
    file: sampleNote(t),
    course: '물리',
    chapter: '속력 구하기',
    url: 'http://127.0.0.1:9',
    check: true,
  })
  assert.equal(result.ok, true, result.lines.join('\n'))
  assert.match(result.lines[0]!, /물리 · 속력 구하기 · 문제 5개/)
  assert.equal(result.address, undefined)
})

test('a different service on the chosen port never receives a note', async (t) => {
  const methods: string[] = []
  const server = createServer((req, res) => {
    methods.push(req.method!)
    res.end('<title>다른 앱</title>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const file = sampleNote(t)
  const result = await importNotes({ file, course: '물리', url })
  assert.equal(result.ok, false)
  assert.deepEqual(methods, ['GET'])
  assert.match(result.lines.join(' '), /BG_PORT/)
  methods.length = 0
  const invalid = await importNotes({ file, course: '물리', url: url + '/other' })
  assert.equal(invalid.ok, false)
  assert.deepEqual(methods, [])
})

test('an import never follows a redirect with the note or retries an uncertain save', async (t) => {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.url!)
    if (req.url === '/') res.end('<title>벼락각</title>')
    else {
      if (req.url === '/api/importDirect') res.writeHead(307, { Location: '/elsewhere' })
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const result = await importNotes({ file: sampleNote(t), course: '물리', url })
  assert.equal(result.ok, false)
  assert.deepEqual(requests, ['/', '/api/importDirect'])
  assert.match(result.lines.join(' '), /서재/)
})

test('a question without an answer holds the whole note and nothing is stored', async (t) => {
  const { store, url } = await running(t)
  const file = join(folder(t), '원.md')
  writeFileSync(file, circle.join('\n'))
  const result = await importNotes({ file, course: '수학', url })
  assert.equal(result.ok, false)
  assert.match(result.lines.join('\n'), /2번 · 정답표가 있어야 바로 채점할 수 있어요\./)
  assert.deepEqual(store.library(), [])
})

test('a line the splitter cannot place is reported with its line number', async (t) => {
  const { store, url } = await running(t)
  const file = join(folder(t), '원.md')
  writeFileSync(file, [...circle, '정답 ⑤', ''].join('\n'))
  const result = await importNotes({ file, course: '수학', url })
  assert.equal(result.ok, false)
  assert.match(result.lines.join('\n'), /15번째 줄 · 2번은 정답이 보기 범위를 벗어났어요\./)
  assert.deepEqual(store.library(), [])
})

test('files the app cannot read are refused before anything is sent', async (t) => {
  const dir = folder(t)
  const options = { course: '수학', url: 'http://127.0.0.1:9' }
  const missing = await importNotes({ ...options, file: join(dir, '없음.md') })
  assert.deepEqual([missing.ok, missing.lines], [false, ['파일을 찾지 못했어요.']])
  const sheet = join(dir, '표.xlsx')
  writeFileSync(sheet, 'x')
  const kind = await importNotes({ ...options, file: sheet })
  assert.match(kind.lines.join('\n'), /TXT나 Markdown 파일/)
  const broken = join(dir, '깨짐.md')
  writeFileSync(broken, Buffer.from([0xff, 0xfe, 0x41]))
  const encoding = await importNotes({ ...options, file: broken })
  assert.match(encoding.lines.join('\n'), /UTF-8/)
  const blankCourse = await importNotes({ ...options, file: sampleNote(t), course: ' ' })
  assert.match(blankCourse.lines.join('\n'), /과목/)
})

test('when the app is closed the result says how to open it', async (t) => {
  const { store, url } = await running(t)
  const closed = await serve(new StudyStore(':memory:'), 0)
  await closed.close()
  const result = await importNotes({ file: sampleNote(t), course: '물리', url: closed.url })
  assert.equal(result.ok, false)
  assert.match(result.lines.join('\n'), /npm start/)
  assert.deepEqual(store.library(), [])
  assert.notEqual(url, closed.url)
})

test('material that is being solved stays closed to a second import', async (t) => {
  const { store, url } = await running(t)
  const file = sampleNote(t)
  await importNotes({ file, course: '물리', url })
  store.start(store.library()[0]!.id)
  const result = await importNotes({ file, course: '물리', url })
  assert.equal(result.ok, false)
  assert.deepEqual(result.lines, ['이 자료를 사용한 풀이를 먼저 제출하거나 종료해 주세요.'])
})

test('the command line checks a note and explains itself when arguments are missing', (t) => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/import.ts', ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 20000,
    })
  const usage = run()
  assert.equal(usage.status, 2)
  assert.match(usage.stderr, /node scripts\/import\.ts <노트 파일> --course <과목>/)
  const checked = run(sampleNote(t), '--course', '물리', '--check')
  assert.equal(checked.status, 0, checked.stderr)
  assert.match(checked.stdout, /물리 · 평균 속력 · 문제 5개/)
  const held = join(folder(t), '원.md')
  writeFileSync(held, circle.join('\n'))
  const refused = run(held, '--course', '수학', '--check')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /2번 · 정답표가 있어야/)
})

test('installing the skill copies it and records where this app lives', (t) => {
  const target = join(folder(t), 'skills', 'byeorakgak')
  installSkill(target)
  assert.deepEqual(readFileSync(join(target, 'LICENSE.txt')), readFileSync(join(root, 'LICENSE')))
  assert.deepEqual(
    readFileSync(join(target, 'SKILL.md')),
    readFileSync(join(root, 'skills/byeorakgak/SKILL.md')),
  )
  assert.equal(readFileSync(join(target, 'app-path.txt'), 'utf8').trim(), root)
  writeFileSync(join(target, 'SKILL.md'), 'old')
  installSkill(target)
  assert.match(readFileSync(join(target, 'SKILL.md'), 'utf8'), /^---\nname: byeorakgak\n/)
})
