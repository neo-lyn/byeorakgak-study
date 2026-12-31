import { createHash } from 'node:crypto'
import type { StudyModel } from '../core/model.ts'
import { StudyError } from '../core/study-error.ts'
import { invalidOutput, parseOutput, userContent } from './llama.ts'

export type Runtime = 'ollama' | 'lmstudio' | 'llama-server'
export interface ServerChoice {
  runtime: Runtime
  base: string
  model: string
  digest?: string
}

export function loopback(base: string) {
  const match =
    typeof base === 'string' && /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/.exec(base)
  if (!match || !Number(match[2]) || Number(match[2]) > 65535)
    throw new StudyError('이 컴퓨터의 로컬 AI 주소와 포트 번호를 확인해 주세요.')
  // Pin localhost to loopback even if the system resolver has been overridden.
  return 'http://' + (match[1] === 'localhost' ? '127.0.0.1' : match[1]) + ':' + Number(match[2])
}

const unavailable = '로컬 AI에 연결하지 못했어요. 서버와 모델을 확인해 주세요.'
const remote = '클라우드 모델은 로컬 AI로 쓸 수 없어요. 이 컴퓨터에 설치한 모델을 골라 주세요.'

export class ReasoningLimit extends StudyError {
  constructor() {
    super(
      '이 모델은 답하기 전에 길게 생각해서 교재를 만들기 어려워요. 생각하지 않는 모델을 골라 주세요.',
    )
  }
}

async function json(
  base: string,
  path: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
  body?: string,
  fallbackBody?: string,
): Promise<unknown> {
  try {
    signal.throwIfAborted()
    const response = await fetcher(loopback(base) + path, {
      signal,
      redirect: 'error',
      ...(body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      if (response.status === 400 && fallbackBody !== undefined)
        return json(base, path, fetcher, signal, fallbackBody)
      throw new StudyError(unavailable)
    }
    const chunks: Uint8Array[] = []
    let size = 0
    // A stalled body can outlive fetch's signal after the headers arrive.
    await response.body.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          size += chunk.length
          if (size > 1024 * 1024) throw new StudyError(invalidOutput)
          chunks.push(chunk)
        },
      }),
      { signal },
    )
    signal.throwIfAborted()
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    } catch {
      throw new StudyError(invalidOutput)
    }
  } catch (error) {
    if (signal.aborted && signal.reason?.name === 'TimeoutError')
      throw new StudyError('로컬 모델 응답 시간이 초과됐습니다.')
    signal.throwIfAborted()
    throw error instanceof StudyError ? error : new StudyError(unavailable)
  }
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function cloudTag(id: string) {
  return /(?:-cloud|:cloud)$/i.test(id.trim())
}

export async function discover(base: string, fetcher: typeof fetch, signal: AbortSignal) {
  loopback(base)
  const [version, tags, listing, studio, legacy] = await Promise.all(
    ['/api/version', '/api/tags', '/v1/models', '/api/v1/models', '/api/v0/models'].map((path) =>
      json(base, path, fetcher, signal).catch((error) => {
        if (signal.aborted) throw error
        return null
      }),
    ),
  )
  const data = object(listing) && listing.data
  let runtime: Runtime
  let entries: unknown[]
  if (
    object(version) &&
    typeof version.version === 'string' &&
    object(tags) &&
    Array.isArray(tags.models)
  ) {
    runtime = 'ollama'
    entries = tags.models
  } else if (
    Array.isArray(data) &&
    data.length &&
    data.every((row) => object(row) && row.owned_by === 'llamacpp')
  ) {
    runtime = 'llama-server'
    entries = data
  } else if (
    (object(studio) && Array.isArray(studio.models)) ||
    (object(legacy) && Array.isArray(legacy.data))
  ) {
    if (!Array.isArray(data)) throw new StudyError(unavailable)
    runtime = 'lmstudio'
    entries = data
  } else {
    throw new StudyError(
      '어떤 프로그램인지 확인할 수 없어요. Ollama, LM Studio, llama-server로 모델을 실행해 주세요.',
    )
  }
  const models = entries.flatMap((entry) => {
    if (!object(entry)) return []
    const id = runtime === 'ollama' ? (entry.name ?? entry.model) : entry.id
    if (typeof id !== 'string' || !id.trim()) return []
    return [
      {
        id,
        remote: cloudTag(id) || !!entry.remote_host || !!entry.remote_model,
        ...(typeof entry.digest === 'string' && entry.digest ? { digest: entry.digest } : {}),
        ...(runtime === 'lmstudio'
          ? { note: 'LM Studio에서 이 컴퓨터에 설치한 모델인지 확인해 주세요.' }
          : {}),
      },
    ]
  })
  return { runtime, base, models }
}

