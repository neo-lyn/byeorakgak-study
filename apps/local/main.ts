import { configuredCloud } from '../../adapters/ollama-cloud.ts'
import { ChatGPT } from '../../adapters/chatgpt.ts'
import { localModel } from '../../adapters/llama.ts'
import { LocalAI } from '../../adapters/local-ai.ts'
import { createHash } from 'node:crypto'
import { mkdirSync, statSync } from 'node:fs'
import { StudyError } from '../../core/study-error.ts'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { StudyStore } from '../../adapters/study-store.ts'
import { alreadyRunning } from './endpoint.ts'
import { serve } from './server.ts'

function handleShutdown(app: Awaited<ReturnType<typeof serve>>, store: StudyStore) {
  let stopping = false
  function finish(code: number) {
    try {
      store.close()
    } finally {
      process.exit(code)
    }
  }
  async function shutdown() {
    if (stopping) return
    stopping = true
    setTimeout(() => finish(1), 4500)
    try {
      await app.close()
    } catch {
      console.error('서버를 종료하지 못했어요. 저장 상태를 확인해 주세요.')
      finish(1)
    }
    finish(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

/** 새로 열었거나 이미 열려 있는 앱의 주소. 시작하지 못하면 undefined. */
export async function startServer() {
  const port = Number(process.env.BG_PORT || '4173')
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('BG_PORT에 0~65535 사이의 정수를 넣어 주세요.')
    process.exitCode = 1
    return undefined
  }
  const directory = resolve(process.env.BG_DATA_DIR || 'data')
  let store: StudyStore | undefined
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    store = new StudyStore(join(directory, 'study.sqlite'))
    const binary = process.env.BG_LLAMA
    const weights = process.env.BG_MODEL
    const valid = (path: string | undefined): path is string =>
      !!path && isAbsolute(path) && statSync(path, { throwIfNoEntry: false })?.isFile() === true
    const model =
      valid(binary) && valid(weights)
        ? localModel({
            binary,
            weights,
            name:
              'local-qwen3-' +
              createHash('sha256')
                .update(
                  JSON.stringify(
                    [binary, weights].map((p) => {
                      const s = statSync(p)
                      return [s.size, s.mtimeMs]
                    }),
                  ),
                )
                .digest('hex')
                .slice(0, 16),
          })
        : undefined
    if (!model && (binary || weights))
      console.warn(
        '로컬 실행기와 모델 파일 경로를 확인하세요. 예시 교재는 계속 사용할 수 있습니다.',
      )
    const app = await serve(
      store,
      port,
      new LocalAI({
        file: join(directory, 'local-ai.json'),
        ...(model && weights ? { fallback: model, fallbackLabel: basename(weights) } : {}),
      }),
      new ChatGPT(join(directory, 'plan-registration.json')),
      process.env.NODE_TEST_CONTEXT
        ? undefined
        : configuredCloud(resolve(import.meta.dirname, '../..'), process.env),
    )
    console.log('벼락각  ' + app.url)
    handleShutdown(app, store)
    return app.url
  } catch (error) {
    store?.close()
    const occupied = error instanceof Error && 'code' in error && error.code === 'EADDRINUSE'
    const url = 'http://127.0.0.1:' + port
    if (occupied && (await alreadyRunning(url))) {
      console.log('벼락각이 이미 실행 중이에요. ' + url)
      return url
    }
    console.error(
      occupied
        ? '다른 프로그램이 ' + port + '번 포트를 쓰고 있어요. BG_PORT에 다른 번호를 넣어 주세요.'
        : error instanceof StudyError
          ? error.message
          : '서버를 시작하지 못했어요.',
    )
    process.exitCode = 1
    return undefined
  }
}

if (import.meta.main) await startServer()
