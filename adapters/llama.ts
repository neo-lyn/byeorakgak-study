import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { stat, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ModelRequest, StudyModel } from '../core/model.ts'
import { ModelInputLimit, StudyError } from '../core/study-error.ts'

const execute = promisify(execFile)

export function userContent(req: ModelRequest) {
  const data = JSON.stringify(req.data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  if (Buffer.byteLength(data) > 12500)
    throw new ModelInputLimit('모델 입력 한도를 넘었어요. 원문이나 문제를 더 작게 나누어 주세요.')
  return data
}

export function chatPrompt(req: ModelRequest) {
  return (
    '<|im_start|>system\n' +
    req.system +
    '<|im_end|>\n<|im_start|>user\n' +
    userContent(req) +
    '<|im_end|>\n<|im_start|>assistant\n'
  )
}

export const invalidOutput =
  '모델 출력 형식이 올바르지 않습니다. 생성한 내용을 저장하지 않았습니다.'

export function parseOutput(raw: string, format: 'cli' | 'json' = 'cli'): unknown {
  let value: unknown
  try {
    value = JSON.parse(format === 'cli' ? raw.replace(/ \[end of text\]\s*$/, '') : raw)
  } catch {}
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new StudyError(invalidOutput)
  return value
}

interface Runtime {
  binary: string
  weights: string
  name?: string
}
export function localModel({ binary, weights, name = 'local-qwen3' }: Runtime): StudyModel {
  return {
    name,
    async generate(request, signal) {
      signal?.throwIfAborted()
      const prompt = chatPrompt(request)
      for (const path of [binary, weights]) {
        if (!isAbsolute(path) || !(await stat(path).catch(() => null))?.isFile())
          throw new StudyError('로컬 실행기와 모델 파일 경로를 확인하세요.')
      }
      return runCompletion(
        binary,
        [
          '--offline',
          '--no-conversation',
          '--no-display-prompt',
          '--no-warmup',
          '--simple-io',
          '--model',
          weights,
          '--file',
          'prompt.txt',
          '--json-schema-file',
          'schema.json',
          '--seed',
          '21',
          '--temp',
          '0',
          '--ctx-size',
          '8192',
          '--n-predict',
          '2400',
          '--threads',
          '6',
          '--no-perf',
        ],
        prompt,
        request.schema,
        180000,
        signal,
      )
    },
  }
}

export async function runCompletion(
  binary: string,
  args: string[],
  prompt: string,
  schema: Record<string, unknown>,
  timeout: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const cwd = await mkdtemp(join(tmpdir(), 'byeorakgak-'))
  try {
    await writeFile(join(cwd, 'prompt.txt'), prompt, { mode: 0o600 })
    await writeFile(join(cwd, 'schema.json'), JSON.stringify(schema), { mode: 0o600 })
    signal?.throwIfAborted()
    const env: NodeJS.ProcessEnv = {}
    for (const key of [
      'SystemRoot',
      'WINDIR',
      'TEMP',
      'TMP',
      'HOME',
      'LANG',
      'LOCALAPPDATA',
      'USERPROFILE',
    ]) {
      if (process.env[key]) env[key] = process.env[key]
    }
    const { stdout } = await execute(binary, args, {
      cwd,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 1024 * 1024,
      signal,
    })
    signal?.throwIfAborted()
    return parseOutput(stdout)
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof StudyError) throw error
    if (error && typeof error === 'object' && 'killed' in error && error.killed)
      throw new StudyError('로컬 모델 응답 시간이 초과됐습니다.')
    throw new StudyError('로컬 모델 실행을 마치지 못했습니다. 실행기와 메모리를 확인하세요.')
  } finally {
    // Windows는 방금 끝낸 실행기의 폴더를 잠시 잠근다. 원문이 남지 않게 5초까지 다시 지운다.
    await rm(cwd, { recursive: true, force: true, maxRetries: 10 })
  }
}
