import { execFile, execFileSync } from 'node:child_process'
import { existsSync, globSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

export function needsBuild(root: string) {
  const html = statSync(join(root, 'dist/index.html'), { throwIfNoEntry: false })
  if (!html) return true
  const outputs = ['main.js', 'main.css'].map(
    (file) => statSync(join(root, 'dist', file), { throwIfNoEntry: false })?.mtimeMs ?? 0,
  )
  const built = Math.min(...outputs)
  if (!built) return true
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    const source = statSync(join(root, file), { throwIfNoEntry: false })
    if (!source) continue
    const copy = statSync(join(root, 'dist', file), { throwIfNoEntry: false })
    if (!copy || copy.mtimeMs < source.mtimeMs) return true
  }
  const sources = globSync(
    [
      'apps/web/**/*',
      'core/**/*.ts',
      'prompts/**/*.ts',
      'scripts/build.ts',
      'package*.json',
      'tsconfig.json',
    ],
    { cwd: root },
  )
  return sources.some((file) => {
    const stat = statSync(join(root, file))
    const output = file === join('apps', 'web', 'index.html') ? html.mtimeMs : built
    return stat.isFile() && stat.mtimeMs > output
  })
}

function needsInstall(root: string) {
  const read = (file: string) => JSON.parse(readFileSync(join(root, file), 'utf8'))
  const { dependencies = {}, devDependencies = {} } = read('package.json')
  return Object.entries({ ...dependencies, ...devDependencies }).some(([name, version]) => {
    const file = join('node_modules', name, 'package.json')
    return !existsSync(join(root, file)) || read(file).version !== version
  })
}

export async function openBrowser(url: string) {
  try {
    const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) })
    await page.body?.cancel()
    if (!page.ok) throw new Error()
    const [command, ...args] =
      process.platform === 'win32'
        ? (['rundll32.exe', 'url.dll,FileProtocolHandler', url] as const)
        : ([process.platform === 'darwin' ? 'open' : 'xdg-open', url] as const)
    execFile(command, args, { windowsHide: true }, (error) => {
      if (error) console.warn('브라우저에서 이 주소를 열어 주세요. ' + url)
    })
  } catch {
    console.warn('화면을 열지 못했어요. 브라우저에서 이 주소를 확인해 주세요. ' + url)
  }
}

async function start() {
  const root = resolve(import.meta.dirname, '..')
  process.chdir(root)
  const { engines } = JSON.parse(readFileSync('package.json', 'utf8'))
  const minimum = engines.node.slice(2)
  const [version, prerelease] = process.versions.node.split('-')
  const order = version!.localeCompare(minimum, 'en', { numeric: true })
  if (order < 0 || (order === 0 && prerelease)) {
    console.error('Node.js ' + minimum + ' 이상을 설치해 주세요.')
    process.exitCode = 1
    return
  }
  if (needsInstall(root)) {
    console.log('필요한 패키지를 설치하고 있어요.')
    if (process.platform === 'win32')
      execFileSync('cmd.exe', ['/d', '/c', 'npm ci --ignore-scripts --no-audit --no-fund'], {
        stdio: 'inherit',
      })
    else
      execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
        stdio: 'inherit',
      })
  }
  if (needsBuild(root)) {
    console.log('화면을 준비하고 있어요.')
    execFileSync(process.execPath, ['scripts/build.ts'], { stdio: 'inherit' })
  }
  const { startServer } = await import('../apps/local/main.ts')
  const url = await startServer()
  if (url && process.argv.includes('--open')) await openBrowser(url)
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  try {
    await start()
  } catch {
    console.error('벼락각을 시작하지 못했어요. 설치 상태와 폴더 권한을 확인해 주세요.')
    process.exitCode = 1
  }
}
