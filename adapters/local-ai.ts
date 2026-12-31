import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { StudyModel } from '../core/model.ts'
import { StudyError } from '../core/study-error.ts'
import {
  cloudTag,
  discover,
  listedModel,
  loopback,
  probe,
  serverModel,
  type Runtime,
  type ServerChoice,
} from './local-server.ts'

export type { Runtime }
export interface LocalStatus {
  configured: boolean
  source: 'server' | 'cli' | null
  label: string | null
  message?: string
}
export interface Found {
  runtime: Runtime
  base: string
  models: { id: string; label?: string; remote: boolean; note?: string }[]
}

type Candidate = { base: string }
const defaults = [11434, 1234, 8080].map((port) => ({ base: 'http://127.0.0.1:' + port }))
const labels = {
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  'llama-server': 'llama-server',
}

function modelLabel(runtime: Runtime, id: string) {
  return runtime === 'llama-server' ? win32.basename(id) : id
}

function readChoice(file: string): ServerChoice {
  const choice = JSON.parse(readFileSync(file, 'utf8'))
  if (
    !choice ||
    typeof choice.runtime !== 'string' ||
    !Object.hasOwn(labels, choice.runtime) ||
    typeof choice.model !== 'string' ||
    !choice.model.trim() ||
    cloudTag(choice.model) ||
    (choice.digest !== undefined && typeof choice.digest !== 'string')
  )
    throw new Error()
  loopback(choice.base)
  return {
    runtime: choice.runtime,
    base: choice.base,
    model: choice.model,
    ...(choice.digest ? { digest: choice.digest } : {}),
  }
}

export class LocalAI {
  #file: string | undefined
  #fallback: StudyModel | undefined
  #fallbackLabel: string | null
  #fetch: typeof fetch
  #candidates: Candidate[]
  #server: { model: StudyModel; label: string } | undefined
  #message: string | undefined
  #selecting = false

  constructor(
    options: {
      file?: string
      fallback?: StudyModel
      fallbackLabel?: string
      fetch?: typeof fetch
      candidates?: Candidate[]
    } = {},
  ) {
    this.#file = options.file
    this.#fallback = options.fallback
    this.#fallbackLabel = options.fallbackLabel ?? options.fallback?.name ?? null
    this.#fetch = options.fetch ?? fetch
    this.#candidates = options.candidates ?? defaults
    try {
      if (this.#file && statSync(this.#file, { throwIfNoEntry: false }))
        this.#activate(readChoice(this.#file))
    } catch {
      this.#message = '저장한 로컬 AI 설정을 읽지 못했어요. 모델을 다시 골라 주세요.'
    }
  }

  #activate(choice: ServerChoice) {
    this.#server = {
      model: serverModel({ ...choice, fetch: this.#fetch, verifyListing: true }),
      label: labels[choice.runtime] + ' · ' + modelLabel(choice.runtime, choice.model),
    }
    this.#message = undefined
  }

  get model() {
    return this.#server?.model ?? this.#fallback
  }

  status(): LocalStatus {
    return {
      configured: !!this.model,
      source: this.#server ? 'server' : this.#fallback ? 'cli' : null,
      label: this.#server?.label ?? this.#fallbackLabel,
      ...(this.#message ? { message: this.#message } : {}),
    }
  }

  async scan(): Promise<Found[]> {
    const results = await Promise.allSettled(
      this.#candidates.map(async ({ base }) => {
        const found = await discover(base, this.#fetch, AbortSignal.timeout(900))
        const models = found.models.map(({ digest, ...model }) => {
          const label = modelLabel(found.runtime, model.id)
          return label === model.id ? model : { ...model, label }
        })
        return { ...found, models }
      }),
    )
    return results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  }

  async select(
    { base, model }: { base: string; model: string },
    beforeSave?: () => void,
  ): Promise<LocalStatus> {
    if (this.#selecting) throw new StudyError('로컬 AI 연결을 확인하고 있어요. 잠시 기다려 주세요.')
    this.#selecting = true
    try {
      const signal = AbortSignal.timeout(90000)
      const found = await discover(base, this.#fetch, signal)
      const { digest } = listedModel(found.models, model)
      const choice = { runtime: found.runtime, base, model, ...(digest ? { digest } : {}) }
      await probe(choice, this.#fetch, signal)
      beforeSave?.()
      if (this.#file) {
        const temp = this.#file + '.' + randomUUID() + '.tmp'
        try {
          const data = JSON.stringify(choice)
          writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
          renameSync(temp, this.#file)
          const saved = readChoice(this.#file)
          if (JSON.stringify(saved) !== data) throw new Error()
          this.#activate(saved)
        } catch {
          rmSync(temp, { force: true })
          throw new StudyError('로컬 AI 설정을 저장하지 못했어요. 저장 공간을 확인해 주세요.')
        }
      } else this.#activate(choice)
      return this.status()
    } finally {
      this.#selecting = false
    }
  }

  clear(): LocalStatus {
    if (this.#selecting) throw new StudyError('로컬 AI 연결을 확인하고 있어요. 잠시 기다려 주세요.')
    if (this.#file) {
      try {
        rmSync(this.#file, { force: true })
        if (statSync(this.#file, { throwIfNoEntry: false })) throw new Error()
      } catch {
        throw new StudyError('로컬 AI 설정을 지우지 못했어요. 파일 권한을 확인해 주세요.')
      }
    }
    this.#server = undefined
    this.#message = undefined
    return this.status()
  }
}
