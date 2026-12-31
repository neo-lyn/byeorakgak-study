import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { fork, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createServer, Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StudyStore } from '../adapters/study-store.ts'
import { serve } from '../apps/local/server.ts'
import { sample } from './import-fixture.ts'

function workspace(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), '벼락각 시작 '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('startup rebuilds only missing or stale outputs, including changes in nested sources', async (t) => {
  const { needsBuild } = await import('../scripts/start.ts')
  const root = workspace(t)
  const web = join(root, 'apps/web/하위 폴더')
  mkdirSync(web, { recursive: true })
  mkdirSync(join(root, 'core'))
  const source = join(web, 'screen.tsx')
  writeFileSync(source, '')
  assert.equal(needsBuild(root), true)
  mkdirSync(join(root, 'dist'))
  for (const file of ['main.js', 'main.css']) writeFileSync(join(root, 'dist', file), '')
  assert.equal(needsBuild(root), true)
  writeFileSync(join(root, 'dist/index.html'), '')
  assert.equal(needsBuild(root), false)
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    const original = join(root, file)
    const copy = join(root, 'dist', file)
    writeFileSync(original, 'notice')
    utimesSync(original, 2, 2)
    assert.equal(needsBuild(root), true)
    writeFileSync(copy, 'old')
    utimesSync(copy, 1, 1)
    assert.equal(needsBuild(root), true)
    copyFileSync(original, copy)
    assert.equal(needsBuild(root), false)
  }
  // On Windows copyFile preserves the HTML source timestamp.
  const html = join(root, 'apps/web/index.html')
  writeFileSync(html, '')
  utimesSync(html, 1, 1)
  utimesSync(join(root, 'dist/index.html'), 1, 1)
  assert.equal(needsBuild(root), false)
  utimesSync(html, 2, 2)
  assert.equal(needsBuild(root), true)
  utimesSync(join(root, 'dist/index.html'), 2, 2)
  assert.equal(needsBuild(root), false)
  utimesSync(source, 1, Date.now() / 1000 + 5)
  assert.equal(needsBuild(root), true)
})

test('launcher installs missing or outdated packages and opens one browser only after a successful response', (t) => {
  const root = workspace(t)
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'apps/local'), { recursive: true })
  const entry = join(root, 'scripts/start.ts')
  copyFileSync('scripts/start.ts', entry)
  const manifest = { type: 'module', engines: { node: '>=24.13.1' } }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ ...manifest, dependencies: { a: '1.0.0' } }),
  )
  writeFileSync(
    join(root, 'apps/local/main.ts'),
    `export function startServer() {
    console.log('listen')
    return 'http://127.0.0.1:4173'
  }`,
  )
  const preload = `
    import cp from 'node:child_process'
    import { syncBuiltinESMExports } from 'node:module'
    cp.execFileSync=(cmd,args)=>console.log('run',...args)
    cp.execFile=(_,args)=>console.log('open',args.at(-1))
    syncBuiltinESMExports()
    globalThis.fetch=async url=>{
      console.log('check',url)
      return new Response(null,{status:Number(process.env.STATUS)})
    }
  `
  function launch(status: number, ...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'data:text/javascript,' + encodeURIComponent(preload), entry, ...args],
      {
        encoding: 'utf8',
        timeout: 20000,
        env: { ...process.env, STATUS: String(status) },
      },
    )
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.split(/\r?\n/).filter((line) => /^(run|listen|check|open)/.test(line))
  }
  const first = launch(200)
  assert.match(
    first[0]!,
    /npm ci --ignore-scripts --no-audit --no-fund$|^run ci --ignore-scripts --no-audit --no-fund$/,
  )
  assert.deepEqual(first.slice(1), ['run scripts/build.ts', 'listen'])
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ ...manifest, dependencies: { a: '2.0.0' } }),
  )
  mkdirSync(join(root, 'node_modules/a'), { recursive: true })
  const installed = join(root, 'node_modules/a/package.json')
  writeFileSync(installed, JSON.stringify({ version: '1.0.0' }))
  assert.match(launch(200)[0]!, /ci --ignore-scripts --no-audit --no-fund$/)
  writeFileSync(installed, JSON.stringify({ version: '2.0.0' }))
  mkdirSync(join(root, 'dist'))
  for (const file of ['main.js', 'main.css', 'index.html'])
    writeFileSync(join(root, 'dist', file), '')
  const checked = ['listen', 'check http://127.0.0.1:4173']
  assert.deepEqual(launch(500, '--open'), checked)
  assert.deepEqual(launch(200, '--open'), [...checked, 'open http://127.0.0.1:4173'])
})

for (const launcher of ['scripts/start.ts', 'start.cmd']) {
  test(
    launcher + ' checks the full engine version before startup',
    { skip: launcher === 'start.cmd' && process.platform !== 'win32' },
    (t) => {
      const root = workspace(t)
      copyFileSync('start.cmd', join(root, 'start.cmd'))
      mkdirSync(join(root, 'scripts'))
      mkdirSync(join(root, 'apps/local'), { recursive: true })
      writeFileSync(
        join(root, 'apps/local/main.ts'),
        "export function startServer() { console.log('listen') }",
      )
      writeFileSync(join(root, 'scripts/build.ts'), '')
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ type: 'module', engines: { node: '>=24.13.1' } }),
      )
      for (const [version, accepted] of [
        ['24.1.0', false],
        ['24.9.9', false],
        ['24.13.0', false],
        ['24.13.1', true],
        ['24.14.0', true],
        ['25.0.0', true],
      ] as const) {
        const source =
          launcher === 'start.cmd'
            ? "console.log('listen')"
            : readFileSync('scripts/start.ts', 'utf8')
        writeFileSync(
          join(root, 'scripts/start.ts'),
          version === '24.1.0' ? source.replaceAll('import.meta.main', 'undefined') : source,
        )
        writeFileSync(
          join(root, 'version.cjs'),
          "Object.defineProperty(process.versions, 'node', {value: '" + version + "'})",
        )
        const windows = launcher === 'start.cmd'
        const result = spawnSync(
          windows ? 'cmd.exe' : process.execPath,
          windows ? ['/d', '/c', '.\\start.cmd'] : [launcher],
          {
            cwd: root,
            encoding: 'utf8',
            input: '\n',
            timeout: 20000,
            env: { ...process.env, NODE_OPTIONS: '--require=./version.cjs' },
          },
        )
        assert.equal(result.status, accepted ? 0 : 1, version + ' ' + result.stderr)
        if (accepted) assert.match(result.stdout, /listen/)
        else assert.match(result.stderr, /Node.js 24\.13\.1 이상을 설치해 주세요/)
      }
    },
  )
}