export function listedModel(
  models: { id: string; remote: boolean; digest?: string }[],
  id: string,
) {
  const matches = models.filter((m) => m.id === id)
  if (cloudTag(id) || matches.some((m) => m.remote)) throw new StudyError(remote)
  if (matches.length !== 1) throw new StudyError('로컬 AI 목록에서 모델을 다시 골라 주세요.')
  return matches[0]!
}

async function complete(
  { base, model, runtime }: ServerChoice,
  fetcher: typeof fetch,
  signal: AbortSignal,
  {
    system,
    content,
    schema,
    purpose,
  }: {
    system: string
    content: string
    schema: Record<string, unknown>
    purpose: 'probe' | 'generate'
  },
) {
  const body = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content },
    ],
    temperature: 0,
    seed: 21,
    max_tokens: purpose === 'probe' ? 512 : 2400,
    stream: false,
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'study', strict: true, schema },
    },
  }
  const options =
    runtime === 'ollama'
      ? { reasoning_effort: 'none' }
      : runtime === 'llama-server'
        ? { chat_template_kwargs: { enable_thinking: false } }
        : undefined
  const reply = await json(
    base,
    '/v1/chat/completions',
    fetcher,
    signal,
    JSON.stringify({ ...body, ...options }),
    options && JSON.stringify(body),
  )
  const first: unknown = object(reply) && Array.isArray(reply.choices) && reply.choices[0]
  if (!object(first)) throw new StudyError(invalidOutput)
  if (purpose === 'probe' && first.finish_reason === 'length') throw new ReasoningLimit()
  const message = first.message
  if (!object(message)) throw new StudyError(invalidOutput)
  const contentText = message.content
  if (
    (contentText == null || (typeof contentText === 'string' && !contentText.trim())) &&
    ('reasoning' in message || 'reasoning_content' in message)
  )
    throw new ReasoningLimit()
  if (first.finish_reason === 'length' || typeof contentText !== 'string')
    throw new StudyError(invalidOutput)
  return parseOutput(contentText.replace(/^\s*<think>[\s\S]*?<\/think>/, ''), 'json')
}

export async function probe(choice: ServerChoice, fetcher: typeof fetch, signal: AbortSignal) {
  try {
    const reply = await complete(choice, fetcher, signal, {
      system: '{"ok":"yes"}만 출력해 주세요.',
      content: '{"ok":"yes"}',
      purpose: 'probe',
      schema: {
        type: 'object',
        properties: { ok: { type: 'string', enum: ['yes'] } },
        required: ['ok'],
        additionalProperties: false,
      },
    })
    if (object(reply) && reply.ok === 'yes' && Object.keys(reply).length === 1) return
  } catch (error) {
    if (error instanceof ReasoningLimit) throw error
    if (signal.aborted) throw new StudyError('로컬 모델 응답 시간이 초과됐습니다.')
  }
  throw new StudyError('모델이 요청한 형식으로 답하지 못했어요. 다른 로컬 모델을 골라 주세요.')
}

export function serverModel({
  base,
  model,
  runtime,
  digest,
  fetch: fetcher = fetch,
  verifyListing = false,
}: ServerChoice & { fetch?: typeof fetch; verifyListing?: boolean }): StudyModel {
  const name =
    'local-' +
    createHash('sha256')
      .update(JSON.stringify([runtime, base, model, digest]))
      .digest('hex')
      .slice(0, 24)
  return {
    name,
    async generate(request, signal) {
      signal?.throwIfAborted()
      const content = userContent(request)
      const timeout = AbortSignal.timeout(180000)
      const active = signal ? AbortSignal.any([signal, timeout]) : timeout
      if (cloudTag(model)) throw new StudyError(remote)
      if (verifyListing || runtime === 'ollama') {
        const found = await discover(base, fetcher, active)
        const current = listedModel(found.models, model)
        if (found.runtime !== runtime || ((verifyListing || digest) && digest !== current.digest))
          throw new StudyError('모델이 바뀌었어요. 로컬 AI를 다시 골라 주세요.')
      }
      return complete({ base, model, runtime }, fetcher, active, {
        system: request.system,
        content,
        schema: request.schema,
        purpose: 'generate',
      })
    },
  }
}