test('automatic port selection skips the entire blocked range from 6665 through 6669', async (t) => {
  const store = new StudyStore(':memory:')
  t.after(() => store.close())
  let port = 6665
  t.mock.method(Server.prototype, 'address', () => ({
    address: '127.0.0.1',
    family: 'IPv4',
    port: port++,
  }))
  const app = await serve(store, 0)
  t.after(() => app.close())
  assert.equal(app.url, 'http://127.0.0.1:6670')
})

test('a second start points to the running app, but not to another program on the port', async (t) => {
  const dir = workspace(t)
  const store = new StudyStore(':memory:')
  const app = await serve(store, 0)
  const other = createServer((_req, res) => res.end('<title>다른 앱</title>'))
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(async () => {
    other.close()
    await app.close()
    store.close()
  })
  // The child asks this process who owns the port, so it cannot be spawned synchronously.
  async function second(port: string) {
    const child = spawn(process.execPath, ['--no-warnings', 'apps/local/main.ts'], {
      env: { ...process.env, BG_PORT: port, BG_DATA_DIR: dir },
      timeout: 20000,
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (text) => (output += text))
    const [code] = await once(child, 'close')
    assert.doesNotMatch(output, /\bat |EADDRINUSE/)
    return { code, output }
  }
  const same = await second(new URL(app.url).port)
  assert.equal(same.code, 0)
  assert.ok(same.output.includes('이미 실행 중이에요. ' + app.url))
  const { port } = other.address() as AddressInfo
  const foreign = await second(String(port))
  assert.equal(foreign.code, 1)
  assert.ok(foreign.output.includes('다른 프로그램이 ' + port + '번 포트를'))
  const blocked = await second('6000')
  assert.equal(blocked.code, 1)
  assert.ok(blocked.output.includes('BG_PORT에 다른 번호를 넣어 주세요.'))
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  test(
    signal + ' closes the listener despite an unfinished HTTP body',
    { timeout: 30000 },
    async (t) => {
      const dir = workspace(t)
      // Windows child.kill() would terminate the child without invoking Node signal handlers.
      const preload = "process.once('message', signal => process.emit(signal))"
      const child = fork('apps/local/main.ts', [], {
        silent: true,
        execArgv:
          process.platform === 'win32'
            ? ['--import', 'data:text/javascript,' + encodeURIComponent(preload)]
            : [],
        env: { ...process.env, BG_DATA_DIR: dir, BG_PORT: '0' },
      })
      const closed = once(child, 'close')
      t.after(async () => {
        if (child.exitCode === null) child.kill('SIGKILL')
        await closed
      })
      const [output] = await once(child.stdout!, 'data')
      const url = new URL(String(output).trim().split(/\s+/).at(-1)!)
      const socket = connect(Number(url.port), '127.0.0.1')
      t.after(() => {
        socket.destroy()
      })
      await once(socket, 'connect')
      socket.write(
        'POST /api/library HTTP/1.1\r\nHost: ' +
          url.host +
          '\r\nOrigin: ' +
          url.origin +
          '\r\nX-Study-Client: local\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{',
      )
      const ready = await fetch(url.origin + '/api/library', {
        method: 'POST',
        headers: {
          origin: url.origin,
          'x-study-client': 'local',
          'content-type': 'application/json',
        },
        body: '{}',
      })
      assert.equal(ready.status, 200)
      await ready.text()
      const deadline = AbortSignal.timeout(5000)
      if (process.platform === 'win32') child.send(signal)
      else child.kill(signal)
      const [code] = await once(child, 'exit', { signal: deadline })
      assert.equal(code, 0)
      const reopened = new StudyStore(join(dir, 'study.sqlite'))
      try {
        assert.deepEqual(reopened.library(), [])
      } finally {
        reopened.close()
      }
    },
  )
}

test('shutdown persists interruption before an unresponsive model settles', async (t) => {
  const dir = workspace(t)
  const file = join(dir, 'study.sqlite')
  const store = new StudyStore(file)
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const app = await serve(store, 0, {
    name: 'stalled',
    async generate() {
      started.resolve()
      await release.promise
      return {}
    },
  })
  const { course, chapter, source, workbook } = sample
  const response = await fetch(app.url + '/api/import', {
    method: 'POST',
    headers: { origin: app.url, 'x-study-client': 'local', 'content-type': 'application/json' },
    body: JSON.stringify({ course, chapter, workbook, name: source.name, text: source.text }),
  })
  const job = await response.json()
  await started.promise
  const closing = app.close()
  const reader = new StudyStore(file)
  try {
    assert.equal(reader.imports.get(job.id).state, 'interrupted')
    assert.deepEqual(reader.imports.original(job.id), sample)
  } finally {
    reader.close()
    release.resolve()
    await closing
    store.close()
  }
})
